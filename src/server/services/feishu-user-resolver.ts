import type { Client } from '@larksuiteoapi/node-sdk';
import { FEISHU_SCOPES, type FeishuMemberProfile } from '@comate/api-contracts';
import { setTimeout as delay } from 'node:timers/promises';
import type { BotUser } from '../models/bot-user.js';
import { store } from '../storage/sqlite-store.js';
import { createFeishuClient } from './feishu-access.js';
import { diagLog } from '../utils/diag-logger.js';

const CACHE_MS = 6 * 60 * 60 * 1000;

function cached(member: BotUser) {
  return member.feishuProfile && Date.now() - member.feishuProfile.syncedAt < CACHE_MS;
}

function names(openId: string, values: (string | undefined)[]) {
  const valid = values.map(value => value?.trim()).filter((value): value is string => !!value && value !== openId);
  const [displayName, ...alternateNames] = new Set(valid);
  return displayName ? { displayName, alternateNames } : undefined;
}

async function directoryFields(api: Client) {
  try {
    const { data } = await api.application.v6.scope.list();
    const granted = new Set(data?.scopes?.filter(s => s.grant_status === 1 && s.scope_type !== 'user').map(s => s.scope_name));
    if (!granted.has(FEISHU_SCOPES.directory)) return [];
    const fields = ['base_info.employee_id'];
    if (granted.has(FEISHU_SCOPES.profile) || granted.has('directory:employee.base.name.name:read')) {
      fields.push('base_info.name');
    }
    if (granted.has(FEISHU_SCOPES.profile) || granted.has('directory:employee.base.avatar:read')) {
      fields.push('base_info.avatar');
    }
    if (granted.has(FEISHU_SCOPES.departments)) fields.push('base_info.departments.name');
    if (granted.has(FEISHU_SCOPES.titles)) fields.push('work_info.job_title.job_title_name');
    return fields.length > 1 ? fields : [];
  } catch {
    // Older tenants may allow name lookup without exposing the scope list.
    return [];
  }
}

/** Only query known members. Neither endpoint guarantees response order. */
export async function fetchFeishuProfiles(api: Client, openIds: string[]) {
  const profiles = new Map<string, FeishuMemberProfile>();
  const details = new Map<string, Partial<FeishuMemberProfile>>();
  const fields = await directoryFields(api);
  if (fields.length) {
    for (let i = 0; i < openIds.length; i += 100) {
      const ids = openIds.slice(i, i + 100);
      try {
        const response = await api.directory.v1.employee.mget({
          params: { employee_id_type: 'open_id', is_admin_role: false },
          data: { employee_ids: ids, required_fields: fields },
        });
        if (response.code) break;
        for (const employee of response.data?.employees ?? []) {
          const base = employee.base_info;
          if (!base || !ids.includes(base.employee_id)) continue;
          const name = base.name?.name;
          const identity = names(base.employee_id, [
            name?.default_value, ...Object.values(name?.i18n_value ?? {}), base.name?.another_name,
          ]);
          const avatar = base.avatar?.avatar_72 || base.avatar?.avatar_240;
          const extra = {
            avatarUrl: avatar?.startsWith('https://') ? avatar : undefined,
            department: base.departments?.[0]?.name?.default_value?.trim(),
            jobTitle: employee.work_info?.job_title?.job_title_name?.default_value?.trim(),
          };
          if (identity) profiles.set(base.employee_id, { ...identity, ...extra, syncedAt: Date.now() });
          else details.set(base.employee_id, extra);
        }
      } catch {
        break; // No directory access, or the member is outside its visibility range.
      }
    }
  }

  const missing = openIds.filter(id => !profiles.has(id));
  // basic_batch accepts ten IDs and five requests per second.
  for (let i = 0; i < missing.length; i += 10) {
    if (i) await delay(210);
    const ids = missing.slice(i, i + 10);
    try {
      const response = await api.contact.user.basicBatch({
        params: { user_id_type: 'open_id' }, data: { user_ids: ids },
      });
      if (response.code) break;
      const users = response.data?.users ?? [];
      for (const user of users) {
        // With user_id_type=open_id this field echoes the lookup key. It is
        // neither an employee number nor a display name.
        const id = user.user_id || (ids.length === 1 && users.length === 1 ? ids[0] : undefined);
        if (!id || !ids.includes(id)) continue;
        const identity = names(id, [user.name, ...Object.values(user.i18n_name ?? {})]);
        if (identity) profiles.set(id, { ...identity, ...details.get(id), syncedAt: Date.now() });
      }
    } catch {
      break; // Do not log SDK errors, which can include tokens and personal data.
    }
  }
  return profiles;
}

export class FeishuUserResolver {
  private readonly recentSenders = new Set<string>();

  constructor(private readonly client = createFeishuClient) {}

  async sync(botId: string, members: BotUser[], force = false) {
    const channel = store.getBotChannelByKey(botId, 'feishu');
    const config = channel?.config.feishu;
    const targets = members.filter(m => m.botId === botId && m.channelId === channel?.id && (force || !cached(m)));
    const ids = targets.map(m => m.channelUserId).filter(id => /^ou_[\w-]+$/.test(id));
    const failed = { resolved: 0, failed: targets.length };
    if (!ids.length || !config?.enabled || !config.appId || !config.appSecret) return failed;

    const profiles = await fetchFeishuProfiles(this.client(config), ids);
    const current = store.getBotChannelByKey(botId, 'feishu')?.config.feishu;
    if (!current?.enabled || current.appId !== config.appId || current.appSecret !== config.appSecret ||
        current.serverUrl !== config.serverUrl) return failed;
    let resolved = 0;
    for (const target of targets) {
      const profile = profiles.get(target.channelUserId);
      if (!profile) continue;
      // A member may have been removed, rebound or manually edited during the request.
      const latest = store.getBotUser(target.id);
      if (!latest) continue;
      if (latest.feishuProfile?.syncedAt === target.feishuProfile?.syncedAt) {
        store.updateBotUser(target.id, { feishuProfile: profile });
      }
      resolved++;
    }
    return { resolved, failed: targets.length - resolved };
  }

  async resolveOnMessage(botId: string, openId: string): Promise<void> {
    try {
      const channel = store.getBotChannelByKey(botId, 'feishu');
      const user = channel && store.getBotUserByChannelIdentity(botId, channel.id, openId);
      if (!user || cached(user) || this.recentSenders.has(user.id)) return;
      // A burst of messages should not retry a pending or denied lookup on every turn.
      // Explicit refreshes and QR authorization bypass this throttle.
      this.recentSenders.add(user.id);
      setTimeout(() => this.recentSenders.delete(user.id), 60_000).unref();
      await this.sync(botId, [user]);
    } catch {
      diagLog('[FeishuUserResolver] Member lookup unavailable');
    }
  }
}

export const feishuUserResolver = new FeishuUserResolver();
