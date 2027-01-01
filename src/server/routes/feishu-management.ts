import { Router } from 'express';
import { FEISHU_MENU_KEYS, FEISHU_OPTIONAL, type FeishuMenuKey } from '@comate/api-contracts';
import { botService, BotValidationError } from '../services/bot-service.js';
import { feishuScans, officialDomain } from '../services/feishu-scan.js';
import { feishuAccess, provisionFeishuMenu } from '../services/feishu-access.js';
import { feishuUserResolver } from '../services/feishu-user-resolver.js';
import type { BotChannelSettings, FeishuChannelConfig } from '../models/bot.js';
import { store } from '../storage/sqlite-store.js';

export const feishuManagement = Router();

feishuManagement.post('/feishu/scan', async (req, res) => {
  const { target = null, appId, name, description, optional = [], autoMenu } = req.body ?? {};
  if (target !== null && (typeof target !== 'string' || !botService.getBot(target))) {
    return res.status(404).json({ error: 'Bot not found' });
  }
  if (!Array.isArray(optional) || optional.some(key => !FEISHU_OPTIONAL.includes(key)) ||
      new Set(optional).size !== optional.length) {
    return res.status(400).json({ error: 'Invalid permission selection' });
  }
  const current = target ? botService.getChannelSettings(target).feishu : undefined;
  const existing = current?.appId ? current : undefined;
  if (existing?.appId !== appId || (existing && (!existing.enabled || !existing.appSecret ||
      !officialDomain(existing.serverUrl)))) {
    return res.status(409).json({ error: 'Feishu settings changed or unsupported server' });
  }
  if (!existing && (typeof name !== 'string' || !name.trim() || name.length > 60 ||
      typeof description !== 'string' || description.length > 200)) {
    return res.status(400).json({ error: 'Invalid Feishu app profile' });
  }
  res.set('Cache-Control', 'no-store');
  try {
    const qr = await feishuScans.create({
      target, existing, name: existing?.botName || (existing ? 'Comate' : name.trim()),
      description: existing ? '' : description.trim(), optional, autoMenu: autoMenu === true,
    });
    if (res.destroyed) feishuScans.cancel(qr.id);
    else res.json(qr);
  } catch {
    res.status(502).json({ error: 'Feishu QR unavailable' });
  }
});

feishuManagement.post('/feishu/scan/status', (req, res) => {
  res.set('Cache-Control', 'no-store').json(feishuScans.status(req.body?.id));
});

feishuManagement.delete('/feishu/scan', (req, res) => {
  feishuScans.cancel(req.body?.id);
  res.sendStatus(204);
});

export function prepareFeishuScan(id: unknown, target: string | null, channels?: BotChannelSettings) {
  if (id === undefined) return { channels };
  const current = target ? botService.getChannelSettings(target).feishu : undefined;
  const scan = typeof id === 'string' && feishuScans.ready(id, target, current);
  if (!scan) throw new BotValidationError('Feishu scan expired or invalid');
  if (botService.listBots().some(b => b.id !== target &&
      botService.getChannelSettings(b.id).feishu?.appId === scan.config.appId)) {
    throw new BotValidationError('Feishu app already linked');
  }
  // Never merge a renderer-supplied server URL or identity into a QR binding.
  const config = current?.appId ? { ...current, appSecret: scan.config.appSecret } : scan.config;
  return {
    channels: { ...channels, feishu: config },
    bind(botId: string) {
      if (!scan.scanner || botService.listMembers(botId).some(m => m.channelKey === 'feishu' && m.roleKey === 'owner')) return;
      botService.addMember(botId, { channelKey: 'feishu', channelUserId: scan.scanner, roleKey: 'owner' });
      return scan.scanner;
    },
    async complete(botId: string, boundOwner?: string) {
      feishuScans.cancel(id);
      if (boundOwner && config.autoMenu) {
        // Menu permissions may still be awaiting tenant approval. The settings
        // panel reads the actual remote menu and supports retrying the publish.
        await provisionFeishuMenu(botId, boundOwner).catch(() => {});
      }
    },
  };
}

function matches(botId: string, config: FeishuChannelConfig) {
  const latest = botService.getChannelSettings(botId).feishu;
  return latest?.enabled && latest.appId === config.appId && latest.appSecret === config.appSecret &&
    latest.serverUrl === config.serverUrl;
}

feishuManagement.post('/:id/feishu/:action', async (req, res) => {
  const { id, action } = req.params;
  const input = req.body ?? {};
  const config = botService.getChannelSettings(id).feishu;
  res.set('Cache-Control', 'no-store');
  if (!config?.enabled || !config.appSecret || !config.appId || config.appId !== input.appId) {
    return res.status(409).json({ error: 'Feishu settings changed' });
  }
  try {
    if (action === 'members') {
      const result = await feishuUserResolver.sync(id, botService.listMembers(id), input.refresh === true);
      if (!matches(id, config)) return res.status(409).json({ error: 'Feishu settings changed' });
      return res.json({ ...result, members: result.resolved ? botService.listMembers(id) : undefined });
    }
    if (action === 'access') {
      const info = await feishuAccess.inspect(config);
      if (!matches(id, config)) return res.status(409).json({ error: 'Feishu settings changed' });
      const latest = botService.getChannelSettings(id);
      const channel = store.getBotChannelByKey(id, 'feishu');
      if (channel && latest.feishu?.scanned && info.botName && latest.feishu.botName !== info.botName) {
        store.updateBotChannel(channel.id, { feishu: { ...latest.feishu, botName: info.botName } });
      }
      // Preserve manual aliases and the WeCom name on dual-channel bots.
      if (config.scanned && !latest.wecom?.enabled && info.botName && botService.getBot(id)?.name !== info.botName) {
        botService.updateBot(id, { name: info.botName });
      }
      return res.json(info);
    }
    if (action === 'apply' && input.confirm === true) {
      await feishuAccess.apply(config);
      return res.json({ submitted: true });
    }
    if (action === 'menu') {
      const { operation, openId, keys } = input;
      const member = typeof openId === 'string' && /^ou_[\w-]+$/.test(openId) && botService.getMember(id, 'feishu', openId);
      if (!member || !['read', 'publish', 'reset'].includes(operation)) {
        return res.status(400).json({ error: 'Invalid Feishu menu target' });
      }
      if (operation === 'publish' && (!Array.isArray(keys) || !keys.length || new Set(keys).size !== keys.length ||
          keys.some((key: FeishuMenuKey) => !FEISHU_MENU_KEYS.includes(key) ||
            (key === 'workspace' && member.roleKey !== 'owner')))) {
        return res.status(400).json({ error: 'Invalid Feishu menu selection' });
      }
      const result = await feishuAccess.menu(config, openId, operation, keys);
      if (!matches(id, config)) return res.status(409).json({ error: 'Feishu settings changed' });
      return res.json(result);
    }
    return res.status(400).json({ error: 'Invalid Feishu operation' });
  } catch {
    return res.status(502).json({ error: 'Feishu operation failed' });
  }
});
