import { EventEmitter } from 'node:events';
import { store as defaultStore, type SqliteStore } from '../storage/sqlite-store.js';
import { chatService } from './chat-service.js';
import { buildGoalPrompt, GOAL_BLOCKED_PREFIX, GOAL_COMPLETE_MARKER } from './goal-wrapper.js';
import { redactSensitiveText } from '../utils/sensitive-text.js';
import type { Todo } from '../models/todo.js';
import type { TodoRun } from '../models/todo-run.js';
import type { ChatSession } from '../models/session.js';
import type { SseEvent } from '../types/message.js';

export type TodoExecutionErrorCode = 'NOT_FOUND' | 'CONFLICT' | 'INVALID';

export class TodoExecutionError extends Error {
  constructor(public code: TodoExecutionErrorCode, message: string) {
    super(message);
  }
}

interface ChatLike {
  createSession(input: { workspaceId: string; name: string; source?: string; approvalMode?: string; botId?: string; backend?: string }): Promise<ChatSession>;
  pushMessage(sessionId: string, workspaceId: string, message: string, isBotSession?: boolean,
    handler?: (id: number, event: SseEvent) => void): Promise<void>;
}

export interface TodoRunEvent {
  todoId: string;
  todoText: string;
  workspaceId: string;
  run: TodoRun;
  approval?: Extract<SseEvent, { type: 'pending_approval' }>;
}

export function emitTodoRun(todo: Todo, run: TodoRun): void {
  if (!todo.workspaceId) return;
  todoRunEvents.emit(run.status === 'running' ? 'run-started' : 'run-finished', {
    todoId: todo.id, todoText: todo.text, workspaceId: todo.workspaceId, run,
  } satisfies TodoRunEvent);
}

function errorText(error: unknown): string {
  if (Array.isArray(error)) return error.map(errorText).filter(Boolean).join('\n');
  if (typeof error === 'string') return error.trim();
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message.trim();
  }
  return '';
}

function runOutcome(event: Extract<SseEvent, { type: 'result' }>, lastAssistantText: string) {
  const text = (typeof event.result === 'string' && event.result.trim()) || lastAssistantText.trim();
  const lines = text.split(/\r?\n/);
  const blocked = lines.find(line => line.trim().startsWith(GOAL_BLOCKED_PREFIX));
  const result = lines.filter(line => line.trim() !== GOAL_COMPLETE_MARKER && line !== blocked).join('\n').trim();
  if (event.isError || event.subtype?.startsWith('error')) {
    return { reason: errorText(event.errors) || text || event.terminalReason || (event.subtype !== 'success' && event.subtype) || '执行失败' };
  }
  if (blocked) {
    const cause = blocked.trim().slice(GOAL_BLOCKED_PREFIX.length).replace(/^[：:\s]+/, '');
    return { reason: cause || result || '任务受阻，未能完成' };
  }
  return { resultText: result };
}

/** Single owner for manual and automatic execution. A Todo's status is never
 * settled here: a Run outcome is operational history, not human completion. */
export class TodoExecutionService {
  private readonly inFlight = new Set<string>();
  private chatOverride?: ChatLike;

  constructor(private readonly store: SqliteStore = defaultStore, chat?: ChatLike) {
    this.chatOverride = chat;
  }

  private chat(): ChatLike {
    if (!this.chatOverride) this.chatOverride = chatService as unknown as ChatLike;
    return this.chatOverride;
  }

  async runNow(todoId: string, fireAt = new Date().toISOString()): Promise<TodoRun> {
    const todo = this.store.getTodoById(todoId);
    if (!todo || todo.deletedAt) throw new TodoExecutionError('NOT_FOUND', 'Todo not found');
    if (todo.status !== 'pending') throw new TodoExecutionError('CONFLICT', 'Todo must be pending to run');
    if (!todo.workspaceId) throw new TodoExecutionError('INVALID', 'workspaceId is required before this Todo can run');
    if (this.inFlight.has(todo.id) || this.store.hasRunningTodoRun(todo.id)) {
      throw new TodoExecutionError('CONFLICT', '该任务已有执行中的会话，请等待上次执行结束。');
    }
    this.inFlight.add(todo.id);
    try {
      return await this.start(todo, fireAt);
    } finally {
      this.inFlight.delete(todo.id);
    }
  }

  private async start(todo: Todo, fireAt: string): Promise<TodoRun> {
    const instruction = todo.instruction?.trim() || todo.content?.trim() || todo.text;
    const snapshot = buildGoalPrompt(instruction) + (todo.wecomBotId
      ? '\n5. 在最终回复中写明执行结果或失败原因，系统会自动将回复发送给企业微信发起人，无需另行发送。'
      : '');
    const now = new Date().toISOString();
    let run: TodoRun;
    let session: ChatSession;
    try {
      const botId = todo.wecomBotId;
      const channel = botId && this.store.getBotChannelByKey(botId, 'wecom');
      const owner = channel && todo.wecomRecipient
        ? this.store.getBotUserByChannelIdentity(channel.botId, channel.id, todo.wecomRecipient)
        : null;
      if (botId && (!owner || this.store.getBot(botId)?.activeWorkspaceId !== todo.workspaceId)) {
        throw new Error('原企业微信机器人或发起人已不属于该工作区，请检查机器人绑定和成员权限。');
      }
      session = await this.chat().createSession({
        workspaceId: todo.workspaceId!,
        name: `${todo.text} · ${fireAt.slice(0, 16).replace('T', ' ')}`,
        source: !owner && todo.executionType === 'manual' ? 'todo' : 'scheduled',
        // Keep the bot permission gate that authorized creation, even when
        // the desktop default changes to a different backend before firing.
        ...(owner ? { botId: owner.botId, backend: 'claude', approvalMode: 'manual' } : { approvalMode: 'auto' }),
      });
      run = this.store.runInTransaction(() => {
        // Attribute the run without switching the user's active chat.
        if (owner) this.store.addUserSession(todo.workspaceId!, session.id, owner.id);
        if (!this.store.linkTodoToSession(todo.id, session.id)) throw new Error('任务已删除');
        return this.store.createTodoRun({
          todoId: todo.id, sessionId: session.id, status: 'running', fireAt, startedAt: now, instructionSnapshot: snapshot,
        });
      });
    } catch (error) {
      if (!this.store.getTodoById(todo.id)) throw error;
      run = this.store.createTodoRun({
        todoId: todo.id, status: 'failed', fireAt, endedAt: new Date().toISOString(),
        reason: redactSensitiveText(errorText(error) || '启动任务失败'), instructionSnapshot: snapshot,
      });
      emitTodoRun(todo, run);
      return run;
    }

    emitTodoRun(todo, run);
    let settled = false;
    let lastAssistantText = '';
    const notifiedApprovals = new Set<string>();
    const settle = ({ reason, resultText }: { reason?: string; resultText?: string }): void => {
      if (settled) return;
      settled = true;
      lastAssistantText = '';
      // A late stream must not resurrect a deleted or already settled run.
      if (this.store.getTodoRun(run.id)?.status !== 'running') return;
      const updated = this.store.updateTodoRun(run.id, {
        status: reason ? 'failed' : 'succeeded', endedAt: new Date().toISOString(),
        reason: reason ? redactSensitiveText(reason) : null,
        resultText: resultText ? redactSensitiveText(resultText) : null,
      });
      if (updated) emitTodoRun(todo, updated);
    };
    const onEvent = (_id: number, event: SseEvent): void => {
      if (settled) return;
      if (event.type === 'assistant_start') lastAssistantText = '';
      if (event.type === 'text_delta') lastAssistantText += event.text;
      if (event.type === 'pending_approval' && todo.wecomBotId && !notifiedApprovals.has(event.requestId)) {
        notifiedApprovals.add(event.requestId);
        todoRunEvents.emit('run-approval', {
          todoId: todo.id, todoText: todo.text, workspaceId: todo.workspaceId!, run, approval: event,
        } satisfies TodoRunEvent);
      }
      if (event.type === 'result') settle(runOutcome(event, lastAssistantText));
      if (event.type === 'session_activity' && event.interruption?.foregroundInterrupted) {
        settle({ reason: event.interruption.message || '任务执行被中断' });
      }
      if (event.type === 'interrupted') settle({ reason: '任务执行被中断' });
      if (event.type === 'done') settle({ reason: '执行会话已结束，未收到结果' });
      if (event.type === 'error') settle({ reason: event.message || '执行失败' });
      if (event.type === 'error_note' && event.text.startsWith('Stream error:')) settle({ reason: event.text });
    };
    const failedToPush = (error: unknown) => settle({ reason: errorText(error) || '发送执行指令失败' });
    try {
      this.chat().pushMessage(session.id, todo.workspaceId!, snapshot, !!todo.wecomBotId, onEvent).catch(failedToPush);
    } catch (error) {
      failedToPush(error);
    }
    return run;
  }
}

export const todoRunEvents = new EventEmitter();
todoRunEvents.setMaxListeners(50);
export const todoExecutionService = new TodoExecutionService();
