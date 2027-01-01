import '../test-utils/test-env.js';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { OpencodeRestMessage } from './opencode-transcript.js';
import {
  extractOpenCodeSessionAnalytics,
} from './analytics-backend-readers.js';

describe('analytics backend readers', () => {
  it('extracts OpenCode tokens, cost, duration, model, tools, and activity', () => {
    const messages: OpencodeRestMessage[] = [
      {
        info: {
          id: 'user-1',
          role: 'user',
          time: { created: Date.parse('2026-08-24T08:00:00.000Z') },
        },
        parts: [{ id: 'text-1', messageID: 'user-1', type: 'text', text: 'hello' }],
      },
      {
        info: {
          id: 'assistant-1',
          role: 'assistant',
          time: {
            created: Date.parse('2026-08-24T08:00:01.000Z'),
            completed: Date.parse('2026-08-24T08:00:04.000Z'),
          },
          modelID: 'kimi-k2.5',
          providerID: 'comate-provider-1',
          cost: 0.0125,
          tokens: {
            input: 100,
            output: 40,
            reasoning: 10,
            cache: { read: 25, write: 5 },
          },
        },
        parts: [
          {
            id: 'tool-1',
            messageID: 'assistant-1',
            type: 'tool',
            callID: 'call-1',
            tool: 'bash',
            state: { status: 'completed', input: { command: 'pwd' }, output: '/tmp' },
          },
        ],
      },
    ];

    const row = extractOpenCodeSessionAnalytics({
      sessionId: 'comate-oc-1',
      workspaceId: 'ws-1',
      fingerprint: 123,
      extractedAt: 456,
      messages,
    });

    assert.equal(row.totalTokens, 180);
    assert.equal(row.inputTokens, 100);
    assert.equal(row.outputTokens, 50);
    assert.equal(row.cacheReadTokens, 25);
    assert.equal(row.cacheCreationTokens, 5);
    assert.equal(row.estimatedCostUsd, 0.0125);
    assert.equal(row.costCoveragePercent, 100);
    assert.equal(row.durationMs, 3_000);
    assert.equal(row.messageCount, 1);
    assert.deepEqual(row.modelUsage, [{
      model: 'kimi-k2.5',
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 25,
      cacheCreationTokens: 5,
      totalTokens: 180,
    }]);
    assert.deepEqual(row.toolUsage, [{ tool: 'Bash', count: 1 }]);
    assert.equal(row.dailyStats.length, 1);
    assert.equal(row.dailyStats[0]?.tokens, 180);
    assert.equal(row.dailyStats[0]?.messages, 1);
    assert.equal(row.dailyStats[0]?.durationMs, 3_000);
  });
});
