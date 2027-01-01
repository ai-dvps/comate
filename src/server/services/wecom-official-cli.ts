import { execFile } from 'node:child_process';
import { WECOM_CLI_SERVICES, type WecomCliService, type WecomReadCheck } from '@comate/api-contracts';
import { randomBytes } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256Hex } from '../utils/sha256.js';

type Params = Record<string, unknown>;
export interface WecomCliContext {
  botId: string;
  botSecret: string;
  resolveFile: (file: string) => string;
  checkCurrent: () => void;
  signal: AbortSignal;
}

interface Method {
  name: string;
  description: string;
}

interface Service extends Method {
  methods: Method[];
}

// No arbitrary argv, setup, local downloads, or alternate message delivery
// around Comate's bot/recipient policy. Only named methods in the pinned CLI
// catalog can be called. New verbs always require write approval.
const services = new Set<string>(WECOM_CLI_SERVICES);
const readVerb = /\.(get|list|search|find|query)$/;
const methodPattern = /^[a-z]+(?:\.[a-z]+){1,4}$/;
const kind = (method: string) => readVerb.test(method) ? 'query' : 'execute';

// whoami returns prose with two "名字" fields. Only trust the first, labelled
// bot block, and only when its ID matches the saved channel exactly.
export function wecomNameFromIdentity(identity: string | null, botId: string): string | undefined {
  if (!identity || !botId) return;
  const lines = identity.trim().replace(/^<extra_identity_context>\s*/, '').split(/\r?\n/);
  if (!/^机器人身份\s*[:：]$/.test(lines[0]?.trim())) return;
  const name = /^(?:名字|名称)\s*[:：]\s*(.+)$/.exec(lines[1]?.trim())?.[1].trim();
  const id = /^ID\s*[:：]\s*(.+)$/i.exec(lines[2]?.trim())?.[1].trim();
  if (id !== botId || !name || name.length > 128 || name.includes('[REDACTED]') ||
      /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(name)) return;
  return name;
}

// Only fixed, read-only queries are available from settings. Avoid matching
// business data by searching for a random term or a one-minute window.
function readCheck(service: WecomReadCheck): [string, Params] {
  const keywords = ['Comate' + randomBytes(6).toString('hex')];
  const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const range = { begin_time: day + ' 00:00:00', end_time: day + ' 00:01:00' };
  switch (service) {
    case 'contact': return ['contact.users.search', { keywords }];
    case 'doc': return ['doc.search', { keywords, search_scope: 'title', limit: 1 }];
    case 'disk': return ['disk.files.search', { keywords, limit: 1 }];
    case 'mail': return ['mail.search', { keywords, only_subject: true, limit: 1 }];
    case 'todo': return ['todo.list', { keywords, limit: 1 }];
    case 'calendar': return ['calendar.schedules.list', range];
    case 'meeting': return ['meeting.list', { ...range, limit: 1 }];
    case 'chat': return ['chat.groups.list', range];
  }
}

function binary(): string {
  const name = process.platform === 'win32' ? 'wecom-cli.exe' : 'wecom-cli';
  if (process.env.TAURI_RESOURCE_DIR) return path.join(process.env.TAURI_RESOURCE_DIR, name);
  return fileURLToPath(new URL(`../../../node_modules/@wecom/cli-${process.platform}-${process.arch}/bin/${name}`, import.meta.url));
}

// Same signed exchange as @wecom/cli auth init. Using its documented token
// environment keeps the bot secret out of argv and the user's CLI profile.
async function authenticate(botId: string, secret: string, bindSource: 1 | 2 = 1, signal?: AbortSignal): Promise<string> {
  const time = Math.floor(Date.now() / 1000);
  const nonce = `cli_${Date.now()}_${randomBytes(4).toString('hex')}`;
  const signature = sha256Hex(secret + botId + time + nonce);
  const timeout = AbortSignal.timeout(15_000);
  const response = await fetch('https://qyapi.weixin.qq.com/cgi-bin/aibot/cli/get_cli_config', {
    method: 'POST', redirect: 'error', signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bot_id: botId, time, nonce, signature, bind_source: bindSource }),
  });
  if (!response.ok) throw new Error(`企微授权失败 (HTTP ${response.status})`);
  const result = await response.json() as { errcode?: number; token?: string };
  if (result.errcode || typeof result.token !== 'string' || !result.token) throw new Error(`企微授权失败 (${result.errcode ?? 'no token'})，请检查机器人配置和企微授权。`);
  return result.token;
}

async function run(args: string[], cwd: string, signal?: AbortSignal, token?: string) {
  const configDir = path.join(cwd, '.config');
  // Never inherit provider keys, WECOM_CLI_* overrides, or workspace .env.
  const env = {
    HOME: cwd, USERPROFILE: cwd, SystemRoot: process.env.SystemRoot,
    TMPDIR: cwd, TEMP: cwd, TMP: cwd, WECOM_CLI_CONFIG_DIR: configDir,
    ...(token ? { WECOM_CLI_ACCESS_TOKEN: token } : {}),
  };
  return new Promise<string>((resolve, reject) => {
    const child = execFile(binary(), args, {
      cwd, env, signal, timeout: 60_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true,
    }, (error, stdout) => {
      // execFile errors contain argv. Never return those or raw stderr.
      if (error && (!stdout || error.killed || typeof error.code !== 'number')) {
        reject(new Error(signal?.aborted ? '企微操作已取消' : '官方企微 CLI 运行失败，请检查安装、请求大小或超时。'));
      } else resolve(token ? stdout.split(token).join('[REDACTED]') : stdout);
    });
    child.stdin?.end();
  });
}

async function isolated<T>(fn: (dir: string) => Promise<T>) {
  const dir = await mkdtemp(path.join(tmpdir(), 'comate-wecom-'));
  try {
    await writeFile(path.join(dir, '.env'), '', { flag: 'wx' });
    return await fn(dir);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
}

async function stageFiles(input: Params, dir: string, ctx: WecomCliContext) {
  const params = structuredClone(input);
  let bytes = 0;
  let count = 0;
  // Paths are also accepted inside nested arrays (e.g. mail attachments).
  async function visit(obj: Params, depth: number) {
    if (depth > 32) throw new Error('企微参数嵌套过深');
    for (const [key, value] of Object.entries(obj)) {
      if (/path$|^output$|^save_dir$/i.test(key)) {
        if (!['file_path', 'image_path', 'content_path'].includes(key) || typeof value !== 'string') {
          throw new Error('不支持该本地路径参数');
        }
        const source = ctx.resolveFile(value);
        bytes += (await stat(source)).size;
        if (++count > 50 || bytes > 50 * 1024 * 1024) throw new Error('企微上传超过 50 个文件或 50 MB');
        const folder = path.join(dir, String(count));
        await mkdir(folder);
        const dest = path.join(folder, path.basename(source));
        await copyFile(source, dest);
        obj[key] = dest;
      } else if (value && typeof value === 'object') await visit(value as Params, depth + 1);
    }
  }
  await visit(params, 0);
  return params;
}

export class WecomOfficialCli {
  private catalog?: Promise<Service[]>;
  private tokens = new Map<string, { fingerprint: string; token: Promise<string> }>();
  private identityRequests = new Map<string, Promise<string | null>>();

  private load() {
    this.catalog ??= isolated(async dir => {
      const list = JSON.parse(await run(['schema', 'list'], dir)) as Service[];
      return list.filter(s => services.has(s.name)).map(s => ({
        name: s.name, description: s.description,
        methods: s.methods.filter(m => methodPattern.test(m.name) &&
          m.name.startsWith(s.name + '.') && !m.name.endsWith('.download') && !m.name.endsWith('.addjsx')),
      }));
    }).catch(error => { this.catalog = undefined; throw error; });
    return this.catalog;
  }

  async discover(name?: string, definition?: string, disabled: WecomCliService[] = []) {
    const list = await this.load();
    if (!name) return list.filter(s => !disabled.includes(s.name as WecomCliService)).map(({ name, description }) => ({ name, description }));
    const service = list.find(s => s.name === name);
    if (service) return service.methods.map(m => ({ ...m, tool: kind(m.name) }));
    await this.validate(name);
    return isolated(async dir => {
      const schema = JSON.parse(await run(['schema', 'get', name], dir)) as {
        request: { $ref: string }; schemas: Record<string, Params>;
      };
      const ref = definition ?? schema.request.$ref;
      if (!Object.prototype.hasOwnProperty.call(schema.schemas, ref)) throw new Error('未找到对应的企微参数定义');
      return { method: name, tool: kind(name), definition: ref, parameters: schema.schemas[ref] };
    });
  }

  async validate(method: string, tool?: 'query' | 'execute') {
    if (!(await this.load()).some(s => s.methods.some(m => m.name === method))) throw new Error('未知或未开放的企微方法，请使用 discover 查询。');
    if (tool && tool !== kind(method)) throw new Error(`请使用 ${kind(method)} 调用 ${method}`);
  }

  // Settings only. CLI "auth show" checks local presence, even for an expired token.
  async verifyScan(botId: string, secret: string, signal: AbortSignal) {
    await authenticate(botId, secret, 2, signal);
  }

  async authorization(botId: string, secret: string) {
    // Share only in-flight calls. Reopening settings must see a recent rename.
    const key = JSON.stringify([botId, sha256Hex(secret)]);
    const pending = this.identityRequests.get(key);
    if (pending) return pending;
    const request = this.queryIdentity(botId, secret);
    this.identityRequests.set(key, request);
    try { return await request; }
    finally { this.identityRequests.delete(key); }
  }

  private async queryIdentity(botId: string, secret: string) {
    const token = await authenticate(botId, secret);
    this.tokens.set(botId, { fingerprint: sha256Hex(secret), token: Promise.resolve(token) });
    try {
      const output = await isolated(dir => run(['identity', 'whoami', '--json', '{}'], dir, AbortSignal.timeout(15_000), token));
      const identity = JSON.parse(output).extra_identity_context;
      if (typeof identity === 'string') return identity.split(secret).join('[REDACTED]').slice(0, 4096);
    } catch {
      // The identity service may be unavailable even if the token exchange succeeded.
    }
    return null;
  }

  async verifyRead(service: WecomReadCheck, botId: string, botSecret: string, checkCurrent: () => void) {
    const [method, params] = readCheck(service);
    await this.validate(method, 'query');
    await this.invoke({
      botId, botSecret, checkCurrent, signal: AbortSignal.timeout(30_000),
      resolveFile() { throw new Error('No files in WeCom access checks'); },
    }, method, params);
    checkCurrent();
  }

  private async token({ botId, botSecret }: WecomCliContext) {
    const fingerprint = sha256Hex(botSecret);
    const prior = this.tokens.get(botId);
    if (prior?.fingerprint === fingerprint) return prior.token;
    const entry = { fingerprint, token: authenticate(botId, botSecret) };
    this.tokens.set(botId, entry);
    try { return await entry.token; }
    catch (error) {
      if (this.tokens.get(botId) === entry) this.tokens.delete(botId);
      throw error;
    }
  }

  async invoke(ctx: WecomCliContext, method: string, input: Params): Promise<Params> {
    await this.validate(method);
    return isolated(async dir => {
      ctx.checkCurrent();
      const params = await stageFiles(input, dir, ctx);
      const args = [...method.split('.'), '--json', JSON.stringify(params)];
      for (let attempt = 0; ; attempt++) {
        ctx.checkCurrent();
        const token = await this.token(ctx);
        ctx.checkCurrent();
        const stdout = await run(args, dir, ctx.signal, token);
        let result: Params;
        try { result = JSON.parse(stdout); }
        catch { throw new Error('企微 CLI 未返回有效 JSON'); }
        const error = result.error as { code?: number; message?: string } | undefined;
        const code = error?.code ?? result.errcode;
        const message = String(error?.message ?? result.errmsg ?? '');
        // The env-token CLI translates 853004 into this AuthError. Never
        // replay a timeout or ambiguous failure of a mutating operation.
        if (!attempt && (code === 853004 || (error && message.includes('WECOM_CLI_ACCESS_TOKEN 已过期')))) {
          if (await this.tokens.get(ctx.botId)?.token === token) this.tokens.delete(ctx.botId);
          continue;
        }
        if (error || code) throw new Error(`企微操作失败 (${code ?? 'CLI'}): ${message.slice(0, 1000)}`);
        return result;
      }
    });
  }
}

export const wecomOfficialCli = new WecomOfficialCli();
