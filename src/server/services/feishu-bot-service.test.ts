import '../test-utils/test-env.js';
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { Client, Domain, WSClient, type EventDispatcher } from '@larksuiteoapi/node-sdk';
import { LarkChannel, type CardActionEvent, type CardActionResponse } from '@larksuite/channel';
import {
  buildFeishuClientOptions,
  FeishuBotService,
} from './feishu-bot-service.js';
import { store as workspaceStore } from '../storage/sqlite-store.js';
import { botService } from './bot-service.js';
import { feishuAccess } from './feishu-access.js';
import { chatService } from './chat-service.js';
import { feishuCardActionHandler } from './feishu-card-action-handler.js';
import { feishuUserResolver } from './feishu-user-resolver.js';
import { wecomBotService } from './wecom-bot-service.js';
import type { SseEvent } from '../types/message.js';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface MockThread {
  id: string;
  channelId: string;
  isDM: boolean;
  posts: Array<{ type: 'text' | 'stream'; value: unknown }>;
  post(value: unknown): Promise<void>;
}

interface MockLarkClient {
  cardkit: {
    v1: {
      card: {
        create: (args: { data: { type: string; data: string } }) => Promise<unknown>;
        settings: (args: { path: { card_id: string }; data: { settings: string; sequence: number; uuid: string } }) => Promise<unknown>;
      };
      cardElement: {
        content: (args: { path: { card_id: string; element_id: string }; data: { content: string; sequence: number; uuid: string } }) => Promise<unknown>;
        patch: (args: { path: { card_id: string; element_id: string }; data: { partial_element: string; sequence: number; uuid: string } }) => Promise<unknown>;
        update: (args: { path: { card_id: string; element_id: string }; data: { element: string; sequence: number; uuid: string } }) => Promise<unknown>;
      };
    };
  };
  im: {
    v1: {
      message: {
        create: (args: { params: { receive_id_type: string }; data: { receive_id: string; msg_type: string; content: string } }) => Promise<unknown>;
        patch: (args: { path: { message_id: string }; data: { content: string } }) => Promise<unknown>;
      };
    };
  };
}

describe('Feishu SDK options', () => {
  it('passes one custom origin to REST and WebSocket construction', () => {
    const serverUrl = 'https://feishu.internal.example:8443';
    const clientOptions = buildFeishuClientOptions('app-id', 'app-secret', serverUrl);
    assert.strictEqual(clientOptions.domain, serverUrl);
  });

  it('explicitly selects Feishu by default for REST and the adapter', () => {
    const clientOptions = buildFeishuClientOptions('app-id', 'app-secret');
    assert.strictEqual(clientOptions.domain, Domain.Feishu);
  });
});

describe('FeishuBotService', () => {
  let service: FeishuBotService;
  let thread: MockThread;
  let getFeishuBotUserId: (openId: string) => string;
  let feishuChannelId: string;
  let originalGetActiveUserSession: typeof workspaceStore.getActiveUserSession;
  let originalSetActiveUserSession: typeof workspaceStore.setActiveUserSession;
  let originalAddUserSession: typeof workspaceStore.addUserSession;
  let originalListUserSessionsByUser: typeof workspaceStore.listUserSessionsByUser;
  let originalGetSessionUsers: typeof workspaceStore.getSessionUsers;
  let originalList: typeof workspaceStore.list;
  let originalGet: typeof workspaceStore.get;
  let originalChatServiceCreateSession: typeof chatService.createSession;
  let originalChatServiceGetSession: typeof chatService.getSession;
  let originalChatServicePushMessage: typeof chatService.pushMessage;
  let originalChatServiceGetRuntimeIfExists: typeof chatService.getRuntimeIfExists;
  let originalFeishuUserResolverResolveOnMessage: typeof feishuUserResolver.resolveOnMessage;
  let originalWecomUpdateConnectionForBot: typeof wecomBotService.updateConnectionForBot;
  let createdSessions: Array<{ workspaceId: string; name: string; source?: string }>;
  let activeSessions: Map<string, string>;
  let userSessions: Array<{ workspaceId: string; userId: string; sessionId: string }>;
  let sessionOwners: Map<string, string[]>;
  let resolverCalls: Array<{ workspaceId: string; openId: string }>;

  let larkCalls: Array<{ method: string; args: unknown }>;
  let botId: string;

  const feishuUserId = 'ou_123';

  function getTextPosts(): string[] {
    return thread.posts.filter((p) => p.type === 'text').map((p) => String(p.value));
  }

  function makeMockRuntime(overrides?: {
    isProcessingTurn?: boolean;
    isTurnActive?: boolean;
    interrupt?: () => Promise<void>;
    cancelPendingApprovals?: (message?: string) => void;
  }) {
    return {
      isProcessingTurn: () => overrides?.isProcessingTurn ?? true,
      // Turn-only gate default mirrors isProcessingTurn so pre-U4 tests keep
      // their meaning; background-only scenarios pass isTurnActive: false.
      isTurnActive: () => overrides?.isTurnActive ?? overrides?.isProcessingTurn ?? true,
      interrupt: overrides?.interrupt ?? (async () => {}),
      cancelPendingApprovals: overrides?.cancelPendingApprovals ?? (() => {}),
    };
  }

  const workspace = {
    id: 'ws-1',
    name: 'Test Workspace',
    folderPath: '/tmp/test',
    settings: {
      feishuBotEnabled: true,
      feishuAdminUserIds: [feishuUserId],
    },
  } as import('../models/workspace.js').Workspace;

  beforeEach(() => {
    service = new FeishuBotService();

    thread = {
      id: 'lark:oc_thread:root',
      channelId: 'oc_thread',
      isDM: true,
      posts: [],
      async post(value) {
        if (typeof value === 'string') {
          this.posts.push({ type: 'text', value });
        } else {
          this.posts.push({ type: 'stream', value });
        }
      },
    };

    createdSessions = [];
    activeSessions = new Map();
    userSessions = [];
    sessionOwners = new Map();
    resolverCalls = [];
    larkCalls = [];

    originalGetActiveUserSession = workspaceStore.getActiveUserSession.bind(workspaceStore);
    originalSetActiveUserSession = workspaceStore.setActiveUserSession.bind(workspaceStore);
    originalAddUserSession = workspaceStore.addUserSession.bind(workspaceStore);
    originalListUserSessionsByUser = workspaceStore.listUserSessionsByUser.bind(workspaceStore);
    originalGetSessionUsers = workspaceStore.getSessionUsers.bind(workspaceStore);
    originalList = workspaceStore.list.bind(workspaceStore);
    originalGet = workspaceStore.get.bind(workspaceStore);
    originalChatServiceCreateSession = chatService.createSession.bind(chatService);
    originalChatServiceGetSession = chatService.getSession.bind(chatService);
    originalChatServicePushMessage = chatService.pushMessage.bind(chatService);
    originalChatServiceGetRuntimeIfExists = chatService.getRuntimeIfExists.bind(chatService);
    originalFeishuUserResolverResolveOnMessage = feishuUserResolver.resolveOnMessage.bind(feishuUserResolver);
    originalWecomUpdateConnectionForBot = wecomBotService.updateConnectionForBot.bind(wecomBotService);

    workspaceStore.resetData();

    const bot = botService.createBot({
      name: 'Test Bot',
      activeWorkspaceId: workspace.id,
      channelSettings: {
        feishu: {
          enabled: true,
          appId: 'app-id',
          appSecret: 'app-secret',
        },
      },
    });
    botId = bot.id;
    botService.addMember(botId, { channelKey: 'feishu', channelUserId: feishuUserId, roleKey: 'owner' });

    const channel = workspaceStore.getBotChannelByKey(botId, 'feishu')!;
    feishuChannelId = channel.id;
    getFeishuBotUserId = (openId: string) =>
      workspaceStore.getBotUserByChannelIdentity(botId, feishuChannelId, openId)!.id;

    feishuUserResolver.resolveOnMessage = async (workspaceId: string, openId: string) => {
      resolverCalls.push({ workspaceId, openId });
    };

    workspaceStore.get = async () => workspace;
    workspaceStore.getActiveUserSession = (userId: string) => {
      return activeSessions.get(userId) ?? null;
    };
    workspaceStore.setActiveUserSession = (userId: string, sessionId: string) => {
      activeSessions.set(userId, sessionId);
    };
    workspaceStore.addUserSession = (workspaceId: string, sessionId: string, userId: string) => {
      userSessions.push({ workspaceId, userId, sessionId });
      const owners = sessionOwners.get(sessionId) ?? [];
      if (!owners.includes(userId)) owners.push(userId);
      sessionOwners.set(sessionId, owners);
    };
    workspaceStore.listUserSessionsByUser = (userId: string) =>
      userSessions
        .filter((u) => u.userId === userId)
        .map((u) => ({ sessionId: u.sessionId, createdAt: new Date().toISOString() }));
    workspaceStore.getSessionUsers = (sessionId: string) => sessionOwners.get(sessionId) ?? [];
    workspaceStore.list = async () => [workspace];

    let sessionCounter = 0;
    chatService.createSession = async (input) => {
      sessionCounter += 1;
      createdSessions.push({ workspaceId: input.workspaceId, name: input.name, source: input.source });
      return {
        id: `session-${sessionCounter}`,
        workspaceId: input.workspaceId,
        name: input.name,
        source: input.source ?? 'gui',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      } as import('../models/session.js').ChatSession;
    };
    chatService.getSession = async (sessionId: string, workspaceId: string) => {
      const created = createdSessions.find((s) => s.workspaceId === workspaceId);
      if (created) {
        return {
          id: sessionId,
          workspaceId,
          name: created.name,
          source: created.source ?? 'gui',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        } as import('../models/session.js').ChatSession;
      }
      return null;
    };
    chatService.pushMessage = async () => {
      // no-op: we only verify it was called
    };
    chatService.getRuntimeIfExists = () => undefined;

    // Inject a minimal active connection so internal handlers can reach a mock
    // larkClient without initializing the real Lark SDK.
    const injectedConnection = {
      larkClient: {
        cardkit: {
          v1: {
            card: {
              create: async (args: { data: { type: string; data: string } }) => {
                larkCalls.push({ method: 'card.create', args });
                return { data: { card_id: 'card-1' } };
              },
              settings: async (args: { path: { card_id: string }; data: { settings: string; sequence: number; uuid: string } }) => {
                larkCalls.push({ method: 'card.settings', args });
                return { data: {} };
              },
            },
            cardElement: {
              content: async (args: { path: { card_id: string; element_id: string }; data: { content: string; sequence: number; uuid: string } }) => {
                larkCalls.push({ method: 'cardElement.content', args });
                return { data: {} };
              },
              patch: async (args: { path: { card_id: string; element_id: string }; data: { partial_element: string; sequence: number; uuid: string } }) => {
                larkCalls.push({ method: 'cardElement.patch', args });
                return { data: {} };
              },
              update: async (args: { path: { card_id: string; element_id: string }; data: { element: string; sequence: number; uuid: string } }) => {
                larkCalls.push({ method: 'cardElement.update', args });
                return { data: {} };
              },
            },
          },
        },
        im: {
          v1: {
            message: {
              create: async (args: {
                params: { receive_id_type: string };
                data: { receive_id: string; msg_type: string; content: string };
              }) => {
                larkCalls.push({ method: 'im.message.create', args });
                return { data: { message_id: 'msg-1' } };
              },
              patch: async (args: { path: { message_id: string }; data: { content: string } }) => {
                larkCalls.push({ method: 'im.message.patch', args });
                return { data: {} };
              },
            },
          },
        },
      },
      workspaceId: workspace.id,
      botId,
    };
    const internals = service as unknown as {
      connections: Map<string, { larkClient: MockLarkClient; workspaceId: string; botId: string }>;
      activeBotId: string | null;
      workspaceIdToBotId: Map<string, string>;
      botIdToWorkspaceId: Map<string, string>;
    };
    internals.connections.set(botId, injectedConnection);
    internals.activeBotId = injectedConnection.botId;
    internals.workspaceIdToBotId.set(workspace.id, injectedConnection.botId);
    internals.botIdToWorkspaceId.set(injectedConnection.botId, workspace.id);
  });

  afterEach(() => {
    workspaceStore.getActiveUserSession = originalGetActiveUserSession;
    workspaceStore.setActiveUserSession = originalSetActiveUserSession;
    workspaceStore.addUserSession = originalAddUserSession;
    workspaceStore.listUserSessionsByUser = originalListUserSessionsByUser;
    workspaceStore.getSessionUsers = originalGetSessionUsers;
    workspaceStore.list = originalList;
    workspaceStore.get = originalGet;
    chatService.createSession = originalChatServiceCreateSession;
    chatService.getSession = originalChatServiceGetSession;
    chatService.pushMessage = originalChatServicePushMessage;
    chatService.getRuntimeIfExists = originalChatServiceGetRuntimeIfExists;
    feishuUserResolver.resolveOnMessage = originalFeishuUserResolverResolveOnMessage;
    wecomBotService.updateConnectionForBot = originalWecomUpdateConnectionForBot;
  });

  describe('auto-create session on first chat message', () => {
    it('creates a Feishu session, includes the hint in the stream, and forwards the message', async () => {
      let pushArgs: unknown[] = [];
      chatService.pushMessage = async (...args: unknown[]) => {
        pushArgs = args;
      };

      await (service as unknown as { handleChatMessage: (thread: MockThread, feishuUserId: string, text: string) => Promise<void> }).handleChatMessage(
        thread,
        feishuUserId,
        'hello',
      );

      assert.strictEqual(createdSessions.length, 1);
      assert.strictEqual(createdSessions[0].name, feishuUserId);
      assert.strictEqual(createdSessions[0].source, 'feishu');

      assert.strictEqual(userSessions.length, 1);
      assert.strictEqual(userSessions[0].sessionId, 'session-1');
      assert.strictEqual(activeSessions.get(getFeishuBotUserId(feishuUserId)), 'session-1');

      const textPosts = getTextPosts();
      assert.strictEqual(textPosts.length, 0, 'hint should not be a separate text post');

      const createCalls = larkCalls.filter((c) => c.method === 'card.create');
      assert.strictEqual(createCalls.length, 1, 'should create a streaming card');
      const cardJson = JSON.parse((createCalls[0].args as { data: { data: string } }).data.data);
      assert.strictEqual(cardJson.config.streaming_mode, true);
      assert.ok((cardJson.body.elements[0].content as string).includes('已为你创建新会话'));

      const messageCalls = larkCalls.filter((c) => c.method === 'im.message.create');
      assert.strictEqual(messageCalls.length, 1, 'should send the card message');
      assert.strictEqual(
        (messageCalls[0].args as { data: { msg_type: string } }).data.msg_type,
        'interactive',
      );

      assert.strictEqual(pushArgs[0], 'session-1');
      assert.strictEqual(pushArgs[1], workspace.id);
      assert.strictEqual(pushArgs[2], 'hello');
      assert.strictEqual(pushArgs[3], true);
      assert.strictEqual(pushArgs[5], feishuUserId);
    });

    it('reuses an active session and does not post the hint', async () => {
      activeSessions.set(getFeishuBotUserId(feishuUserId), 'session-existing');
      createdSessions.push({ workspaceId: workspace.id, name: 'Existing', source: 'feishu' });

      let pushArgs: unknown[] = [];
      chatService.pushMessage = async (...args: unknown[]) => {
        pushArgs = args;
      };

      await (service as unknown as { handleChatMessage: (thread: MockThread, feishuUserId: string, text: string) => Promise<void> }).handleChatMessage(
        thread,
        feishuUserId,
        'hello again',
      );

      assert.strictEqual(createdSessions.length, 1);
      const textPosts = getTextPosts();
      assert.strictEqual(textPosts.length, 0);

      assert.strictEqual(pushArgs[0], 'session-existing');
      assert.strictEqual(pushArgs[2], 'hello again');
    });

    it('U3: a chat reply never settles a pending question — it starts a normal turn (AE4)', async () => {
      activeSessions.set(getFeishuBotUserId(feishuUserId), 'session-existing');
      createdSessions.push({ workspaceId: workspace.id, name: 'Existing', source: 'feishu' });
      let pushed = false;
      const resolved: unknown[] = [];
      chatService.pushMessage = async () => { pushed = true; };
      chatService.getRuntimeIfExists = () => ({
        // A stale pending question must be ignored: the reply enters as a
        // fresh user turn, never as a question answer.
        getPendingCardState: (requestId: string) => requestId === 'question-1'
          ? { type: 'question', questions: [{ question: 'Why?', multiSelect: false }] }
          : undefined,
        resolveApproval: (_requestId: string, result: unknown) => {
          resolved.push(result);
          return true;
        },
      }) as ReturnType<typeof chatService.getRuntimeIfExists>;

      await (service as unknown as {
        handleChatMessage: (thread: MockThread, feishuUserId: string, text: string) => Promise<void>;
      }).handleChatMessage(thread, feishuUserId, 'Because it is safer');

      assert.strictEqual(pushed, true, 'the reply must enter as a normal user turn');
      assert.deepStrictEqual(resolved, [], 'no pending question may be resolved by a chat reply');
    });

    it('denies a pending decision when its Feishu card cannot be delivered', async () => {
      activeSessions.set(getFeishuBotUserId(feishuUserId), 'session-existing');
      createdSessions.push({ workspaceId: workspace.id, name: 'Existing', source: 'feishu' });
      const connection = (service as unknown as {
        connections: Map<string, { larkClient: MockLarkClient }>;
      }).connections.get(botId)!;
      const originalCreate = connection.larkClient.im.v1.message.create;
      connection.larkClient.im.v1.message.create = async (args) => {
        if (args.data.content.includes('需要你的确认')) throw new Error('offline');
        return originalCreate(args);
      };

      let resolved: { requestId: string; result: unknown } | undefined;
      chatService.getRuntimeIfExists = () => ({
        getPendingCardState: (requestId: string) => requestId === 'approval-1'
          ? { type: 'approval', input: { command: 'npm test' }, toolName: 'Bash' }
          : undefined,
        resolveApproval: (requestId: string, result: unknown) => {
          resolved = { requestId, result };
          return true;
        },
      }) as ReturnType<typeof chatService.getRuntimeIfExists>;
      chatService.pushMessage = async (_sessionId, _workspaceId, _text, _isBot, handler) => {
        (handler as (id: number, event: SseEvent) => void)(1, {
          type: 'pending_approval',
          requestId: 'approval-1',
          toolName: 'Bash',
          toolUseId: 'tool-1',
          input: { command: 'npm test' },
          inputSummary: 'npm test',
        });
      };

      await (service as unknown as {
        handleChatMessage: (thread: MockThread, feishuUserId: string, text: string) => Promise<void>;
      }).handleChatMessage(thread, feishuUserId, 'run tests');
      await sleep(20);

      assert.strictEqual(resolved?.requestId, 'approval-1');
      assert.deepStrictEqual(resolved?.result, {
        behavior: 'deny',
        message: 'The Feishu decision card could not be delivered.',
      });
    });

    it('replies with an error when session creation fails', async () => {
      chatService.createSession = async () => {
        throw new Error('db down');
      };

      await (service as unknown as { handleChatMessage: (thread: MockThread, feishuUserId: string, text: string) => Promise<void> }).handleChatMessage(
        thread,
        feishuUserId,
        'hello',
      );

      const textPosts = getTextPosts();
      assert.ok(textPosts.some((text) => String(text).includes('创建会话失败')));
    });

    it('works after migration when the workspace no longer has feishuBotEnabled', async () => {
      workspace.settings.feishuBotEnabled = false;
      chatService.pushMessage = async () => {};

      await (service as unknown as { handleChatMessage: (thread: MockThread, feishuUserId: string, text: string) => Promise<void> }).handleChatMessage(
        thread,
        feishuUserId,
        'hello after migration',
      );

      const textPosts = getTextPosts();
      assert.ok(!textPosts.some((text) => String(text).includes('工作空间已失效')));
      assert.strictEqual(createdSessions.length, 1);
      assert.strictEqual(createdSessions[0].workspaceId, workspace.id);
    });
  });

  describe('stream delivery after auto-create', () => {
    it('delivers the answer content via CardKit streaming APIs', async () => {
      chatService.pushMessage = async (_sessionId, _workspaceId, _text, _isBot, handler) => {
        const h = handler as ((id: number, event: SseEvent) => void) & { cleanup: () => void };
        // Mirror the real runtime: pushMessage enqueues the user message and
        // resolves immediately, then the assistant turn streams its events
        // asynchronously on a later tick. Finalizing as soon as pushMessage
        // resolves would race the turn and freeze the card on the hint.
        setTimeout(() => {
          h(1, { type: 'assistant_start' } as SseEvent);
          h(2, { type: 'text_delta', text: 'Hi' } as SseEvent);
          h(3, { type: 'text_delta', text: ' there' } as SseEvent);
          h(4, { type: 'assistant_done' } as SseEvent);
          h(5, { type: 'result', isError: false } as SseEvent);
        }, 10);
      };

      await (service as unknown as { handleChatMessage: (thread: MockThread, feishuUserId: string, text: string) => Promise<void> }).handleChatMessage(
        thread,
        feishuUserId,
        'hello',
      );
      // Let the asynchronously-streamed turn complete; the reply finalizes
      // itself on the `result` event.
      await sleep(120);

      const textPosts = getTextPosts();
      assert.strictEqual(textPosts.length, 0, 'hint should not be a separate text post');

      const createCalls = larkCalls.filter((c) => c.method === 'card.create');
      assert.strictEqual(createCalls.length, 1);
      const cardJson = JSON.parse((createCalls[0].args as { data: { data: string } }).data.data);
      assert.ok((cardJson.body.elements[0].content as string).includes('已为你创建新会话'));

      const contentCalls = larkCalls.filter((c) => c.method === 'cardElement.content');
      const lastContent = contentCalls[contentCalls.length - 1]?.args as {
        data: { content: string };
      };
      assert.strictEqual(lastContent?.data.content, 'Hi there');

      const settingsCalls = larkCalls.filter((c) => c.method === 'card.settings');
      assert.strictEqual(settingsCalls.length, 1);
      const settingsPayload = JSON.parse(
        (settingsCalls[0].args as { data: { settings: string } }).data.settings,
      );
      assert.strictEqual(settingsPayload.config.streaming_mode, false);
      assert.strictEqual(settingsPayload.config.summary.content, 'Hi there');
    });
  });

  describe('card commands use the user open_id', () => {
    it('/resume sends the session list card to the user open_id', async () => {
      await (service as unknown as { handleSessionCommand: (thread: MockThread, feishuUserId: string) => Promise<void> }).handleSessionCommand(
        thread,
        feishuUserId,
      );

      const createCalls = larkCalls.filter((c) => c.method === 'card.create');
      assert.strictEqual(createCalls.length, 1, 'should create a CardKit card');
      const cardJson = JSON.parse((createCalls[0].args as { data: { data: string } }).data.data);
      assert.strictEqual(cardJson.schema, '2.0');

      const interactiveCalls = larkCalls.filter(
        (c) =>
          c.method === 'im.message.create' &&
          (c.args as { data: { msg_type: string } }).data.msg_type === 'interactive',
      );
      assert.strictEqual(interactiveCalls.length, 1, 'should send one interactive card message');
      assert.strictEqual(
        (interactiveCalls[0].args as { params: { receive_id_type: string } }).params
          .receive_id_type,
        'open_id',
      );
      assert.strictEqual(
        (interactiveCalls[0].args as { data: { receive_id: string } }).data.receive_id,
        feishuUserId,
        'must use user open_id, not chat_id',
      );
      const messageContent = JSON.parse(
        (interactiveCalls[0].args as { data: { content: string } }).data.content,
      );
      assert.deepStrictEqual(messageContent, { type: 'card', data: { card_id: 'card-1' } });
    });

    it('/workspace sends the workspace list card to the user open_id', async () => {
      await (service as unknown as { handleWorkspaceCommand: (thread: MockThread, feishuUserId: string) => Promise<void> }).handleWorkspaceCommand(
        thread,
        feishuUserId,
      );

      const interactiveCalls = larkCalls.filter(
        (c) =>
          c.method === 'im.message.create' &&
          (c.args as { data: { msg_type: string } }).data.msg_type === 'interactive',
      );
      assert.strictEqual(interactiveCalls.length, 1, 'should send one interactive card');
      assert.strictEqual(
        (interactiveCalls[0].args as { params: { receive_id_type: string } }).params
          .receive_id_type,
        'open_id',
      );
      assert.strictEqual(
        (interactiveCalls[0].args as { data: { receive_id: string } }).data.receive_id,
        feishuUserId,
        'must use user open_id, not chat_id',
      );
    });

    it('/workspace denies non-Owner users before sending any card', async () => {
      const nonOwnerId = 'ou_non_owner';
      botService.addMember(botId, { channelKey: 'feishu', channelUserId: nonOwnerId, roleKey: 'normal' });

      await (service as unknown as { handleWorkspaceCommand: (thread: MockThread, feishuUserId: string) => Promise<void> }).handleWorkspaceCommand(
        thread,
        nonOwnerId,
      );

      const interactiveCalls = larkCalls.filter(
        (c) =>
          c.method === 'im.message.create' &&
          (c.args as { data: { msg_type: string } }).data.msg_type === 'interactive',
      );
      assert.strictEqual(interactiveCalls.length, 0, 'no card should be sent to non-Owners');
      const textPosts = getTextPosts();
      assert.ok(textPosts.some((text) => String(text).includes('没有权限')));
    });
  });

  describe('card action handling via long connection', () => {
    function submitAction(
      value: string,
      openId: string,
      options: { formValue?: Record<string, unknown>; name?: string; noThread?: boolean } = {},
    ) {
      const handler = service as unknown as {
        handleCardAction(event: CardActionEvent, thread?: MockThread): Promise<CardActionResponse | void>;
      };
      return handler.handleCardAction({
        messageId: 'msg-card-1',
        chatId: 'oc_thread',
        operator: { openId },
        action: { tag: 'button', name: options.name, value, formValue: options.formValue },
      }, options.noThread ? undefined : thread);
    }

    it('handles select_session and posts the toast to the thread', async () => {
      const openId = 'ou_select';
      botService.addMember(botId, { channelKey: 'feishu', channelUserId: openId, roleKey: 'normal' });
      const userId = getFeishuBotUserId(openId);
      sessionOwners.set('session-42', [userId]);

      const payload = JSON.stringify({ action: 'select_session', workspaceId: workspace.id, sessionId: 'session-42' });
      await submitAction(payload, openId);

      assert.strictEqual(activeSessions.get(userId), 'session-42');
      const textPosts = getTextPosts();
      assert.ok(textPosts.some((text) => String(text).includes('会话已切换。')));
    });

    it('handles v2 form submit select_session from form_value and replaces the original form disabled', async () => {
      const openId = 'ou_form';
      botService.addMember(botId, { channelKey: 'feishu', channelUserId: openId, roleKey: 'normal' });
      const userId = getFeishuBotUserId(openId);
      sessionOwners.set('session-42', [userId]);
      chatService.getSession = async () =>
        ({
          id: 'session-42',
          workspaceId: workspace.id,
          name: 'Selected Session',
          source: 'feishu',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        } as import('../models/session.js').ChatSession);

      // Seed the card-ID tracker so the handler uses CardKit form replacement.
      (
        service as unknown as { sessionListCardIds: Map<string, string> }
      ).sessionListCardIds.set('msg-card-1', 'card-1');

      const payload = JSON.stringify({ action: 'select_session', workspaceId: workspace.id });
      const response = await submitAction(payload, openId, { formValue: { sessionId: 'session-42' } });

      assert.strictEqual(activeSessions.get(userId), 'session-42');
      const textPosts = getTextPosts();
      assert.ok(textPosts.some((text) => String(text).includes('会话已切换。')));

      const updateCalls = larkCalls.filter((c) => c.method === 'cardElement.update');
      assert.strictEqual(updateCalls.length, 1, 'should replace the session-list form disabled');
      const updateArgs = updateCalls[0].args as {
        path: { card_id: string; element_id: string };
        data: { element: string; sequence: number; uuid: string };
      };
      assert.strictEqual(updateArgs.path.card_id, 'card-1');
      assert.strictEqual(updateArgs.path.element_id, 'session_form');

      const formElement = JSON.parse(updateArgs.data.element);
      assert.strictEqual(formElement.tag, 'form');
      assert.strictEqual(formElement.element_id, 'session_form');
      const formElements = formElement.elements as unknown[];

      const selectPartial = formElements.find(
        (el) => (el as Record<string, unknown>).tag === 'select_static',
      ) as Record<string, unknown>;
      assert.ok(selectPartial, 'updated form should include the select element');
      assert.strictEqual(selectPartial.disabled, true);
      assert.strictEqual(selectPartial.initial_index, 0);
      assert.ok(
        (selectPartial.options as Array<{ text: { content: string } }>).some((o) =>
          o.text.content.includes('Selected Session （当前）'),
        ),
      );

      const buttonPartial = formElements.find(
        (el) => (el as Record<string, unknown>).tag === 'button',
      ) as Record<string, unknown>;
      assert.ok(buttonPartial, 'updated form should include the submit button');
      assert.strictEqual(buttonPartial.disabled, true);

      assert.ok(response, 'should directly return the card action response');
      assert.strictEqual((response as { toast?: { type: string } }).toast?.type, 'success');
      assert.strictEqual((response as { card?: { type: string } }).card?.type, 'raw');
      const responseCard = (response as { card?: { data?: { body?: { elements?: unknown[] } } } }).card?.data;
      assert.ok(responseCard, 'response should include the disabled card');
      const responseForm = (responseCard.body.elements as Array<Record<string, unknown>>).find(
        (el) => el.tag === 'form',
      );
      assert.ok(responseForm, 'response card should contain the form');
    });

    it('rejects v2 form submit when sessionId is missing from form_value', async () => {
      const payload = JSON.stringify({ action: 'select_session', workspaceId: workspace.id });
      await submitAction(payload, 'ou_form', { formValue: {} });

      const textPosts = getTextPosts();
      assert.ok(textPosts.some((text) => String(text).includes('无法解析会话选择')));
      const updateCalls = larkCalls.filter((c) => c.method === 'cardElement.update');
      assert.strictEqual(updateCalls.length, 0);
    });

    it('handles create_session and posts the toast to the thread', async () => {
      const payload = JSON.stringify({ action: 'create_session', workspaceId: workspace.id });
      await submitAction(payload, 'ou_create');

      assert.strictEqual(createdSessions.length, 1);
      assert.strictEqual(createdSessions[0].name, 'ou_create');
      const textPosts = getTextPosts();
      assert.ok(textPosts.some((text) => String(text).includes('ou_create')));
    });

    it('falls back to larkClient direct message when thread is unavailable', async () => {
      const openId = 'ou_fallback';
      botService.addMember(botId, { channelKey: 'feishu', channelUserId: openId, roleKey: 'normal' });
      const userId = getFeishuBotUserId(openId);
      sessionOwners.set('session-42', [userId]);

      const payload = JSON.stringify({ action: 'select_session', workspaceId: workspace.id, sessionId: 'session-42' });
      await submitAction(payload, openId, { noThread: true });

      const textCalls = larkCalls.filter(
        (c) =>
          c.method === 'im.message.create' &&
          (c.args as { data: { msg_type: string } }).data.msg_type === 'text',
      );
      assert.strictEqual(textCalls.length, 1);
      assert.strictEqual(
        (textCalls[0].args as { params: { receive_id_type: string } }).params.receive_id_type,
        'open_id',
      );
      assert.strictEqual(
        (textCalls[0].args as { data: { receive_id: string } }).data.receive_id,
        openId,
      );
      assert.ok(
        (textCalls[0].args as { data: { content: string } }).data.content.includes('会话已切换。'),
      );
    });

    it('replies with an error when the action value is unparseable', async () => {
      await submitAction('not-json', 'ou_parse');

      const textPosts = getTextPosts();
      assert.ok(textPosts.some((text) => String(text).includes('无法解析卡片操作')));
    });

    it('replies with an error when the action handler throws', async () => {
      workspaceStore.get = async () => {
        throw new Error('db down');
      };

      const payload = JSON.stringify({ action: 'create_session', workspaceId: workspace.id });
      await submitAction(payload, 'ou_error');

      const textPosts = getTextPosts();
      assert.ok(textPosts.some((text) => String(text).includes('处理操作失败')));
    });

    it('select_workspace switches the active workspace and updates routing maps', async () => {
      const targetWorkspace = {
        ...workspace,
        id: 'ws-2',
        name: 'Target Workspace',
        settings: {},
      } as import('../models/workspace.js').Workspace;
      workspaceStore.get = async (workspaceId: string) =>
        workspaceId === targetWorkspace.id ? targetWorkspace : workspace;
      let wecomRoutingUpdate: { botId: string; workspaceId: string } | null = null;
      wecomBotService.updateConnectionForBot = async (updatedBotId, workspaceId) => {
        wecomRoutingUpdate = { botId: updatedBotId, workspaceId };
      };

      const payload = JSON.stringify({ action: 'select_workspace', workspaceId: workspace.id, botId });
      await submitAction(payload, feishuUserId, { formValue: { workspaceId: targetWorkspace.id }, name: 'submit_workspace' });

      const internals = service as unknown as {
        connections: Map<string, { workspaceId: string; botId: string }>;
        workspaceIdToBotId: Map<string, string>;
      };
      const connection = internals.connections.get(botId);
      assert.ok(connection);
      assert.strictEqual(connection.workspaceId, targetWorkspace.id);
      assert.strictEqual(internals.workspaceIdToBotId.get(targetWorkspace.id), botId);
      assert.strictEqual(botService.getBot(botId)?.activeWorkspaceId, targetWorkspace.id);
      assert.deepStrictEqual(wecomRoutingUpdate, { botId, workspaceId: targetWorkspace.id });

      const textPosts = getTextPosts();
      assert.ok(textPosts.some((text) => String(text).includes('工作空间已切换')));
    });

    it('keeps pre-upgrade workspace button callbacks working after deployment', async () => {
      (feishuCardActionHandler as unknown as { rateLimit: Map<string, number> }).rateLimit.delete(feishuUserId);
      const targetWorkspace = {
        ...workspace,
        id: 'ws-legacy',
        name: 'Legacy Card Target',
        settings: {},
      } as import('../models/workspace.js').Workspace;
      workspaceStore.get = async (workspaceId: string) =>
        workspaceId === targetWorkspace.id ? targetWorkspace : workspace;

      const payload = JSON.stringify({ action: 'select_workspace', workspaceId: targetWorkspace.id, botId });
      await submitAction(payload, feishuUserId);

      assert.strictEqual(botService.getBot(botId)?.activeWorkspaceId, targetWorkspace.id);
      assert.ok(getTextPosts().some((text) => String(text).includes('工作空间已切换')));
    });

    it('rejects workspace form submit when workspaceId is missing from form_value', async () => {
      const payload = JSON.stringify({ action: 'select_workspace', workspaceId: workspace.id, botId });

      await submitAction(payload, feishuUserId, { formValue: {}, name: 'submit_workspace' });

      const textPosts = getTextPosts();
      assert.ok(textPosts.some((text) => String(text).includes('无法解析工作空间选择')));
      assert.strictEqual(botService.getBot(botId)?.activeWorkspaceId, workspace.id);
    });

    it('restores multiple bots and keeps each SDK dispatcher on its own workspace', async t => {
      const other = botService.createBot({
        name: 'Second', activeWorkspaceId: 'ws-second',
        channelSettings: { feishu: { enabled: true, appId: 'app-second', appSecret: 'secret' } },
      });
      const connected = new FeishuBotService();
      t.after(() => connected.disconnect());
      workspaceStore.get = async id => ({ ...workspace, id, name: id });
      t.mock.method(Client.prototype, 'request', async () => ({ bot: { open_id: 'ou_bot', app_name: 'Comate' } }));
      const dispatchers: EventDispatcher[] = [];
      t.mock.method(WSClient.prototype, 'start', function (this: { onReady(): void }, options: { eventDispatcher: EventDispatcher }) {
        dispatchers.push(options.eventDispatcher);
        this.onReady();
      });
      const send = t.mock.method(LarkChannel.prototype, 'send', async () => ({ messageId: 'om_reply' }));
      await connected.initialize();
      assert.strictEqual(dispatchers.length, 2);
      assert.strictEqual(connected.getBotStatus(botId), 'connected');
      assert.strictEqual(connected.getBotStatus(other.id), 'connected');
      await Promise.all(dispatchers.map((dispatcher, i) => dispatcher.invoke({
        schema: '2.0', header: { event_type: 'im.message.receive_v1' },
        event: {
          sender: { sender_id: { open_id: 'ou_same' }, sender_type: 'user' },
          message: {
            message_id: 'om_status_' + i, chat_id: 'oc_thread_' + i, chat_type: 'p2p', create_time: String(Date.now()),
            message_type: 'text', content: JSON.stringify({ text: '/status' }),
          },
        },
      }, { needCheck: false })));
      await t.waitFor(() => assert.strictEqual(send.mock.callCount(), 2), { timeout: 2000 });
      const replies = send.mock.calls.map(call => call.arguments[1].markdown);
      assert.ok(replies.some(text => text.includes('当前工作空间：' + workspace.id)));
      assert.ok(replies.some(text => text.includes('当前工作空间：ws-second')));
      await connected.updateConnectionForBot(other.id, '');
      assert.strictEqual(connected.getStatus('ws-second'), 'not_configured');
      assert.strictEqual(connected.getStatus(workspace.id), 'connected');
      connected.disconnect();
      assert.strictEqual(connected.getBotStatus(other.id), 'not_configured');
      assert.strictEqual(connected.getBotStatus(botId), 'not_configured');
    });

    it('routes messages, menus and card responses through the SDK across reconnects', async (t) => {
      // Exercise the real adapter, normalizer and dispatcher without Feishu credentials.
      const connected = new FeishuBotService();
      t.after(() => connected.disconnectBot(botId));
      t.mock.method(Client.prototype, 'request', async () => ({ bot: { open_id: 'ou_bot', app_name: 'Comate' } }));
      let dispatcher!: EventDispatcher;
      const start = t.mock.method(WSClient.prototype, 'start', function (this: { onReady(): void }, options: { eventDispatcher: EventDispatcher }) {
        dispatcher = options.eventDispatcher;
        this.onReady();
      });
      const send = t.mock.method(LarkChannel.prototype, 'send', async () => ({ messageId: 'om_reply' }));
      const menu = t.mock.method(connected, 'handleMenuEvent', async () => {});
      const toast = { type: 'success', content: '已确认' };
      const terminalCard = { schema: '2.0', body: { elements: [] } };
      const action = t.mock.method(feishuCardActionHandler, 'handle', async () => ({ toast, terminalCard }));

      await connected.connectChannel(botId, 'feishu');
      assert.strictEqual(connected.getBotStatus(botId), 'connected');
      const socket = start.mock.calls[0].this as { onReconnecting(): void; onReconnected(): void };
      socket.onReconnecting();
      assert.strictEqual(connected.getBotStatus(botId), 'connecting');
      socket.onReconnected();
      assert.strictEqual(connected.getBotStatus(botId), 'connected');

      const dispatch = (eventType: string, event: unknown) => dispatcher.invoke({
        schema: '2.0', header: { event_type: eventType }, event,
      }, { needCheck: false });
      await dispatch('im.message.receive_v1', {
        sender: { sender_id: { open_id: feishuUserId }, sender_type: 'user' },
        message: {
          message_id: 'om_status', chat_id: 'oc_thread', chat_type: 'p2p', create_time: String(Date.now()),
          message_type: 'text', content: JSON.stringify({ text: '/status' }),
        },
      });
      await t.waitFor(() => assert.strictEqual(send.mock.callCount(), 1), { timeout: 2000 });
      const [chatId, body, options] = send.mock.calls[0].arguments;
      assert.strictEqual(chatId, 'oc_thread');
      assert.match(body.markdown, /当前工作空间：Test Workspace/);
      assert.strictEqual(options.replyTo, 'om_status');

      await dispatch('application.bot.menu_v6', {
        operator: { operator_id: { open_id: feishuUserId } }, event_key: '/resume',
      });
      assert.strictEqual(menu.mock.callCount(), 1);
      assert.deepStrictEqual(menu.mock.calls[0].arguments.slice(1), [workspace, feishuUserId, '/resume']);

      const response = await dispatch('card.action.trigger', {
        context: { open_message_id: 'om_select', open_chat_id: 'oc_thread' },
        operator: { open_id: feishuUserId },
        action: {
          name: 'submit_session', tag: 'button', form_value: { sessionId: 'session-42' },
          value: { action: 'select_session', workspaceId: workspace.id },
        },
      });
      assert.strictEqual(action.mock.callCount(), 1);
      assert.strictEqual(action.mock.calls[0].arguments[0], feishuUserId);
      assert.strictEqual(action.mock.calls[0].arguments[1].sessionId, 'session-42');
      assert.deepStrictEqual(response, { toast, card: { type: 'raw', data: terminalCard } });
    });
  });

  describe('/new and /clear commands', () => {
    it('/new creates a session with the default title when no title is supplied', async () => {
      await (service as unknown as { handleNewSessionCommand: (thread: MockThread, feishuUserId: string, text: string) => Promise<void> }).handleNewSessionCommand(
        thread,
        feishuUserId,
        '/new',
      );

      assert.strictEqual(createdSessions.length, 1);
      assert.strictEqual(createdSessions[0].name, feishuUserId);
      assert.strictEqual(createdSessions[0].source, 'feishu');
      assert.strictEqual(activeSessions.get(getFeishuBotUserId(feishuUserId)), 'session-1');

      const textPosts = getTextPosts();
      assert.ok(textPosts.some((text) => String(text).includes(`已创建新会话：${feishuUserId}`)));
    });

    it('/clear creates a session with the default title when no title is supplied', async () => {
      await (service as unknown as { handleNewSessionCommand: (thread: MockThread, feishuUserId: string, text: string) => Promise<void> }).handleNewSessionCommand(
        thread,
        feishuUserId,
        '/clear',
      );

      assert.strictEqual(createdSessions.length, 1);
      assert.strictEqual(createdSessions[0].name, feishuUserId);
      assert.strictEqual(activeSessions.get(getFeishuBotUserId(feishuUserId)), 'session-1');

      const textPosts = getTextPosts();
      assert.ok(textPosts.some((text) => String(text).includes(`已创建新会话：${feishuUserId}`)));
    });

    it('/new creates a session with the supplied title', async () => {
      await (service as unknown as { handleNewSessionCommand: (thread: MockThread, feishuUserId: string, text: string) => Promise<void> }).handleNewSessionCommand(
        thread,
        feishuUserId,
        '/new Project Planning',
      );

      assert.strictEqual(createdSessions.length, 1);
      assert.strictEqual(createdSessions[0].name, 'Project Planning');
      assert.strictEqual(activeSessions.get(getFeishuBotUserId(feishuUserId)), 'session-1');

      const textPosts = getTextPosts();
      assert.ok(textPosts.some((text) => String(text).includes('已创建新会话：Project Planning')));
    });

    it('/clear creates a session with the supplied title', async () => {
      await (service as unknown as { handleNewSessionCommand: (thread: MockThread, feishuUserId: string, text: string) => Promise<void> }).handleNewSessionCommand(
        thread,
        feishuUserId,
        '/clear Project Planning',
      );

      assert.strictEqual(createdSessions.length, 1);
      assert.strictEqual(createdSessions[0].name, 'Project Planning');
      assert.strictEqual(activeSessions.get(getFeishuBotUserId(feishuUserId)), 'session-1');

      const textPosts = getTextPosts();
      assert.ok(textPosts.some((text) => String(text).includes('已创建新会话：Project Planning')));
    });

    it('falls back to the default title when the supplied title is only whitespace', async () => {
      await (service as unknown as { handleNewSessionCommand: (thread: MockThread, feishuUserId: string, text: string) => Promise<void> }).handleNewSessionCommand(
        thread,
        feishuUserId,
        '/new   ',
      );

      assert.strictEqual(createdSessions.length, 1);
      assert.strictEqual(createdSessions[0].name, feishuUserId);
    });

    it('/clear falls back to the default title when the supplied title is only whitespace', async () => {
      await (service as unknown as { handleNewSessionCommand: (thread: MockThread, feishuUserId: string, text: string) => Promise<void> }).handleNewSessionCommand(
        thread,
        feishuUserId,
        '/clear   ',
      );

      assert.strictEqual(createdSessions.length, 1);
      assert.strictEqual(createdSessions[0].name, feishuUserId);
    });

    it('replies with an error when session creation fails', async () => {
      chatService.createSession = async () => {
        throw new Error('db down');
      };

      await (service as unknown as { handleNewSessionCommand: (thread: MockThread, feishuUserId: string, text: string) => Promise<void> }).handleNewSessionCommand(
        thread,
        feishuUserId,
        '/new',
      );

      const textPosts = getTextPosts();
      assert.ok(textPosts.some((text) => String(text).includes('创建会话失败')));
    });
  });

  describe('direct message user discovery', () => {
    function makeThread(isDM: boolean): MockThread {
      return {
        id: 'lark:thread:root',
        channelId: 'channel-1',
        isDM,
        posts: [],
        async post(value) {
          this.posts.push({ type: typeof value === 'string' ? 'text' : 'stream', value });
        },
      };
    }

    function makeMessage(text: string, userId: string = feishuUserId): unknown {
      return {
        author: { userId },
        text,
      };
    }

    it('upserts the Feishu user and triggers name resolution on a direct message', async () => {
      const handler = (service as unknown as { createDispatchHandler: () => (thread: MockThread, message: unknown) => Promise<void> }).createDispatchHandler();

      await handler(makeThread(true), makeMessage('hello'));

      const user = botService.getMember(botId, 'feishu', feishuUserId);
      assert.ok(user);
      assert.strictEqual(user.channelUserId, feishuUserId);

      assert.strictEqual(resolverCalls.length, 1);
      assert.strictEqual(resolverCalls[0].workspaceId, workspace.id);
      assert.strictEqual(resolverCalls[0].openId, feishuUserId);
    });

    it('updates lastSeenAt without changing firstSeenAt on a repeat direct message', async () => {
      const handler = (service as unknown as { createDispatchHandler: () => (thread: MockThread, message: unknown) => Promise<void> }).createDispatchHandler();

      await handler(makeThread(true), makeMessage('hello'));
      const first = botService.getMember(botId, 'feishu', feishuUserId);
      assert.ok(first);

      await new Promise((resolve) => setTimeout(resolve, 5));
      await handler(makeThread(true), makeMessage('hello again'));

      const second = botService.getMember(botId, 'feishu', feishuUserId);
      assert.ok(second);
      assert.strictEqual(second.createdAt, first.createdAt);
      assert.notStrictEqual(second.updatedAt, first.updatedAt);
    });

    it('ignores group mentions and does not create a user record', async () => {
      const handler = (service as unknown as { createDispatchHandler: () => (thread: MockThread, message: unknown) => Promise<void> }).createDispatchHandler();
      const userCountBefore = botService.listChannelUsersForWorkspace(workspace.id, 'feishu').length;

      await handler(makeThread(false), makeMessage('hello'));

      assert.strictEqual(botService.listChannelUsersForWorkspace(workspace.id, 'feishu').length, userCountBefore);
      assert.strictEqual(resolverCalls.length, 0);
    });

    it('auto-adds a first-time direct messenger as a normal member', async () => {
      const handler = (service as unknown as { createDispatchHandler: () => (thread: MockThread, message: unknown) => Promise<void> }).createDispatchHandler();
      const newUserId = 'ou-new';

      assert.strictEqual(botService.getMemberRole(botId, 'feishu', newUserId), null);

      await handler(makeThread(true), makeMessage('hello', newUserId));

      assert.strictEqual(botService.getMemberRole(botId, 'feishu', newUserId), 'normal');
    });

    it('does not overwrite an existing member role on repeat direct messages', async () => {
      const handler = (service as unknown as { createDispatchHandler: () => (thread: MockThread, message: unknown) => Promise<void> }).createDispatchHandler();
      const newUserId = 'ou-repeat';
      botService.addMember(botId, { channelKey: 'feishu', channelUserId: newUserId, roleKey: 'admin' });

      await handler(makeThread(true), makeMessage('hello', newUserId));

      assert.strictEqual(botService.getMemberRole(botId, 'feishu', newUserId), 'admin');
    });

    it('keeps first senders unprivileged after a scan without an identity and publishes their menu only once', async t => {
      const owner = botService.getMember(botId, 'feishu', feishuUserId)!;
      workspaceStore.updateBotUser(owner.id, { roleId: workspaceStore.getBotRoleByKey(botId, 'normal')!.id });
      botService.updateChannelSettings(botId, 'feishu', {
        ...botService.getChannelSettings(botId).feishu, scanned: true, autoMenu: true,
      });
      const menu = t.mock.method(feishuAccess, 'menu', async () => ({ items: [] }));
      const handler = (service as unknown as { createDispatchHandler: () => (thread: MockThread, message: unknown) => Promise<void> }).createDispatchHandler();
      await handler(makeThread(true), makeMessage('hello', 'ou_other'));
      await handler(makeThread(true), makeMessage('again', 'ou_other'));
      assert.strictEqual(botService.getMemberRole(botId, 'feishu', 'ou_other'), 'normal');
      assert.strictEqual(menu.mock.callCount(), 1);
      assert.deepStrictEqual(menu.mock.calls[0].arguments.slice(1), ['ou_other', 'publish', ['new', 'resume', 'stop', 'status']]);
    });

    it('auto-promotes the first direct messenger to owner on an owner-less channel', async () => {
      // Make the channel owner-less (e.g. a migrated bot) by demoting the seeded owner directly.
      const seededOwner = botService.getMember(botId, 'feishu', feishuUserId)!;
      const adminRole = workspaceStore.getBotRoleByKey(botId, 'admin')!;
      workspaceStore.updateBotUser(seededOwner.id, { roleId: adminRole.id });

      const handler = (service as unknown as { createDispatchHandler: () => (thread: MockThread, message: unknown) => Promise<void> }).createDispatchHandler();
      const newUserId = 'ou-first';

      await handler(makeThread(true), makeMessage('hello', newUserId));

      assert.strictEqual(botService.getMemberRole(botId, 'feishu', newUserId), 'owner');
      // The demoted prior member is not re-promoted.
      assert.strictEqual(botService.getMemberRole(botId, 'feishu', feishuUserId), 'admin');
    });

    it('auto-promotes a pre-existing normal member on an owner-less channel (migrated path)', async () => {
      const seededOwner = botService.getMember(botId, 'feishu', feishuUserId)!;
      const normalRole = workspaceStore.getBotRoleByKey(botId, 'normal')!;
      workspaceStore.updateBotUser(seededOwner.id, { roleId: normalRole.id });
      const existingId = 'ou-existing';
      botService.addMember(botId, { channelKey: 'feishu', channelUserId: existingId, roleKey: 'normal' });

      const handler = (service as unknown as { createDispatchHandler: () => (thread: MockThread, message: unknown) => Promise<void> }).createDispatchHandler();

      await handler(makeThread(true), makeMessage('hello', existingId));

      assert.strictEqual(botService.getMemberRole(botId, 'feishu', existingId), 'owner');
    });

    it('continues message handling when auto-owner promotion throws', async () => {
      // Owner-less channel so auto-assign attempts a promotion it will fail.
      const seededOwner = botService.getMember(botId, 'feishu', feishuUserId)!;
      const normalRole = workspaceStore.getBotRoleByKey(botId, 'normal')!;
      workspaceStore.updateBotUser(seededOwner.id, { roleId: normalRole.id });

      const handler = (service as unknown as { createDispatchHandler: () => (thread: MockThread, message: unknown) => Promise<void> }).createDispatchHandler();
      const original = botService.autoAssignOwnerIfAbsent;
      botService.autoAssignOwnerIfAbsent = () => {
        throw new Error('promotion boom');
      };
      try {
        // Must not throw: the promotion failure must not break message handling.
        await handler(makeThread(true), makeMessage('hello', 'ou-first'));
      } finally {
        botService.autoAssignOwnerIfAbsent = original;
      }
      // The sender was still auto-added as a normal member despite the failure.
      assert.strictEqual(botService.getMemberRole(botId, 'feishu', 'ou-first'), 'normal');
    });
  });

  describe('bot menu events (handleMenuEvent)', () => {
    type LarkClientLike = import('@larksuiteoapi/node-sdk').Client;

    function makeMenuLarkClient(): LarkClientLike {
      return {
        cardkit: {
          v1: {
            card: {
              create: async (args: { data: { type: string; data: string } }) => {
                larkCalls.push({ method: 'card.create', args });
                return { data: { card_id: 'card-menu-1' } };
              },
            },
            cardElement: {
              patch: async (args: { path: { card_id: string; element_id: string }; data: { partial_element: string; sequence: number; uuid: string } }) => {
                larkCalls.push({ method: 'cardElement.patch', args });
                return { data: {} };
              },
            },
          },
        },
        im: {
          v1: {
            message: {
              create: async (args: {
                params: { receive_id_type: string };
                data: { receive_id: string; msg_type: string; content: string };
              }) => {
                larkCalls.push({ method: 'im.message.create', args });
                return { data: { message_id: 'msg-menu-1' } };
              },
            },
          },
        },
      } as unknown as LarkClientLike;
    }

    function makeFailingMenuLarkClient(): LarkClientLike {
      return {
        im: {
          v1: {
            message: {
              create: async () => {
                throw new Error('feishu api down');
              },
            },
          },
        },
      } as unknown as LarkClientLike;
    }

    function interactiveCardCalls() {
      return larkCalls.filter(
        (c) =>
          c.method === 'im.message.create' &&
          (c.args as { data: { msg_type: string } }).data.msg_type === 'interactive',
      );
    }

    function textCalls() {
      return larkCalls.filter(
        (c) =>
          c.method === 'im.message.create' &&
          (c.args as { data: { msg_type: string } }).data.msg_type === 'text',
      );
    }

    it('checks the current owner before sending a workspace menu and allows status for members', async () => {
      const client = makeMenuLarkClient();
      botService.addMember(botId, { channelKey: 'feishu', channelUserId: 'ou_other' });
      await service.handleMenuEvent(client, workspace, 'ou_other', 'workspace');
      assert.strictEqual(interactiveCardCalls().length, 0);
      assert.match(JSON.stringify(textCalls()), /没有权限/);
      await service.handleMenuEvent(client, workspace, feishuUserId, 'workspace');
      assert.strictEqual(interactiveCardCalls().length, 1);
      await service.handleMenuEvent(client, workspace, 'ou_other', 'status');
      assert.strictEqual(textCalls().length, 2);
      assert.doesNotMatch(JSON.stringify(textCalls()[1]), /未知的菜单操作/);
    });

    it('"resume" sends the session-list card to the operator open_id', async () => {
      userSessions.push({
        workspaceId: workspace.id,
        userId: getFeishuBotUserId(feishuUserId),
        sessionId: 'session-existing',
      });
      createdSessions.push({ workspaceId: workspace.id, name: 'Existing', source: 'feishu' });

      await service.handleMenuEvent(makeMenuLarkClient(), workspace, feishuUserId, 'resume');

      const interactive = interactiveCardCalls();
      assert.strictEqual(interactive.length, 1, 'should send one interactive session-list card');
      assert.strictEqual(
        (interactive[0].args as { params: { receive_id_type: string } }).params.receive_id_type,
        'open_id',
      );
      assert.strictEqual(
        (interactive[0].args as { data: { receive_id: string } }).data.receive_id,
        feishuUserId,
        'card must be addressed to the operator open_id',
      );
    });

    it('"resume" still sends a card when the user has no sessions', async () => {
      await service.handleMenuEvent(makeMenuLarkClient(), workspace, feishuUserId, 'resume');

      assert.strictEqual(interactiveCardCalls().length, 1, 'empty-state card should still be sent');
    });

    it('"/resume" (with leading slash) sends the session-list card to the operator open_id', async () => {
      userSessions.push({
        workspaceId: workspace.id,
        userId: getFeishuBotUserId(feishuUserId),
        sessionId: 'session-existing',
      });
      createdSessions.push({ workspaceId: workspace.id, name: 'Existing', source: 'feishu' });

      await service.handleMenuEvent(makeMenuLarkClient(), workspace, feishuUserId, '/resume');

      const interactive = interactiveCardCalls();
      assert.strictEqual(interactive.length, 1, 'should send one interactive session-list card');
      assert.strictEqual(
        (interactive[0].args as { params: { receive_id_type: string } }).params.receive_id_type,
        'open_id',
      );
      assert.strictEqual(
        (interactive[0].args as { data: { receive_id: string } }).data.receive_id,
        feishuUserId,
        'card must be addressed to the operator open_id',
      );
    });

    it('"new" creates a session scoped to the operator open_id and notifies them', async () => {
      await service.handleMenuEvent(makeMenuLarkClient(), workspace, feishuUserId, 'new');

      assert.strictEqual(createdSessions.length, 1);
      assert.strictEqual(createdSessions[0].name, feishuUserId);
      assert.strictEqual(createdSessions[0].source, 'feishu');
      assert.strictEqual(userSessions.length, 1);
      assert.strictEqual(userSessions[0].userId, getFeishuBotUserId(feishuUserId));
      assert.strictEqual(activeSessions.get(getFeishuBotUserId(feishuUserId)), 'session-1');

      const text = textCalls();
      assert.strictEqual(text.length, 1);
      assert.ok(
        (text[0].args as { data: { content: string } }).data.content.includes(
          `已创建新会话：${feishuUserId}`,
        ),
      );
      assert.strictEqual(
        (text[0].args as { data: { receive_id: string } }).data.receive_id,
        feishuUserId,
      );
    });

    it('"/new" (with leading slash) creates a session scoped to the operator open_id and notifies them', async () => {
      await service.handleMenuEvent(makeMenuLarkClient(), workspace, feishuUserId, '/new');

      assert.strictEqual(createdSessions.length, 1);
      assert.strictEqual(createdSessions[0].name, feishuUserId);
      assert.strictEqual(createdSessions[0].source, 'feishu');
      assert.strictEqual(userSessions.length, 1);
      assert.strictEqual(userSessions[0].userId, getFeishuBotUserId(feishuUserId));
      assert.strictEqual(activeSessions.get(getFeishuBotUserId(feishuUserId)), 'session-1');

      const text = textCalls();
      assert.strictEqual(text.length, 1);
      assert.ok(
        (text[0].args as { data: { content: string } }).data.content.includes(
          `已创建新会话：${feishuUserId}`,
        ),
      );
      assert.strictEqual(
        (text[0].args as { data: { receive_id: string } }).data.receive_id,
        feishuUserId,
      );
    });

    it('"/clear" (with leading slash) creates a session scoped to the operator open_id and notifies them', async () => {
      await service.handleMenuEvent(makeMenuLarkClient(), workspace, feishuUserId, '/clear');

      assert.strictEqual(createdSessions.length, 1);
      assert.strictEqual(createdSessions[0].name, feishuUserId);
      assert.strictEqual(createdSessions[0].source, 'feishu');
      assert.strictEqual(userSessions.length, 1);
      assert.strictEqual(userSessions[0].userId, getFeishuBotUserId(feishuUserId));
      assert.strictEqual(activeSessions.get(getFeishuBotUserId(feishuUserId)), 'session-1');

      const text = textCalls();
      assert.strictEqual(text.length, 1);
      assert.ok(
        (text[0].args as { data: { content: string } }).data.content.includes(
          `已创建新会话：${feishuUserId}`,
        ),
      );
      assert.strictEqual(
        (text[0].args as { data: { receive_id: string } }).data.receive_id,
        feishuUserId,
      );
    });

    it('"stop" interrupts an in-flight turn and appends 已中断 to the active stream reply', async () => {
      activeSessions.set(getFeishuBotUserId(feishuUserId), 'session-1');
      createdSessions.push({ workspaceId: workspace.id, name: 'Existing', source: 'feishu' });

      let capturedHandler: ((id: number, event: SseEvent) => void) & { cleanup: () => void } | undefined;
      chatService.pushMessage = async (_sessionId, _workspaceId, _text, _isBot, handler) => {
        capturedHandler = handler as typeof capturedHandler;
      };

      await (service as unknown as { handleChatMessage: (thread: MockThread, feishuUserId: string, text: string) => Promise<void> }).handleChatMessage(
        thread,
        feishuUserId,
        'hello',
      );

      assert.ok(capturedHandler, 'handler should be passed to pushMessage');
      capturedHandler!(1, { type: 'assistant_start' } as SseEvent);
      capturedHandler!(2, { type: 'text_delta', text: 'working' } as SseEvent);

      let interruptCalled = false;
      let cancelCalled = false;
      chatService.getRuntimeIfExists = () =>
        makeMockRuntime({
          interrupt: async () => {
            interruptCalled = true;
          },
          cancelPendingApprovals: () => {
            cancelCalled = true;
          },
        });

      await service.handleMenuEvent(makeMenuLarkClient(), workspace, feishuUserId, 'stop');
      await sleep(100);

      assert.strictEqual(interruptCalled, true);
      assert.strictEqual(cancelCalled, true);

      const contentCalls = larkCalls.filter((c) => c.method === 'cardElement.content');
      const lastContent = contentCalls[contentCalls.length - 1]?.args as {
        data: { content: string };
      };
      assert.ok(lastContent?.data.content.endsWith('已中断'));

      const text = textCalls();
      assert.strictEqual(text.length, 0, 'no standalone text should be sent when stream is active');
    });

    it('"/stop" (with leading slash) interrupts an in-flight turn and appends 已中断', async () => {
      activeSessions.set(getFeishuBotUserId(feishuUserId), 'session-1');

      let interruptCalled = false;
      chatService.getRuntimeIfExists = () =>
        makeMockRuntime({
          interrupt: async () => {
            interruptCalled = true;
          },
        });

      await service.handleMenuEvent(makeMenuLarkClient(), workspace, feishuUserId, '/stop');

      assert.strictEqual(interruptCalled, true);
      const text = textCalls();
      assert.strictEqual(text.length, 1);
      const content = (text[0].args as { data: { content: string } }).data.content;
      assert.ok(content.includes('已中断'));
      assert.strictEqual(
        (text[0].args as { data: { receive_id: string } }).data.receive_id,
        feishuUserId,
      );
    });

    it('"stop" replies with no active session message when none exists', async () => {
      await service.handleMenuEvent(makeMenuLarkClient(), workspace, feishuUserId, 'stop');

      const text = textCalls();
      assert.strictEqual(text.length, 1);
      assert.ok((text[0].args as { data: { content: string } }).data.content.includes('没有活跃的会话'));
      assert.strictEqual(createdSessions.length, 0);
    });

    it('"stop" replies with idle message when no turn is in flight', async () => {
      activeSessions.set(getFeishuBotUserId(feishuUserId), 'session-1');
      chatService.getRuntimeIfExists = () => makeMockRuntime({ isProcessingTurn: false });

      await service.handleMenuEvent(makeMenuLarkClient(), workspace, feishuUserId, 'stop');

      const text = textCalls();
      assert.strictEqual(text.length, 1);
      assert.ok((text[0].args as { data: { content: string } }).data.content.includes('当前没有正在进行的对话'));
    });

    it('"stop" on a background-only session replies idle and does not interrupt (KTD-6)', async () => {
      activeSessions.set(getFeishuBotUserId(feishuUserId), 'session-1');
      let interruptCalled = false;
      let cancelCalled = false;
      // Background tasks only: the extended predicate is true but no turn is
      // active. stopTurn must stay turn-scoped — no interrupt, idle reply.
      chatService.getRuntimeIfExists = () =>
        makeMockRuntime({
          isProcessingTurn: true,
          isTurnActive: false,
          interrupt: async () => {
            interruptCalled = true;
          },
          cancelPendingApprovals: () => {
            cancelCalled = true;
          },
        });

      await service.handleMenuEvent(makeMenuLarkClient(), workspace, feishuUserId, 'stop');

      assert.strictEqual(interruptCalled, false, 'background tasks must not be interrupted by stop');
      assert.strictEqual(cancelCalled, false);
      const text = textCalls();
      assert.strictEqual(text.length, 1);
      assert.ok((text[0].args as { data: { content: string } }).data.content.includes('当前没有正在进行的对话'));
    });

    it('"stop" does not crash when the interrupt fails', async () => {
      activeSessions.set(getFeishuBotUserId(feishuUserId), 'session-1');
      chatService.getRuntimeIfExists = () =>
        makeMockRuntime({
          interrupt: async () => {
            throw new Error('interrupt exploded');
          },
        });

      await service.handleMenuEvent(makeMenuLarkClient(), workspace, feishuUserId, 'stop');

      const text = textCalls();
      assert.strictEqual(text.length, 1);
      assert.ok((text[0].args as { data: { content: string } }).data.content.includes('中断会话失败'));
    });

    it('serializes concurrent menu new clicks for the same user (no interleaving)', async () => {
      const events: string[] = [];
      let counter = 0;
      chatService.createSession = async (input) => {
        counter += 1;
        const id = `session-${counter}`;
        events.push(`start:${id}`);
        await new Promise((r) => setTimeout(r, 15));
        events.push(`end:${id}`);
        return {
          id,
          workspaceId: input.workspaceId,
          name: input.name,
          source: input.source ?? 'feishu',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        } as import('../models/session.js').ChatSession;
      };

      const p1 = service.handleMenuEvent(makeMenuLarkClient(), workspace, feishuUserId, 'new');
      const p2 = service.handleMenuEvent(makeMenuLarkClient(), workspace, feishuUserId, 'new');
      await Promise.all([p1, p2]);

      // Serialized through runForUser: session-1 fully completes before
      // session-2 starts. Each click creates exactly one session (no dedup —
      // "new" semantics) but the two never interleave.
      assert.deepStrictEqual(events, [
        'start:session-1',
        'end:session-1',
        'start:session-2',
        'end:session-2',
      ]);
      assert.strictEqual(counter, 2);
    });

    it('sends an error text when the workspace is not Feishu-enabled', async () => {
      const disabledWorkspace = {
        ...workspace,
        id: 'ws-disabled',
        settings: { ...workspace.settings, feishuBotEnabled: false },
      } as import('../models/workspace.js').Workspace;

      await service.handleMenuEvent(makeMenuLarkClient(), disabledWorkspace, feishuUserId, 'session');

      const text = textCalls();
      assert.strictEqual(text.length, 1);
      assert.ok(
        (text[0].args as { data: { content: string } }).data.content.includes('未启用'),
        'should report the workspace is not enabled',
      );
      assert.strictEqual(interactiveCardCalls().length, 0, 'must not send a card for a disabled workspace');
    });

    it('sends an error text for an unknown event_key', async () => {
      await service.handleMenuEvent(makeMenuLarkClient(), workspace, feishuUserId, 'delete');

      const text = textCalls();
      assert.strictEqual(text.length, 1);
      assert.ok(
        (text[0].args as { data: { content: string } }).data.content.includes('未知'),
        'should report an unknown menu operation',
      );
      assert.strictEqual(createdSessions.length, 0, 'must not create a session for an unknown key');
    });

    it('does not crash when the Feishu message send fails', async () => {
      await assert.doesNotReject(async () => {
        await service.handleMenuEvent(makeFailingMenuLarkClient(), workspace, feishuUserId, 'new');
      });
    });

    it('routes the WS menu /resume to the session-list card', async () => {
      const registeredHandlers: Record<string, (data: unknown) => Promise<void>> = {};
      const channel = {
        onRawEvent: (name: string, handler: (data: unknown) => Promise<void>) => {
          registeredHandlers[name] = handler;
        },
      };
      const internals = service as unknown as {
        connections: Map<string, unknown>;
        registerWSMenuHandler(channel: unknown, connection: unknown): void;
      };
      internals.registerWSMenuHandler(channel, internals.connections.get(botId));

      userSessions.push({
        workspaceId: workspace.id,
        userId: getFeishuBotUserId(feishuUserId),
        sessionId: 'session-existing',
      });
      createdSessions.push({ workspaceId: workspace.id, name: 'Existing', source: 'feishu' });

      await registeredHandlers['application.bot.menu_v6']({
        operator: { operator_id: { open_id: feishuUserId } },
        event_key: '/resume',
      });

      assert.strictEqual(interactiveCardCalls().length, 1, 'WS menu /resume should send session-list card');
    });
  });

  describe('/stop command', () => {
    it('interrupts the active streaming reply and does not send a standalone text', async () => {
      activeSessions.set(getFeishuBotUserId(feishuUserId), 'session-1');
      createdSessions.push({ workspaceId: workspace.id, name: 'Existing', source: 'feishu' });

      let capturedHandler: ((id: number, event: SseEvent) => void) & { cleanup: () => void } | undefined;
      chatService.pushMessage = async (_sessionId, _workspaceId, _text, _isBot, handler) => {
        capturedHandler = handler as typeof capturedHandler;
      };

      await (service as unknown as { handleChatMessage: (thread: MockThread, feishuUserId: string, text: string) => Promise<void> }).handleChatMessage(
        thread,
        feishuUserId,
        'hello',
      );

      assert.ok(capturedHandler, 'handler should be passed to pushMessage');
      capturedHandler!(1, { type: 'assistant_start' } as SseEvent);
      capturedHandler!(2, { type: 'text_delta', text: 'working' } as SseEvent);

      const activeMap = (service as unknown as { activeStreamReplies: Map<string, unknown> }).activeStreamReplies;
      assert.strictEqual(activeMap.has('session-1'), true, 'stream reply should be tracked');

      let interruptCalled = false;
      let cancelMessage: string | undefined;
      chatService.getRuntimeIfExists = () =>
        makeMockRuntime({
          interrupt: async () => {
            interruptCalled = true;
          },
          cancelPendingApprovals: (message) => {
            cancelMessage = message;
          },
        });

      await (service as unknown as { handleStopCommand: (thread: MockThread, feishuUserId: string) => Promise<void> }).handleStopCommand(
        thread,
        feishuUserId,
      );
      await sleep(100);

      assert.strictEqual(interruptCalled, true, 'runtime.interrupt should be called');
      assert.strictEqual(cancelMessage, 'Turn interrupted by user.', 'pending approvals should be cancelled');

      const contentCalls = larkCalls.filter((c) => c.method === 'cardElement.content');
      const lastContent = contentCalls[contentCalls.length - 1]?.args as {
        data: { content: string };
      };
      assert.ok(lastContent?.data.content.endsWith('已中断'), 'stream should end with the interrupt marker');

      const textPosts = getTextPosts();
      assert.strictEqual(textPosts.length, 0, 'should not send a standalone text when the stream is interrupted');
      assert.strictEqual(activeMap.has('session-1'), false, 'stream reply should be removed after finalization');
    });

    it('sends a standalone 已中断 when there is no active stream reply', async () => {
      activeSessions.set(getFeishuBotUserId(feishuUserId), 'session-1');

      let interruptCalled = false;
      let cancelCalled = false;
      chatService.getRuntimeIfExists = () =>
        makeMockRuntime({
          interrupt: async () => {
            interruptCalled = true;
          },
          cancelPendingApprovals: () => {
            cancelCalled = true;
          },
        });

      await (service as unknown as { handleStopCommand: (thread: MockThread, feishuUserId: string) => Promise<void> }).handleStopCommand(
        thread,
        feishuUserId,
      );

      assert.strictEqual(interruptCalled, true);
      assert.strictEqual(cancelCalled, true);

      const textPosts = getTextPosts();
      assert.strictEqual(textPosts.length, 1);
      assert.strictEqual(textPosts[0], '已中断');
    });

    it('replies with a no-active-session message and does not create a session', async () => {
      await (service as unknown as { handleStopCommand: (thread: MockThread, feishuUserId: string) => Promise<void> }).handleStopCommand(
        thread,
        feishuUserId,
      );

      const textPosts = getTextPosts();
      assert.strictEqual(textPosts.length, 1);
      assert.ok(textPosts[0].includes('没有活跃的会话'));
      assert.strictEqual(createdSessions.length, 0, 'should not create a session for /stop');
    });

    it('replies with an idle message when the session has no in-flight turn', async () => {
      activeSessions.set(getFeishuBotUserId(feishuUserId), 'session-1');
      chatService.getRuntimeIfExists = () => makeMockRuntime({ isProcessingTurn: false });

      await (service as unknown as { handleStopCommand: (thread: MockThread, feishuUserId: string) => Promise<void> }).handleStopCommand(
        thread,
        feishuUserId,
      );

      const textPosts = getTextPosts();
      assert.strictEqual(textPosts.length, 1);
      assert.ok(textPosts[0].includes('当前没有正在进行的对话'));
    });

    it('replies with a fallback error when the interrupt fails', async () => {
      activeSessions.set(getFeishuBotUserId(feishuUserId), 'session-1');
      chatService.getRuntimeIfExists = () =>
        makeMockRuntime({
          interrupt: async () => {
            throw new Error('interrupt exploded');
          },
        });

      await (service as unknown as { handleStopCommand: (thread: MockThread, feishuUserId: string) => Promise<void> }).handleStopCommand(
        thread,
        feishuUserId,
      );

      const textPosts = getTextPosts();
      assert.strictEqual(textPosts.length, 1);
      assert.ok(textPosts[0].includes('中断会话失败'));
    });
  });

  describe('/status command', () => {
    it('replies with workspace name and active session name', async () => {
      activeSessions.set(getFeishuBotUserId(feishuUserId), 'session-status');
      chatService.getSession = async (sessionId: string, workspaceId: string) =>
        ({
          id: sessionId,
          workspaceId,
          name: 'Status Session',
          customTitle: 'Custom Status Title',
          source: 'feishu',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        } as import('../models/session.js').ChatSession);

      await (service as unknown as { handleStatusCommand: (thread: MockThread, feishuUserId: string) => Promise<void> }).handleStatusCommand(
        thread,
        feishuUserId,
      );

      const textPosts = getTextPosts();
      assert.strictEqual(textPosts.length, 1);
      assert.ok(textPosts[0].includes(workspace.name));
      assert.ok(textPosts[0].includes('Custom Status Title'));
      assert.ok(!textPosts[0].includes('Status Session'));
    });

    it('falls back to session name when customTitle is absent', async () => {
      activeSessions.set(getFeishuBotUserId(feishuUserId), 'session-status');
      chatService.getSession = async (sessionId: string, workspaceId: string) =>
        ({
          id: sessionId,
          workspaceId,
          name: 'Status Session',
          source: 'feishu',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        } as import('../models/session.js').ChatSession);

      await (service as unknown as { handleStatusCommand: (thread: MockThread, feishuUserId: string) => Promise<void> }).handleStatusCommand(
        thread,
        feishuUserId,
      );

      const textPosts = getTextPosts();
      assert.ok(textPosts[0].includes('Status Session'));
    });

    it('replies with no active session message when none exists', async () => {
      await (service as unknown as { handleStatusCommand: (thread: MockThread, feishuUserId: string) => Promise<void> }).handleStatusCommand(
        thread,
        feishuUserId,
      );

      const textPosts = getTextPosts();
      assert.strictEqual(textPosts.length, 1);
      assert.ok(textPosts[0].includes(workspace.name));
      assert.ok(textPosts[0].includes('暂无活跃会话'));
    });

    it('replies with the binding hint when no workspace is active', async () => {
      const internals = service as unknown as {
        connections: Map<string, { larkClient: MockLarkClient; workspaceId: string; botId: string }>;
        workspaceIdToBotId: Map<string, string>;
      };
      const connection = internals.connections.get(botId);
      if (connection) {
        connection.workspaceId = '';
      }
      internals.workspaceIdToBotId.delete(workspace.id);

      await (service as unknown as { handleStatusCommand: (thread: MockThread, feishuUserId: string) => Promise<void> }).handleStatusCommand(
        thread,
        feishuUserId,
      );

      const textPosts = getTextPosts();
      assert.strictEqual(textPosts.length, 1);
      assert.ok(textPosts[0].includes('机器人尚未绑定工作空间'));
    });

    it('replies with a fallback error when session lookup fails', async () => {
      activeSessions.set(getFeishuBotUserId(feishuUserId), 'session-status');
      chatService.getSession = async () => {
        throw new Error('db down');
      };

      await (service as unknown as { handleStatusCommand: (thread: MockThread, feishuUserId: string) => Promise<void> }).handleStatusCommand(
        thread,
        feishuUserId,
      );

      const textPosts = getTextPosts();
      assert.strictEqual(textPosts.length, 1);
      assert.ok(textPosts[0].includes(workspace.name));
      assert.ok(textPosts[0].includes('读取会话失败'));
    });
  });
});
