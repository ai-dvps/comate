import { randomUUID } from 'node:crypto';
import type { Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { isPlainObject } from '../utils/plain-object.js';
import type { ChatMessage } from '../types/message.js';
import type { BackendDriver, BackendToolRequestHandler } from './backend-driver.js';
import { createDeepSeekClient, DEEPSEEK_CUSTOM_ROUTE, DEEPSEEK_MODEL, redactDeepSeekCredential, type DeepSeekClient, type DeepSeekNotification, type DeepSeekProviderRoute } from './deepseek-runtime.js';
import { deepSeekText, deepSeekToolInput, deepSeekTranscriptEvent } from './deepseek-transcript.js';
import { PushableIterator } from './pushable-iterator.js';

interface DeepSeekDriverOptions {
  sessionId: string;
  directory: string;
  backendSessionId?: string;
  provider?: DeepSeekProviderRoute;
  persistAdmission(backendSessionId: string, message: ChatMessage): void;
  persistMessage(message: ChatMessage): void;
  createClient?: typeof createDeepSeekClient;
}

interface Turn {
  id: string;
  accept(): void;
  reject(error: Error): void;
  abort: AbortController;
  operation?: Promise<void>;
  failure?: string;
  drain?(): void;
  tools: Map<string, { name: string; input: Record<string, unknown> }>;
}

export class DeepSeekBackendDriver implements BackendDriver {
  readonly backendId = 'deepseek' as const;
  readonly stopDrainTimeoutMs = 25_000;
  private readonly messages = new PushableIterator<SDKMessage>();
  private client?: DeepSeekClient;
  private turn?: Turn;
  private closed = false;
  private closing?: Promise<void>;
  private backendSessionId?: string;
  private handleToolRequest?: BackendToolRequestHandler;

  constructor(private readonly options: DeepSeekDriverOptions) {
    this.backendSessionId = options.backendSessionId;
  }

  private readonly redact = (text: string) => redactDeepSeekCredential(text, this.options.provider?.credential);

  bindToolRequestHandler(handler: BackendToolRequestHandler): void {
    this.handleToolRequest = handler;
  }

  prepareAdmission(id: string): Promise<void> {
    if (this.closed || this.closing || this.turn) throw new Error('DeepSeek session is busy or closed');
    return new Promise<void>((accept, reject) => {
      this.turn = { id, accept, reject, abort: new AbortController(), tools: new Map() };
    });
  }

  createStreamingQuery(input: AsyncIterable<SDKUserMessage>): {
    query: Query;
    messages: AsyncGenerator<SDKMessage>;
  } {
    void this.consume(input).finally(() => this.messages.close());
    const query = {
      interrupt: async () => {
        await this.stop();
        return { still_queued: [] };
      },
      close: () => {
        this.closed = true;
        void this.stop().catch(() => {});
        this.messages.close();
      },
    } as unknown as Query;
    return { query, messages: this.iterate() };
  }

  private async *iterate(): AsyncGenerator<SDKMessage> {
    yield* this.messages;
  }

  private async consume(input: AsyncIterable<SDKUserMessage>): Promise<void> {
    for await (const message of input) {
      const turn = this.turn;
      if (!turn || turn.id !== message.uuid || this.closed) continue;
      turn.operation = this.run(turn, deepSeekText(message.message.content));
      await turn.operation;
      if (this.turn === turn) this.turn = undefined;
    }
  }

  private async connect(turn: Turn): Promise<DeepSeekClient> {
    if (this.client) return this.client;
    const create = this.options.createClient ?? createDeepSeekClient;
    const client = await create(this.options.sessionId, this.options.directory,
      (request, { signal }) => this.answerQuestion(request, signal), this.options.provider);
    this.client = client;
    if (turn.abort.signal.aborted) {
      await client.close();
      throw new Error('DeepSeek turn stopped');
    }
    client.start();
    client.onRequest((method, params) => this.answerApproval(method, params));
    const result = await client.initialize({
      cwd: this.options.directory,
      provider: this.options.provider ? DEEPSEEK_CUSTOM_ROUTE : 'deepseek-official',
      model: this.options.provider?.model ?? DEEPSEEK_MODEL,
      approvalRequests: true, capabilities: { userQuestions: true },
    });
    if (result.serverInfo?.name !== 'deepseek-harness-sdk-runtime') throw new Error('Unexpected DeepSeek runtime');
    if (this.backendSessionId) await client.resumeSession(this.backendSessionId);
    return client;
  }

  private async run(turn: Turn, text: string): Promise<void> {
    let admitted = false;
    try {
      if (!text.trim()) throw new Error('DeepSeek requires a text prompt');
      const client = await this.connect(turn);
      turn.abort.signal.throwIfAborted();
      const backendId = this.backendSessionId ?? this.options.sessionId;
      const sub = client.subscribe(event => event.params.sessionId === backendId);
      try {
        await client.prompt(backendId, [{ type: 'text', text }]);
        admitted = true;
        this.backendSessionId = backendId;
        try {
          this.options.persistAdmission(backendId, {
            id: turn.id, role: 'user', timestamp: Date.now(),
            parts: [{ type: 'text', text: this.redact(text) }],
          });
        } catch {
          turn.failure = 'DeepSeek accepted the turn, but its history could not be saved';
        }
        turn.accept();
        const drain = () => {
          for (let event = sub.tryNext(); event; event = sub.tryNext()) this.onEvent(turn, event);
        };
        turn.drain = drain;
        const observe = (async () => {
          for await (const event of sub) this.onEvent(turn, event);
        })().catch(() => {});
        try {
          await client.request('session/wait', { sessionId: backendId });
          drain();
          if (!turn.abort.signal.aborted) this.emitResult(turn.failure);
        } finally {
          sub.close();
          await observe;
        }
      } finally {
        turn.drain = undefined;
        sub.close();
      }
    } catch {
      const message = turn.abort.signal.aborted
        ? 'DeepSeek turn stopped'
        : this.backendSessionId
          ? 'DeepSeek Harness could not complete or resume this conversation'
          : 'DeepSeek Harness could not confirm prompt admission';
      if (!admitted) turn.reject(new Error(message));
      else if (!turn.abort.signal.aborted) this.emitResult(message);
      if (!turn.abort.signal.aborted) await this.releaseClient().catch(() => { this.closed = true; });
    }
  }

  private onEvent(turn: Turn, notification: DeepSeekNotification): void {
    const event = notification.params.event;
    if (turn.abort.signal.aborted || notification.method !== 'session.event' || !isPlainObject(event)) return;
    const data = event.data;
    if (!isPlainObject(data)) return;
    if (event.type === 'tool/call' && typeof data.callId === 'string' && typeof data.name === 'string') {
      const input = deepSeekToolInput(data.arguments, this.redact);
      if (input) turn.tools.set(data.callId, { name: data.name, input });
    }
    if (event.type === 'turn/end' && isPlainObject(data.reason) && data.reason.kind !== 'completed') {
      turn.failure ??= `DeepSeek turn ended: ${['aborted', 'blocked', 'max-tokens'].includes(String(data.reason.kind))
        ? data.reason.kind : 'error'}`;
    }
    const projected = deepSeekTranscriptEvent(this.options.sessionId, event, this.redact);
    if (!projected) return;
    try {
      this.options.persistMessage(projected.history);
    } catch {
      turn.failure ??= 'DeepSeek history could not be saved';
    }
    this.messages.push(projected.live);
    if (projected.done) this.messages.push(projected.done);
  }

  private async answerApproval(method: string, params: Record<string, unknown>): Promise<unknown> {
    const turn = this.turn;
    if (method !== 'approval/request' || !turn || turn.abort.signal.aborted ||
      params.sessionId !== (this.backendSessionId ?? this.options.sessionId) || typeof params.callId !== 'string') {
      return { outcome: 'rejected' };
    }
    turn.drain?.();
    const tool = turn.tools.get(params.callId);
    if (!tool || tool.name !== params.toolName || !this.handleToolRequest) return { outcome: 'rejected' };
    turn.tools.delete(params.callId);
    const decision = await this.handleToolRequest({
      requestId: randomUUID(), toolUseId: params.callId, toolName: tool.name, input: tool.input,
      description: typeof params.reason === 'string' ? this.redact(params.reason) : undefined,
      signal: turn.abort.signal, oneShot: true,
    });
    if (turn.abort.signal.aborted) return { outcome: 'cancelled' };
    return { outcome: decision?.behavior === 'allow' ? 'allowed-once' : 'rejected' };
  }

  private async answerQuestion(request: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    const turn = this.turn;
    if (!turn || !this.handleToolRequest || signal.aborted || turn.abort.signal.aborted ||
      request.sessionId !== (this.backendSessionId ?? this.options.sessionId) || !Array.isArray(request.questions)) {
      return { cancelled: true };
    }
    const questions = request.questions.flatMap(q =>
      isPlainObject(q) && typeof q.id === 'string' && typeof q.question === 'string'
        ? [{
            id: q.id, question: this.redact(q.question),
            header: typeof q.header === 'string' ? this.redact(q.header) : undefined,
            multiSelect: q.multiSelect === true,
            options: Array.isArray(q.options) ? q.options.filter(isPlainObject).flatMap(option =>
              typeof option.label === 'string' && this.redact(option.label) === option.label
                ? [{ label: option.label, description: typeof option.description === 'string' ? this.redact(option.description) : undefined }]
                : [],
            ) : [],
          }] : []);
    if (!questions.length || questions.length !== request.questions.length ||
      new Set(questions.map(q => q.question)).size !== questions.length) return { cancelled: true };
    const decision = await this.handleToolRequest({
      requestId: randomUUID(), toolUseId: String(request.requestId), toolName: 'AskUserQuestion',
      input: { questions }, signal: AbortSignal.any([signal, turn.abort.signal]),
    });
    const answers = decision?.behavior === 'allow' ? decision.updatedInput?.answers : undefined;
    if (signal.aborted || turn.abort.signal.aborted || !isPlainObject(answers)) return { cancelled: true };
    const selections = questions.flatMap(q => {
      const value = answers[q.question];
      if (typeof value !== 'string' || !value.trim()) return [];
      const options = q.options.map(option => option.label);
      const labels = options.includes(value) ? [value] : q.multiSelect === true ? value.split(', ') : [value];
      const selected = labels.filter(label => options.includes(label));
      const custom = labels.filter(label => !options.includes(label)).join(', ');
      return [{ id: q.id, selected, ...(custom ? { custom } : {}) }];
    });
    return selections.length === questions.length ? { answers: selections } : { cancelled: true };
  }

  private emitResult(error?: string): void {
    this.messages.push({
      type: 'result', subtype: error ? 'error_during_execution' : 'success',
      is_error: Boolean(error), session_id: this.options.sessionId,
      ...(error ? { errors: [error] } : {}),
    } as unknown as SDKMessage);
  }

  private async releaseClient(): Promise<void> {
    const client = this.client;
    if (!client) return;
    await client.close();
    if (this.client === client) this.client = undefined;
  }

  private stop(): Promise<void> {
    if (this.closing) return this.closing;
    const turn = this.turn;
    turn?.abort.abort();
    if (turn && !turn.operation) turn.reject(new Error('DeepSeek turn stopped'));
    this.closing = (async () => {
      await this.releaseClient();
      await turn?.operation;
      await this.releaseClient();
      if (this.turn === turn) this.turn = undefined;
    })().catch(error => {
      this.closed = true;
      throw error;
    }).finally(() => { this.closing = undefined; });
    return this.closing;
  }
}
