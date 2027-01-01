import { Chat } from 'chat';
import { createMemoryState } from '@chat-adapter/state-memory';
import type { CardActionEvent, CardActionResponse, LarkChannel } from '@larksuite/channel';
import { createLarkAdapter, type LarkAdapter } from '@larksuite/vercel-chat-adapter';
import * as lark from '@larksuiteoapi/node-sdk';
import type { Thread, Message, DirectMessageHandler, MentionHandler } from 'chat';
import type { SseEvent } from '../types/message.js';
import type { Workspace } from '../models/workspace.js';
import type { Bot, BotChannelKey } from '../models/bot.js';
import type { ChatSession } from '../models/session.js';
import { store as workspaceStore } from '../storage/sqlite-store.js';
import { botService } from './bot-service.js';
import { chatService } from './chat-service.js';
import { createFeishuSessionForUser } from './feishu-session-helpers.js';
import { FeishuStreamReply, type FeishuStreamReplyHandle } from './feishu-stream-reply.js';
import {
  buildWorkspaceListCard,
  buildSessionListCard,
  buildDisabledSessionListCard,
  buildSessionListFormElement,
  SESSION_FORM_ELEMENT_ID,
  type FeishuCard,
} from './feishu-card-builder.js';
import { feishuCardActionHandler, type CardActionPayload } from './feishu-card-action-handler.js';
import { feishuUserResolver } from './feishu-user-resolver.js';
import { wecomBotService } from './wecom-bot-service.js';
import { diagLog } from '../utils/diag-logger.js';
import { sanitizeChannelError } from '../utils/channel-error-sanitizer.js';
import { sendPlainTextMessage } from './feishu-message-utils.js';
import { randomUUID } from 'crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { provisionFeishuMenu } from './feishu-access.js';

export type FeishuBotStatus =
  | 'not_configured'
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'error';

interface Connection {
  chat: Chat;
  adapter: LarkAdapter;
  larkClient: lark.Client;
  workspaceId: string;
  botId: string;
  status: FeishuBotStatus;
  connectionId: string;
  lastError?: string;
}

export function buildFeishuClientOptions(
  appId: string,
  appSecret: string,
  serverUrl?: string,
) {
  return {
    appId,
    appSecret,
    appType: lark.AppType.SelfBuild,
    // Keep REST and WebSocket on the same origin even if LARK_DOMAIN is set.
    domain: serverUrl || lark.Domain.Feishu,
  };
}

export class FeishuBotService {
  // Event handlers can overlap across bots. Keep the originating connection
  // across awaits, including queued messages, card responses and menu actions.
  private readonly eventConnection = new AsyncLocalStorage<Connection>();
  private connections = new Map<string, Connection>();
  private activeBotId: string | null = null;
  private workspaceIdToBotId = new Map<string, string>();
  private botIdToWorkspaceId = new Map<string, string>();
  private userQueues = new Map<string, Promise<unknown>>();
  private sessionListCardIds = new Map<string, string>();
  private cardUpdateSequences = new Map<string, number>();
  private activeStreamReplies = new Map<string, FeishuStreamReplyHandle>();

  async initialize(): Promise<void> {
    const feishuBots = botService.listBots().filter((b) => botService.getChannelSettings(b.id).feishu?.enabled);

    if (feishuBots.length > 0) {
      await Promise.all(feishuBots.map(bot => this.connectBot(bot)));
      return;
    }

    diagLog('[FeishuBotService] no Feishu-enabled bots on startup');
  }

  async connectBot(bot: Bot & { channelSettings?: import('../models/bot.js').BotChannelSettings }): Promise<void> {
    this.disconnectBot(bot.id);

    const channelSettings = bot.channelSettings ?? botService.getChannelSettings(bot.id);
    const feishu = channelSettings.feishu;
    const appId = feishu?.appId?.trim();
    const appSecret = feishu?.appSecret?.trim();
    const serverUrl = feishu?.serverUrl;
    if (!appId || !appSecret) {
      diagLog(`[FeishuBotService] bot ${bot.id} missing Feishu credentials`);
      return;
    }

    const workspaceId = bot.activeWorkspaceId ?? '';

    const options = buildFeishuClientOptions(appId, appSecret, serverUrl);
    const larkClient = new lark.Client(options);
    const adapter = createLarkAdapter(options);
    const chat = new Chat({
      adapters: { lark: adapter },
      state: createMemoryState(),
      userName: 'Comate',
      logger: 'silent',
    });

    const connection: Connection = {
      chat,
      adapter,
      larkClient,
      workspaceId,
      botId: bot.id,
      status: 'connecting',
      connectionId: randomUUID(),
      lastError: undefined,
    };
    this.connections.set(bot.id, connection);
    const handler = this.createDispatchHandler();
    const dispatch = async (thread: Thread, message: Message) => {
      if (this.connections.get(bot.id) !== connection) return;
      await this.eventConnection.run(connection, () => handler(thread, message));
    };
    chat.onDirectMessage(dispatch);
    chat.onNewMention(dispatch);
    this.activeBotId = bot.id;
    if (workspaceId) {
      this.workspaceIdToBotId.set(workspaceId, bot.id);
      this.botIdToWorkspaceId.set(bot.id, workspaceId);
    }

    try {
      await chat.initialize();
      const channel = adapter._getChannel();
      if (!channel) throw new Error('Feishu adapter did not initialize its channel');
      if (this.connections.get(bot.id) !== connection) return void chat.shutdown();
      this.registerWSMenuHandler(channel, connection);
      // The adapter installs a void card handler during initialization. Take
      // over this single handler so Feishu receives the updated card in the ACK.
      channel.on('cardAction', (event) => {
        if (this.connections.get(bot.id) !== connection) return;
        const threadId = adapter.encodeThreadId({ chatId: event.chatId, rootId: event.messageId });
        return this.eventConnection.run(connection, () => this.handleCardAction(event, chat.thread(threadId)));
      });
      channel.on('reconnecting', () => { connection.status = 'connecting'; });
      channel.on('reconnected', () => { connection.status = 'connected'; });
      connection.status = 'connected';
      connection.lastError = undefined;
      diagLog(`[FeishuBotService] connected bot ${bot.id} for workspace ${workspaceId}`);
    } catch (err) {
      connection.status = 'error';
      connection.lastError = sanitizeChannelError(String(err).split(appSecret).join('<secret>'));
      console.error(`[FeishuBotService] failed to initialize bot ${bot.id}:`, connection.lastError);
    }
  }

  private getActiveConnection(): Connection | null {
    const origin = this.eventConnection.getStore();
    if (origin) return this.connections.get(origin.botId) === origin ? origin : null;
    return this.activeBotId ? this.connections.get(this.activeBotId) ?? null : null;
  }

  private getBotIdForWorkspace(workspaceId: string): string | undefined {
    const origin = this.eventConnection.getStore();
    if (origin) {
      return origin.workspaceId === workspaceId && this.connections.get(origin.botId) === origin ? origin.botId : undefined;
    }
    return (
      this.workspaceIdToBotId.get(workspaceId) ??
      botService.getBotForWorkspace(workspaceId)?.id ??
      this.getActiveConnection()?.botId ??
      undefined
    );
  }

  private getFeishuUser(workspaceId: string, openId: string): import('../models/bot-user.js').BotUser | null {
    const botId = this.getBotIdForWorkspace(workspaceId);
    if (!botId) return null;
    return botService.getMember(botId, 'feishu', openId);
  }

  private ensureFeishuUser(workspaceId: string, openId: string): import('../models/bot-user.js').BotUser | null {
    const botId = this.getBotIdForWorkspace(workspaceId);
    if (!botId) return null;
    try {
      return botService.ensureMember(botId, 'feishu', openId);
    } catch (err) {
      console.error(`[FeishuBotService] failed to ensure user ${openId} for bot ${botId}:`, err);
      return null;
    }
  }

  private getActiveSessionForUser(workspaceId: string, openId: string): string | null {
    const botUser = this.getFeishuUser(workspaceId, openId);
    if (!botUser) return null;
    return workspaceStore.getActiveUserSession(botUser.id);
  }

  private setActiveSessionForUser(workspaceId: string, openId: string, sessionId: string): void {
    const botUser = this.ensureFeishuUser(workspaceId, openId);
    if (!botUser) return;
    workspaceStore.addUserSession(workspaceId, sessionId, botUser.id);
    workspaceStore.setActiveUserSession(botUser.id, sessionId);
  }

  private listUserSessions(workspaceId: string, openId: string): Array<{ sessionId: string; createdAt: string }> {
    const botUser = this.getFeishuUser(workspaceId, openId);
    if (!botUser) return [];
    return workspaceStore.listUserSessionsByUser(botUser.id);
  }

  private touchFeishuUser(workspaceId: string, openId: string): void {
    const botUser = this.getFeishuUser(workspaceId, openId);
    if (!botUser) return;
    workspaceStore.updateBotUser(botUser.id, { plaintextUserId: botUser.plaintextUserId ?? null });
  }

  private listFeishuUsersForWorkspace(workspaceId: string): import('../models/bot-user.js').BotUser[] {
    return botService.listChannelUsersForWorkspace(workspaceId, 'feishu');
  }

  private ensureBotUser(botId: string, channel: 'feishu', channelUserId: string): void {
    if (!botService.getBot(botId)) return;

    const role = botService.getMemberRole(botId, channel, channelUserId);
    if (role !== null) return;

    try {
      botService.addMember(botId, { channelKey: channel, channelUserId, roleKey: 'normal' });
      chatService.scheduleRebuildsForBot(botId);
    } catch (err) {
      // Membership is best-effort; do not block message handling.
      console.error(`[FeishuBotService] failed to auto-add member ${channelUserId} for bot ${botId}:`, err);
    }
  }

  async resolveFeishuUserName(
    botId: string,
    workspaceId: string,
    openId: string,
  ): Promise<{ userId: string; name: string } | null> {
    const connection = this.connections.get(botId);
    const larkClient = connection?.larkClient;
    if (!larkClient) {
      diagLog(`[FeishuBotService] no lark client for bot ${botId}, cannot resolve ${openId}`);
      return null;
    }
    try {
      return await feishuUserResolver.resolveImmediate(workspaceId, openId, larkClient);
    } catch (err) {
      diagLog('[FeishuBotService] resolveFeishuUserName failed:', err);
      return null;
    }
  }

  /**
   * Lark WS dispatcher. This covers Feishu apps that use long-connection event
   * subscription instead of the HTTP callback route.
   */
  private registerWSMenuHandler(
    channel: LarkChannel,
    connection: Connection,
  ): void {
    channel.onRawEvent('application.bot.menu_v6', async (data) => {
      if (!data || typeof data !== 'object') return;
      const { openId, eventKey } = this.extractMenuEvent(data as Record<string, unknown>);
      try {
        const workspace = connection.workspaceId && await workspaceStore.get(connection.workspaceId);
        if (!openId || this.connections.get(connection.botId) !== connection ||
            (workspace && workspace.id !== connection.workspaceId)) return;
        if (!workspace) return this.sendMenuText(connection.larkClient, openId, '请先在 Comate 中绑定工作空间。');
        await this.eventConnection.run(connection, () =>
          this.handleMenuEvent(connection.larkClient, workspace, openId, eventKey));
      } catch (err) {
        console.error('[FeishuBotService] ws menu handler error:', err);
      }
    });
  }

  /** Extract operator open_id and event_key from an application.bot.menu_v6 payload. */
  private extractMenuEvent(data: Record<string, unknown>): { openId: string; eventKey: string | undefined } {
    const operator = data.operator as { operator_id?: { open_id?: string } } | undefined;
    const openId = operator?.operator_id?.open_id ?? '';
    const eventKey = typeof data.event_key === 'string' ? data.event_key : undefined;
    return { openId, eventKey };
  }

  disconnectBot(botId: string, expectedConnectionId?: string): void {
    const connection = this.connections.get(botId);
    if (!connection) return;
    if (expectedConnectionId && connection.connectionId !== expectedConnectionId) return;

    this.connections.delete(botId);
    this.workspaceIdToBotId.delete(connection.workspaceId);
    this.botIdToWorkspaceId.delete(botId);
    if (this.activeBotId === botId) {
      this.activeBotId = null;
    }

    connection.chat
      .shutdown()
      .then(() => {
        diagLog(`[FeishuBotService] disconnected bot ${botId} from workspace ${connection.workspaceId}`);
      })
      .catch((err) => {
        console.error(`[FeishuBotService] error during shutdown of bot ${botId}:`, err);
      });
  }

  /** Close every long connection during sidecar shutdown. */
  disconnect(): void {
    for (const id of this.connections.keys()) this.disconnectBot(id);
  }

  connectChannel(botId: string, channelKey: BotChannelKey): Promise<void> {
    if (channelKey !== 'feishu') {
      throw new Error(`FeishuBotService does not support channel ${channelKey}`);
    }
    const bot = botService.getBot(botId);
    if (!bot) {
      throw new Error(`Bot ${botId} not found`);
    }
    const channelSettings = botService.getChannelSettings(botId);
    return this.connectBot({ ...bot, channelSettings } as Bot & { channelSettings?: import('../models/bot.js').BotChannelSettings });
  }

  disconnectChannel(botId: string, channelKey: BotChannelKey): void {
    if (channelKey !== 'feishu') {
      throw new Error(`FeishuBotService does not support channel ${channelKey}`);
    }
    this.disconnectBot(botId);
  }

  getChannelError(botId: string): string | undefined {
    return this.connections.get(botId)?.lastError;
  }

  getBotStatus(botId: string): FeishuBotStatus {
    const connection = this.connections.get(botId);
    return connection?.status ?? 'not_configured';
  }

  getStatus(workspaceId: string): FeishuBotStatus {
    const botId = this.workspaceIdToBotId.get(workspaceId);
    if (!botId) return 'not_configured';
    return this.getBotStatus(botId);
  }

  async reconnectIfActive(workspaceId: string): Promise<void> {
    const botId = this.workspaceIdToBotId.get(workspaceId);
    if (!botId) return;

    const connection = this.connections.get(botId);
    if (!connection) return;

    const workspace = await workspaceStore.get(workspaceId);
    if (!workspace || !this.isFeishuEnabled(workspace)) {
      this.disconnectBot(botId);
      return;
    }

    const bot = botService.getBot(botId);
    if (bot) {
      await this.connectBot(bot);
    } else {
      this.disconnectBot(botId);
    }
  }

  /**
   * Set the active workspace binding and update routing.
   *
   * - When called from a card callback, `botId` and `actorUserId` are provided and
   *   the switch is persisted through `BotService` after an Owner check.
   * - When called from reconnect/fallback paths, only `workspaceId` is provided;
   *   the first bound bot or workspace-embedded config is used.
   */
  async setActiveWorkspace(
    workspaceId: string,
    botId?: string,
    actorUserId?: string,
  ): Promise<void> {
    const workspace = await workspaceStore.get(workspaceId);
    if (!workspace) {
      if (botId && actorUserId) {
        throw new Error(`Workspace ${workspaceId} not found`);
      }
      if (this.activeBotId) this.disconnectBot(this.activeBotId);
      return;
    }

    // Feishu belongs to the bot, not the target workspace. During an explicit
    // bot switch the target cannot report this channel as enabled until after
    // the bot-to-workspace binding has been persisted.
    if (!botId && !this.isFeishuEnabled(workspace)) {
      if (this.activeBotId) this.disconnectBot(this.activeBotId);
      return;
    }

    let bot: Bot | null = null;
    if (botId) {
      bot = botService.getBot(botId);
    }
    if (!bot) {
      const boundBots = botService.listBotsForWorkspace(workspaceId).filter((b) => botService.getChannelSettings(b.id).feishu?.enabled);
      bot = boundBots[0] ?? this.botFromWorkspace(workspace);
    }
    if (!bot) {
      if (this.activeBotId) this.disconnectBot(this.activeBotId);
      return;
    }

    if (botId && actorUserId) {
      botService.setActiveWorkspace(botId, workspaceId, {
        type: 'feishu',
        channelKey: 'feishu',
        channelUserId: actorUserId,
      });
      await wecomBotService.updateConnectionForBot(botId, workspaceId);
    }

    const previousWorkspaceId = this.botIdToWorkspaceId.get(bot.id);
    const existingConnection = this.connections.get(bot.id);
    if (existingConnection) {
      existingConnection.workspaceId = workspaceId;
      this.activeBotId = bot.id;
      if (previousWorkspaceId) {
        this.workspaceIdToBotId.delete(previousWorkspaceId);
      }
      this.workspaceIdToBotId.set(workspaceId, bot.id);
      this.botIdToWorkspaceId.set(bot.id, workspaceId);
      diagLog(`[FeishuBotService] switched bot ${bot.id} to workspace ${workspaceId}`);
    } else {
      await this.connectBot(bot);
      return;
    }

    if (previousWorkspaceId && previousWorkspaceId !== workspaceId) {
      const users = this.listFeishuUsersForWorkspace(previousWorkspaceId);
      const message = `当前机器人已切换到工作空间“${workspace.name}”。你正在进行的任务仍在原工作空间继续。`;
      for (const user of users) {
        this.sendProactiveMessage(bot.id, user.channelUserId, message).catch((err) => {
          diagLog(
            `[FeishuBotService] failed to notify user ${user.channelUserId} of workspace switch:`,
            err,
          );
        });
      }
    }
  }

  /**
   * Update an existing Feishu connection's workspace binding after the active
   * workspace has been changed through the API or another orchestrator. This is
   * a routing-only update: it does not persist the binding and does not create
   * a new Lark client.
   */
  async updateConnectionForBot(botId: string, workspaceId: string): Promise<void> {
    const connection = this.connections.get(botId);
    if (!connection) return;

    const previousWorkspaceId = this.botIdToWorkspaceId.get(botId);
    connection.workspaceId = workspaceId;
    this.activeBotId = botId;
    if (previousWorkspaceId) {
      this.workspaceIdToBotId.delete(previousWorkspaceId);
    }
    if (workspaceId) {
      this.workspaceIdToBotId.set(workspaceId, botId);
      this.botIdToWorkspaceId.set(botId, workspaceId);
    } else {
      this.botIdToWorkspaceId.delete(botId);
    }
  }

  /** Best-effort send a plain-text DM via a bot connection. */
  private async sendProactiveMessage(botId: string, openId: string, message: string): Promise<void> {
    const connection = this.connections.get(botId);
    if (!connection?.larkClient) return;
    await sendPlainTextMessage(connection.larkClient, openId, message);
  }

  /** Build an ephemeral Bot from a workspace's embedded Feishu config. */
  private botFromWorkspace(workspace: Workspace): Bot | null {
    const appId = workspace.settings.feishuAppId?.trim();
    const appSecret = workspace.settings.feishuAppSecret?.trim();
    if (!appId || !appSecret) return null;
    return {
      id: appId,
      name: workspace.name,
      activeWorkspaceId: workspace.id,
      createdAt: workspace.createdAt,
      updatedAt: workspace.updatedAt,
    };
  }

  /**
   * Handle a Feishu bot menu event (`application.bot.menu_v6`).
   *
   * Menu events arrive without a chat-SDK `Thread`, so this entry point takes an
   * explicit `larkClient` (built from the workspace's credentials) and sends all
   * responses to the operator's DM. `openId` (from
   * `operator.operator_id.open_id`) is the trusted identity anchor; all session
   * lookups and creation are scoped to it.
   */
  async handleMenuEvent(
    larkClient: lark.Client,
    workspace: Workspace,
    openId: string,
    eventKey: string | undefined,
  ): Promise<void> {
    const rawKey = (eventKey ?? '').trim();
    const key = this.normalizeMenuEventKey(rawKey);
    diagLog(
      `[FeishuBotService] menu event from=${openId || '(missing)'} rawKey="${rawKey}" normalizedKey="${key}" workspace=${workspace.id}`,
    );

    if (!openId) {
      diagLog('[FeishuBotService] menu event ignored: missing operator open_id');
      return;
    }

    // Defensive: guard against the binding being cleared/disabled between
    // dispatch and handling.
    if (!this.isFeishuEnabled(workspace)) {
      diagLog(`[FeishuBotService] menu event: workspace ${workspace.id} not feishu-enabled`);
      await this.sendMenuText(larkClient, openId, '⚠️ 当前工作空间未启用飞书机器人。');
      return;
    }

    if (key === 'workspace') {
      const botId = this.getBotIdForWorkspace(workspace.id);
      if (!botId || botService.getMember(botId, 'feishu', openId)?.roleKey !== 'owner') {
        return this.sendMenuText(larkClient, openId, '你没有权限切换工作空间。');
      }
      return this.sendMenuCard(larkClient, openId, buildWorkspaceListCard(botId, await workspaceStore.list(), workspace.id));
    }
    if (key === 'status') {
      return this.sendMenuText(larkClient, openId, await this.statusText(workspace, openId));
    }
    if (key !== 'resume' && key !== 'new' && key !== 'clear' && key !== 'stop') {
      diagLog(`[FeishuBotService] menu event: unknown normalizedKey="${key}" (rawKey="${rawKey}")`);
      await this.sendMenuText(larkClient, openId, '⚠️ 未知的菜单操作。');
      return;
    }

    diagLog(`[FeishuBotService] menu event: processing normalizedKey="${key}" for ${openId}`);
    await this.runForUser(openId, async () => {
      if (key === 'resume') {
        diagLog(`[FeishuBotService] menu event: sending session-list card for ${openId}`);
        await this.sendSessionListCard(larkClient, workspace, openId);
      } else if (key === 'stop') {
        diagLog(`[FeishuBotService] menu event: stopping turn for ${openId}`);
        await this.handleMenuStopCommand(larkClient, workspace, openId);
      } else {
        diagLog(`[FeishuBotService] menu event: creating new session for ${openId}`);
        await this.createAndNotifyNewSession(larkClient, workspace, openId);
      }
      diagLog(`[FeishuBotService] menu event: completed normalizedKey="${key}" for ${openId}`);
    });
  }

  /** Strip a leading slash so menu keys configured as "/resume" match "resume". */
  private normalizeMenuEventKey(key: string): string {
    return key.startsWith('/') ? key.slice(1) : key;
  }

  /** Recognize /new, /new <title>, /clear, /clear <title> as new-session commands. */
  private isNewSessionCommand(text: string): boolean {
    return text === '/new' || text.startsWith('/new ') || text === '/clear' || text.startsWith('/clear ');
  }

  private isFeishuEnabled(workspace: Workspace): boolean {
    // In the decoupled bot architecture, Feishu is enabled at the bot level.
    // Keep the legacy workspace flag as a fallback for pre-migration setups.
    if (workspace.settings.feishuBotEnabled) return true;
    return botService.listBotsForWorkspace(workspace.id).some((b) => botService.getChannelSettings(b.id).feishu?.enabled);
  }

  private createDispatchHandler(): DirectMessageHandler & MentionHandler {
    return async (thread: Thread, message: Message) => {
      if (!thread.isDM) return;

      const feishuUserId = message.author.userId;
      const text = (message.text ?? '').trim();
      diagLog(`[FeishuBotService] recv message from=${feishuUserId} len=${text.length} threadId=${thread.id}`);

      const connection = this.getActiveConnection();
      const workspaceId = connection?.workspaceId;
      if (workspaceId) {
        const firstMessage = !botService.getMember(connection.botId, 'feishu', feishuUserId);
        this.ensureFeishuUser(workspaceId, feishuUserId);
        // Update the user's last-seen timestamp in the unified store; this keeps
        // Feishu user discovery tests and workspace APIs that read firstSeenAt /
        // lastSeenAt working after the legacy table was dropped.
        this.touchFeishuUser(workspaceId, feishuUserId);
        void feishuUserResolver.resolveOnMessage(workspaceId, feishuUserId, connection.larkClient);

        // Auto-add first-time messengers as normal bot members.
        this.ensureBotUser(connection.botId, 'feishu', feishuUserId);
        // Only legacy/manual channels can promote the first sender. Missing
        // scanner identity must never give a stranger owner privileges.
        try {
          const config = botService.getChannelSettings(connection.botId).feishu;
          if (!config?.scanned) botService.autoAssignOwnerIfAbsent(connection.botId, 'feishu', feishuUserId);
          if (firstMessage && config?.autoMenu) {
            void provisionFeishuMenu(connection.botId, feishuUserId).catch(() => {
              diagLog('[FeishuBotService] personal menu unavailable');
            });
          }
        } catch (err) {
          console.error(`[FeishuBotService] failed to auto-assign owner ${feishuUserId} for bot ${connection.botId}:`, err);
        }
      }

      diagLog(
        `[FeishuBotService] dispatch from=${feishuUserId} text=${text.slice(0, 80)} threadId=${thread.id}`,
      );

      try {
        if (text === '/workspace') {
          await this.runForUser(feishuUserId, () => this.handleWorkspaceCommand(thread, feishuUserId));
        } else if (text === '/resume') {
          await this.runForUser(feishuUserId, () => this.handleSessionCommand(thread, feishuUserId));
        } else if (text === '/stop') {
          await this.runForUser(feishuUserId, () => this.handleStopCommand(thread, feishuUserId));
        } else if (text === '/status') {
          await this.runForUser(feishuUserId, () => this.handleStatusCommand(thread, feishuUserId));
        } else if (this.isNewSessionCommand(text)) {
          await this.runForUser(feishuUserId, () => this.handleNewSessionCommand(thread, feishuUserId, text));
        } else {
          await this.runForUser(feishuUserId, () => this.handleChatMessage(thread, feishuUserId, text));
        }
      } catch (err) {
        console.error('[FeishuBotService] dispatch error:', err);
        await this.safePostText(thread, '⚠️ 处理消息时出错，请稍后重试。');
      }
    };
  }

  private async runForUser(feishuUserId: string, task: () => Promise<unknown>): Promise<void> {
    const key = JSON.stringify([this.getActiveConnection()?.botId, feishuUserId]);
    const previous = this.userQueues.get(key) ?? Promise.resolve();
    const next = previous.then(task).catch((err) => {
      console.error(`[FeishuBotService] user queue error for ${feishuUserId}:`, err);
    });
    this.userQueues.set(key, next);
    await next;
    if (this.userQueues.get(key) === next) this.userQueues.delete(key);
  }

  private async handleCardAction(event: CardActionEvent, thread?: Thread): Promise<CardActionResponse | void> {
    const { action, messageId, operator: { openId } } = event;
    const reply = (text: string) => this.safePostActionResponse(openId, text, thread);
    const payload = this.parseCardActionValue(action.value);
    if (!this.isCardActionPayload(payload)) {
      await reply('无法解析卡片操作。');
      return;
    }

    const origin = this.eventConnection.getStore();
    if (origin && ((payload.botId && payload.botId !== origin.botId) ||
        (payload.action !== 'select_workspace' && payload.workspaceId !== origin.workspaceId))) {
      await reply('此卡片已失效，请重新打开。');
      return;
    }
    if (payload.action === 'select_workspace' && action.name === 'submit_workspace') {
      const workspaceId = action.formValue?.workspaceId;
      if (typeof workspaceId !== 'string' || !workspaceId) {
        await reply('无法解析工作空间选择。');
        return;
      }
      payload.workspaceId = workspaceId;
    }

    if (payload.action === 'select_session') {
      const sessionId = payload.sessionId || action.formValue?.sessionId;
      if (typeof sessionId !== 'string' || !sessionId) {
        await reply('无法解析会话选择。');
        return;
      }
      payload.sessionId = sessionId;
    }

    try {
      const result = await feishuCardActionHandler.handle(openId, payload, {
        setActiveWorkspace: (workspaceId: string, botId: string, actorUserId: string) =>
          this.setActiveWorkspace(workspaceId, botId, actorUserId),
        beforeDecisionResolve: (sessionId, decision) => {
          this.activeStreamReplies.get(sessionId)?.setStatus(
            decision === 'deny'
              ? '\n\n已记录你的拒绝，继续处理…'
              : '\n\n已确认，继续处理…',
          );
        },
      });
      if (result.terminalCard && result.toast.type === 'success') {
        return {
          toast: result.toast,
          card: { type: 'raw', data: result.terminalCard },
        };
      }
      if (result.toast.content) await reply(result.toast.content);
      if (payload.action === 'select_session' && result.toast.type === 'success') {
        const response = await this.buildSelectSessionActionResponse(messageId, payload.workspaceId, openId);
        await this.patchSessionListCardInactive(messageId, payload.workspaceId, openId);
        return response;
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      diagLog(`[FeishuBotService] card action handler error: ${message}`);
      await reply('处理操作失败，请稍后重试。');
    }
  }

  private async patchSessionListCardInactive(
    messageId: string,
    workspaceId: string,
    openId: string,
  ): Promise<void> {
    const larkClient = this.getActiveConnection()?.larkClient;
    if (!larkClient) return;

    const workspace = await workspaceStore.get(workspaceId);
    if (!workspace) return;

    const cardId = this.sessionListCardIds.get(messageId);
    if (!cardId) {
      diagLog(`[FeishuBotService] no cardId tracked for message=${messageId}, falling back to message patch`);
      await this.patchSessionListCardInactiveByMessage(messageId, workspace, openId);
      return;
    }

    const sessions = await this.collectSessionList(workspace, openId);
    if (sessions.length === 0) return;

    const form = buildSessionListFormElement(sessions, true);

    try {
      await larkClient.cardkit.v1.cardElement.update({
        path: { card_id: cardId, element_id: SESSION_FORM_ELEMENT_ID },
        data: {
          element: JSON.stringify(form),
          sequence: this.nextCardUpdateSequence(cardId),
          uuid: randomUUID(),
        },
      });
      diagLog(`[FeishuBotService] updated session-list card form disabled for card=${cardId}`);
    } catch (err) {
      diagLog(
        `[FeishuBotService] failed to update session-list card form: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private async patchSessionListCardInactiveByMessage(
    messageId: string,
    workspace: Workspace,
    openId: string,
  ): Promise<void> {
    const larkClient = this.getActiveConnection()?.larkClient;
    if (!larkClient) return;

    const sessions = await this.collectSessionList(workspace, openId);
    const card = buildDisabledSessionListCard(workspace.name, sessions);

    try {
      await larkClient.im.v1.message.patch({
        path: { message_id: messageId },
        data: { content: JSON.stringify(card) },
      });
      diagLog(`[FeishuBotService] patched session-list card inactive for message=${messageId}`);
    } catch (err) {
      diagLog(`[FeishuBotService] failed to patch session-list card: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async buildSelectSessionActionResponse(
    messageId: string,
    workspaceId: string,
    openId: string,
  ): Promise<CardActionResponse> {
    const workspace = await workspaceStore.get(workspaceId);
    if (!workspace) {
      diagLog(`[FeishuBotService] cannot build action response: workspace ${workspaceId} not found`);
      return {};
    }
    const sessions = await this.collectSessionList(workspace, openId);
    const disabledCard = buildDisabledSessionListCard(workspace.name, sessions);
    return {
      toast: {
        type: 'success',
        content: '会话已切换。',
      },
      card: {
        type: 'raw',
        data: disabledCard,
      },
    };
  }

  private nextCardUpdateSequence(cardId: string): number {
    const next = (this.cardUpdateSequences.get(cardId) ?? 0) + 1;
    this.cardUpdateSequences.set(cardId, next);
    return next;
  }

  private parseCardActionValue(raw: unknown): Record<string, unknown> | null {
    if (raw && typeof raw === 'object') {
      return raw as Record<string, unknown>;
    }
    if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return parsed as Record<string, unknown>;
        }
      } catch {
        // ignore malformed JSON
      }
    }
    return null;
  }

  private isCardActionPayload(payload: unknown): payload is CardActionPayload {
    if (!payload || typeof payload !== 'object') return false;
    const record = payload as Record<string, unknown>;
    return (
      typeof record.action === 'string' &&
      typeof record.workspaceId === 'string'
    );
  }

  private async safePostActionResponse(openId: string, text: string, thread?: Thread): Promise<void> {
    if (thread) {
      try {
        await thread.post(text);
        return;
      } catch (err) {
        diagLog('[FeishuBotService] failed to post action response to thread:', err);
      }
    }

    const larkClient = this.getActiveConnection()?.larkClient;
    if (!larkClient || !openId) {
      diagLog('[FeishuBotService] no thread or larkClient available to send action response');
      return;
    }

    try {
      await sendPlainTextMessage(larkClient, openId, text);
    } catch (err) {
      console.error('[FeishuBotService] failed to send action response:', err);
    }
  }

  private async handleWorkspaceCommand(thread: Thread, feishuUserId: string): Promise<void> {
    const workspace = await this.requireActiveWorkspace(thread);
    if (!workspace) return;

    const connection = this.getActiveConnection();
    if (!connection) {
      await this.safePostText(thread, '机器人尚未建立连接，请稍后重试。');
      return;
    }

    if (botService.getMember(connection.botId, 'feishu', feishuUserId)?.roleKey !== 'owner') {
      await this.safePostText(thread, '你没有权限切换工作空间。');
      return;
    }

    const workspaces = await workspaceStore.list();
    const card = buildWorkspaceListCard(connection.botId, workspaces, connection.workspaceId);
    await this.sendCardToThread(thread, feishuUserId, card);
  }

  private async handleSessionCommand(thread: Thread, feishuUserId: string): Promise<void> {
    const workspace = await this.requireActiveWorkspace(thread);
    if (!workspace) return;

    const sessions = await this.collectSessionList(workspace, feishuUserId);
    const card = buildSessionListCard(workspace.name, sessions);
    await this.sendSessionListCardToThread(thread, feishuUserId, card);
  }

  private async handleStopCommand(thread: Thread, feishuUserId: string): Promise<void> {
    const workspace = await this.requireActiveWorkspace(thread);
    if (!workspace) return;

    const sessionId = this.getActiveSessionForUser(workspace.id, feishuUserId);
    if (!sessionId) {
      await this.safePostText(thread, '没有活跃的会话可中断。请运行 /resume 选择会话。');
      return;
    }

    await this.stopTurn(sessionId, (text) => this.safePostText(thread, text));
  }

  private async handleStatusCommand(thread: Thread, feishuUserId: string): Promise<void> {
    const workspace = await this.requireActiveWorkspace(thread);
    if (!workspace) return;
    await this.safePostText(thread, await this.statusText(workspace, feishuUserId));
  }

  private async statusText(workspace: Workspace, feishuUserId: string): Promise<string> {
    const sessionId = this.getActiveSessionForUser(workspace.id, feishuUserId);
    let sessionName = '暂无活跃会话';
    if (sessionId) {
      try {
        const session = await chatService.getSession(sessionId, workspace.id);
        if (session) {
          sessionName = session.customTitle ?? session.name ?? sessionId;
        }
      } catch (err) {
        console.error('[FeishuBotService] failed to read session for /status:', err);
        sessionName = '读取会话失败';
      }
    }

    return `当前工作空间：${workspace.name}\n当前会话：${sessionName}`;
  }

  private async handleMenuStopCommand(
    larkClient: lark.Client,
    workspace: Workspace,
    openId: string,
  ): Promise<void> {
    const sessionId = this.getActiveSessionForUser(workspace.id, openId);
    if (!sessionId) {
      await this.sendMenuText(larkClient, openId, '没有活跃的会话可中断。请运行 /resume 选择会话。');
      return;
    }

    await this.stopTurn(sessionId, (text) => this.sendMenuText(larkClient, openId, text));
  }

  private async stopTurn(
    sessionId: string,
    sendText: (text: string) => Promise<void>,
  ): Promise<void> {
    const runtime = chatService.getRuntimeIfExists(sessionId);
    // Turn-only gate (KTD-6): background tasks alone do not count, so /stop
    // never interrupts an idle query while a task keeps running.
    if (!runtime || !runtime.isTurnActive()) {
      await sendText('当前没有正在进行的对话。');
      return;
    }

    try {
      const streamReply = this.activeStreamReplies.get(sessionId);
      const interrupted = streamReply?.interrupt('已中断') ?? false;
      await runtime.interrupt();
      runtime.cancelPendingApprovals('Turn interrupted by user.');
      if (!interrupted) {
        await sendText('已中断');
      }
    } catch (err) {
      console.error('[FeishuBotService] failed to interrupt session:', err);
      await sendText('⚠️ 中断会话失败，请稍后重试。');
    }
  }

  private async getOrCreateSession(
    workspace: Workspace,
    feishuUserId: string,
  ): Promise<{ sessionId: string; isNew: boolean }> {
    const activeSessionId = this.getActiveSessionForUser(workspace.id, feishuUserId);
    if (activeSessionId) {
      const session = await chatService.getSession(activeSessionId, workspace.id);
      if (session) {
        return { sessionId: activeSessionId, isNew: false };
      }
    }

    const botId = this.getBotIdForWorkspace(workspace.id);
    const session = await createFeishuSessionForUser(workspace, feishuUserId, undefined, botId);

    return { sessionId: session.id, isNew: true };
  }

  private async handleNewSessionCommand(
    thread: Thread,
    feishuUserId: string,
    text: string,
  ): Promise<void> {
    const workspace = await this.requireActiveWorkspace(thread);
    if (!workspace) return;

    let title = '';
    const firstSpace = text.indexOf(' ');
    if (firstSpace !== -1) {
      title = text.slice(firstSpace + 1).trim();
    }

    if (!title) {
      title = feishuUserId;
    }

    try {
      const botId = this.getBotIdForWorkspace(workspace.id);
      await createFeishuSessionForUser(workspace, feishuUserId, title, botId);
      await this.safePostText(thread, `已创建新会话：${title}`);
    } catch (err) {
      console.error('[FeishuBotService] failed to create session via /new:', err);
      await this.safePostText(thread, '⚠️ 创建会话失败，请稍后重试。');
    }
  }

  private async handleChatMessage(thread: Thread, feishuUserId: string, text: string): Promise<void> {
    if (!text) return;

    const workspace = await this.requireActiveWorkspace(thread);
    if (!workspace) return;

    let sessionId: string;
    let initialHint: string | undefined;
    try {
      const result = await this.getOrCreateSession(workspace, feishuUserId);
      sessionId = result.sessionId;
      if (result.isNew) {
        initialHint = '已为你创建新会话。发送 /resume 可切换会话，发送 /new 或 /clear 可创建新会话。';
      }
    } catch (err) {
      console.error('[FeishuBotService] failed to get or create session:', err);
      await this.safePostText(thread, '⚠️ 创建会话失败，请稍后重试。');
      return;
    }

    const larkClient = this.getActiveConnection()?.larkClient;
    if (!larkClient) return;

    const reply = new FeishuStreamReply(
      thread,
      larkClient,
      feishuUserId,
      workspace.id,
      sessionId,
      {
        initialHint,
        onCardDeliveryFailure: (requestId) => {
          const activeRuntime = chatService.getRuntimeIfExists(sessionId);
          activeRuntime?.resolveApproval(requestId, {
            behavior: 'deny',
            message: 'The Feishu decision card could not be delivered.',
          });
        },
      },
    );

    let handler: ((id: number, event: SseEvent) => void) & { cleanup: () => void } | undefined;
    let finalize: (() => Promise<void>) | undefined;

    try {
      const handle = await reply.start({
        onFinalized: () => {
          this.activeStreamReplies.delete(sessionId);
        },
        onCleanup: () => {
          this.activeStreamReplies.delete(sessionId);
        },
      });
      handler = handle.handler;
      finalize = handle.finalize;
      this.activeStreamReplies.set(sessionId, handle);
    } catch (err) {
      console.error('[FeishuBotService] failed to start streaming reply:', err);
      await this.safePostText(thread, '⚠️ 发送消息失败，请稍后重试。');
      return;
    }

    try {
      await chatService.pushMessage(sessionId, workspace.id, text, true, handler, feishuUserId);
    } catch (err) {
      handler.cleanup();
      await finalize();
      console.error('[FeishuBotService] pushMessage error:', err);
      await this.safePostText(thread, '⚠️ 发送消息失败，请稍后重试。');
      return;
    }

    // chatService.pushMessage only ENQUEUES the user message — it returns as
    // soon as the message is queued, NOT when the assistant turn completes
    // (runtime.pushMessage just calls input.push). The assistant streams its
    // events asynchronously afterwards. So we must NOT finalize here: doing so
    // would race the turn, freeze the card on the hint with empty content, and
    // drop every subsequent text_delta (handleEvent ignores events once
    // finalized). FeishuStreamReply finalizes itself when the turn's `result`
    // (or error_note / interrupted) event arrives. Returning now also lets the
    // per-user queue advance, so the user can still run /resume or /stop while
    // a turn — or a pending approval — is in flight.
  }

  private async requireActiveWorkspace(thread: Thread): Promise<Workspace | null> {
    const connection = this.getActiveConnection();
    const activeWorkspaceId = connection?.workspaceId;
    if (!activeWorkspaceId) {
      await this.safePostText(thread, '机器人尚未绑定工作空间，请联系管理员运行 /workspace 进行设置。');
      return null;
    }

    const workspace = await workspaceStore.get(activeWorkspaceId);
    if (!workspace || !this.isFeishuEnabled(workspace)) {
      await this.safePostText(thread, '当前绑定的工作空间已失效，请联系管理员重新设置。');
      return null;
    }

    return workspace;
  }

  private async safePostText(thread: Thread, text: string): Promise<void> {
    try {
      await thread.post(text);
    } catch (err) {
      console.error('[FeishuBotService] failed to post text:', err);
    }
  }

  private async sendCardToThread(thread: Thread, openId: string, card: FeishuCard): Promise<void> {
    const larkClient = this.getActiveConnection()?.larkClient;
    if (!openId || !larkClient) return;
    try {
      await larkClient.im.v1.message.create({
        params: { receive_id_type: 'open_id' },
        data: {
          receive_id: openId,
          msg_type: 'interactive',
          content: JSON.stringify(card),
        },
      });
    } catch (err) {
      console.error('[FeishuBotService] failed to send card:', err);
      await this.safePostText(thread, '发送卡片失败，请稍后重试。');
    }
  }

  private async sendSessionListCardToThread(
    thread: Thread,
    openId: string,
    card: FeishuCard,
  ): Promise<void> {
    const larkClient = this.getActiveConnection()?.larkClient;
    if (!openId || !larkClient) return;
    const result = await this.createAndSendCardKitCard(larkClient, openId, card);
    if (!result) {
      await this.safePostText(thread, '发送卡片失败，请稍后重试。');
    }
  }

  private async createAndSendCardKitCard(
    larkClient: lark.Client,
    openId: string,
    card: FeishuCard,
  ): Promise<{ cardId: string; messageId: string } | null> {
    try {
      const createRes = (await larkClient.cardkit.v1.card.create({
        data: { type: 'card_json', data: JSON.stringify(card) },
      })) as unknown;
      const cardId = (createRes as { data?: { card_id?: string } }).data?.card_id;
      if (!cardId) {
        diagLog('[FeishuBotService] cardkit.v1.card.create returned no card_id');
        return null;
      }

      const sendRes = (await larkClient.im.v1.message.create({
        params: { receive_id_type: 'open_id' },
        data: {
          receive_id: openId,
          msg_type: 'interactive',
          content: JSON.stringify({ type: 'card', data: { card_id: cardId } }),
        },
      })) as unknown;
      const messageId = (sendRes as { data?: { message_id?: string } }).data?.message_id;
      if (!messageId) {
        diagLog('[FeishuBotService] im.v1.message.create returned no message_id');
        return null;
      }

      this.sessionListCardIds.set(messageId, cardId);
      return { cardId, messageId };
    } catch (err) {
      console.error('[FeishuBotService] failed to create/send CardKit card:', err);
      return null;
    }
  }

  /**
   * Collect the Feishu sessions owned by a user for the session-list card.
   * Shared by the `/resume` text command (Thread-based send) and the
   * "resume" bot menu (DM-based send).
   */
  private async collectSessionList(
    workspace: Workspace,
    openId: string,
  ): Promise<Array<{ session: ChatSession; isActive: boolean }>> {
    const sessionRows = this.listUserSessions(workspace.id, openId);
    const activeSessionId = this.getActiveSessionForUser(workspace.id, openId);

    const sessions: Array<{ session: ChatSession; isActive: boolean }> = [];
    for (const row of sessionRows) {
      const session = await chatService.getSession(row.sessionId, workspace.id);
      if (session) {
        sessions.push({ session, isActive: session.id === activeSessionId });
      }
    }
    return sessions;
  }

  /** Menu handler: send the session-list card to the operator's DM. */
  private async sendSessionListCard(
    larkClient: lark.Client,
    workspace: Workspace,
    openId: string,
  ): Promise<void> {
    const sessions = await this.collectSessionList(workspace, openId);
    const card = buildSessionListCard(workspace.name, sessions);
    const result = await this.createAndSendCardKitCard(larkClient, openId, card);
    if (result) {
      diagLog(
        `[FeishuBotService] menu: sent session-list card (${sessions.length} sessions) to ${openId}`,
      );
    } else {
      await this.sendMenuText(larkClient, openId, '发送会话列表卡片失败，请稍后重试。');
    }
  }

  /** Menu handler: create a session and notify the operator via DM. */
  private async createAndNotifyNewSession(
    larkClient: lark.Client,
    workspace: Workspace,
    openId: string,
  ): Promise<void> {
    try {
      const botId = this.getBotIdForWorkspace(workspace.id);
      const session = await createFeishuSessionForUser(workspace, openId, undefined, botId);
      await this.sendMenuText(larkClient, openId, `已创建新会话：${openId}`);
      diagLog(`[FeishuBotService] menu: created session ${session.id} and notified ${openId}`);
    } catch (err) {
      console.error('[FeishuBotService] failed to create session via menu:', err);
      await this.sendMenuText(larkClient, openId, '⚠️ 创建会话失败，请稍后重试。');
    }
  }

  /** Send a plain-text DM to a Feishu user via the menu handler's client. */
  private async sendMenuText(larkClient: lark.Client, openId: string, text: string): Promise<void> {
    if (!openId) return;
    try {
      await sendPlainTextMessage(larkClient, openId, text);
    } catch (err) {
      diagLog(`[FeishuBotService] failed to send menu text to ${openId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Send an interactive-card DM to a Feishu user via the menu handler's client. */
  private async sendMenuCard(larkClient: lark.Client, openId: string, card: FeishuCard): Promise<void> {
    if (!openId) return;
    try {
      await larkClient.im.v1.message.create({
        params: { receive_id_type: 'open_id' },
        data: {
          receive_id: openId,
          msg_type: 'interactive',
          content: JSON.stringify(card),
        },
      });
    } catch (err) {
      diagLog(`[FeishuBotService] failed to send menu card to ${openId}: ${err instanceof Error ? err.message : String(err)}`);
      await this.sendMenuText(larkClient, openId, '发送卡片失败，请稍后重试。');
    }
  }
}

export const feishuBotService = new FeishuBotService();
