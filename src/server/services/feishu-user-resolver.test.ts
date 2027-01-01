import '../test-utils/test-env.js';
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Client } from '@larksuiteoapi/node-sdk';
import { store } from '../storage/sqlite-store.js';
import { botService } from './bot-service.js';
import { FeishuUserResolver, fetchFeishuProfiles } from './feishu-user-resolver.js';

type BasicRequest = { data: { user_ids: string[] }; params: { user_id_type: string } };
function fakeApi(basicBatch: (input: BasicRequest) => Promise<unknown>, mget?: (payload: {
  data: { employee_ids: string[]; required_fields: string[] };
}) => Promise<unknown>) {
  const names = mget ? ['directory:employee:read', 'directory:employee.base.base:read',
    'directory:employee.base.department:read', 'directory:employee.work.job_title:read'] : [];
  return {
    application: { v6: { scope: { list: async () => ({ data: {
      scopes: names.map(scope_name => ({ scope_name, grant_status: 1, scope_type: 'tenant' })),
    } }) } } },
    contact: { user: { basicBatch } },
    directory: { v1: { employee: { mget } } },
  } as unknown as Client;
}

function makeBot() {
  return botService.createBot({ name: 'Scanned', channelSettings: {
    feishu: { enabled: true, appId: 'test-app', appSecret: 'test-secret' },
  } });
}

describe('FeishuUserResolver', { concurrency: false }, () => {
  beforeEach(() => store.resetData());

  it('repairs an echoed Open ID for an existing owner without a workspace or identity change', async () => {
    const bot = makeBot();
    const owner = botService.addMember(bot.id, {
      channelKey: 'feishu', roleKey: 'owner', channelUserId: 'ou_owner',
    });
    store.updateBotUser(owner.id, { plaintextUserId: 'ou_owner' }); // Pre-fix stored value
    const cached = botService.getMember(bot.id, 'feishu', 'ou_owner')!;
    assert.equal(cached.resolutionStatus, 'pending');
    let calls = 0;
    const client = fakeApi(async ({ params, data }) => {
      calls++;
      assert.deepEqual(params, { user_id_type: 'open_id' });
      assert.deepEqual(data.user_ids, ['ou_owner']);
      return { data: { users: [{ user_id: 'ou_owner', name: 'Alice', i18n_name: { en_us: 'Alice', zh_cn: '林悦' } }] } };
    });
    const sync = new FeishuUserResolver(() => client);
    assert.deepEqual(await sync.sync(bot.id, [cached]), { resolved: 1, failed: 0 });
    await sync.resolveOnMessage(bot.id, 'ou_owner');
    assert.equal(calls, 1);
    const member = botService.getMember(bot.id, 'feishu', 'ou_owner')!;
    assert.equal(member.id, owner.id);
    assert.equal(member.roleKey, 'owner');
    assert.equal(member.channelUserId, 'ou_owner');
    assert.equal(member.plaintextUserId, null);
    assert.equal(member.displayName, 'Alice');
    assert.deepEqual(member.feishuProfile?.alternateNames, ['林悦']);
    assert.equal(member.resolutionStatus, 'resolved');
  });

  it('accepts a single name without user_id and never stores a name as identity', async () => {
    const bot = makeBot();
    const user = botService.ensureMember(bot.id, 'feishu', 'ou_carol');
    const resolver = new FeishuUserResolver(() => fakeApi(async () => ({ data: { users: [{ name: 'Carol' }] } })));
    await resolver.resolveOnMessage(bot.id, user.channelUserId);
    assert.equal(store.getBotUser(user.id)?.displayName, 'Carol');
    assert.equal(store.getBotUser(user.id)?.plaintextUserId, null);
  });

  it('refreshes only the requested bot, preserving manual mappings and the last good name on failure', async () => {
    const bot = makeBot();
    const other = botService.createBot({ name: 'Other' });
    const member = botService.ensureMember(bot.id, 'feishu', 'ou_alice', 'manual');
    const unrelated = botService.ensureMember(other.id, 'feishu', 'ou_alice');
    const client = fakeApi(async () => ({ data: { users: [{ user_id: 'ou_alice', name: 'Alice' }] } }));
    await new FeishuUserResolver(() => client).sync(bot.id, [member, unrelated]);
    const failed = new FeishuUserResolver(() => fakeApi(async () => { throw Error('scope error'); }));
    assert.deepEqual(await failed.sync(bot.id, botService.listMembers(bot.id), true), { resolved: 0, failed: 1 });
    assert.equal(store.getBotUser(member.id)?.displayName, 'Alice');
    assert.equal(store.getBotUser(member.id)?.plaintextUserId, 'manual');
    assert.equal(store.getBotUser(unrelated.id)?.displayName, undefined);
    botService.updateChannelSettings(bot.id, 'feishu', { enabled: true, appId: 'other', appSecret: 'other' });
    assert.equal(store.getBotUser(member.id)?.displayName, undefined);
    assert.equal(store.getBotUser(member.id)?.plaintextUserId, 'manual');
  });

  it('ignores late responses after removal or app replacement', async () => {
    const bot = makeBot();
    const user = botService.ensureMember(bot.id, 'feishu', 'ou_old');
    const api = fakeApi(async () => {
      store.deleteBotUser(user.id);
      botService.ensureMember(bot.id, 'feishu', 'ou_old');
      return { data: { users: [{ name: 'Old' }] } };
    });
    await new FeishuUserResolver(() => api).resolveOnMessage(bot.id, 'ou_old');
    assert.equal(botService.getMember(bot.id, 'feishu', 'ou_old')?.displayName, undefined);
    const swapped = fakeApi(async () => {
      botService.updateChannelSettings(bot.id, 'feishu', { enabled: true, appId: 'another', appSecret: 'another' });
      return { data: { users: [{ name: 'Old' }] } };
    });
    await new FeishuUserResolver(() => swapped).resolveOnMessage(bot.id, 'ou_old');
    assert.equal(botService.getMember(bot.id, 'feishu', 'ou_old')?.displayName, undefined);
  });

  it('matches reordered and partial batches, allowing only display fields and falling back for missing users', async () => {
    const requests: string[][] = [];
    const api = fakeApi(async ({ data }) => {
      requests.push(data.user_ids);
      return { data: { users: [
        { user_id: 'ou_b', name: 'Bob' }, { user_id: 'ou_unrelated', name: 'Unrelated' },
        { user_id: 'ou_c', i18n_name: { zh_cn: '陈' } },
      ] } };
    }, async ({ data }) => {
      assert.deepEqual(data.employee_ids, ['ou_a', 'ou_c', 'ou_b']);
      assert.deepEqual(data.required_fields, ['base_info.employee_id', 'base_info.name', 'base_info.avatar',
        'base_info.departments.name', 'work_info.job_title.job_title_name']);
      return { data: { employees: [
        { base_info: { employee_id: 'ou_b', avatar: { avatar_72: 'file:///bad' } } },
        { base_info: { employee_id: 'ou_a', name: { name: { default_value: 'Alice' }, another_name: 'A' },
          mobile: 'private', email: 'private', departments: [{ name: { default_value: 'Design' } }],
          avatar: { avatar_72: 'https://s1.feishucdn.com/static-resource/photo' } },
          work_info: { job_title: { job_title_name: { default_value: 'Designer' } } } },
      ] } };
    });
    const profiles = await fetchFeishuProfiles(api, ['ou_a', 'ou_c', 'ou_b']);
    assert.deepEqual(requests, [['ou_c', 'ou_b']]);
    assert.equal(profiles.size, 3);
    assert.equal(profiles.get('ou_b')?.displayName, 'Bob');
    assert.equal(profiles.get('ou_b')?.avatarUrl, undefined);
    assert.equal(profiles.get('ou_c')?.displayName, '陈');
    const alice = profiles.get('ou_a')!;
    assert.equal(alice.displayName, 'Alice');
    assert.equal(alice.jobTitle, 'Designer');
    assert.equal(alice.department, 'Design');
    assert.equal(alice.avatarUrl, 'https://s1.feishucdn.com/static-resource/photo');
    assert.doesNotMatch(JSON.stringify(alice), /private/);
  });

  it('falls back when directory access is denied and splits basic batches into groups of ten', async () => {
    const requests: number[] = [];
    const api = fakeApi(async ({ data }) => {
      requests.push(data.user_ids.length);
      return { data: { users: data.user_ids.map(user_id => ({ user_id, name: 'Name' })) } };
    }, async () => { throw Error('forbidden'); });
    const results = await fetchFeishuProfiles(api, Array.from({ length: 13 }, (_, i) => 'ou_' + i));
    assert.deepEqual(requests, [10, 3]);
    assert.equal(results.size, 13);
  });

  it('throttles denied lookups on messages while permitting immediate manual retries', async () => {
    const bot = makeBot();
    const user = botService.ensureMember(bot.id, 'feishu', 'ou_member');
    let requests = 0;
    const resolver = new FeishuUserResolver(() => fakeApi(async () => {
      requests++;
      return requests === 1 ? { code: 403 } : { data: { users: [{ name: 'Alice' }] } };
    }));
    await resolver.resolveOnMessage(bot.id, user.channelUserId);
    await resolver.resolveOnMessage(bot.id, user.channelUserId);
    assert.equal(requests, 1);
    assert.equal(store.getBotUser(user.id)?.resolutionStatus, 'pending');
    await resolver.sync(bot.id, [user], true);
    assert.equal(store.getBotUser(user.id)?.displayName, 'Alice');
  });

  it('keeps members pending for absent names, mismatched IDs, API errors and exceptions', async () => {
    const bot = makeBot();
    const user = botService.ensureMember(bot.id, 'feishu', 'ou_user');
    const replies = [{ name: 'ou_user' }, { user_id: 'ou_wrong', name: 'Other' }, {}];
    for (const reply of replies) {
      await new FeishuUserResolver(() => fakeApi(async () => ({ data: { users: [reply] } })))
        .resolveOnMessage(bot.id, user.channelUserId);
      assert.equal(store.getBotUser(user.id)?.resolutionStatus, 'pending');
    }
    const resolver = new FeishuUserResolver(() => fakeApi(async () => { throw Error('sensitive'); }));
    await assert.doesNotReject(resolver.resolveOnMessage(bot.id, 'ou_user'));
    assert.equal(store.getBotUser(user.id)?.resolutionStatus, 'pending');
  });
});
