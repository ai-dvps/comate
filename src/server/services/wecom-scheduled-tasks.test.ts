import '../test-utils/test-env.js';
import { afterEach, beforeEach, it } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import type { TemplateCard } from '@wecom/aibot-node-sdk';
import { store } from '../storage/sqlite-store.js';
import type { SseEvent } from '../types/message.js';
import { chatService } from './chat-service.js';
import { RunNotifier } from './run-notifier.js';
import { buildScheduledTaskToolDefinitions, resolveScheduledTasksMcpDeps } from './scheduled-tasks-mcp.js';
import { TodoExecutionService, todoExecutionService } from './todo-execution-service.js';
import { TodoSchedulerService, todoSchedulerService } from './todo-scheduler-service.js';
import { decodeButtonKey } from './wecom-template-card.js';

let workspaceId: string;
let botId: string;
let sourceSessionId: string;
let now: number;
let notifier: RunNotifier;
let scheduler: TodoSchedulerService;
let execution: TodoExecutionService;
let send: (text: string) => Promise<boolean>;
let sent: string[];
let cards: TemplateCard[];
let callbacks: Array<(id: number, event: SseEvent) => void>;
let pushError: Error | undefined;

function newNotifier() {
  return new RunNotifier({
    store, now: () => now,
    wecomSender: {
      async sendSessionTemplateCard(workspace, to, sessionId, card, bot) {
        assert.equal(workspace, workspaceId);
        assert.equal(to, 'encrypted-a');
        assert.equal(bot, botId);
        assert.equal(store.getLocalSession(sessionId)?.source, 'scheduled');
        cards.push(card);
      },
      async sendScheduledTaskSummary(workspace, to, text, bot) {
        assert.equal(workspace, workspaceId);
        assert.equal(to, 'encrypted-a');
        assert.equal(bot, botId);
        const ok = await send(text);
        if (ok) sent.push(text);
        return ok;
      },
    },
  });
}

function createChat(id: string) {
  const user = store.createBotUser({
    botId, channelId: store.getBotChannelByKey(botId, 'wecom')!.id,
    channelUserId: `encrypted-${id}`, plaintextUserId: id,
    roleId: store.getBotRoleByKey(botId, 'normal')!.id,
  });
  const session = store.createLocalSession(workspaceId, 'chat', undefined, undefined, 'wecom', undefined, botId);
  store.addUserSession(workspaceId, session.id, user.id);
  store.setActiveUserSession(user.id, session.id);
  return session.id;
}

async function invoke(sessionId: string, name: string, args = {}) {
  const deps = await resolveScheduledTasksMcpDeps(sessionId);
  assert.ok(deps);
  const tool = buildScheduledTaskToolDefinitions(deps).find(t => t.name === name)!;
  const reply = await tool.handler(args as never);
  assert.equal(reply.isError, false);
  return reply.content.map(c => c.type === 'text' ? c.text : '').join('');
}

async function schedule(recurring = false) {
  const when = recurring
    ? { scheduleType: 'recurring', cronExpr: '* * * * *' }
    : { scheduleType: 'once', scheduleTime: new Date(now + 60_000).toISOString() };
  const result = await invoke(sourceSessionId, 'create_scheduled_task', {
    name: '日报', instruction: '汇总最近一天的记录', ...when, wecomRecipient: 'admin',
  });
  assert.match(result, /企业微信通知你/);
  const [todo] = store.getAllTodos({ workspaceId });
  assert.equal(todo.notifyWecom, true);
  assert.equal(todo.wecomRecipient, 'encrypted-a');
  assert.equal(todo.wecomBotId, botId);
  return todo;
}

beforeEach(async () => {
  store.resetData();
  now = Date.now();
  const ws = await store.create({ name: 'Test', folderPath: process.env.COMATE_DATA_DIR! });
  workspaceId = ws.id;
  botId = store.createBot({ name: 'Bot', activeWorkspaceId: ws.id }).id;
  sourceSessionId = createChat('a');
  sent = [];
  cards = [];
  callbacks = [];
  pushError = undefined;
  send = async () => true;
  notifier = newNotifier();
  notifier.initialize();
  execution = new TodoExecutionService(store, {
    createSession: input => chatService.createSession(input as Parameters<typeof chatService.createSession>[0]),
    async pushMessage(id, workspace, prompt, isBot, callback) {
      assert.equal(workspace, workspaceId);
      assert.equal(isBot, true);
      assert.equal(store.getLocalSession(id)?.source, 'scheduled');
      assert.equal(store.getWecomSessionOwner(id)?.channelUserId, 'encrypted-a');
      assert.match(prompt, /汇总最近一天/);
      if (pushError) throw pushError;
      callbacks.push(callback!);
    },
  });
  scheduler = new TodoSchedulerService({ store, now: () => new Date(now), execution });
});

afterEach(async () => {
  await notifier.shutdown();
  store.resetData();
});

const success = (result: string): SseEvent => ({ type: 'result', isError: false, subtype: 'success', result });

it('wakes at the earliest newly created deadline, then rechecks the remaining deadlines', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now });
  const fired: string[] = [];
  t.mock.method(todoExecutionService, 'runNow', async (id: string) => {
    fired.push(store.getTodoById(id)!.text);
  });
  todoSchedulerService.initialize();
  try {
    for (const seconds of [20, 5, 10]) {
      await invoke(sourceSessionId, 'create_scheduled_task', {
        name: String(seconds), instruction: 'test', scheduleType: 'once',
        scheduleTime: new Date(now + seconds * 1000).toISOString(),
      });
    }
    const paused = store.getAllTodos().find(todo => todo.text === '10')!;
    store.updateTodo(paused.id, { executionStatus: 'paused' });
    t.mock.timers.tick(4999);
    assert.deepEqual(fired, []);
    t.mock.timers.tick(1);
    await flush();
    assert.deepEqual(fired, ['5']);
    t.mock.timers.tick(15_000);
    await flush();
    assert.deepEqual(fired, ['5', '20']);
  } finally {
    await todoSchedulerService.shutdown();
  }
});

it('fires once, preserving the active chat, user and result across a session switch', async () => {
  const todo = await schedule();
  assert.match(await invoke(sourceSessionId, 'list_scheduled_tasks'), /日报/);
  assert.doesNotMatch(await invoke(createChat('b'), 'list_scheduled_tasks'), /日报/);
  const owner = store.getWecomSessionOwner(sourceSessionId)!;
  const switched = store.createLocalSession(workspaceId, 'new chat', undefined, undefined, 'wecom', undefined, botId);
  store.addUserSession(workspaceId, switched.id, owner.id);
  store.setActiveUserSession(owner.id, switched.id);
  await scheduler.tickForTest();
  assert.equal(callbacks.length, 0);
  now = Date.parse(todo.nextFireAt!);
  await scheduler.tickForTest();
  await flush();
  assert.equal(callbacks.length, 1);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /开始执行.*日报/);
  const session = store.getLocalSession(store.getLatestTodoRun(todo.id)!.sessionId!)!;
  assert.equal(await resolveScheduledTasksMcpDeps(session.id), null);
  assert.equal(store.getActiveUserSession(owner.id), switched.id);
  assert.equal(session.approvalMode, 'manual');
  callbacks[0](1, success('记录 42 条\nGOAL_STATUS: COMPLETE'));
  callbacks[0](2, success('duplicate'));
  await scheduler.tickForTest();
  await flush();
  assert.equal(sent.length, 2);
  assert.match(sent[1], /执行成功.*日报[\s\S]*记录 42 条/);
  assert.doesNotMatch(sent[1], /GOAL_STATUS/);
  assert.equal(store.getLatestTodoRun(todo.id)?.resultText, '记录 42 条');
  assert.equal(store.listTodoRuns(todo.id).length, 1);
  assert.equal(store.getTodoById(todo.id)?.executionStatus, 'disabled');
});

it('identifies blocked, failed, interrupted and rejected runs with specific reasons', async () => {
  const todo = await schedule(true);
  const cases: Array<[SseEvent, string]> = [
    [success('GOAL_STATUS: BLOCKED 缺少输入文件'), '缺少输入文件'],
    [{ type: 'result', subtype: 'error_during_execution', isError: true, errors: ['连接超时'] }, '连接超时'],
    [{ type: 'interrupted', messageId: null }, '被中断'],
    [{ type: 'error_note', text: 'Stream error: 运行时异常' }, '运行时异常'],
    [{ type: 'session_activity', active: false, phase: 'idle', backgroundTasks: [],
      interruption: { reason: 'runtime_failure', message: '模型进程退出', foregroundInterrupted: true, backgroundTasks: [] },
    }, '模型进程退出'],
  ];
  for (const [event, reason] of cases) {
    now = Date.parse(store.getTodoById(todo.id)!.nextFireAt!);
    await scheduler.tickForTest();
    callbacks.shift()!(1, event);
    await flush();
    assert.equal(store.getLatestTodoRun(todo.id)?.status, 'failed');
    assert.match(sent.at(-2)!, /开始执行/);
    assert.match(sent.at(-1)!, /执行失败/);
    assert.ok(sent.at(-1)!.includes(reason));
  }
  pushError = new Error('连接失败 token=hidden');
  await execution.runNow(todo.id);
  await flush();
  assert.match(sent.at(-1)!, /失败原因：连接失败/);
  assert.doesNotMatch(sent.at(-1)!, /hidden/);
  assert.equal(store.getTodoById(todo.id)?.executionStatus, 'active');
});

it('requests one-time approval from the owner and never offers them admin approval buttons', async () => {
  const todo = await schedule();
  const run = await execution.runNow(todo.id);
  const request: SseEvent = {
    type: 'pending_approval', requestId: 'one', toolUseId: 'tool', toolName: 'Bash',
    audience: 'self', input: { command: 'npm test' }, inputSummary: 'test',
  };
  callbacks[0](1, request);
  callbacks[0](2, request);
  callbacks[0](3, { ...request, requestId: 'two', audience: 'admins', expiresAt: now + 120_000 });
  await flush();
  assert.equal(cards.length, 2);
  assert.equal(cards[0].card_type, 'button_interaction');
  const actions = cards[0].button_list!.map(button => decodeButtonKey(button.key)!);
  assert.deepEqual(actions.map(a => a.action), ['allow', 'deny']);
  assert.ok(actions.every(a => a.sessionId === run.sessionId && a.requestId === 'one'));
  assert.equal(cards[1].card_type, 'text_notice');
  assert.equal(cards[1].button_list, undefined);
  callbacks[0](4, success('任务完成'));
  await flush();
  assert.equal(sent.length, 2);
});

it('queues a quick result behind a failed start and resumes long replies after reconnect', async () => {
  const todo = await schedule();
  let connected = false;
  let failSecond = true;
  send = async text => {
    if (!connected) throw new Error('network down');
    if (failSecond && text.endsWith('(2/3)')) { failSecond = false; return false; }
    return true;
  };
  await execution.runNow(todo.id);
  const body = '统计结果'.repeat(1900);
  callbacks[0](1, success(body));
  await flush();
  assert.deepEqual(sent, []);
  assert.equal(store.getLatestTodoRun(todo.id)?.status, 'succeeded');
  await notifier.shutdown();
  connected = true;
  notifier = newNotifier();
  notifier.initialize();
  now += 6000;
  await notifier.flushPending();
  assert.match(sent[0], /开始执行/);
  assert.match(sent[1], /执行成功/);
  assert.equal(sent.length, 2);
  now += 6000;
  await notifier.flushPending();
  await notifier.flushPending();
  assert.equal(sent.length, 4);
  assert.ok(sent.every(text => Buffer.byteLength(text) <= 20480));
  assert.ok(sent.slice(1).map(text => text.replace(/ \(\d+\/\d+\)$/, '')).join('').endsWith(body));
  assert.equal(store.nextTodoWecomMessage(store.getLatestTodoRun(todo.id)!.id), undefined);
});

it('reports a missed occurrence on startup and never replays its action', async () => {
  const todo = await schedule();
  now += 90_000;
  await scheduler.reconcile();
  await scheduler.reconcile();
  await scheduler.tickForTest();
  await flush();
  assert.equal(callbacks.length, 0);
  assert.equal(store.getLatestTodoRun(todo.id)?.status, 'missed');
  assert.equal(sent.length, 1);
  assert.match(sent[0], /已错过/);
});

it('reports overlaps without unlocking the running job, and ignores a late result after restart', async () => {
  const todo = await schedule(true);
  await execution.runNow(todo.id);
  now = Date.parse(todo.nextFireAt!);
  await scheduler.tickForTest();
  await flush();
  assert.equal(callbacks.length, 1);
  assert.match(sent.at(-1)!, /已跳过/);
  await assert.rejects(execution.runNow(todo.id), /已有执行/);
  await scheduler.reconcile();
  callbacks[0](1, success('late'));
  await flush();
  assert.equal(sent.length, 3);
  assert.match(sent.at(-1)!, /执行失败[\s\S]*重启/);
  assert.equal(store.hasRunningTodoRun(todo.id), false);
});

it('never runs as a desktop user if the bot leaves the workspace', async () => {
  const todo = await schedule();
  store.updateBot(botId, { activeWorkspaceId: null });
  now += 60_000;
  await scheduler.tickForTest();
  await flush();
  assert.equal(callbacks.length, 0);
  assert.equal(store.getLatestTodoRun(todo.id)?.status, 'failed');
  assert.equal(sent.length, 1);
  assert.match(sent[0], /执行失败[\s\S]*机器人绑定/);
});
