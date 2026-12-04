import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  captureDeepSeekCredential, checkDeepSeekInstallation, createDeepSeekClient, DEEPSEEK_MODEL,
} from '../src/server/services/deepseek-runtime.js';
import { startDeepSeekMessagesFixture } from './fixtures/deepseek-messages-fixture.js';

async function main(): Promise<void> {
  const install = process.env.COMATE_DEEPSEEK_RUNTIME_DIR;
  assert.ok(install, 'Set COMATE_DEEPSEEK_RUNTIME_DIR to the pinned DeepSeek SDK installation');
  const dataDir = await mkdtemp(join(tmpdir(), 'comate-deepseek-verify-'));
  process.env.COMATE_DATA_DIR = dataDir;
  process.env.HOME = dataDir;
  process.env.USERPROFILE = dataDir;
  process.env.DEEPSEEK_API_KEY = 'comate-local-verification';
  captureDeepSeekCredential();
  const sessionId = randomUUID();
  const fixture = await startDeepSeekMessagesFixture();
  try {
    assert.equal(await checkDeepSeekInstallation(install), true);
    await fixture.configureSession(dataDir, sessionId);
    const sdk = await createDeepSeekClient(sessionId, dataDir);
    const timeout = setTimeout(() => { void sdk.close().catch(() => {}); }, 20_000);
    try {
      sdk.start();
      const result = await sdk.initialize({
        cwd: dataDir, provider: 'deepseek-official', model: DEEPSEEK_MODEL,
        approvalRequests: true, capabilities: { userQuestions: true },
      });
      assert.equal(result.serverInfo?.name, 'deepseek-harness-sdk-runtime');
      const events = sdk.subscribe(event => event.params.sessionId === sessionId);
      try {
        await sdk.prompt(sessionId, [{ type: 'text', text: 'Reply to the local fixture.' }]);
        await sdk.request('session/wait', { sessionId });
        const observed = [];
        for (let event = events.tryNext(); event; event = events.tryNext()) observed.push(event);
        assert.ok(observed.some(event => event.method === 'session.event' && JSON.stringify(event.params.event).includes(fixture.reply)));
      } finally {
        events.close();
      }
      assert.ok(fixture.requests.length > 0);
      assert.ok(fixture.requests.every(request => !Object.hasOwn(request, 'dsh_session_log')), 'Session-log upload must be disabled');
      console.log(`DeepSeek SDK initialized and completed a local fixture turn on Node ${process.versions.node}`);
    } finally {
      clearTimeout(timeout);
      await sdk.close();
    }
  } finally {
    await fixture.close();
    await rm(dataDir, { recursive: true, force: true });
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'DeepSeek SDK verification failed');
  process.exitCode = 1;
});
