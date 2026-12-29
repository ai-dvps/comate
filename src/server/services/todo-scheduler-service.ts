import { store as defaultStore, type SqliteStore } from '../storage/sqlite-store.js';
import { chatService } from './chat-service.js';
import { nextCronFire } from './cron-schedule.js';
import { emitTodoRun, TodoExecutionError, todoExecutionService, type TodoExecutionService } from './todo-execution-service.js';
import type { Todo } from '../models/todo.js';
import { getNightWindow } from './todo-app-settings.js';
import { diagLog } from '../utils/diag-logger.js';
import { redactSensitiveText } from '../utils/sensitive-text.js';

const TICK_MS = 30_000;
export const TODO_RUN_RETENTION_DAYS = 90;

interface Deps {
  store?: SqliteStore;
  execution?: Pick<TodoExecutionService, 'runNow'>;
  now?: () => Date;
  hasExecutingSession?: () => boolean;
}

function inWindow(now: Date, start: string, end: string): boolean {
  const current = now.getHours() * 60 + now.getMinutes();
  const parse = (value: string): number => {
    const [hours, minutes] = value.split(':').map(Number);
    return hours * 60 + minutes;
  };
  const from = parse(start);
  const to = parse(end);
  return from <= to ? current >= from && current < to : current >= from || current < to;
}

/** Select eligible Todos and record occurrences that could not start. */
export class TodoSchedulerService {
  private timer: NodeJS.Timeout | null = null;
  private wakeTimer?: NodeJS.Timeout;
  private wakeAt = Infinity;
  private recheck = false;
  private ticking = false;
  private readonly store: SqliteStore;
  private readonly execution: Pick<TodoExecutionService, 'runNow'>;
  private readonly now: () => Date;
  private readonly hasExecutingSession: () => boolean;

  constructor(deps: Deps = {}) {
    this.store = deps.store ?? defaultStore;
    // Lazy default: chat-service participates in an import cycle with this
    // module, so reading the todoExecutionService binding eagerly at module
    // evaluation (the singleton below) throws a TDZ ReferenceError whenever
    // todo-scheduler-service evaluates before todo-execution-service finishes.
    // Deferring the dereference to call time breaks the cycle.
    this.execution = deps.execution ?? {
      runNow: (todoId: string, fireAt?: string) => todoExecutionService.runNow(todoId, fireAt),
    };
    this.now = deps.now ?? (() => new Date());
    this.hasExecutingSession = deps.hasExecutingSession ?? (() => chatService.hasExecutingRuntime());
  }

  initialize(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.checkDue(false), TICK_MS);
    this.timer.unref?.();
    void this.reconcile().catch(err => diagLog(`[TodoScheduler] startup error: ${err}`));
  }

  // The normal poll covers distant schedules, edits and clock changes. Keep
  // just one extra timer for the nearest deadline before the next poll.
  wakeFor(nextFireAt: string | null): void {
    if (!this.timer || !nextFireAt) return;
    const at = Date.parse(nextFireAt);
    const delay = at - this.now().getTime();
    if (!Number.isFinite(at) || at >= this.wakeAt || delay > TICK_MS) return;
    clearTimeout(this.wakeTimer);
    this.wakeAt = at;
    this.wakeTimer = setTimeout(() => {
      this.wakeAt = Infinity;
      this.checkDue(true);
    }, Math.max(1, delay));
    this.wakeTimer.unref();
  }

  private checkDue(scheduledOnly: boolean): void {
    if (this.ticking) {
      this.recheck = true;
      return;
    }
    void this.tick(scheduledOnly).catch(err => diagLog(`[TodoScheduler] tick error: ${err}`));
  }

  async shutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    clearTimeout(this.wakeTimer);
    this.wakeAt = Infinity;
    this.recheck = false;
  }

  /**
   * Structural input so callers can validate a schedule (and let a malformed
   * cron throw CronParseError) before any Todo row is persisted.
   */
  recomputeNextFire(todo: Pick<Todo, 'executionType' | 'scheduleTime' | 'cronExpr'>): string | null {
    if (todo.executionType === 'once') return todo.scheduleTime && new Date(todo.scheduleTime) > this.now() ? todo.scheduleTime : null;
    if (todo.executionType === 'recurring' && todo.cronExpr) return nextCronFire(todo.cronExpr, this.now())?.toISOString() ?? null;
    return null;
  }

  async reconcile(): Promise<void> {
    const now = this.now();
    this.store.pruneTodoRunsOlderThan(new Date(now.getTime() - TODO_RUN_RETENTION_DAYS * 86400000).toISOString());
    this.failInterruptedRuns(now, true);
    for (const todo of this.automatedTodos()) {
      if (todo.executionType === 'idle') continue;
      const next = this.recomputeNextFire(todo);
      // Collapse an offline interval to a single notice. Never replay actions.
      const fireAt = todo.executionType === 'once' ? todo.scheduleTime : todo.nextFireAt;
      const missed = fireAt && new Date(fireAt) <= now;
      if (missed && (todo.executionType === 'once' || todo.wecomBotId)) {
        this.recordUnstarted(todo, fireAt, 'missed', '触发时 Comate 未运行，本次不补执行。');
      }
      if (missed && todo.executionType === 'once') {
        this.store.updateTodo(todo.id, { executionStatus: 'disabled', nextFireAt: null });
      } else {
        this.store.updateTodo(todo.id, { nextFireAt: next });
        this.wakeFor(next);
      }
    }
  }

  private failInterruptedRuns(now: Date, startup: boolean): void {
    const cutoff = new Date(now.getTime() - (startup ? 0 : 30 * 60_000));
    for (const run of this.store.listStaleRunningTodoRuns(cutoff.toISOString())) {
      if (run.sessionId && chatService.getRuntimeIfExists(run.sessionId)?.isProcessingTurn()) continue;
      const todo = this.store.getTodoById(run.todoId);
      const updated = this.store.updateTodoRun(run.id, {
        status: 'failed', endedAt: now.toISOString(), reason: startup ? 'Comate 重启，执行中断' : '执行会话已结束，未收到结果',
      });
      if (todo && updated) emitTodoRun(todo, updated);
    }
  }

  private recordUnstarted(todo: Todo, fireAt: string, status: 'missed' | 'skipped' | 'failed', reason: string): void {
    const run = this.store.createTodoRun({
      todoId: todo.id, status, fireAt, endedAt: this.now().toISOString(), reason,
      instructionSnapshot: todo.instruction ?? todo.text,
    });
    emitTodoRun(todo, run);
  }

  private automatedTodos(): Todo[] {
    return this.store.getAllTodos().filter((todo) => todo.status === 'pending' && !todo.deletedAt && todo.executionStatus === 'active' && todo.executionType !== 'manual');
  }

  private async tick(scheduledOnly = false): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const now = this.now();
      if (!scheduledOnly) this.failInterruptedRuns(now, false);
      const scheduled = this.automatedTodos().filter((todo) => todo.executionType === 'once' || todo.executionType === 'recurring');
      for (const todo of scheduled) {
        if (!todo.nextFireAt) continue;
        if (new Date(todo.nextFireAt) > now) {
          this.wakeFor(todo.nextFireAt);
          continue;
        }
        // Advance before dispatch: a process crash cannot cause duplicate fire.
        const advanced = this.store.updateTodo(todo.id, todo.executionType === 'once'
          ? { executionStatus: 'disabled', nextFireAt: null }
          : { nextFireAt: this.recomputeNextFire(todo) });
        if (advanced?.nextFireAt) this.wakeFor(advanced.nextFireAt);
        try {
          await this.execution.runNow(todo.id, todo.nextFireAt);
        } catch (error) {
          if (!this.store.getTodoById(todo.id)) continue;
          const conflict = error instanceof TodoExecutionError && error.code === 'CONFLICT';
          const reason = error instanceof Error ? redactSensitiveText(error.message) : '启动任务失败';
          this.recordUnstarted(todo, todo.nextFireAt, conflict ? 'skipped' : 'failed', reason);
        }
      }

      if (scheduledOnly) return;
      const window = await getNightWindow();
      if (!window.enabled || !inWindow(now, window.start, window.end) || this.hasExecutingSession()) return;
      const idle = this.automatedTodos()
        // Legacy/global items may predate route validation. Keep them active
        // and visible for repair instead of disabling them before runNow
        // rejects the missing workspace.
        .filter((todo) => todo.executionType === 'idle' && todo.workspaceId)
        .sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || a.createdAt.localeCompare(b.createdAt));
      const next = idle[0];
      if (!next) return;
      // This makes an idle failure a single attempted occurrence, never an
      // automatic next-night retry. A user can still re-enable or run it.
      this.store.updateTodo(next.id, { executionStatus: 'disabled' });
      await this.execution.runNow(next.id, now.toISOString()).catch(() => undefined);
    } finally {
      this.ticking = false;
      if (this.recheck && this.timer) {
        this.recheck = false;
        this.checkDue(true);
      }
    }
  }

  async tickForTest(): Promise<void> { await this.tick(); }
}

export const todoSchedulerService = new TodoSchedulerService();
