import { useCallback, useEffect, useRef, useState } from 'react';
import type { FeishuAccess } from '@comate/api-contracts';
import { useBotStore, type Bot } from '../stores/bot-store';

export async function feishuRequest<T>(
  id: string, appId: string, action: 'access' | 'apply' | 'menu', data: object, signal?: AbortSignal,
): Promise<T> {
  const response = await fetch('/api/bots/' + encodeURIComponent(id) + '/feishu/' + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...data, appId }), signal,
  });
  if (!response.ok) throw new Error('Feishu unavailable');
  return response.json();
}

export function useFeishuIdentity(bot: Bot | null, epoch: number) {
  const id = bot?.id;
  const channel = bot?.channelSettings.feishu;
  const appId = channel?.enabled && channel.appSecret ? channel.appId : undefined;
  const origin = channel?.serverUrl;
  const key = JSON.stringify([id, appId, origin, epoch]);
  const [snapshot, setSnapshot] = useState<{ key: string; info?: FeishuAccess; failed?: boolean }>();
  const pending = useRef<AbortController>();
  const refresh = useCallback(async () => {
    if (!id || !appId) return;
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setSnapshot({ key });
    try {
      const info = await feishuRequest<FeishuAccess>(id, appId, 'access', {}, request.signal);
      if (request.signal.aborted) return;
      if (!info.botName || !info.openId) throw new Error();
      setSnapshot({ key, info });
      useBotStore.setState(state => {
        const bot = state.bots.find(item => item.id === id);
        const feishu = bot?.channelSettings.feishu;
        if (!bot || !feishu?.enabled || !feishu.scanned || feishu.appId !== appId || feishu.serverUrl !== origin) return state;
        const name = bot.channelSettings.wecom?.enabled ? bot.name : info.botName!;
        if (name === bot.name && info.botName === feishu.botName) return state;
        return { bots: state.bots.map(item => item.id === id ? {
          ...bot, name, channelSettings: { ...bot.channelSettings, feishu: { ...feishu, botName: info.botName } },
        } : item) };
      });
    } catch {
      if (!request.signal.aborted) setSnapshot({ key, failed: true });
    }
  }, [id, appId, key, origin]);

  useEffect(() => {
    void refresh();
    return () => pending.current?.abort();
  }, [refresh]);

  const current = snapshot?.key === key ? snapshot : undefined;
  return id && appId ? { id, appId, info: current?.info, failed: current?.failed, refresh } : undefined;
}

export type FeishuIdentity = NonNullable<ReturnType<typeof useFeishuIdentity>>;
