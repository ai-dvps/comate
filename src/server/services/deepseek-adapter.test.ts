import '../test-utils/test-env.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { DeepSeekBackendDriver } from './deepseek-adapter.js';
import type { DeepSeekClient, DeepSeekNotification, DeepSeekQuestionHandler } from './deepseek-runtime.js';
import { PushableIterator } from './pushable-iterator.js';
import { SqliteStore } from '../storage/sqlite-store.js';

class FixtureClient implements DeepSeekClient {
  readonly notifications = new PushableIterator<DeepSeekNotification>();
  readonly resumed: string[] = [];
  readonly prompts: Array<{ id: string; text: string }> = [];
  closed = false;
  requestHandler?: (method: string, params: Record<string, unknown>) => Promise<unknown>;
  private complete?: () => void;

  start(): void {}
  async initialize() { return { serverInfo: { name: 'deepseek-harness-sdk-runtime' } }; }
  onRequest(handler: NonNullable<FixtureClient['requestHandler']>): void { this.requestHandler = handler; }
  subscribe() {
    return {
      [Symbol.asyncIterator]: () => this.notifications[Symbol.asyncIterator](),
      tryNext: () => undefined,
      close: () => this.notifications.close(),
    };
  }

  async prompt(id: string, content: Array<{ type: 'text'; text: string }>): Promise<string> {
    this.prompts.push({ id, text: content[0].text });
    return randomUUID();
  }

  async resumeSession(id: string): Promise<void> { this.resumed.push(id); }
  request(): Promise<void> { return new Promise(resolve => { this.complete = resolve; }); }
  finish(): void { this.complete?.(); }
  async close(): Promise<void> {
    this.closed = true;
    this.notifications.close();
    this.finish();
  }

  event(sessionId: string, seq: number, type: string, data: unknown): void {
    this.notifications.push({ method: 'session.event', params: { sessionId, event: { seq, type, data } } });
  }
}

function send(driver: DeepSeekBackendDriver, input: PushableIterator<SDKUserMessage>, text: string) {
  const uuid = randomUUID();
  const admitted = driver.prepareAdmission(uuid);
  input.push({ type: 'user', uuid, parent_tool_use_id: null, message: { role: 'user', content: text } });
  return { admitted, uuid };
}

test('maps authorized root interactions and resumes the same session after stopping', async () => {
  const store = new SqliteStore(':memory:');
  const session = store.createLocalSession('workspace', 'DeepSeek', 'manual', null, 'gui', undefined, undefined, 'deepseek');
  const input = new PushableIterator<SDKUserMessage>();
  const clients: FixtureClient[] = [];
  let questionHandler: DeepSeekQuestionHandler | undefined;
  const driver = new DeepSeekBackendDriver({
    sessionId: session.id, directory: process.cwd(),
    persistAdmission: (id, message) => store.recordDeepSeekAdmission(session.id, id, message),
    persistMessage: message => store.recordDeepSeekMessage(session.id, message),
    createClient: async (_id, _cwd, question) => {
      questionHandler = question;
      const client = new FixtureClient();
      clients.push(client);
      return client;
    },
  });
  const interactions: string[] = [];
  driver.bindToolRequestHandler(async request => {
    interactions.push(request.toolName);
    return {
      behavior: 'allow',
      updatedInput: request.toolName === 'AskUserQuestion' ? { answers: { 'Which?': 'Alpha' } } : request.input,
    };
  });
  const { query, messages } = driver.createStreamingQuery(input);
  try {
    const first = send(driver, input, 'First');
    await first.admitted;
    const client = clients[0];
    assert.deepEqual(store.loadDeepSeekMessages(session.id, 'workspace').map(message => message.id), [first.uuid]);
    assert.equal(store.getLocalSession(session.id)?.isDraft, false);
    assert.deepEqual(store.loadDeepSeekMessages(session.id, 'other-workspace'), []);
    assert.throws(() => driver.prepareAdmission(randomUUID()), /busy/);

    client.event(session.id, 1, 'tool/call', { callId: 'write-call', name: 'write', arguments: '{"path":"note.txt"}' });
    client.event(session.id, 2, 'assistant/message', {
      message: { content: [{ type: 'text', text: 'I will write a note.' }, {
        type: 'tool-call', id: 'write-call', name: 'write', arguments: '{"path":"note.txt"}',
      }] },
    });
    assert.equal((await messages.next()).value?.type, 'assistant');
    assert.equal((await messages.next()).value?.type, 'stream_event');
    const approval = { sessionId: session.id, toolName: 'write', callId: 'write-call' };
    assert.deepEqual(await client.requestHandler?.('approval/request', { ...approval, sessionId: randomUUID() }), { outcome: 'rejected' });
    assert.deepEqual(await client.requestHandler?.('approval/request', { ...approval, callId: 'unknown' }), { outcome: 'rejected' });
    assert.deepEqual(await client.requestHandler?.('approval/request', approval), { outcome: 'allowed-once' });
    assert.deepEqual(await client.requestHandler?.('approval/request', approval), { outcome: 'rejected' });
    assert.deepEqual(await questionHandler?.({
      sessionId: session.id, requestId: 'ask-1', questions: [{ id: 'q1', question: 'Which?', options: [{ label: 'Alpha' }] }],
    }, { signal: new AbortController().signal }), { answers: [{ id: 'q1', selected: ['Alpha'] }] });
    assert.deepEqual(interactions, ['write', 'AskUserQuestion']);
    client.event(session.id, 3, 'tool/result', {
      message: { toolCallId: 'write-call', content: [{ type: 'text', text: 'Done' }] },
    });
    assert.equal((await messages.next()).value?.type, 'user');
    let markWaiting!: () => void;
    const waiting = new Promise<void>(resolve => { markWaiting = resolve; });
    driver.bindToolRequestHandler(request => new Promise(resolve => {
      request.signal?.addEventListener('abort', () => resolve({ behavior: 'deny', message: 'Stopped' }), { once: true });
      markWaiting();
    }));
    const question = questionHandler?.({
      sessionId: session.id, requestId: 'stop-question', questions: [{ id: 'q2', question: 'Continue?' }],
    }, { signal: new AbortController().signal });
    await waiting;
    await query.interrupt();
    assert.deepEqual(await question, { cancelled: true });
    assert.equal(client.closed, true);

    const second = send(driver, input, 'Continue');
    await second.admitted;
    assert.deepEqual(clients[1].resumed, [session.id]);
    assert.deepEqual(clients[1].prompts, [{ id: session.id, text: 'Continue' }]);
    clients[1].finish();
    assert.equal((await messages.next()).value?.type, 'result');
    assert.equal(store.loadDeepSeekMessages(session.id, 'workspace').length, 4);
    store.deleteSessionWithTombstone(session.id);
    assert.deepEqual(store.loadDeepSeekMessages(session.id, 'workspace'), []);
  } finally {
    await query.interrupt();
    input.close();
    query.close();
    store.close();
  }
});

test('refuses to send to a new session when the recorded Harness session cannot resume', async () => {
  const backendSessionId = randomUUID();
  const client = new FixtureClient();
  client.resumeSession = async () => { throw new Error('missing native session'); };
  const input = new PushableIterator<SDKUserMessage>();
  const driver = new DeepSeekBackendDriver({
    sessionId: backendSessionId, backendSessionId, directory: process.cwd(),
    persistAdmission: () => assert.fail('failed resume must not admit a prompt'),
    persistMessage: () => assert.fail('failed resume must not change history'),
    createClient: async () => client,
  });
  const { query } = driver.createStreamingQuery(input);
  try {
    await assert.rejects(send(driver, input, 'Continue').admitted, /could not complete or resume/);
    assert.deepEqual(client.prompts, []);
  } finally {
    await query.interrupt();
    input.close();
    query.close();
  }
});
