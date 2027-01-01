import { randomUUID } from 'node:crypto';
import { wecomOfficialCli } from './wecom-official-cli.js';

// Match @wecom/cli 1.3.6 auth/qrcode.rs. The CLI executable persists its own
// profile; use the same exchange directly to keep credentials in Comate.
const source = 'wecom_cli_external';
const platforms: Partial<Record<NodeJS.Platform, number>> = { darwin: 1, win32: 2, linux: 3 };
const platform = platforms[process.platform] ?? 0;
const lifetime = 300_000;
interface Scan {
  target: string | null;
  scode: string;
  expiresAt: number;
  timer: NodeJS.Timeout;
  controller: AbortController;
  polling?: boolean;
  credentials?: { botId: string; botSecret: string };
  verified?: boolean;
}

async function request(path: string, cancel?: AbortSignal) {
  const timeout = AbortSignal.timeout(12_000);
  const response = await fetch('https://work.weixin.qq.com/ai/qc/' + path, {
    redirect: 'error', signal: cancel ? AbortSignal.any([timeout, cancel]) : timeout,
  });
  if (!response.ok) throw new Error('WeCom unavailable');
  return (await response.json() as { data?: {
    scode?: string; auth_url?: string; status?: string;
    bot_info?: { botid?: string; secret?: string };
  } }).data;
}

export class WecomScans {
  private scans = new Map<string, Scan>();

  async create(target: string | null) {
    if (this.scans.size >= 10) throw new Error('Too many pending scans');
    const data = await request(`generate?source=${source}&plat=${platform}`);
    if (typeof data?.scode !== 'string' || !data.scode || typeof data.auth_url !== 'string') {
      throw new Error('Invalid WeCom scan response');
    }
    const url = new URL(data.auth_url);
    if (url.origin !== 'https://work.weixin.qq.com' || url.username || url.password ||
        url.pathname !== '/ai/qc/c' || !url.searchParams.get('s')) throw new Error('Invalid WeCom scan URL');
    if (this.scans.size >= 10) throw new Error('Too many pending scans');
    const id = randomUUID();
    const expiresAt = Date.now() + lifetime;
    const timer = setTimeout(() => this.cancel(id), lifetime).unref();
    this.scans.set(id, { target, scode: data.scode, expiresAt, timer, controller: new AbortController() });
    return { id, qrUrl: url.href, expiresAt };
  }

  cancel(id: string) {
    const scan = this.scans.get(id);
    if (!scan) return;
    clearTimeout(scan.timer);
    scan.controller.abort();
    this.scans.delete(id);
  }

  async poll(id: string) {
    const scan = this.scans.get(id);
    if (!scan || Date.now() >= scan.expiresAt) return { state: 'expired' };
    if (scan.verified && scan.credentials) return { state: 'ready', botId: scan.credentials.botId };
    if (scan.polling) return { state: 'waiting' };
    scan.polling = true;
    try {
      const signal = scan.controller.signal;
      if (!scan.credentials) {
        const data = await request('query_result?scode=' + encodeURIComponent(scan.scode), signal);
        if (signal.aborted) return { state: 'expired' };
        if (!data?.status) throw new Error('Invalid WeCom scan status');
        if (['expired', 'timeout', 'cancelled', 'canceled', 'reject', 'failed'].includes(data.status)) {
          this.cancel(id);
          return { state: 'expired' };
        }
        if (data.status !== 'success') return { state: 'waiting' };
        const { botid: botId, secret: botSecret } = data.bot_info ?? {};
        if (typeof botId !== 'string' || !botId.trim() || typeof botSecret !== 'string' || !botSecret.trim()) {
          throw new Error('Missing WeCom credentials');
        }
        // The QR exchange may be single-use. Retry just the token exchange
        // on network errors, keeping the unverified result inaccessible.
        scan.credentials = { botId, botSecret };
      }
      const { botId, botSecret } = scan.credentials;
      await wecomOfficialCli.verifyScan(botId, botSecret, signal);
      if (this.scans.get(id) !== scan || Date.now() >= scan.expiresAt) return { state: 'expired' };
      scan.verified = true;
      return { state: 'ready', botId };
    } finally {
      scan.polling = false;
    }
  }

  consume(id: string, target: string | null) {
    const scan = this.scans.get(id);
    if (!scan?.verified || !scan.credentials || scan.target !== target || Date.now() >= scan.expiresAt) return null;
    this.cancel(id);
    return scan.credentials;
  }
}

export const wecomScans = new WecomScans();
