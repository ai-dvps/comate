import { execFile } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { getStorageDir } from '../storage/data-dir.js';
import type { EffectiveProviderConfiguration } from './provider-resolver.js';

export const DEEPSEEK_VERSION = '0.2.2-rc.5';
export const DEEPSEEK_MODEL = 'deepseek-v4-flash';
export const DEEPSEEK_CUSTOM_ROUTE = 'comate-provider';
const PROVIDER_KEY_ENV = 'COMATE_DSH_PROVIDER_API_KEY';
const PROVIDER_PROTOCOLS = {
  'direct-anthropic': 'anthropic-messages',
  'direct-openai-chat': 'openai-completions',
  'direct-openai-responses': 'openai-responses',
  'codex-chat-route': 'openai-completions',
} as const;

export type DeepSeekProviderRoute = Pick<Extract<EffectiveProviderConfiguration, { available: true }>,
  'baseUrl' | 'credential' | 'mode' | 'model'>;
let apiKey: string | undefined;

export function captureDeepSeekCredential(): void {
  if (!process.env.COMATE_DEEPSEEK_RUNTIME_DIR) return;
  apiKey = process.env.DEEPSEEK_API_KEY?.trim();
  delete process.env.DEEPSEEK_API_KEY;
}

export function stripDeepSeekCredential(env: NodeJS.ProcessEnv): void {
  if (apiKey && env.DEEPSEEK_API_KEY?.trim() === apiKey) delete env.DEEPSEEK_API_KEY;
}

export function hasDeepSeekOfficialCredential(): boolean {
  return Boolean(apiKey);
}

export function redactDeepSeekCredential(text: string, credential = apiKey): string {
  return credential ? text.split(credential).join('[REDACTED]') : text;
}

export interface DeepSeekNotification {
  method: string;
  params: Record<string, unknown>;
}

interface DeepSeekSubscription extends AsyncIterable<DeepSeekNotification> {
  tryNext(): DeepSeekNotification | undefined;
  close(): void;
}

// This is the slice of the pinned SDK used by CoMate. The implementation
// resides in the operator's installation, outside the sidecar's pkg snapshot.
export interface DeepSeekClient {
  start(): void;
  initialize(params: Record<string, unknown>): Promise<{ serverInfo?: { name?: string } }>;
  onRequest(handler: (method: string, params: Record<string, unknown>) => Promise<unknown>): void;
  subscribe(filter?: (event: DeepSeekNotification) => boolean): DeepSeekSubscription;
  prompt(sessionId: string, content: Array<{ type: 'text'; text: string }>): Promise<string>;
  resumeSession(sessionId: string): Promise<void>;
  request(method: 'session/wait', params: { sessionId: string }): Promise<unknown>;
  close(): Promise<void>;
}

export type DeepSeekQuestionHandler = (
  request: Record<string, unknown>, context: { signal: AbortSignal },
) => Promise<unknown>;

function isUnder(root: string, file: string): boolean {
  const offset = relative(root, file);
  return offset !== '' && offset !== '..' && !offset.startsWith('..' + sep) && !isAbsolute(offset);
}

export function resolveDeepSeekInstallation(directory: string): { sdkEntry: string; cliEntry: string } {
  if (!isAbsolute(directory)) throw new Error('COMATE_DEEPSEEK_RUNTIME_DIR must be an absolute path');
  try {
    const root = realpathSync(directory);
    const sdkManifest = createRequire(join(root, 'package.json')).resolve('@deepseek-ai/dsh-sdk-client/package.json');
    const cliManifest = createRequire(sdkManifest).resolve('@deepseek-ai/dsh/package.json');
    if (![sdkManifest, cliManifest].every(file => isUnder(root, realpathSync(file)))) {
      throw new Error('package resolved outside runtime directory');
    }
    const sdk = JSON.parse(readFileSync(sdkManifest, 'utf8'));
    const cli = JSON.parse(readFileSync(cliManifest, 'utf8'));
    if (sdk.version !== DEEPSEEK_VERSION || cli.version !== DEEPSEEK_VERSION) {
      throw new Error('version mismatch');
    }
    const sdkEntry = realpathSync(join(dirname(sdkManifest), sdk.main));
    const cliEntry = realpathSync(join(dirname(cliManifest), cli.bin.dsh));
    if (!isUnder(root, sdkEntry) || !isUnder(root, cliEntry)) throw new Error('entry outside runtime directory');
    return { sdkEntry, cliEntry };
  } catch {
    throw new Error(`Install @deepseek-ai/dsh-sdk-client@${DEEPSEEK_VERSION} in COMATE_DEEPSEEK_RUNTIME_DIR`);
  }
}

export function deepseekChildEnvironment(key?: string, parent = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of ['PATH', 'Path', 'HOME', 'USERPROFILE', 'SystemRoot', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'LANG']) {
    if (parent[name] !== undefined) env[name] = parent[name];
  }
  return {
    ...env,
    ...((process as NodeJS.Process & { pkg?: unknown }).pkg ? { PKG_EXECPATH: 'PKG_INVOKE_NODEJS' } : {}),
    ...(key ? { DEEPSEEK_API_KEY: key } : {}),
    DSH_PERMISSION_MODE: 'workspace-write',
    DSH_TELEMETRY_MODE: 'DISABLED',
  };
}

export async function checkDeepSeekInstallation(directory: string): Promise<true | string> {
  try {
    const { cliEntry } = resolveDeepSeekInstallation(directory);
    const { stdout } = await promisify(execFile)(process.execPath, [cliEntry, '--version'], {
      env: deepseekChildEnvironment(), timeout: 5_000, windowsHide: true,
    });
    if (stdout.trim() === DEEPSEEK_VERSION) return true;
  } catch (error) {
    if (error instanceof Error && /^(Install @deepseek-ai|COMATE_DEEPSEEK_RUNTIME_DIR)/.test(error.message)) {
      return error.message;
    }
  }
  return 'DeepSeek Harness could not start with the CoMate Node runtime';
}

export async function createDeepSeekClient(
  sessionId: string,
  cwd: string,
  onUserQuestion?: DeepSeekQuestionHandler,
  route?: DeepSeekProviderRoute,
): Promise<DeepSeekClient> {
  const directory = process.env.COMATE_DEEPSEEK_RUNTIME_DIR;
  if (!directory || !(route?.credential ?? apiKey)) throw new Error('DeepSeek Harness installation and API key are required');
  if (!/^[a-f0-9-]{36}$/i.test(sessionId)) throw new Error('Invalid DeepSeek session ID');
  const { sdkEntry, cliEntry } = resolveDeepSeekInstallation(directory);
  const dshHome = join(getStorageDir(), 'deepseek-harness', sessionId);
  await mkdir(dshHome, { recursive: true, mode: 0o700 });
  const patch = join(dshHome, 'comate.patch.yml');
  await writeFile(patch, JSON.stringify([
    { id: 'session-log-deepseek', config: { enabled: false } },
    ...(route ? [{
      id: 'llm-pi-ai', config: { providers: {
        [DEEPSEEK_CUSTOM_ROUTE]: {
          api: PROVIDER_PROTOCOLS[route.mode], baseURL: route.baseUrl, apiKeyEnv: PROVIDER_KEY_ENV,
          models: [{ id: route.model, contextWindow: 128_000, maxTokens: 8_192 }],
        },
      } },
    }] : []),
  ]), { mode: 0o600 });
  // A file URL keeps Node's ESM loader responsible for this on-disk package,
  // including when the importing sidecar was built as a CJS pkg bundle.
  const { HarnessClient } = await import(pathToFileURL(sdkEntry).href) as {
    HarnessClient: new (options: Record<string, unknown>) => DeepSeekClient;
  };
  return new HarnessClient({
    dshBin: cliEntry, dshHome, processCwd: cwd, patches: [patch],
    env: route
      ? { ...deepseekChildEnvironment(), [PROVIDER_KEY_ENV]: route.credential }
      : deepseekChildEnvironment(apiKey),
    onUserQuestion,
    initializeTimeoutMs: 15_000, disposeEofGraceMs: 1_000, disposeGraceMs: 1_000,
  });
}
