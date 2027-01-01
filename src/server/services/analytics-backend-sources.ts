import { randomUUID } from 'node:crypto';

import type { ChatSession } from '../models/session.js';
import type { Workspace } from '../models/workspace.js';
import type { SessionAnalyticsRow } from '../storage/analytics-cache.js';
import type { BackendId } from './agent-backends.js';
import {
  extractOpenCodeSessionAnalytics,
} from './analytics-backend-readers.js';
import {
  opencodeFetch,
  opencodeServerManager,
  type OpencodeServerManager,
} from './opencode-server-manager.js';
import type { OpencodeRestMessage } from './opencode-transcript.js';

export type AnalyticsBackend = Extract<BackendId, 'opencode'>;

export interface AnalyticsBackendTarget {
  session: ChatSession;
  fingerprint: number;
}

export interface AnalyticsBackendSource {
  backend: AnalyticsBackend;
  extractWorkspace(
    workspace: Workspace,
    targets: readonly AnalyticsBackendTarget[],
    extractedAt: number,
  ): Promise<SessionAnalyticsRow[]>;
}

type OpenCodeFetch = typeof opencodeFetch;

export class OpenCodeAnalyticsSource implements AnalyticsBackendSource {
  readonly backend = 'opencode' as const;

  constructor(
    private readonly manager: OpencodeServerManager = opencodeServerManager,
    private readonly fetchImpl: OpenCodeFetch = opencodeFetch,
  ) {}

  async extractWorkspace(
    workspace: Workspace,
    targets: readonly AnalyticsBackendTarget[],
    extractedAt: number,
  ): Promise<SessionAnalyticsRow[]> {
    if (targets.length === 0) return [];
    // Each refresh owns its ephemeral reader server. Concurrent global and
    // workspace requests must not stop one another's process mid-fetch.
    const serverKey = `analytics:${workspace.id}:${randomUUID()}`;
    const instance = await this.manager.ensureServer(serverKey, workspace.folderPath, {
      // Reading persisted history does not need an inference provider. Keeping
      // this server credential-free also means opening Analytics never exposes
      // a session Provider secret to an extra process.
      config: {},
      env: process.env,
    });
    const rows: SessionAnalyticsRow[] = [];
    try {
      for (const target of targets) {
        const backendSessionId = target.session.backendSessionId;
        if (!backendSessionId) continue;
        try {
          const response = await this.fetchImpl(instance, `/session/${backendSessionId}/message`);
          if (!response.ok) {
            throw new Error(`OpenCode history returned HTTP ${response.status}`);
          }
          const messages = await response.json() as OpencodeRestMessage[];
          rows.push(extractOpenCodeSessionAnalytics({
            sessionId: target.session.id,
            workspaceId: workspace.id,
            fingerprint: target.fingerprint,
            extractedAt,
            messages,
          }));
        } catch (error) {
          console.warn(
            `[OpenCodeAnalyticsSource] failed to extract session ${target.session.id}:`,
            error,
          );
        }
      }
    } finally {
      await this.manager.stopServer(serverKey);
    }
    return rows;
  }
}

export const analyticsBackendSources: readonly AnalyticsBackendSource[] = [
  new OpenCodeAnalyticsSource(),
];
