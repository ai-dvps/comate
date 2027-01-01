import { randomUUID } from 'node:crypto';
import { registerApp } from '@larksuiteoapi/node-sdk';
import { FEISHU_MENU_SCOPES, FEISHU_OPTION_SCOPES, FEISHU_REQUIRED, FEISHU_SCOPES, type FeishuOption } from '@comate/api-contracts';
import type { FeishuChannelConfig } from '../models/bot.js';

export interface FeishuScanOptions {
  target: string | null;
  existing?: FeishuChannelConfig;
  name: string;
  description: string;
  optional: FeishuOption[];
  autoMenu: boolean;
}

interface Ticket {
  target: string | null;
  existing?: FeishuChannelConfig;
  expiresAt: number;
  timer: NodeJS.Timeout;
  controller: AbortController;
  state: 'waiting' | 'ready' | 'denied' | 'failed' | 'expired';
  result?: { config: FeishuChannelConfig; scanner?: string };
}

export function officialDomain(serverUrl?: string) {
  return !serverUrl || serverUrl === 'https://open.feishu.cn' || serverUrl === 'https://open.larksuite.com';
}

export class FeishuScans {
  private readonly tickets = new Map<string, Ticket>();

  constructor(private readonly register = registerApp) {}

  create(options: FeishuScanOptions) {
    if (this.tickets.size >= 10) throw new Error('Too many scans');
    const { target, existing, optional, name, description, autoMenu } = options;
    const id = randomUUID();
    const controller = new AbortController();
    const { signal } = controller;
    const ticket: Ticket = {
      target, existing, controller, state: 'waiting', expiresAt: Date.now() + 15000,
      timer: setTimeout(() => this.cancel(id), 15000).unref(),
    };
    this.tickets.set(id, ticket);
    // registerApp owns the device code and the polling cadence. Only the
    // public verification link and this process-local ticket leave the server.
    return new Promise<{ id: string; qrUrl: string; expiresAt: number }>((resolve, reject) => {
      const unavailable = () => reject(new Error('Feishu QR unavailable'));
      signal.addEventListener('abort', unavailable, { once: true });
      let issued = false;
      void this.register({
        source: 'comate',
        signal,
        ...(existing?.appId ? { appId: existing.appId } : {
          createOnly: true, appPreset: { name, desc: description },
        }),
        addons: {
          ...(!existing && { preset: false }),
          scopes: { tenant: [...new Set([
            ...FEISHU_REQUIRED, ...(autoMenu ? FEISHU_MENU_SCOPES : []),
            ...optional.flatMap(key => FEISHU_OPTION_SCOPES[key]),
          ])].map(key => FEISHU_SCOPES[key]) },
          events: { items: { tenant: ['im.message.receive_v1', 'application.bot.menu_v6'] } },
          callbacks: { items: ['card.action.trigger'] },
        },
        onQRCodeReady: ({ url, expireIn }) => {
          const qr = new URL(url);
          if (signal.aborted || !officialDomain(qr.origin) || qr.username || qr.password ||
              !Number.isFinite(expireIn) || expireIn <= 0) throw new Error('Invalid scan');
          const lifetime = Math.min(600, expireIn) * 1000;
          clearTimeout(ticket.timer);
          ticket.timer = setTimeout(() => this.cancel(id), lifetime).unref();
          ticket.expiresAt = Date.now() + lifetime;
          issued = true;
          signal.removeEventListener('abort', unavailable);
          resolve({ id, qrUrl: qr.href, expiresAt: ticket.expiresAt });
        },
      }).then(({ client_id: appId, client_secret: appSecret, user_info: user }) => {
        if (signal.aborted) return;
        if (!issued || !appId?.trim() || !appSecret?.trim() || (existing && existing.appId !== appId)) {
          throw new Error('Invalid registration');
        }
        const scanner = typeof user?.open_id === 'string' && /^ou_[\w-]+$/.test(user.open_id)
          ? user.open_id : undefined;
        ticket.result = {
          scanner,
          config: {
            ...existing, enabled: true, appId, appSecret, scanned: true,
            autoMenu: existing ? existing.autoMenu : autoMenu,
            botName: existing?.botName || name,
            serverUrl: existing ? existing.serverUrl :
              user?.tenant_brand === 'lark' ? 'https://open.larksuite.com' : undefined,
          },
        };
        ticket.state = 'ready';
      }).catch((error: unknown) => {
        if (!issued) return this.cancel(id);
        const code = (error as { code?: string })?.code;
        ticket.state = code === 'access_denied' ? 'denied' : code === 'expired_token' ? 'expired' : 'failed';
      });
    });
  }

  status(id: string) {
    const ticket = this.tickets.get(id);
    if (!ticket || ticket.expiresAt <= Date.now()) return { state: 'expired' };
    return { state: ticket.state, appId: ticket.result?.config.appId };
  }

  // Claimed synchronously with the database transaction. A failed workspace
  // validation can be retried without having to create another application.
  ready(id: string, target: string | null, current?: FeishuChannelConfig) {
    const ticket = this.tickets.get(id);
    if (!ticket || ticket.state !== 'ready' || ticket.target !== target ||
        ticket.expiresAt <= Date.now() || ticket.existing?.appId !== current?.appId ||
        ticket.existing?.appSecret !== current?.appSecret || ticket.existing?.serverUrl !== current?.serverUrl ||
        (ticket.existing && !current?.enabled)) return;
    return ticket.result;
  }

  cancel(id: string) {
    const ticket = this.tickets.get(id);
    if (!ticket) return;
    this.tickets.delete(id);
    clearTimeout(ticket.timer);
    ticket.controller.abort();
  }
}

export const feishuScans = new FeishuScans();
