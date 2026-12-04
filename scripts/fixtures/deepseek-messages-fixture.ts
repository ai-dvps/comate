import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { DEEPSEEK_MODEL } from '../../src/server/services/deepseek-runtime.js';

export async function startDeepSeekMessagesFixture(holdPrompt?: string) {
  const reply = 'DeepSeek local fixture reply';
  const requests: Array<Record<string, unknown>> = [];
  const apiKeys: Array<string | string[] | undefined> = [];
  const events = new EventEmitter();
  const fixture = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url?.split('?', 1)[0] !== '/v1/messages') {
      res.writeHead(404).end();
      return;
    }
    let body = '';
    for await (const chunk of req) body += String(chunk);
    const request = JSON.parse(body) as Record<string, unknown>;
    requests.push(request);
    apiKeys.push(req.headers['x-api-key']);
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const lastMessage = Array.isArray(request.messages) ? request.messages.at(-1) : undefined;
    if (holdPrompt && lastMessage?.content?.at(-1)?.text === holdPrompt) {
      res.flushHeaders();
      events.emit('held');
      return;
    }
    for (const event of [
      { type: 'message_start', message: { id: 'msg_fixture', type: 'message', role: 'assistant', content: [], model: DEEPSEEK_MODEL, stop_reason: null, usage: { input_tokens: 2, output_tokens: 0 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: reply } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } },
      { type: 'message_stop' },
    ]) {
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    }
    res.end();
  });
  fixture.listen(0, '127.0.0.1');
  await once(fixture, 'listening');
  const address = fixture.address();
  assert.ok(address && typeof address === 'object');
  return {
    reply, requests, apiKeys,
    baseUrl: `http://127.0.0.1:${address.port}`,
    waitForHeldRequest: () => once(events, 'held', { signal: AbortSignal.timeout(20_000) }),
    async configureSession(dataDir: string, sessionId: string): Promise<void> {
      const harnessHome = join(dataDir, 'deepseek-harness', sessionId);
      await mkdir(harnessHome, { recursive: true });
      await writeFile(join(harnessHome, '.env'), `DEEPSEEK_BASE_URL=http://127.0.0.1:${address.port}\n`);
    },
    async close(): Promise<void> {
      fixture.closeAllConnections();
      await new Promise<void>(resolve => fixture.close(() => resolve()));
    },
  };
}
