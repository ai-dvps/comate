import { Client, defaultHttpInstance } from '@larksuiteoapi/node-sdk';
import { FEISHU_SCOPES, type FeishuAccess, type FeishuMenu, type FeishuMenuKey } from '@comate/api-contracts';
import type { FeishuChannelConfig } from '../models/bot.js';
import { botService } from './bot-service.js';

const menuLabels: Record<FeishuMenuKey, [string, string]> = {
  new: ['新建会话', 'New session'],
  resume: ['我的会话', 'My sessions'],
  stop: ['停止任务', 'Stop'],
  status: ['当前状态', 'Status'],
  workspace: ['切换工作空间', 'Workspaces'],
};

export function menuItems(keys: FeishuMenuKey[]) {
  const items = keys.map(key => {
    const [name, english] = menuLabels[key];
    return {
      name, i18n_name: { zh_cn: name, en_us: english },
      behaviors: [{ type: 'event_key' as const, event_key: key, is_primary: true }],
    };
  });
  return items.length <= 3 ? items : [
    ...items.slice(0, 2),
    { name: '更多', i18n_name: { zh_cn: '更多', en_us: 'More' }, children: items.slice(2) },
  ];
}

function check<T extends { code?: number }>(result: T): T {
  if (result.code !== 0) throw new Error('Feishu request failed');
  return result;
}

export function createFeishuClient(config: FeishuChannelConfig) {
  if (!config.appId || !config.appSecret) throw new Error('Missing credentials');
  // Never verify a changed secret with an app-ID-only cached token, or log
  // the SDK's request objects (they can include authorization headers).
  const tokens = new Map<unknown, unknown>();
  const quiet = () => {};
  const httpInstance = defaultHttpInstance.create({ timeout: 10000, maxRedirects: 0 });
  httpInstance.interceptors.response.use(response => response.data);
  return new Client({
    appId: config.appId, appSecret: config.appSecret, domain: config.serverUrl,
    logger: { error: quiet, warn: quiet, info: quiet, debug: quiet, trace: quiet },
    httpInstance,
    cache: {
      get: async key => tokens.get(key),
      set: async (key, value) => { tokens.set(key, value); return true; },
    },
  });
}

interface BotInfo {
  code: number;
  bot?: { open_id?: string; app_name?: string; avatar_url?: string; activate_status?: number };
}

export const feishuAccess = {
  async inspect(config: FeishuChannelConfig): Promise<FeishuAccess> {
    const api = createFeishuClient(config);
    const { bot } = check(await api.request<BotInfo>({ url: '/open-apis/bot/v3/info', method: 'GET' }));
    if (!bot?.open_id || !bot.app_name?.trim()) throw new Error('Missing identity');
    const result: FeishuAccess = {
      openId: bot.open_id, botName: bot.app_name.trim(),
      avatarUrl: bot.avatar_url?.startsWith('https://') ? bot.avatar_url : undefined,
      active: bot.activate_status === undefined ? undefined : bot.activate_status === 2,
      scopes: null,
    };
    try {
      const { data } = check(await api.application.v6.scope.list());
      result.scopes = (data?.scopes ?? []).map(scope => ({
        name: scope.scope_name, granted: scope.grant_status === 1, type: scope.scope_type ?? 'tenant',
      }));
      if (result.scopes.some(s => s.granted && s.type === 'tenant' &&
          (s.name === FEISHU_SCOPES.appInfo || s.name === 'admin:app.info:readonly'))) {
        const app = check(await api.application.v6.application.get({
          path: { app_id: config.appId! }, params: { lang: 'zh_cn', user_id_type: 'open_id' },
        })).data?.app;
        if (app?.owner?.owner_id?.startsWith('ou_')) result.appOwner = app.owner.owner_id;
        result.description = app?.description?.trim();
      }
    } catch {
      // Tenant authorization and app metadata are independent of bot identity.
    }
    return result;
  },

  async apply(config: FeishuChannelConfig) {
    check(await createFeishuClient(config).application.v6.scope.apply());
  },

  async menu(config: FeishuChannelConfig, openId: string, operation: 'read' | 'publish' | 'reset',
    keys: FeishuMenuKey[] = []): Promise<FeishuMenu> {
    const api = createFeishuClient(config).bot.v3.botMenu;
    const params = { user_id_type: 'open_id' as const };
    if (operation === 'reset') {
      check(await api.deleteBotMenu({ params, data: { user_id: openId } }));
      return { items: [] };
    }
    if (operation === 'publish') {
      check(await api.setBotMenu({
        params, data: { user_id: openId, bot_menu: { bot_menu_items: menuItems(keys) } },
      }));
      return { items: keys.map(key => ({ name: menuLabels[key][0], key })) };
    }
    const result = check(await api.getBotMenu({ params: { ...params, user_id: openId } }));
    const items = result.data?.bot_menu?.bot_menu_items ?? [];
    const describe = (item: { name: string; behaviors?: Array<{ event_key?: string }> }) =>
      ({ name: item.name, key: item.behaviors?.[0]?.event_key });
    return { items: items.flatMap(item => item.children?.length ? item.children.map(describe) : [describe(item)]) };
  },
};

/** Provision only newly linked users. Do not overwrite a customized menu on every message. */
export async function provisionFeishuMenu(botId: string, openId: string) {
  const config = botService.getChannelSettings(botId).feishu;
  const member = botService.getMember(botId, 'feishu', openId);
  if (!config?.enabled || !config.autoMenu || !member) return;
  const keys: FeishuMenuKey[] = ['new', 'resume', 'stop', 'status'];
  if (member.roleKey === 'owner') keys.push('workspace');
  await feishuAccess.menu(config, openId, 'publish', keys);
}
