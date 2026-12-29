import { builtinSkillRoots } from './builtin-skills.js';
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { homedir } from 'node:os';
import path from 'node:path';
import { sanitizeSubprocessEnv } from '../utils/sanitize-env.js';
import { CODEX_EXPECTED_VERSION, resolveCodexBinary } from '../utils/resolve-codex-binary.js';
import type { SkillMetadata } from '../generated/codex-protocol/v2/SkillMetadata.js';
import type { SkillsListResponse } from '../generated/codex-protocol/v2/SkillsListResponse.js';
import { CodexRpcClient, CodexRpcError } from './codex-rpc-client.js';

export type CodexSkill = Pick<SkillMetadata, 'name' | 'description' | 'path'>;

export class CodexAppServerManager extends EventEmitter {
  private process?: ChildProcessWithoutNullStreams;
  private client?: CodexRpcClient;
  private starting?: Promise<CodexRpcClient>;
  private generation = 0;
  private readonly skillRoots = new Set<string>();
  private skillRootsUpdate: Promise<void> = Promise.resolve();

  constructor(private readonly sessionEnv?: Record<string, string | undefined>) { super(); }

  async ensureClient(): Promise<CodexRpcClient> {
    if (this.client && this.process?.exitCode === null) return this.client;
    if (this.starting) return this.starting;
    this.starting = this.start().finally(() => { this.starting = undefined; });
    return this.starting;
  }

  async request<T>(method: string, params?: unknown, timeoutMs = 30_000): Promise<T> {
    let delayMs = 100;
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await (await this.ensureClient()).request<T>(method, params, timeoutMs);
      } catch (error) {
        if (!(error instanceof CodexRpcError) || error.code !== -32001 || attempt >= 3) throw error;
        await new Promise((resolve) => setTimeout(resolve, delayMs + Math.floor(Math.random() * 50)));
        delayMs *= 2;
      }
    }
  }

  /** Keep the process-wide Codex skill catalog aware of Comate's skill roots. */
  async registerSkillRoots(roots: string[]): Promise<void> {
    for (const root of roots) this.skillRoots.add(root);
    this.skillRootsUpdate = this.skillRootsUpdate
      .catch(() => undefined)
      .then(async () => {
        await this.request('skills/extraRoots/set', {
          extraRoots: [...this.skillRoots].sort(),
        });
      });
    await this.skillRootsUpdate;
  }

  async listSkills(cwd: string): Promise<CodexSkill[]> {
    if (!this.sessionEnv) {
      // Discovery has its own process: project roots must never accumulate in
      // the shared history/account manager or another workspace's catalog.
      const scoped = new CodexAppServerManager({ ...process.env, COMATE_BUILTIN_SKILLS: 'skill-manager' });
      try {
        await scoped.registerSkillRoots([path.join(cwd, '.claude', 'skills')]);
        return await scoped.listSkills(cwd);
      } finally { await scoped.stop(); }
    }
    await this.registerSkillRoots([
      path.join(homedir(), '.claude', 'skills'),
      ...builtinSkillRoots(this.sessionEnv?.COMATE_BUILTIN_SKILLS?.split(',') ?? ['skill-manager']),
    ]);
    const response = await this.request<SkillsListResponse>('skills/list', {
      cwds: [cwd],
      forceReload: true,
    });
    const entry = response.data.find((item) => item.cwd === cwd) ?? response.data[0];
    return (entry?.skills ?? [])
      .filter((skill) => skill.enabled)
      .map(({ name, description, path: skillPath }) => ({
        name,
        description,
        path: skillPath,
      }));
  }

  private async start(): Promise<CodexRpcClient> {
    const binary = resolveCodexBinary();
    if (!binary) throw new Error('Pinned Codex runtime is unavailable');
    const version = execFileSync(binary, ['--version'], { encoding: 'utf8', timeout: 5_000 }).trim();
    if (!version.endsWith(CODEX_EXPECTED_VERSION)) {
      throw new Error(`Codex version mismatch: expected ${CODEX_EXPECTED_VERSION}, got ${version}`);
    }
    const env = sanitizeSubprocessEnv(this.sessionEnv ?? process.env as Record<string, string | undefined>);
    // Preserve the app's executable path, not ambient WECOM channel secrets.
    if (this.sessionEnv?.WECOM_CLI_PATH) env.WECOM_CLI_PATH = this.sessionEnv.WECOM_CLI_PATH;
    // CODEX_HOME deliberately survives sanitization: native CLI and Comate share identity/history.
    if (process.env.CODEX_HOME) env.CODEX_HOME = process.env.CODEX_HOME;
    const child = spawn(binary, ['app-server'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    this.process = child;
    const client = new CodexRpcClient(child.stdout, child.stdin);
    this.client = client;
    const generation = ++this.generation;
    child.stderr.on('data', (chunk: Buffer) => this.emit('stderr', redact(chunk.toString())));
    child.once('exit', (code, signal) => {
      if (this.process === child) {
        this.process = undefined;
        this.client = undefined;
      }
      client.close(new Error(`Codex app-server exited (${code ?? signal ?? 'unknown'})`));
      this.emit('exit', { code, signal, generation });
    });
    try {
      await client.request('initialize', {
        clientInfo: { name: 'comate', title: 'Comate', version: '0.4.11-beta.1' },
        capabilities: null,
      }, 10_000);
      client.notify('initialized');
    } catch (error) {
      if (this.process === child) this.process = undefined;
      if (this.client === client) this.client = undefined;
      client.close(error instanceof Error ? error : new Error(String(error)));
      if (child.exitCode === null) child.kill('SIGTERM');
      throw error;
    }
    return client;
  }

  async stop(): Promise<void> {
    const child = this.process;
    this.process = undefined;
    this.client?.close();
    this.client = undefined;
    if (child?.exitCode === null) child.kill('SIGTERM');
  }
}

function redact(value: string): string {
  return value
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, '[REDACTED]')
    .replace(/(authorization|api[_-]?key|token)\s*[:=]\s*\S+/gi, '$1=[REDACTED]')
    .slice(-4_000);
}

export const codexAppServerManager = new CodexAppServerManager();
