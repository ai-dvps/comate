import { useCallback, useEffect, useRef, useState } from 'react'
import type { WecomReadCheck } from '@comate/api-contracts'
import { useBotStore, type Bot } from '../stores/bot-store'

export async function checkWecomAccess(botId: string, options: {
  service?: WecomReadCheck
  syncNameFor?: string
  nameOnly?: boolean
}, signal?: AbortSignal) {
  const response = await fetch('/api/bots/' + encodeURIComponent(botId) + '/wecom/authorization', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(options), signal,
  })
  if (!response.ok) throw new Error()
  const result = await response.json()
  if (!result.verified || result.service !== options.service) throw new Error()
  return result as { botName?: string; identity?: string | null }
}

export function useWecomIdentity(bot: Bot | null) {
  const id = bot?.id
  const config = bot?.channelSettings.wecom
  const wecomId = config?.enabled && config.botSecret ? config.botId : undefined
  const [status, setStatus] = useState<'syncing' | 'synced' | 'failed'>('syncing')
  const request = useRef<AbortController>()

  const refresh = useCallback(async (includeIdentity = false) => {
    if (!id || !wecomId) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setStatus('syncing')
    try {
      const { botName, identity } = await checkWecomAccess(id, {
        syncNameFor: wecomId, nameOnly: !includeIdentity,
      }, controller.signal)
      if (controller.signal.aborted) return
      if (botName) {
        // The server already saved the name. Merge only this field, leaving any
        // concurrent edits and the rest of the channel configuration untouched.
        useBotStore.setState(state => {
          const current = state.bots.find(b => b.id === id)
          const channel = current?.channelSettings.wecom
          if (!current || current.name === botName || !channel?.enabled || channel.botId !== wecomId) return state
          return { bots: state.bots.map(b => b.id === id ? { ...b, name: botName } : b) }
        })
      }
      setStatus(botName ? 'synced' : 'failed')
      return identity
    } catch (error) {
      if (controller.signal.aborted) return
      setStatus('failed')
      if (includeIdentity) throw error
    }
  }, [id, wecomId])

  useEffect(() => {
    void refresh()
    return () => request.current?.abort()
  }, [refresh])

  return wecomId ? { status, refresh } : undefined
}

export type WecomIdentity = ReturnType<typeof useWecomIdentity>
