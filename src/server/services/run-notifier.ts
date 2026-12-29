import { store as defaultStore, type SqliteStore } from '../storage/sqlite-store.js';
import { todoRunEvents, type TodoRunEvent } from './todo-execution-service.js';
import { schedulerEvents, type SchedulerRunEvent } from './scheduler-service.js';
import { wecomBotService } from './wecom-bot-service.js';
import { diagLog } from '../utils/diag-logger.js';
import { splitWecomMessage } from '../utils/wecom-message-split.js';
import { redactSensitiveText } from '../utils/sensitive-text.js';
import { summarizeBotToolOperation } from '../utils/bot-tool-presentation.js';
import { buildEscalationNoticeCard, buildToolApprovalCard } from './wecom-template-card.js';

const SUMMARY_MAX_CHARS = 500;
const RETRY_INTERVAL_MS = 5_000;
const MAX_ATTEMPTS = 12;

interface WecomSenderLike {
  sendScheduledTaskSummary(workspaceId: string, wecomUserId: string, markdown: string, botId?: string): Promise<boolean>;
  sendSessionTemplateCard?: typeof wecomBotService.sendSessionTemplateCard;
}

interface RunNotifierDeps {
  store?: SqliteStore;
  wecomSender?: WecomSenderLike;
  now?: () => number;
}

function requesterMessage({ run, todoText }: TodoRunEvent): string {
  const title = redactSensitiveText(todoText);
  const time = new Date(run.startedAt ?? run.fireAt).toLocaleString('zh-CN', { hour12: false });
  const elapsed = run.startedAt && run.endedAt
    ? ` · 耗时 ${Math.max(0, Math.round((Date.parse(run.endedAt) - Date.parse(run.startedAt)) / 1000))} 秒` : '';
  const detail = `${title}\n> ${time}${elapsed}`;
  switch (run.status) {
    case 'running': return `**定时任务开始执行**：${detail}`;
    case 'succeeded': return `**定时任务执行成功**：${detail}\n\n${run.resultText || '任务已完成，未返回文字结果。'}`;
    case 'failed': return `**定时任务执行失败**：${detail}\n\n失败原因：${run.reason || '未返回具体原因'}`;
    case 'missed': return `**定时任务已错过**：${detail}\n\n${run.reason}`;
    case 'skipped': return `**定时任务已跳过**：${detail}\n\n${run.reason}`;
  }
}

/** Send bot-created tasks directly to their requester, independently of the
 * active chat. Manually configured summaries keep their existing audience. */
export class RunNotifier {
  private readonly store: SqliteStore;
  private readonly wecomSender: WecomSenderLike;
  private readonly now: () => number;
  private timer?: NodeJS.Timeout;
  private readonly sending = new Set<string>();
  private readonly onRunEvent = (event: TodoRunEvent): void => {
    void this.handleRunEvent(event).catch((err) => {
      console.error('[RunNotifier] failed to deliver run summary:', err);
      diagLog(`[RunNotifier] delivery error: ${err}`);
    });
  };
  /** Compatibility listener while pre-unification scheduler tests and old
   * external clients still emit the previous event shape. */
  private readonly onLegacyRunFinished = (event: SchedulerRunEvent): void => {
    void this.handleLegacyRunFinished(event).catch((err) => {
      console.error('[RunNotifier] failed to deliver legacy run summary:', err);
    });
  };

  constructor(deps: RunNotifierDeps = {}) {
    this.store = deps.store ?? defaultStore;
    this.wecomSender = deps.wecomSender ?? wecomBotService;
    this.now = deps.now ?? Date.now;
  }

  initialize(): void {
    if (this.timer) return;
    todoRunEvents.on('run-started', this.onRunEvent);
    todoRunEvents.on('run-approval', this.onRunEvent);
    todoRunEvents.on('run-finished', this.onRunEvent);
    schedulerEvents.on('run-finished', this.onLegacyRunFinished);
    const retry = () => void this.flushPending().catch(err => diagLog(`[RunNotifier] retry error: ${err}`));
    this.timer = setInterval(retry, RETRY_INTERVAL_MS);
    this.timer.unref();
    retry();
  }

  async shutdown(): Promise<void> {
    clearInterval(this.timer);
    this.timer = undefined;
    todoRunEvents.off('run-started', this.onRunEvent);
    todoRunEvents.off('run-approval', this.onRunEvent);
    todoRunEvents.off('run-finished', this.onRunEvent);
    schedulerEvents.off('run-finished', this.onLegacyRunFinished);
  }

  private async handleRunEvent(event: TodoRunEvent): Promise<void> {
    const todo = this.store.getTodoById(event.todoId);
    if (!todo?.notifyWecom || todo.workspaceId !== event.workspaceId) return;
    if (todo.wecomBotId) {
      if (!todo.wecomRecipient) return;
      // Cards are tied to live requests and must never be replayed after
      // restart. Only the existing escalation service can ask an admin.
      if (event.approval && event.run.sessionId) {
        const request = event.approval;
        const summary = summarizeBotToolOperation(request.input, request.inputSummary || request.toolName, 160);
        const card = request.audience === 'admins'
          ? buildEscalationNoticeCard({
            commandSummary: summary, toolName: request.toolName, taskId: request.requestId, audienceLabel: '机器人管理员',
            ttlMinutes: Math.max(1, Math.ceil(((request.expiresAt ?? this.now()) - this.now()) / 60_000)),
          })
          : buildToolApprovalCard({
            requestId: request.requestId, sessionId: event.run.sessionId, taskId: request.requestId,
            toolName: request.toolName, description: `定时任务「${redactSensitiveText(todo.text)}」需要你确认`,
            operationSummary: summary, allowAlways: false,
          });
        return this.wecomSender.sendSessionTemplateCard?.(
          todo.workspaceId, todo.wecomRecipient, event.run.sessionId, card, todo.wecomBotId,
        );
      }
      this.store.enqueueTodoWecomMessages(event.run.id, splitWecomMessage(requesterMessage(event)));
      return this.deliver(event.run.id);
    }
    if (event.run.status !== 'succeeded' && event.run.status !== 'failed') return;

    const recipient = await this.resolveRecipient(todo.workspaceId ?? '', todo.wecomRecipient);
    if (!recipient) {
      diagLog(`[RunNotifier] todo ${event.todoId} has notifyWecom but no resolvable recipient; skipped`);
      return;
    }

    const summary = this.buildSummary(event);
    const ok = await this.wecomSender.sendScheduledTaskSummary(event.workspaceId, recipient, summary);
    diagLog(`[RunNotifier] run ${event.run.id} wecom summary: ${ok ? 'sent' : 'failed'}`);
  }

  async flushPending(): Promise<void> {
    for (const runId of this.store.dueTodoWecomRuns(this.now())) await this.deliver(runId);
  }

  // Serialize only within one run. A fast result cannot overtake its start,
  // and a partial send resumes at the first unacknowledged UTF-8 chunk.
  private async deliver(runId: string): Promise<void> {
    if (this.sending.has(runId)) return;
    this.sending.add(runId);
    try {
      while (this.timer) {
        const item = this.store.nextTodoWecomMessage(runId);
        if (!item || item.retryAt > this.now()) return;
        const todo = this.store.getTodoById(item.todoId);
        if (!todo?.workspaceId || !todo.wecomBotId || !todo.wecomRecipient) {
          this.store.settleTodoWecomMessage(item.id);
          continue;
        }
        let ok = false;
        try {
          ok = await this.wecomSender.sendScheduledTaskSummary(
            todo.workspaceId, todo.wecomRecipient, item.message, todo.wecomBotId,
          );
        } catch {
          // Treat rejected sends the same as a disconnected bot.
        }
        if (!ok && item.attempts + 1 < MAX_ATTEMPTS) {
          const delay = Math.min(RETRY_INTERVAL_MS * 2 ** item.attempts, 300_000);
          this.store.settleTodoWecomMessage(item.id, this.now() + delay);
          return;
        }
        if (!ok) diagLog(`[RunNotifier] run ${runId} WeCom delivery failed after ${MAX_ATTEMPTS} attempts`);
        this.store.settleTodoWecomMessage(item.id);
      }
    } finally {
      this.sending.delete(runId);
    }
  }

  private async handleLegacyRunFinished(event: SchedulerRunEvent): Promise<void> {
    if (event.status !== 'succeeded' && event.status !== 'failed') return;
    const task = this.store.getScheduledTask(event.taskId);
    if (!task || !task.notifyWecom) return;
    const recipient = await this.resolveRecipient(task.workspaceId, task.wecomRecipient);
    if (!recipient) return;
    const body = (event.resultText ?? event.reason ?? '（无结果摘要）').trim();
    const truncated = body.length > SUMMARY_MAX_CHARS ? `${body.slice(0, SUMMARY_MAX_CHARS)}…` : body;
    await this.wecomSender.sendScheduledTaskSummary(
      event.workspaceId,
      recipient,
      `**定时任务${event.status === 'succeeded' ? '✅ 执行成功' : '❌ 执行失败'}**：${event.taskName}\n\n${truncated}`,
    );
  }

  private async resolveRecipient(workspaceId: string, configured: string | null): Promise<string | null> {
    if (configured) return configured;
    const workspace = await this.store.get(workspaceId);
    const admins = workspace?.settings.wecomBotIsolation?.adminUserIds;
    return admins && admins.length > 0 ? admins[0] : null;
  }

  private buildSummary(event: TodoRunEvent): string {
    const statusText = event.run.status === 'succeeded' ? '✅ 执行成功' : '❌ 执行失败';
    const body = (event.run.resultText ?? event.run.reason ?? '（无结果摘要）').trim();
    const truncated = body.length > SUMMARY_MAX_CHARS ? `${body.slice(0, SUMMARY_MAX_CHARS)}…` : body;
    return `**Todo ${statusText}**：${event.todoText}\n\n${truncated}`;
  }
}

export const runNotifier = new RunNotifier();
