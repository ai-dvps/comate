import '../test-utils/test-env.js';
import { describe, it } from 'node:test';
import assert from 'node:assert';
import router from './backends.js';

type Handler = (req: { body?: unknown }, res: ReturnType<typeof createMockRes>) => Promise<void> | void;

function getHandler(
  method: 'get' | 'put',
  routePath: string,
): Handler {
  const layers = (router as unknown as {
    stack: Array<{
      route?: { path: string; methods: Record<string, boolean>; stack: Array<{ handle: Handler }> };
    }>;
  }).stack;
  const layer = layers.find((entry) => entry.route?.path === routePath && entry.route.methods[method]);
  if (!layer?.route) throw new Error(`${method.toUpperCase()} ${routePath} handler not found`);
  return layer.route.stack[0].handle;
}

function createMockRes() {
  return {
    statusCode: 200,
    jsonBody: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.jsonBody = body;
    },
  };
}

describe('backend routes', () => {
  it('rejects unavailable and per-chat-only agents as defaults', async () => {
    const handler = getHandler('put', '/default');
    for (const backend of ['removed-agent', 'deepseek']) {
      const res = createMockRes();
      await handler({ body: { backend } }, res);
      assert.strictEqual(res.statusCode, 400);
    }
  });
});
