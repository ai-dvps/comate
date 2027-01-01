import '../test-utils/test-env.js';
import { beforeEach, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { gunzipSync } from 'node:zlib';
import express from 'express';
import { defaultHttpInstance } from '@larksuiteoapi/node-sdk';
import routes from './bots.js';
import { botService } from '../services/bot-service.js';
import { feishuBotService } from '../services/feishu-bot-service.js';
import { feishuAccess } from '../services/feishu-access.js';
import { feishuUserResolver } from '../services/feishu-user-resolver.js';
import { feishuScans } from '../services/feishu-scan.js';
import { store } from '../storage/sqlite-store.js';

beforeEach(() => store.resetData());

async function setup(t: TestContext, scanner: string | null = 'ou_scanner') {
  const app = express();
  app.use(express.json(), routes);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const connect = t.mock.method(feishuBotService, 'connectBot', async () => {});
  t.mock.method(defaultHttpInstance, 'post', async (_url: string, data: string) => {
    const action = new URLSearchParams(data).get('action');
    if (action === 'begin') return {
      verification_uri_complete: 'https://open.feishu.cn/register?user_code=demo',
      device_code: 'hidden-poll', expires_in: 120, interval: 1,
    };
    assert.equal(action, 'poll');
    return { client_id: 'cli_demo', client_secret: 'private-fixture', user_info: { open_id: scanner } };
  });
  async function call(path: string, data: object, method = 'POST', status = 200) {
    const response = await fetch('http://127.0.0.1:' + address.port + path, {
      method, body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' },
    });
    const text = await response.text();
    assert.equal(response.status, status, text);
    assert.doesNotMatch(text, /hidden-poll|private-fixture/);
    return text ? JSON.parse(text) : undefined;
  }
  async function scan(body: object = {}) {
    const ticket = await call('/feishu/scan', { name: 'Comate', description: 'Assistant', ...body });
    t.after(() => feishuScans.cancel(ticket.id));
    await t.waitFor(() => assert.equal(feishuScans.status(ticket.id).state, 'ready'));
    return ticket;
  }
  return { call, scan, connect };
}

it('uses the SDK minimal template and atomically binds the scanner before connecting', async t => {
  const { call, scan, connect } = await setup(t);
  const menu = t.mock.method(feishuAccess, 'menu', async () => ({ items: [] }));
  const { id, qrUrl } = await scan({ autoMenu: true, optional: ['contacts'] });
  const query = new URL(qrUrl).searchParams;
  assert.equal(query.get('createOnly'), 'true');
  assert.equal(query.get('name'), 'Comate');
  const addons = JSON.parse(gunzipSync(Buffer.from(query.get('addons')!, 'base64url')).toString());
  assert.equal(addons.preset, false);
  assert.deepEqual(addons.scopes.tenant, [
    'im:message.p2p_msg:readonly', 'im:message:send_as_bot', 'cardkit:card:write',
    'application:bot.menu:readonly', 'application:bot.menu:write', 'contact:user.basic_profile:readonly',
  ]);
  assert.deepEqual(addons.events.items.tenant, ['im.message.receive_v1', 'application.bot.menu_v6']);
  assert.deepEqual(addons.callbacks.items, ['card.action.trigger']);
  assert.deepEqual(await call('/feishu/scan/status', { id }), { state: 'ready', appId: 'cli_demo' });
  const input = { name: 'Agent', feishuScanId: id, channelSettings: { feishu: { serverUrl: 'https://wrong.invalid' } } };
  const { bot } = await call('/', input, 'POST', 201);
  assert.equal(bot.channelSettings.feishu.appSecret, true);
  assert.equal(botService.getChannelSettings(bot.id).feishu?.serverUrl, undefined);
  assert.equal(botService.getChannelSettings(bot.id).feishu?.appSecret, 'private-fixture');
  assert.equal(botService.getMemberRole(bot.id, 'feishu', 'ou_scanner'), 'owner');
  assert.equal(connect.mock.callCount(), 1);
  assert.deepEqual(menu.mock.calls[0].arguments.slice(1), ['ou_scanner', 'publish', ['new', 'resume', 'stop', 'status', 'workspace']]);
  await call('/' + bot.id, { channelSettings: { feishu: {
    ...bot.channelSettings.feishu, appId: 'cli_changed', serverUrl: 'https://wrong.invalid',
  } } }, 'PUT', 400);
  await call('/', input, 'POST', 400);
  await call('/', { name: 'Duplicate', feishuScanId: (await scan()).id }, 'POST', 400);
  assert.equal(botService.listBots().length, 1);
});

it('adds only the selected profile scopes, without duplicating shared permissions', async t => {
  const { scan } = await setup(t);
  const { qrUrl } = await scan({ optional: ['contacts', 'profile', 'organization'] });
  const addons = JSON.parse(gunzipSync(Buffer.from(new URL(qrUrl).searchParams.get('addons')!, 'base64url')).toString());
  assert.deepEqual(addons.scopes.tenant.slice(3), [
    'contact:user.basic_profile:readonly', 'directory:employee:read', 'directory:employee.base.base:read',
    'directory:employee.base.department:read', 'directory:department.name:read',
    'directory:employee.work.job_title:read', 'directory:job_title.base:read',
  ]);
});

it('syncs only stored members of the current Feishu app and refreshes the scanner without a first message', async t => {
  const { scan, call } = await setup(t);
  const { bot } = await call('/', { name: 'Agent', feishuScanId: (await scan()).id }, 'POST', 201);
  const path = '/' + bot.id + '/feishu/members';
  const sync = t.mock.method(feishuUserResolver, 'sync', async (id, members, force) => {
    assert.equal(id, bot.id);
    assert.equal(force, true);
    assert.deepEqual(members.map((member: { channelUserId: string }) => member.channelUserId), ['ou_scanner']);
    store.updateBotUser(members[0].id, { feishuProfile: { displayName: 'Alice', syncedAt: 10 } });
    return { resolved: 1, failed: 0 };
  });
  await call(path, { appId: 'wrong' }, 'POST', 409);
  assert.equal(sync.mock.callCount(), 0);
  const response = await call(path, { appId: 'cli_demo', openId: 'ou_unknown', refresh: true });
  assert.equal(response.members[0].displayName, 'Alice');
  assert.equal(response.members[0].roleKey, 'owner');
  assert.equal(response.members[0].resolutionStatus, 'resolved');
});

it('binds only the intended bot, preserves existing owners and excludes private origins from QR updates', async t => {
  const { call, scan } = await setup(t);
  const bot = botService.createBot({ name: 'Existing' });
  const wrong = botService.createBot({ name: 'Other' });
  const ticket = await scan({ target: bot.id });
  const input = { feishuScanId: ticket.id };
  await call('/' + wrong.id, input, 'PUT', 400);
  await call('/' + bot.id, input, 'PUT');
  botService.addMember(bot.id, { channelKey: 'feishu', channelUserId: 'ou_new' });
  botService.transferChannelOwnership(bot.id, 'feishu', 'ou_new', { type: 'system' });
  const updated = await scan({ target: bot.id, appId: 'cli_demo' });
  const query = new URL(updated.qrUrl).searchParams;
  assert.equal(query.get('clientID'), 'cli_demo');
  assert.equal(query.has('createOnly'), false);
  const additions = JSON.parse(gunzipSync(Buffer.from(query.get('addons')!, 'base64url')).toString());
  assert.equal(additions.scopes.tenant.some((name: string) => name.includes('bot.menu')), false);
  await call('/' + bot.id, { feishuScanId: updated.id }, 'PUT');
  assert.equal(botService.getMemberRole(bot.id, 'feishu', 'ou_new'), 'owner');
  botService.updateChannelSettings(bot.id, 'feishu', { ...botService.getChannelSettings(bot.id).feishu, serverUrl: 'https://internal.invalid' });
  await call('/feishu/scan', { target: bot.id, appId: 'cli_demo' }, 'POST', 409);
});

it('cancels QR tickets, rejects arbitrary scopes and never trusts a submitted owner ID', async t => {
  const { call, scan } = await setup(t, null);
  await call('/feishu/scan', { optional: ['anything'] }, 'POST', 400);
  const ticket = await scan();
  await call('/feishu/scan', { id: ticket.id }, 'DELETE', 204);
  assert.equal((await call('/feishu/scan/status', { id: ticket.id })).state, 'expired');
  const { bot } = await call('/', { name: 'Assistant', feishuScanId: (await scan()).id, scanner: 'ou_fake' }, 'POST', 201);
  assert.equal(bot.channelSettings.feishu.scanned, true);
  assert.deepEqual(botService.listMembers(bot.id), []);
  await call('/' + bot.id + '/members', { channel: 'feishu', channelUserId: 'ou_confirmed', role: 'owner' }, 'POST', 201);
  assert.equal(botService.getMemberRole(bot.id, 'feishu', 'ou_confirmed'), 'owner');
});

it('syncs the remote profile without replacing an existing manual alias, and tolerates missing scope access', async t => {
  const { call } = await setup(t);
  const bot = botService.createBot({ name: 'Local', channelSettings: { feishu: {
    enabled: true, appId: 'cli_manual', appSecret: 'private-fixture', botName: 'Alias',
  } } });
  const fetchInfo = () => call('/' + bot.id + '/feishu/access', { appId: 'cli_manual' });
  let authorized = true;
  t.mock.method(defaultHttpInstance, 'create', () => ({
    interceptors: { response: { use: () => {} } },
    post: async () => ({ code: 0, tenant_access_token: 'fake', expire: 3600 }),
    request: async ({ url }: { url: string }) => {
      const path = new URL(url).pathname;
      if (path.endsWith('/info')) return { code: 0, bot: { app_name: 'Online', open_id: 'ou_bot', activate_status: 2 } };
      if (path.endsWith('/scopes')) return authorized ? { code: 0, data: {
        scopes: [{ scope_name: 'application:application:self_manage', grant_status: 1 }],
      } } : { code: 999 };
      if (path.endsWith('/applications/cli_manual')) return {
        code: 0, data: { app: { description: 'Intro', owner: { owner_id: 'ou_admin' } } },
      };
      throw new Error('Unexpected SDK path');
    },
  }));
  const info = await fetchInfo();
  assert.equal(info.description, 'Intro');
  assert.equal(info.appOwner, 'ou_admin');
  assert.equal(info.active, true);
  authorized = false;
  const limited = await fetchInfo();
  assert.equal(limited.scopes, null);
  assert.equal(limited.botName, 'Online');
  assert.equal(botService.getChannelSettings(bot.id).feishu?.botName, 'Alias');
  assert.equal(botService.getBot(bot.id)?.name, 'Local');
});

it('checks identity and grants, requires approval confirmation and restricts personal menus to current members', async t => {
  const { scan, call } = await setup(t);
  const { bot } = await call('/', { name: 'Assistant', feishuScanId: (await scan()).id }, 'POST', 201);
  const base = '/' + bot.id + '/feishu/';
  const body = { appId: 'cli_demo' };
  botService.addMember(bot.id, { channelKey: 'feishu', channelUserId: 'ou_guest' });
  const api = t.mock.method(defaultHttpInstance, 'create', () => ({
    interceptors: { response: { use: () => {} } },
    post: async () => ({ code: 0, tenant_access_token: 'fake', expire: 3600 }),
    request: async ({ url, method, data }: { url: string; method: string; data: Record<string, unknown> }) => {
      const path = new URL(url).pathname;
      if (path === '/open-apis/bot/v3/info') return { code: 0, bot: { app_name: 'Remote', open_id: 'ou_agent' } };
      if (path.endsWith('/scopes')) return { code: 0, data: { scopes: [{ scope_name: 'test', grant_status: 2 }] } };
      if (path.endsWith('/scopes/apply')) return { code: 0 };
      if (path.endsWith('/bot_menu')) {
        if (method === 'POST') assert.equal(data.user_id, 'ou_guest');
        return { code: 0, data: { bot_menu: { bot_menu_items: [{ name: 'Mine', behaviors: [{ event_key: 'resume' }] }] } } };
      }
      throw new Error('Unexpected SDK path');
    },
  }));
  const info = await call(base + 'access', body);
  assert.equal(info.openId, 'ou_agent');
  assert.equal(botService.getBot(bot.id)?.name, 'Remote');
  assert.deepEqual(info.scopes, [{ name: 'test', type: 'tenant', granted: false }]);
  await call(base + 'apply', body, 'POST', 400);
  assert.equal((await call(base + 'apply', { ...body, confirm: true })).submitted, true);
  const input = { ...body, openId: 'ou_guest', operation: 'publish' };
  await call(base + 'menu', { ...input, keys: ['workspace'] }, 'POST', 400);
  await call(base + 'menu', { ...input, keys: ['new'], openId: 'ou_other' }, 'POST', 400);
  assert.equal(api.mock.callCount(), 2);
  await call(base + 'menu', { ...input, keys: ['new', 'resume'] });
  assert.deepEqual((await call(base + 'menu', { ...input, operation: 'read' })).items, [{ name: 'Mine', key: 'resume' }]);
  await call(base + 'menu', { ...input, operation: 'reset' });
  await call(base + 'menu', { ...input, appId: 'cli_wrong' }, 'POST', 409);
});
