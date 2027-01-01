import '../test-utils/test-env.js';
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { store as workspaceStore } from '../storage/sqlite-store.js';
import { botService } from '../services/bot-service.js';
import { chatService } from '../services/chat-service.js';
import { wecomBotService } from '../services/wecom-bot-service.js';
import { wecomScans } from '../services/wecom-scan.js';
import { wecomOfficialCli } from '../services/wecom-official-cli.js';
import { wecomUserResolver } from '../services/wecom-user-resolver.js';
import { feishuBotService } from '../services/feishu-bot-service.js';
import { PluginSettingsService } from '../services/plugin-settings-service.js';
import type { CreateBotInput } from '../models/bot.js';

const validWecomBot: CreateBotInput = {
  name: 'WeCom Bot',
  activeWorkspaceId: 'ws-1',
};

function createWeComBot() {
  const bot = botService.createBot(validWecomBot);
  botService.updateChannelSettings(bot.id, 'wecom', {
    enabled: true,
    botId: 'wecom-bot-id',
    botSecret: 'wecom-bot-secret',
  });
  return bot;
}

function createMockRes(): {
  statusCode: number;
  jsonBody: unknown;
  status(code: number): typeof res;
  json(body: unknown): void;
  send(): void;
} {
  const res = {
    set() { return res; },
    statusCode: 200,
    jsonBody: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.jsonBody = body;
    },
    send() {
      // no-op
    },
  };
  return res;
}

async function importRouteHandlers() {
  const mod = await import('./bots.js');
  const router = mod.default;
  const layers = (router as unknown as {
    stack: Array<{
      route?: {
        methods: Record<string, boolean>;
        path: string;
        stack: Array<{ handle: (req: unknown, res: unknown) => Promise<void> }>;
      };
    }>;
  }).stack;
  const handlers: Record<
    string,
    Record<string, (req: unknown, res: unknown) => Promise<void>>
  > = {};
  for (const layer of layers) {
    if (!layer.route) continue;
    const path = layer.route.path;
    const methods = Object.keys(layer.route.methods);
    if (!handlers[path]) handlers[path] = {};
    for (const method of methods) {
      handlers[path][method] = layer.route.stack[0].handle;
    }
  }
  return handlers;
}

describe('bots routes', { concurrency: false }, () => {
  let originalConnectBotWecom: typeof wecomBotService.connectBot;
  let originalDisconnectBotWecom: typeof wecomBotService.disconnectBot;
  let originalUpdateConnectionForBotWecom: typeof wecomBotService.updateConnectionForBot;
  let originalGetBotStatusWecom: typeof wecomBotService.getBotStatus;
  let originalConnectBotFeishu: typeof feishuBotService.connectBot;
  let originalDisconnectBotFeishu: typeof feishuBotService.disconnectBot;
  let originalUpdateConnectionForBotFeishu: typeof feishuBotService.updateConnectionForBot;
  let originalGetBotStatusFeishu: typeof feishuBotService.getBotStatus;
  let originalScheduleRebuildsForBot: typeof chatService.scheduleRebuildsForBot;

  beforeEach(() => {
    workspaceStore.resetData();

    originalConnectBotWecom = wecomBotService.connectBot.bind(wecomBotService);
    originalDisconnectBotWecom = wecomBotService.disconnectBot.bind(wecomBotService);
    originalUpdateConnectionForBotWecom = wecomBotService.updateConnectionForBot.bind(wecomBotService);
    originalGetBotStatusWecom = wecomBotService.getBotStatus.bind(wecomBotService);

    originalConnectBotFeishu = feishuBotService.connectBot.bind(feishuBotService);
    originalDisconnectBotFeishu = feishuBotService.disconnectBot.bind(feishuBotService);
    originalUpdateConnectionForBotFeishu = feishuBotService.updateConnectionForBot.bind(feishuBotService);
    originalGetBotStatusFeishu = feishuBotService.getBotStatus.bind(feishuBotService);

    originalScheduleRebuildsForBot = chatService.scheduleRebuildsForBot.bind(chatService);

    wecomBotService.connectBot = async () => {};
    wecomBotService.disconnectBot = () => {};
    wecomBotService.updateConnectionForBot = async () => {};
    wecomBotService.getBotStatus = () => 'not_configured';

    feishuBotService.connectBot = async () => {};
    feishuBotService.disconnectBot = () => {};
    feishuBotService.updateConnectionForBot = async () => {};
    feishuBotService.getBotStatus = () => 'not_configured';

    chatService.scheduleRebuildsForBot = () => {};
  });

  afterEach(() => {
    wecomBotService.connectBot = originalConnectBotWecom;
    wecomBotService.disconnectBot = originalDisconnectBotWecom;
    wecomBotService.updateConnectionForBot = originalUpdateConnectionForBotWecom;
    wecomBotService.getBotStatus = originalGetBotStatusWecom;

    feishuBotService.connectBot = originalConnectBotFeishu;
    feishuBotService.disconnectBot = originalDisconnectBotFeishu;
    feishuBotService.updateConnectionForBot = originalUpdateConnectionForBotFeishu;
    feishuBotService.getBotStatus = originalGetBotStatusFeishu;

    chatService.scheduleRebuildsForBot = originalScheduleRebuildsForBot;
  });

  it('binds a verified scan once, redacts secrets and connects the new bot', async t => {
    const routes = await importRouteHandlers();
    let polls = 0;
    t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
      if (url.startsWith('https://work.weixin.qq.com/ai/qc/generate?source=wecom_cli_external&plat=')) {
        return Response.json({ data: { scode: 'poll-private', auth_url: 'https://work.weixin.qq.com/ai/qc/c?s=sample' } });
      }
      if (url === 'https://work.weixin.qq.com/ai/qc/query_result?scode=poll-private') {
        return Response.json({ data: polls++ === 0 ? { status: 'init' } : {
          status: 'success', bot_info: { botid: 'scanned-bot', secret: 'private-secret' },
        } });
      }
      assert.equal(url, 'https://qyapi.weixin.qq.com/cgi-bin/aibot/cli/get_cli_config');
      const request = JSON.parse(String(options.body));
      assert.equal(request.bind_source, 2);
      assert.equal(request.bot_id, 'scanned-bot');
      return Response.json({ errcode: 0, token: 'private-token' });
    });
    const started = createMockRes();
    await routes['/wecom/scan'].post({ body: {} }, started);
    const { id } = started.jsonBody as { id: string };
    assert.ok(id);
    assert.doesNotMatch(JSON.stringify(started.jsonBody), /poll-private/);
    const status = createMockRes();
    await routes['/wecom/scan/status'].post({ body: { id } }, status);
    assert.deepEqual(status.jsonBody, { state: 'waiting' });
    await routes['/wecom/scan/status'].post({ body: { id } }, status);
    assert.deepEqual(status.jsonBody, { state: 'ready', botId: 'scanned-bot' });
    assert.equal(wecomScans.consume(id, 'different-target'), null);
    const request = { body: { name: 'Scanned', wecomScanId: id, activeWorkspaceId: 'ws-1' } };
    const saved = createMockRes();
    let connected: string | undefined;
    wecomBotService.connectBot = async bot => { connected = bot.id; };
    await routes['/'].post(request, saved);
    const { bot } = saved.jsonBody as { bot: { id: string } };
    assert.equal(saved.statusCode, 201);
    assert.equal(connected, bot.id);
    assert.doesNotMatch(JSON.stringify(saved.jsonBody), /private-secret|private-token|poll-private/);
    assert.equal(botService.getChannelSettings(bot.id).wecom?.botSecret, 'private-secret');
    const replay = createMockRes();
    await routes['/'].post(request, replay);
    assert.equal(replay.statusCode, 400);
    assert.equal(botService.listBots().length, 1);

    const check = t.mock.method(wecomOfficialCli, 'authorization', async () => 'Access summary');
    const access = createMockRes();
    await routes['/:id/wecom/authorization'].post({ params: { id: bot.id } }, access);
    assert.deepEqual(access.jsonBody, { verified: true, identity: 'Access summary' });
    assert.deepEqual(check.mock.calls[0].arguments, ['scanned-bot', 'private-secret']);
  });

  it('syncs only a verified WeCom bot name and keeps the operator identity out of background responses', async t => {
    const routes = await importRouteHandlers();
    const bot = createWeComBot();
    const params = { id: bot.id };
    const original = botService.getChannelSettings(bot.id);
    const body = { syncNameFor: original.wecom!.botId, nameOnly: true };
    const check = routes['/:id/wecom/authorization'].post;
    let identity = '机器人身份：\n名字：企微客服\nID：wecom-bot-id\n授权用户身份：\n名字：私人姓名\nID：private-id';
    t.mock.method(wecomOfficialCli, 'authorization', async () => identity);
    const updates = t.mock.method(botService, 'updateBot');
    const res = createMockRes();
    await check({ params, body }, res);
    assert.deepEqual(res.jsonBody, { verified: true, botName: '企微客服' });
    assert.equal(botService.getBot(bot.id)?.name, '企微客服');
    assert.deepEqual(botService.getChannelSettings(bot.id), original);
    const manual = createMockRes();
    await check({ params, body: { ...body, nameOnly: false } }, manual);
    assert.deepEqual(manual.jsonBody, { verified: true, botName: '企微客服', identity });
    identity = identity.replace('wecom-bot-id', 'different-id').replace('企微客服', '其他机器人');
    const mismatched = createMockRes();
    await check({ params, body }, mismatched);
    assert.deepEqual(mismatched.jsonBody, { verified: true });
    assert.equal(updates.mock.callCount(), 1);
    assert.equal(botService.getBot(bot.id)?.name, '企微客服');
  });

  it('discards an identity response if the credentials changed during the CLI call', async t => {
    const routes = await importRouteHandlers();
    const bot = createWeComBot();
    const config = botService.getChannelSettings(bot.id).wecom!;
    t.mock.method(wecomOfficialCli, 'authorization', async () => {
      botService.updateChannelSettings(bot.id, 'wecom', { ...config, botSecret: 'new-secret' });
      return '机器人身份：\n名字：Old bot\nID：wecom-bot-id';
    });
    const res = createMockRes();
    await routes['/:id/wecom/authorization'].post({ params: { id: bot.id }, body: { syncNameFor: config.botId } }, res);
    assert.equal(res.statusCode, 409);
    assert.doesNotMatch(JSON.stringify(res.jsonBody), /Old bot/);
    assert.equal(botService.getBot(bot.id)?.name, bot.name);
  });

  it('only runs enabled fixed read checks, without returning business data or error details', async t => {
    const routes = await importRouteHandlers();
    const bot = createWeComBot();
    const config = botService.getChannelSettings(bot.id).wecom!;
    botService.updateChannelSettings(bot.id, 'wecom', { ...config, disabledServices: ['chat'] });
    const invoke = t.mock.method(wecomOfficialCli, 'invoke', async (ctx, method, params) => {
      ctx.checkCurrent();
      if (method === 'mail.search') throw new Error('private error details');
      if (method === 'todo.list') {
        botService.updateChannelSettings(bot.id, 'wecom', { ...config, disabledServices: ['todo'] });
      }
      return { privateBusinessData: true, params };
    });
    async function check(service: string) {
      const res = createMockRes();
      await routes['/:id/wecom/authorization'].post({
        params: { id: bot.id }, body: { service, method: 'mail.send', keywords: ['malicious-input'] },
      }, res);
      return res;
    }
    for (const service of ['chat', 'mail.send', 'constructor', 'smartsheet']) {
      assert.equal((await check(service)).statusCode, 400);
    }
    assert.equal(invoke.mock.callCount(), 0);
    const result = await check('contact');
    assert.deepEqual(result.jsonBody, { verified: true, service: 'contact' });
    const [ctx, method, params] = invoke.mock.calls[0].arguments;
    assert.equal(method, 'contact.users.search');
    assert.equal(ctx.botId, config.botId);
    assert.doesNotMatch(JSON.stringify(params), /malicious-input/);
    const failed = await check('mail');
    assert.equal(failed.statusCode, 502);
    assert.doesNotMatch(JSON.stringify(failed.jsonBody), /private/);
    assert.equal((await check('todo')).statusCode, 502);
  });

  it('retries verification without reusing the QR code or releasing unverified credentials', async t => {
    let queries = 0;
    t.mock.method(globalThis, 'fetch', async (url: string) => {
      if (url.includes('generate?')) {
        return Response.json({ data: { scode: 'sc', auth_url: 'https://work.weixin.qq.com/ai/qc/c?s=example' } });
      }
      queries++;
      return Response.json({ data: { status: 'success', bot_info: { botid: 'test-bot', secret: 'test-secret' } } });
    });
    let attempts = 0;
    t.mock.method(wecomOfficialCli, 'verifyScan', async () => {
      if (attempts++ === 0) throw new Error('offline');
    });
    const { id } = await wecomScans.create(null);
    await assert.rejects(wecomScans.poll(id), /offline/);
    assert.equal(wecomScans.consume(id, null), null);
    assert.deepEqual(await wecomScans.poll(id), { state: 'ready', botId: 'test-bot' });
    assert.equal(queries, 1);
    assert.equal(attempts, 2);
    assert.equal(wecomScans.consume(id, null)?.botId, 'test-bot');
  });

  it('rejects a cancelled scan even if an in-flight WeCom request succeeds', async t => {
    const result = Promise.withResolvers<Response>();
    t.mock.method(globalThis, 'fetch', async (url: string) => url.includes('generate?')
      ? Response.json({ data: { scode: 'sc', auth_url: 'https://work.weixin.qq.com/ai/qc/c?s=example' } })
      : result.promise);
    const verify = t.mock.method(wecomOfficialCli, 'verifyScan', async () => {});
    const { id } = await wecomScans.create(null);
    const polling = wecomScans.poll(id);
    wecomScans.cancel(id);
    result.resolve(Response.json({ data: { status: 'success', bot_info: { botid: 'unused', secret: 'secret' } } }));
    assert.deepEqual(await polling, { state: 'expired' });
    assert.equal(verify.mock.callCount(), 0);
    assert.equal(wecomScans.consume(id, null), null);
  });

  it('rejects QR redirects and never accepts a duplicate remote identity', async t => {
    t.mock.method(globalThis, 'fetch', async () =>
      Response.json({ data: { scode: 'poll', auth_url: 'https://example.org/ai/qc/c?s=sample' } }));
    await assert.rejects(wecomScans.create(null), /Invalid WeCom scan URL/);
    const original = createWeComBot();
    const routes = await importRouteHandlers();
    t.mock.method(wecomScans, 'consume', () => ({ botId: 'wecom-bot-id', botSecret: 'new-secret' }));
    const result = createMockRes();
    await routes['/'].post({ body: { name: 'Duplicate', wecomScanId: 'example' } }, result);
    assert.equal(result.statusCode, 400);
    assert.equal(botService.listBots().length, 1);
    assert.equal(botService.getChannelSettings(original.id).wecom?.botSecret, 'wecom-bot-secret');
  });

  it('adds a scanned channel to an existing bot and retains restrictions when older clients edit credentials', async t => {
    const routes = await importRouteHandlers();
    const bot = botService.createBot({ name: 'Existing' });
    t.mock.method(wecomScans, 'consume', () => ({ botId: 'scanned', botSecret: 'secret' }));
    const connect = t.mock.method(wecomBotService, 'connectChannel', async () => {});
    const params = { id: bot.id };
    const result = createMockRes();
    await routes['/:id'].put({ params, body: {
      wecomScanId: 'ticket', channelSettings: { wecom: { disabledServices: ['contact'] } },
    } }, result);
    assert.equal(result.statusCode, 200);
    assert.equal(connect.mock.callCount(), 1);
    assert.equal(botService.getChannelSettings(bot.id).wecom?.botId, 'scanned');
    await routes['/:id'].put({ params, body: {
      channelSettings: { wecom: { botId: 'scanned', botSecret: true, enabled: true } },
    } }, result);
    assert.deepEqual(botService.getChannelSettings(bot.id).wecom?.disabledServices, ['contact']);
    assert.equal(botService.getChannelSettings(bot.id).wecom?.botSecret, 'secret');
  });

  it('GET / returns a list of bots with redacted credentials', async () => {
    createWeComBot();
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/'].get({}, res);
    assert.strictEqual(res.statusCode, 200);
    const body = res.jsonBody as { bots: Array<{ channelSettings: { wecom?: { botSecret?: unknown } } }> };
    assert.strictEqual(body.bots.length, 1);
    assert.strictEqual(body.bots[0].channelSettings.wecom?.botSecret, true);
  });

  it('POST / creates a bot and connects enabled providers', async () => {
    let connectedBotId: string | null = null;
    wecomBotService.connectBot = async (bot) => {
      connectedBotId = bot.id;
    };

    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/'].post({ body: { ...validWecomBot, channelSettings: { wecom: { enabled: true, botId: 'wecom-bot-id', botSecret: 'wecom-bot-secret' } } } }, res);

    assert.strictEqual(res.statusCode, 201);
    const body = res.jsonBody as { bot: { id: string } };
    assert.strictEqual(body.bot.id, connectedBotId);
  });

  it('POST / preserves workspace plugin settings when creating a WeCom-enabled bot', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'comate-bots-plugin-test-'));
    const originalHome = process.env.HOME;
    const originalTauriResourceDir = process.env.TAURI_RESOURCE_DIR;

    process.env.HOME = join(tempDir, 'user');
    process.env.TAURI_RESOURCE_DIR = tempDir;

    const marketplacePath = join(tempDir, 'claude-code-plugin');
    const workspacePath = join(tempDir, 'workspace');

    try {
      mkdirSync(join(tempDir, 'user', '.claude'), { recursive: true });
      mkdirSync(join(marketplacePath, 'plugins', 'wecom', '.claude-plugin'), { recursive: true });
      writeFileSync(
        join(marketplacePath, 'plugins', 'wecom', '.claude-plugin', 'plugin.json'),
        JSON.stringify({ name: 'wecom', version: '0.1.0' }),
      );
      mkdirSync(join(workspacePath, '.claude'), { recursive: true });

      const workspace = await workspaceStore.create({ name: 'WeCom Workspace', folderPath: workspacePath });

      const handlers = await importRouteHandlers();
      const res = createMockRes();
      await handlers['/'].post(
        {
          body: {
            name: 'Auto Plugin Bot',
            activeWorkspaceId: workspace.id,
            channelSettings: {
              wecom: { enabled: true, botId: 'wecom-bot-id', botSecret: 'wecom-bot-secret' },
            },
          },
        },
        res,
      );

      assert.strictEqual(res.statusCode, 201);

      const settingsService = new PluginSettingsService();
      const plugin = settingsService.getInstalledPlugin('project', 'wecom', workspacePath);
      assert.strictEqual(plugin, null);
    } finally {
      if (originalHome !== undefined) {
        process.env.HOME = originalHome;
      } else {
        delete process.env.HOME;
      }
      if (originalTauriResourceDir !== undefined) {
        process.env.TAURI_RESOURCE_DIR = originalTauriResourceDir;
      } else {
        delete process.env.TAURI_RESOURCE_DIR;
      }
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('POST / returns field-level errors for invalid WeCom credentials', async () => {
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/'].post(
      {
        body: {
          name: 'Bad Bot',
          channelSettings: { wecom: { enabled: true } },
        },
      },
      res,
    );
    assert.strictEqual(res.statusCode, 400);
    const body = res.jsonBody as { error: string };
    assert.match(body.error, /botId is required/i);
  });

  it('POST / returns 400 when name is missing', async () => {
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/'].post({ body: { channelSettings: {} } }, res);
    assert.strictEqual(res.statusCode, 400);
    const body = res.jsonBody as { error: string };
    assert.match(body.error, /name is required/i);
  });

  it('GET /:id returns bot and members', async () => {
    const bot = createWeComBot();
    botService.addMember(bot.id, { channelKey: 'wecom', channelUserId: 'u-1', roleKey: 'owner' });
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id'].get({ params: { id: bot.id } }, res);
    assert.strictEqual(res.statusCode, 200);
    const body = res.jsonBody as { members: unknown[] };
    assert.strictEqual(body.members.length, 1);
  });

  it('PUT /:id updates channel settings and reconnects enabled providers', async () => {
    const bot = createWeComBot();
    let reconnectedBotId: string | null = null;
    wecomBotService.connectBot = async (b) => {
      reconnectedBotId = b.id;
    };

    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id'].put(
      {
        params: { id: bot.id },
        body: {
          channelSettings: {
            wecom: {
              enabled: true,
              botId: 'new-id',
              botSecret: 'new-secret',
            },
          },
        },
      },
      res,
    );
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(reconnectedBotId, bot.id);
    const body = res.jsonBody as { bot: { channelSettings: { wecom?: { botSecret?: unknown } } } };
    assert.strictEqual(body.bot.channelSettings.wecom?.botSecret, true);
  });

  it('POST / normalizes and returns a non-secret Feishu server URL', async () => {
    const handlers = await importRouteHandlers();
    const res = createMockRes();

    await handlers['/'].post(
      {
        body: {
          name: 'Private Feishu Bot',
          channelSettings: {
            feishu: {
              enabled: true,
              appId: 'feishu-app',
              appSecret: 'feishu-secret',
              serverUrl: ' https://Feishu.Internal.Example:8443/ ',
            },
          },
        },
      },
      res,
    );

    assert.strictEqual(res.statusCode, 201);
    const body = res.jsonBody as {
      bot: { channelSettings: { feishu?: { appSecret?: unknown; serverUrl?: string } } };
    };
    assert.strictEqual(body.bot.channelSettings.feishu?.appSecret, true);
    assert.strictEqual(body.bot.channelSettings.feishu?.serverUrl, 'https://feishu.internal.example:8443');
  });

  it('PUT /:id reconnects Feishu when the server URL changes or is cleared', async () => {
    const bot = botService.createBot({ name: 'Private Feishu Bot', activeWorkspaceId: 'ws-1' });
    botService.updateChannelSettings(bot.id, 'feishu', {
      enabled: true,
      appId: 'feishu-app',
      appSecret: 'feishu-secret',
      serverUrl: 'https://old.feishu.internal',
    });
    let disconnectCount = 0;
    let connectCount = 0;
    feishuBotService.getBotStatus = () => 'connected';
    feishuBotService.disconnectBot = () => { disconnectCount += 1; };
    feishuBotService.connectBot = async () => { connectCount += 1; };

    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id'].put(
      {
        params: { id: bot.id },
        body: {
          channelSettings: {
            feishu: {
              enabled: true,
              appId: 'feishu-app',
              appSecret: 'feishu-secret',
              serverUrl: 'https://new.feishu.internal',
            },
          },
        },
      },
      res,
    );

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(disconnectCount, 1);
    assert.strictEqual(connectCount, 1);

    const clearRes = createMockRes();
    await handlers['/:id'].put(
      {
        params: { id: bot.id },
        body: {
          channelSettings: {
            feishu: {
              enabled: true,
              appId: 'feishu-app',
              appSecret: 'feishu-secret',
              serverUrl: '   ',
            },
          },
        },
      },
      clearRes,
    );

    assert.strictEqual(clearRes.statusCode, 200);
    assert.strictEqual(disconnectCount, 2);
    assert.strictEqual(connectCount, 2);
    const clearBody = clearRes.jsonBody as {
      bot: { channelSettings: { feishu?: { serverUrl?: string } } };
    };
    assert.strictEqual(clearBody.bot.channelSettings.feishu?.serverUrl, undefined);
  });

  it('POST / creates a bot with a persona and returns it', async () => {
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/'].post(
      {
        body: {
          name: "WeCom Bot", activeWorkspaceId: "ws-1",
          persona: { prompt: 'Hello, I am a bot', mode: 'append' as const },
        },
      },
      res,
    );
    assert.strictEqual(res.statusCode, 201);
    const body = res.jsonBody as { bot: { persona: { prompt: string; mode: string } } };
    assert.deepStrictEqual(body.bot.persona, { prompt: 'Hello, I am a bot', mode: 'append' });
  });

  it('PUT /:id updates the bot persona and returns it', async () => {
    const bot = createWeComBot();
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id'].put(
      {
        params: { id: bot.id },
        body: { persona: { prompt: 'Updated persona', mode: 'replace' as const } },
      },
      res,
    );
    assert.strictEqual(res.statusCode, 200);
    const body = res.jsonBody as { bot: { persona: { prompt: string; mode: string } } };
    assert.deepStrictEqual(body.bot.persona, { prompt: 'Updated persona', mode: 'replace' });
  });

  it('GET /:id returns the bot persona', async () => {
    const bot = botService.createBot({
      name: "WeCom Bot", activeWorkspaceId: "ws-1",
      persona: { prompt: 'Intro persona', mode: 'append' as const },
    });
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id'].get({ params: { id: bot.id } }, res);
    assert.strictEqual(res.statusCode, 200);
    const body = res.jsonBody as { bot: { persona: { prompt: string; mode: string } } };
    assert.deepStrictEqual(body.bot.persona, { prompt: 'Intro persona', mode: 'append' });
  });

  it('GET / returns bots with persona unredacted', async () => {
    botService.createBot({
      name: "WeCom Bot", activeWorkspaceId: "ws-1",
      persona: { prompt: 'Listed persona', mode: 'replace' as const },
    });
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/'].get({}, res);
    assert.strictEqual(res.statusCode, 200);
    const body = res.jsonBody as { bots: Array<{ persona: { prompt: string; mode: string } }> };
    assert.strictEqual(body.bots.length, 1);
    assert.deepStrictEqual(body.bots[0].persona, { prompt: 'Listed persona', mode: 'replace' });
  });

  it('DELETE /:id disconnects providers and removes the bot', async () => {
    const bot = createWeComBot();
    let disconnectedWecomBotId: string | null = null;
    wecomBotService.disconnectBot = (id) => {
      disconnectedWecomBotId = id;
    };

    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id'].delete({ params: { id: bot.id } }, res);
    assert.strictEqual(res.statusCode, 204);
    assert.strictEqual(disconnectedWecomBotId, bot.id);
    assert.strictEqual(botService.getBot(bot.id), null);
  });

  it('POST /:id/active-workspace returns 400 for already-bound workspace', async () => {
    const workspace = await workspaceStore.create({ name: 'WS A', folderPath: '/tmp/a' });
    const botA = botService.createBot({
      name: 'A',
      activeWorkspaceId: workspace.id,
    });
    botService.updateChannelSettings(botA.id, 'wecom', { enabled: true, botId: 'a', botSecret: 's' });
    const botB = botService.createBot({
      name: 'B',
      activeWorkspaceId: 'ws-other',
    });
    botService.updateChannelSettings(botB.id, 'wecom', { enabled: true, botId: 'b', botSecret: 's' });
    botService.addMember(botB.id, { channelKey: 'wecom', channelUserId: 'owner', roleKey: 'owner' });

    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/active-workspace'].post(
      { params: { id: botB.id }, body: { workspaceId: workspace.id } },
      res,
    );
    assert.strictEqual(res.statusCode, 400);
    const body = res.jsonBody as { error: string };
    assert.match(body.error, /已被其他 bot 激活绑定/);

    // botA binding should remain untouched
    assert.strictEqual(botService.getBot(botA.id)?.activeWorkspaceId, workspace.id);
  });

  it('POST /:id/active-workspace switches workspace and updates routing', async () => {
    const ws1 = await workspaceStore.create({ name: 'WS 1', folderPath: '/tmp/1' });
    const ws2 = await workspaceStore.create({ name: 'WS 2', folderPath: '/tmp/2' });
    const bot = botService.createBot({
      name: 'Mover',
      activeWorkspaceId: ws1.id,
    });
    botService.updateChannelSettings(bot.id, 'wecom', { enabled: true, botId: 'm', botSecret: 's' });

    let routedBotId: string | null = null;
    let routedWorkspaceId: string | null = null;
    wecomBotService.getBotStatus = () => 'connected';
    wecomBotService.updateConnectionForBot = async (botId, workspaceId) => {
      routedBotId = botId;
      routedWorkspaceId = workspaceId;
    };

    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/active-workspace'].post(
      { params: { id: bot.id }, body: { workspaceId: ws2.id } },
      res,
    );
    assert.strictEqual(res.statusCode, 200);
    const body = res.jsonBody as { bot: { activeWorkspaceId: string } };
    assert.strictEqual(body.bot.activeWorkspaceId, ws2.id);
    assert.strictEqual(routedBotId, bot.id);
    assert.strictEqual(routedWorkspaceId, ws2.id);
  });

  it('POST /:id/members adds a member', async () => {
    const bot = createWeComBot();
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/members'].post(
      {
        params: { id: bot.id },
        body: { channel: 'wecom', channelUserId: 'admin-1', role: 'admin' },
      },
      res,
    );
    assert.strictEqual(res.statusCode, 201);
    const body = res.jsonBody as { member: { roleKey: string } };
    assert.strictEqual(body.member.roleKey, 'admin');
  });

  it('POST /:id/members validates channel', async () => {
    const bot = createWeComBot();
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/members'].post(
      {
        params: { id: bot.id },
        body: { channel: 'slack', channelUserId: 'u-1', role: 'normal' },
      },
      res,
    );
    assert.strictEqual(res.statusCode, 400);
  });

  it('PUT /:id/members/:channelUserId/role updates a role', async () => {
    const bot = createWeComBot();
    botService.addMember(bot.id, { channelKey: 'wecom', channelUserId: 'u-1', roleKey: 'normal' });
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/members/:channelUserId/role'].put(
      {
        params: { id: bot.id, channelUserId: 'u-1' },
        query: { channel: 'wecom' },
        body: { role: 'admin' },
      },
      res,
    );
    assert.strictEqual(res.statusCode, 204);
    assert.strictEqual(botService.getMemberRole(bot.id, 'wecom', 'u-1'), 'admin');
  });

  it('DELETE /:id/members/:channelUserId removes a member', async () => {
    const bot = createWeComBot();
    botService.addMember(bot.id, { channelKey: 'wecom', channelUserId: 'u-1', roleKey: 'normal' });
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/members/:channelUserId'].delete(
      {
        params: { id: bot.id, channelUserId: 'u-1' },
        query: { channel: 'wecom' },
      },
      res,
    );
    assert.strictEqual(res.statusCode, 204);
    assert.strictEqual(botService.getMemberRole(bot.id, 'wecom', 'u-1'), null);
  });

  it('POST /:id/members/:channelUserId/transfer-ownership transfers ownership', async () => {
    const bot = createWeComBot();
    botService.addMember(bot.id, { channelKey: 'wecom', channelUserId: 'a', roleKey: 'owner' });
    botService.addMember(bot.id, { channelKey: 'wecom', channelUserId: 'b', roleKey: 'normal' });
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/members/:channelUserId/transfer-ownership'].post(
      {
        params: { id: bot.id, channelUserId: 'b' },
        query: { channel: 'wecom' },
      },
      res,
    );
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(botService.getMemberRole(bot.id, 'wecom', 'b'), 'owner');
    assert.strictEqual(botService.getMemberRole(bot.id, 'wecom', 'a'), 'admin');
    const body = res.jsonBody as { members: unknown[] };
    assert.ok(Array.isArray(body.members));
  });

  it('POST /:id/members/:channelUserId/transfer-ownership validates channel', async () => {
    const bot = createWeComBot();
    botService.addMember(bot.id, { channelKey: 'wecom', channelUserId: 'a', roleKey: 'owner' });
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/members/:channelUserId/transfer-ownership'].post(
      {
        params: { id: bot.id, channelUserId: 'a' },
        query: { channel: 'slack' },
      },
      res,
    );
    assert.strictEqual(res.statusCode, 400);
  });

  it('POST /:id/members/:channelUserId/transfer-ownership 404s for an unknown target', async () => {
    const bot = createWeComBot();
    botService.addMember(bot.id, { channelKey: 'wecom', channelUserId: 'a', roleKey: 'owner' });
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/members/:channelUserId/transfer-ownership'].post(
      {
        params: { id: bot.id, channelUserId: 'absent' },
        query: { channel: 'wecom' },
      },
      res,
    );
    assert.strictEqual(res.statusCode, 404);
    // Prior owner unchanged.
    assert.strictEqual(botService.getMemberRole(bot.id, 'wecom', 'a'), 'owner');
  });

  it('POST /:id/members/resolve-pending resolves WeCom pending members', async () => {
    const bot = createWeComBot();
    botService.addMember(bot.id, { channelKey: 'wecom', channelUserId: 'enc-2', roleKey: 'normal' });

    const originalResolveImmediate = wecomUserResolver.resolveImmediate.bind(wecomUserResolver);
    wecomUserResolver.resolveImmediate = async (_workspaceId: string, encryptedUserId: string) => {
      if (encryptedUserId === 'enc-2') {
        botService.setMemberPlaintext(bot.id, 'wecom', encryptedUserId, 'plain-2');
        return 'plain-2';
      }
      throw new Error('unexpected');
    };

    try {
      const handlers = await importRouteHandlers();
      const res = createMockRes();
      await handlers['/:id/members/resolve-pending'].post({ params: { id: bot.id } }, res);
      assert.strictEqual(res.statusCode, 200);
      const body = res.jsonBody as { resolved: number; failed: number };
      assert.strictEqual(body.resolved, 1);
      assert.strictEqual(body.failed, 0);
    } finally {
      wecomUserResolver.resolveImmediate = originalResolveImmediate;
    }
  });

  it('POST /:id/members/resolve-pending counts Feishu as failed when no client', async () => {
    const bot = botService.createBot({
      name: "WeCom Bot", activeWorkspaceId: "ws-1",
      activeWorkspaceId: 'ws-f',
      channelSettings: { feishu: { enabled: true, appId: 'a', appSecret: 's' } },
    });
    botService.addMember(bot.id, { channelKey: 'feishu', channelUserId: 'open-1', roleKey: 'normal' });

    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/members/resolve-pending'].post({ params: { id: bot.id } }, res);
    assert.strictEqual(res.statusCode, 200);
    const body = res.jsonBody as { resolved: number; failed: number };
    assert.strictEqual(body.resolved, 0);
    assert.strictEqual(body.failed, 1);
  });

  it('PUT /:id/members/:channelUserId/plaintext stores a manual WeCom mapping', async () => {
    const bot = createWeComBot();
    botService.addMember(bot.id, { channelKey: 'wecom', channelUserId: 'enc-1', roleKey: 'normal' });

    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/members/:channelUserId/plaintext'].put(
      {
        params: { id: bot.id, channelUserId: 'enc-1' },
        query: { channel: 'wecom' },
        body: { plaintextUserId: 'manual-1' },
      },
      res,
    );

    assert.strictEqual(res.statusCode, 200);
    const body = res.jsonBody as { member: { plaintextUserId: string; resolutionStatus: string } };
    assert.strictEqual(body.member.plaintextUserId, 'manual-1');
    assert.strictEqual(body.member.resolutionStatus, 'resolved');
  });

  it('PUT /:id/members/:channelUserId/plaintext rejects duplicate plaintext in workspace', async () => {
    const bot = createWeComBot();
    botService.ensureMember(bot.id, 'wecom', 'enc-1');
    botService.setMemberPlaintext(bot.id, 'wecom', 'enc-1', 'existing');
    botService.addMember(bot.id, { channelKey: 'wecom', channelUserId: 'enc-2', roleKey: 'normal' });

    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/members/:channelUserId/plaintext'].put(
      {
        params: { id: bot.id, channelUserId: 'enc-2' },
        query: { channel: 'wecom' },
        body: { plaintextUserId: 'existing' },
      },
      res,
    );

    assert.strictEqual(res.statusCode, 409);
  });

  it('PUT /:id/members/:channelUserId/plaintext rejects empty plaintext IDs', async () => {
    const bot = createWeComBot();
    botService.addMember(bot.id, { channelKey: 'wecom', channelUserId: 'enc-1', roleKey: 'normal' });

    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/members/:channelUserId/plaintext'].put(
      {
        params: { id: bot.id, channelUserId: 'enc-1' },
        query: { channel: 'wecom' },
        body: { plaintextUserId: '   ' },
      },
      res,
    );

    assert.strictEqual(res.statusCode, 400);
  });

  it('PUT /:id/members/:channelUserId/plaintext returns 404 for unknown members', async () => {
    const bot = createWeComBot();

    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/members/:channelUserId/plaintext'].put(
      {
        params: { id: bot.id, channelUserId: 'no-such' },
        query: { channel: 'wecom' },
        body: { plaintextUserId: 'manual-1' },
      },
      res,
    );

    assert.strictEqual(res.statusCode, 404);
  });

  it('PUT /:id with persona change triggers runtime invalidation', async () => {
    const bot = createWeComBot();
    let invalidatedBotId: string | null = null;
    chatService.scheduleRebuildsForBot = (botId) => {
      invalidatedBotId = botId;
    };

    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id'].put(
      {
        params: { id: bot.id },
        body: { persona: { prompt: 'Updated', mode: 'replace' } },
      },
      res,
    );

    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(invalidatedBotId, bot.id);
  });

  it('PUT /:id with rolePersonas change triggers runtime invalidation', async () => {
    const bot = createWeComBot();
    let invalidatedBotId: string | null = null;
    chatService.scheduleRebuildsForBot = (botId) => {
      invalidatedBotId = botId;
    };

    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id'].put(
      {
        params: { id: bot.id },
        body: { rolePersonas: { owner: { prompt: 'Owner', mode: 'append' } } },
      },
      res,
    );

    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(invalidatedBotId, bot.id);
  });

  it('PUT /:id persists rolePersonas and returns them', async () => {
    const bot = createWeComBot();
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    const rolePersonas = {
      owner: { prompt: 'Owner persona', mode: 'append' as const },
      admin: { prompt: 'Admin persona', mode: 'replace' as const },
      normal: { prompt: 'Normal persona', mode: 'append' as const },
    };
    await handlers['/:id'].put({ params: { id: bot.id }, body: { rolePersonas } }, res);
    assert.strictEqual(res.statusCode, 200);
    const body = res.jsonBody as { bot: { rolePersonas: unknown } };
    assert.deepStrictEqual(body.bot.rolePersonas, rolePersonas);
    assert.deepStrictEqual(botService.getRolePersona(bot.id, 'owner'), rolePersonas.owner);
    assert.deepStrictEqual(botService.getRolePersona(bot.id, 'admin'), rolePersonas.admin);
    assert.deepStrictEqual(botService.getRolePersona(bot.id, 'normal'), rolePersonas.normal);
  });

  it('GET /:id returns rolePersonas', async () => {
    const bot = createWeComBot();
    botService.updateRolePersonas(bot.id, {
      owner: { prompt: 'Owner persona', mode: 'append' as const },
    });

    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id'].get({ params: { id: bot.id } }, res);
    assert.strictEqual(res.statusCode, 200);
    const body = res.jsonBody as { bot: { rolePersonas: unknown } };
    assert.deepStrictEqual(body.bot.rolePersonas, {
      owner: { prompt: 'Owner persona', mode: 'append' },
    });
  });

  it('GET / returns bots with rolePersonas unredacted', async () => {
    const bot = createWeComBot();
    botService.updateRolePersonas(bot.id, {
      normal: { prompt: 'Normal persona', mode: 'replace' as const },
    });

    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/'].get({}, res);
    assert.strictEqual(res.statusCode, 200);
    const body = res.jsonBody as { bots: Array<{ rolePersonas: unknown }> };
    assert.strictEqual(body.bots.length, 1);
    assert.deepStrictEqual(body.bots[0].rolePersonas, {
      normal: { prompt: 'Normal persona', mode: 'replace' },
    });
  });

  it('PUT /:id persists rolePolicy and returns it', async () => {
    const bot = createWeComBot();
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    const rolePolicy = {
      normalToolPolicy: { posture: 'deny-all' as const, categoryDefaults: { fileRead: 'deny' as const } },
      skillAllowlist: ['skill-a'],
      bashWhitelist: ['ls'],
    };
    await handlers['/:id'].put({ params: { id: bot.id }, body: { rolePolicy } }, res);
    assert.strictEqual(res.statusCode, 200);
    const body = res.jsonBody as { bot: { rolePolicy: unknown } };
    // The read path sanitizes (U2): an invalid posture collapses to 'custom',
    // missing categories backfill fail-closed from SAFE_PRESET, and the new
    // fields backfill to safe defaults.
    const sanitized = {
      normalToolPolicy: {
        posture: 'custom',
        categoryDefaults: {
          fileRead: 'deny',
          fileWrite: 'deny',
          shell: 'deny',
          network: 'deny',
          subagents: 'deny',
          reply: 'allow',
          browser: 'deny',
        },
        overrides: undefined,
      },
      skillAllowlist: ['skill-a'],
      bashWhitelist: ['ls'],
      disabledSkills: [],
      passlistRules: [],
      networkAllowlist: [],
    };
    assert.deepStrictEqual(body.bot.rolePolicy, sanitized);
    assert.deepStrictEqual(botService.getRolePolicy(bot.id), sanitized);
  });

  it('GET / returns bots with rolePolicy unredacted', async () => {
    const bot = createWeComBot();
    botService.updateRolePolicy(bot.id, {
      normalToolPolicy: { posture: 'allow-all' as const, categoryDefaults: { fileRead: 'allow' as const } },
      skillAllowlist: ['skill-b'],
      bashWhitelist: [],
    });
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/'].get({}, res);
    assert.strictEqual(res.statusCode, 200);
    const body = res.jsonBody as { bots: Array<{ rolePolicy: { normalToolPolicy: unknown; skillAllowlist: string[] } }> };
    assert.strictEqual(body.bots.length, 1);
    // Sanitized on read (U2): categories missing from the stored blob
    // backfill fail-closed from SAFE_PRESET.
    assert.deepStrictEqual(body.bots[0].rolePolicy.normalToolPolicy, {
      posture: 'allow-all',
      categoryDefaults: {
        fileRead: 'allow',
        fileWrite: 'deny',
        shell: 'deny',
        network: 'deny',
        subagents: 'deny',
        reply: 'allow',
        browser: 'deny',
      },
      overrides: undefined,
    });
    assert.deepStrictEqual(body.bots[0].rolePolicy.skillAllowlist, ['skill-b']);
  });

  it('PUT /:id with rolePolicy change triggers runtime invalidation', async () => {
    const bot = createWeComBot();
    let invalidatedBotId: string | null = null;
    chatService.scheduleRebuildsForBot = (botId) => {
      invalidatedBotId = botId;
    };

    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id'].put(
      {
        params: { id: bot.id },
        body: {
          rolePolicy: {
            normalToolPolicy: {
              posture: 'deny-all',
              categoryDefaults: {},
            },
            skillAllowlist: [],
            bashWhitelist: [],
          },
        },
      },
      res,
    );

    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(invalidatedBotId, bot.id);
  });

  it('PUT /:id with name change does not trigger runtime invalidation', async () => {
    const bot = createWeComBot();
    let invalidatedBotId: string | null = 'not-called';
    chatService.scheduleRebuildsForBot = (botId) => {
      invalidatedBotId = botId;
    };

    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id'].put(
      {
        params: { id: bot.id },
        body: { name: 'Renamed' },
      },
      res,
    );

    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(invalidatedBotId, 'not-called');
  });

  it('POST /:id/members triggers runtime invalidation', async () => {
    const bot = createWeComBot();
    let invalidatedBotId: string | null = null;
    chatService.scheduleRebuildsForBot = (botId) => {
      invalidatedBotId = botId;
    };

    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/members'].post(
      {
        params: { id: bot.id },
        body: { channel: 'wecom', channelUserId: 'admin-1', role: 'admin' },
      },
      res,
    );

    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(invalidatedBotId, bot.id);
  });

  it('PUT /:id/members/:channelUserId/role triggers runtime invalidation', async () => {
    const bot = createWeComBot();
    botService.addMember(bot.id, { channelKey: 'wecom', channelUserId: 'u-1', roleKey: 'normal' });
    let invalidatedBotId: string | null = null;
    chatService.scheduleRebuildsForBot = (botId) => {
      invalidatedBotId = botId;
    };

    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/members/:channelUserId/role'].put(
      {
        params: { id: bot.id, channelUserId: 'u-1' },
        query: { channel: 'wecom' },
        body: { role: 'admin' },
      },
      res,
    );

    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(invalidatedBotId, bot.id);
  });

  it('DELETE /:id/members/:channelUserId triggers runtime invalidation', async () => {
    const bot = createWeComBot();
    botService.addMember(bot.id, { channelKey: 'wecom', channelUserId: 'u-1', roleKey: 'normal' });
    let invalidatedBotId: string | null = null;
    chatService.scheduleRebuildsForBot = (botId) => {
      invalidatedBotId = botId;
    };

    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/members/:channelUserId'].delete(
      {
        params: { id: bot.id, channelUserId: 'u-1' },
        query: { channel: 'wecom' },
      },
      res,
    );

    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(invalidatedBotId, bot.id);
  });

  it('GET /:id/status returns channel statuses', async () => {
    const bot = createWeComBot();
    wecomBotService.getBotStatus = () => 'connected';
    feishuBotService.getBotStatus = () => 'not_configured';

    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/status'].get({ params: { id: bot.id } }, res);
    assert.strictEqual(res.statusCode, 200);
    const body = res.jsonBody as { wecom: string; feishu: string; errors?: Record<string, string> };
    assert.strictEqual(body.wecom, 'connected');
    assert.strictEqual(body.feishu, 'not_configured');
    assert.strictEqual(body.errors, undefined);
  });

  it('GET /:id/status includes sanitized error for channels in error state', async () => {
    const bot = createWeComBot();
    wecomBotService.getBotStatus = () => 'error';
    wecomBotService.getChannelError = () => 'connect to https://webhook.secret.com?token=abc123def456 failed\n    at Connection.connect';
    feishuBotService.getBotStatus = () => 'not_configured';

    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/status'].get({ params: { id: bot.id } }, res);
    assert.strictEqual(res.statusCode, 200);
    const body = res.jsonBody as { wecom: string; feishu: string; errors?: Record<string, string> };
    assert.strictEqual(body.wecom, 'error');
    assert.strictEqual(body.feishu, 'not_configured');
    assert.ok(body.errors);
    assert.ok(body.errors.wecom);
    assert.ok(!body.errors.wecom.includes('https://webhook.secret.com'), 'URL should be redacted');
    assert.ok(!body.errors.wecom.includes('abc123def456'), 'token should be redacted');
    assert.ok(!body.errors.wecom.includes('    at '), 'stack trace should be stripped');
  });

  it('POST /:id/channels/:channelKey/reconnect validates channel key', async () => {
    const bot = createWeComBot();
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/channels/:channelKey/reconnect'].post(
      { params: { id: bot.id, channelKey: 'unknown' } },
      res,
    );
    assert.strictEqual(res.statusCode, 400);
    const body = res.jsonBody as { error: string };
    assert.match(body.error, /wecom or feishu/);
  });

  it('POST /:id/channels/:channelKey/reconnect returns 404 for missing bot', async () => {
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/channels/:channelKey/reconnect'].post(
      { params: { id: 'nonexistent', channelKey: 'wecom' } },
      res,
    );
    assert.strictEqual(res.statusCode, 404);
  });

  it('POST /:id/channels/:channelKey/reconnect rejects disabled channels', async () => {
    const bot = botService.createBot({ name: 'Disabled', activeWorkspaceId: 'ws-1' });
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/channels/:channelKey/reconnect'].post(
      { params: { id: bot.id, channelKey: 'wecom' } },
      res,
    );
    assert.strictEqual(res.statusCode, 400);
    const body = res.jsonBody as { error: string };
    assert.match(body.error, /disabled/i);
  });

  it('POST /:id/channels/:channelKey/reconnect rejects missing credentials', async () => {
    const bot = botService.createBot({ name: 'NoCreds', activeWorkspaceId: 'ws-1' });
    const channel = workspaceStore.getBotChannelByKey(bot.id, 'wecom');
    workspaceStore.updateBotChannel(channel!.id, { wecom: { enabled: true } });

    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/channels/:channelKey/reconnect'].post(
      { params: { id: bot.id, channelKey: 'wecom' } },
      res,
    );
    assert.strictEqual(res.statusCode, 400);
    const body = res.jsonBody as { error: string };
    assert.match(body.error, /Missing credentials/i);
  });

  it('POST /:id/channels/:channelKey/reconnect disconnects then reconnects and returns status', async () => {
    const bot = createWeComBot();
    const originalWecomDisconnect = wecomBotService.disconnectChannel.bind(wecomBotService);
    const originalWecomConnect = wecomBotService.connectChannel.bind(wecomBotService);
    let disconnectedBotId: string | null = null;
    let connectedBotId: string | null = null;

    try {
      wecomBotService.disconnectChannel = (botId) => {
        disconnectedBotId = botId;
      };
      wecomBotService.connectChannel = async (botId) => {
        connectedBotId = botId;
      };
      wecomBotService.getBotStatus = () => 'connected';

      const handlers = await importRouteHandlers();
      const res = createMockRes();
      await handlers['/:id/channels/:channelKey/reconnect'].post(
        { params: { id: bot.id, channelKey: 'wecom' } },
        res,
      );
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(disconnectedBotId, bot.id);
      assert.strictEqual(connectedBotId, bot.id);
      const body = res.jsonBody as { wecom: string; feishu: string };
      assert.strictEqual(body.wecom, 'connected');
    } finally {
      wecomBotService.disconnectChannel = originalWecomDisconnect;
      wecomBotService.connectChannel = originalWecomConnect;
    }
  });

  it('POST /:id/channels/:channelKey/reconnect returns 502 and sanitized error on failure', async () => {
    const bot = createWeComBot();
    const originalWecomDisconnect = wecomBotService.disconnectChannel.bind(wecomBotService);
    const originalWecomConnect = wecomBotService.connectChannel.bind(wecomBotService);

    try {
      wecomBotService.disconnectChannel = () => {};
      wecomBotService.connectChannel = async () => {};
      wecomBotService.getBotStatus = () => 'error';
      wecomBotService.getChannelError = () => 'https://webhook.secret.com?token=longsecrettokenvalue123 failed\n    at Connection.connect';

      const handlers = await importRouteHandlers();
      const res = createMockRes();
      await handlers['/:id/channels/:channelKey/reconnect'].post(
        { params: { id: bot.id, channelKey: 'wecom' } },
        res,
      );
      assert.strictEqual(res.statusCode, 502);
      const body = res.jsonBody as { wecom: string; errors?: { wecom?: string } };
      assert.strictEqual(body.wecom, 'error');
      assert.ok(body.errors?.wecom);
      assert.ok(!body.errors!.wecom!.includes('https://webhook.secret.com'), 'URL should be redacted');
      assert.ok(!body.errors!.wecom!.includes('longsecrettokenvalue123'), 'token should be redacted');
      assert.ok(!body.errors!.wecom!.includes('    at '), 'stack trace should be stripped');
    } finally {
      wecomBotService.disconnectChannel = originalWecomDisconnect;
      wecomBotService.connectChannel = originalWecomConnect;
    }
  });

  it('POST /:id/channels/:channelKey/reconnect rate-limits repeated attempts', async () => {
    const bot = createWeComBot();
    const originalWecomDisconnect = wecomBotService.disconnectChannel.bind(wecomBotService);
    const originalWecomConnect = wecomBotService.connectChannel.bind(wecomBotService);

    try {
      wecomBotService.disconnectChannel = () => {};
      wecomBotService.connectChannel = async () => {};
      wecomBotService.getBotStatus = () => 'connected';

      const handlers = await importRouteHandlers();
      const res1 = createMockRes();
      await handlers['/:id/channels/:channelKey/reconnect'].post(
        { params: { id: bot.id, channelKey: 'wecom' } },
        res1,
      );
      assert.strictEqual(res1.statusCode, 200);

      const res2 = createMockRes();
      await handlers['/:id/channels/:channelKey/reconnect'].post(
        { params: { id: bot.id, channelKey: 'wecom' } },
        res2,
      );
      assert.strictEqual(res2.statusCode, 429);
      const body = res2.jsonBody as { error: string };
      assert.match(body.error, /Too many reconnect attempts/i);
    } finally {
      wecomBotService.disconnectChannel = originalWecomDisconnect;
      wecomBotService.connectChannel = originalWecomConnect;
    }
  });

  it('GET /:id/channels/:channelKey/credentials returns decrypted channel credentials', async () => {
    const bot = createWeComBot();
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/channels/:channelKey/credentials'].get(
      { params: { id: bot.id, channelKey: 'wecom' } },
      res,
    );
    assert.strictEqual(res.statusCode, 200);
    const body = res.jsonBody as { credentials: { botSecret?: unknown } };
    assert.strictEqual(body.credentials.botSecret, 'wecom-bot-secret');
  });

  it('GET /:id/channels/:channelKey/credentials returns 404 for missing bot', async () => {
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/channels/:channelKey/credentials'].get(
      { params: { id: 'nonexistent', channelKey: 'wecom' } },
      res,
    );
    assert.strictEqual(res.statusCode, 404);
  });

  it('GET /:id/channels/:channelKey/credentials validates channel key', async () => {
    const bot = createWeComBot();
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/channels/:channelKey/credentials'].get(
      { params: { id: bot.id, channelKey: 'unknown' } },
      res,
    );
    assert.strictEqual(res.statusCode, 400);
    const body = res.jsonBody as { error: string };
    assert.match(body.error, /wecom or feishu/);
  });

  it('GET /:id/channels/:channelKey/credentials records an audit log entry', async () => {
    const bot = createWeComBot();
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/:id/channels/:channelKey/credentials'].get(
      { params: { id: bot.id, channelKey: 'wecom' } },
      res,
    );
    assert.strictEqual(res.statusCode, 200);
    const logs = workspaceStore.listAuditLogs(bot.id);
    const viewed = logs.find((log) => log.eventType === 'channel_credentials_viewed');
    assert.ok(viewed);
    assert.deepStrictEqual(viewed!.details, { channelKey: 'wecom' });
  });

  it('PUT /:id disconnects a channel when it is disabled', async () => {
    const bot = createWeComBot();
    const originalWecomDisconnect = wecomBotService.disconnectChannel.bind(wecomBotService);
    let disconnectedBotId: string | null = null;

    try {
      wecomBotService.disconnectChannel = (botId) => {
        disconnectedBotId = botId;
      };
      wecomBotService.getBotStatus = () => 'connected';

      const handlers = await importRouteHandlers();
      const res = createMockRes();
      await handlers['/:id'].put(
        {
          params: { id: bot.id },
          body: {
            channelSettings: {
              wecom: { enabled: false, botId: 'wecom-bot-id', botSecret: 'wecom-bot-secret' },
            },
          },
        },
        res,
      );
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(disconnectedBotId, bot.id);
    } finally {
      wecomBotService.disconnectChannel = originalWecomDisconnect;
    }
  });

  it('POST /migrate runs migration and reports result', async () => {
    const handlers = await importRouteHandlers();
    const res = createMockRes();
    await handlers['/migrate'].post({ body: { dryRun: true } }, res);
    assert.strictEqual(res.statusCode, 200);
    const body = res.jsonBody as { result: { dryRun: boolean } };
    assert.strictEqual(body.result.dryRun, true);
  });
});
