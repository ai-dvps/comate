import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, QrCode, X } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import type { Bot } from '../stores/bot-store'
import type { Workspace } from '../stores/workspace-store'
import ModalOverlay from './ModalOverlay'
import WecomAccess from './WecomAccess'
import type { WecomCliService } from '@comate/api-contracts'

type Scan = { id: string; qrUrl: string; expiresAt: number }
export type WecomBinding = { name: string; activeWorkspaceId: string; botId: string; scanId: string; disabled: WecomCliService[] }

interface Props {
  target?: Bot
  bots: Bot[]
  workspaces: Workspace[]
  initialName: string
  initialWorkspace: string
  initialDisabled?: WecomCliService[]
  onBind: (binding: WecomBinding) => Promise<void>
  onClose: () => void
}

const endpoint = '/api/bots/wecom/scan'

async function request(path: string, params: object, signal: AbortSignal) {
  const response = await fetch(endpoint + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params), signal,
  })
  if (!response.ok) throw new Error()
  return response.json()
}

export default function WecomScanDialog({ target, bots, workspaces, initialName, initialWorkspace, initialDisabled, onBind, onClose }: Props) {
  const { t } = useTranslation('settings')
  const [name, setName] = useState(initialName || t('bots.scan.defaultName'))
  const available = workspaces.filter(ws => !bots.some(b => b.id !== target?.id && b.activeWorkspaceId === ws.id))
  const [workspace, setWorkspace] = useState(available.find(ws => ws.id === initialWorkspace)?.id ?? '')
  const [disabled, setDisabled] = useState(initialDisabled ?? [])
  const [step, setStep] = useState<'setup' | 'loading' | 'scan' | 'saving' | 'error'>('setup')
  const [error, setError] = useState('')
  const [scan, setScan] = useState<Scan>()
  const dialog = useRef<HTMLDivElement>(null)
  const pending = useRef<AbortController>()

  useEffect(() => {
    const previous = document.activeElement
    return () => {
      pending.current?.abort()
      if (previous instanceof HTMLElement) previous.focus()
    }
  }, [])

  useEffect(() => {
    dialog.current?.focus()
  }, [step])

  // Each attempt owns one polling request at a time. Invalidate the server
  // ticket on close, timeout or retry, even during a slow status response.
  async function start() {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    const { signal } = controller
    setStep('loading')
    setError('')
    try {
      const ticket: Scan = await request('', { target: target?.id }, signal)
      const cancel = () => void fetch(endpoint, {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: ticket.id }),
      }).catch(() => {})
      if (signal.aborted) return cancel()
      signal.addEventListener('abort', cancel, { once: true })
      setScan(ticket)
      setStep('scan')
      let failures = 0
      while (!signal.aborted && Date.now() < ticket.expiresAt) {
        await new Promise(resolve => setTimeout(resolve, 3000))
        if (signal.aborted) return
        let result: { state: string; botId?: string }
        try {
          result = await request('/status', { id: ticket.id }, signal)
          failures = 0
        } catch (error) {
          // Keep the same session through brief connection drops.
          if (!signal.aborted && ++failures < 3) continue
          throw error
        }
        if (signal.aborted) return
        if (result.state === 'waiting') continue
        if (result.state === 'expired') break
        if (result.state !== 'ready' || !result.botId) throw new Error()
        if (bots.some(bot => bot.id !== target?.id && bot.channelSettings.wecom?.botId === result.botId)) {
          throw new Error(t('bots.scan.duplicate'))
        }
        setStep('saving')
        await onBind({ scanId: ticket.id, botId: result.botId, name: name.trim(), activeWorkspaceId: workspace, disabled })
        signal.removeEventListener('abort', cancel)
        return
      }
      throw new Error(t('bots.scan.expired'))
    } catch (err) {
      if (signal.aborted) return
      controller.abort()
      setError(err instanceof Error && err.message && !(err instanceof TypeError) ? err.message : t('bots.scan.failed'))
      setStep('error')
    }
  }

  const saving = step === 'saving'
  return (
    <ModalOverlay className="z-[60] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-overlay/60 backdrop-blur-sm" onClick={saving ? undefined : onClose} />
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="wecom-scan-title" tabIndex={-1}
        className="relative max-h-full w-full max-w-md overflow-y-auto rounded-xl border border-border bg-bg p-5 text-xs text-text-secondary shadow-2xl outline-none"
        onKeyDown={e => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            if (!saving) onClose()
          }
          if (e.key === 'Tab') {
            const controls = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button:enabled,input:enabled,select:enabled,summary'))
              .filter(control => control.getClientRects().length)
            const index = controls.indexOf(document.activeElement as HTMLElement)
            if (!controls.length || (e.shiftKey ? index <= 0 : index === controls.length - 1)) {
              e.preventDefault()
              controls[e.shiftKey ? controls.length - 1 : 0]?.focus()
            }
          }
        }}>
        <header className="flex items-center gap-2">
          <QrCode className="size-4 text-accent" />
          <h3 id="wecom-scan-title" className="flex-1 text-sm font-medium text-text-primary">
            {t(target ? 'bots.scan.connect' : 'bots.scan.create')}
          </h3>
          <button type="button" className="desk-icon" onClick={onClose} disabled={saving} title={t('actions.cancel')} aria-label={t('actions.cancel')}><X /></button>
        </header>
        {(step === 'setup' || step === 'error') ? (
          <form className="mt-4 space-y-4" onSubmit={e => { e.preventDefault(); void start() }}>
            {target ? <p>{target.name}</p> : (
              <>
                <label className="block">
                  {t('bots.name')}
                  <input className="mt-1 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary"
                    value={name} required onChange={e => setName(e.currentTarget.value)} />
                </label>
                <label className="block">
                  {t('bots.activeWorkspace')}
                  <select value={workspace} onChange={e => setWorkspace(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary">
                    <option value="">{t('bots.noActiveWorkspace')}</option>
                    {available.map(ws => <option key={ws.id} value={ws.id}>{ws.name}</option>)}
                  </select>
                </label>
              </>
            )}
            <WecomAccess setup disabled={disabled} onChange={setDisabled} />
            <p className="leading-relaxed">{t('bots.scan.intro')}</p>
            <p className="rounded-lg bg-surface p-3 leading-relaxed">{t('bots.scan.owner')}</p>
            {error && <p className="text-destructive" role="alert">{error}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="desk-btn" onClick={onClose}>{t('actions.cancel')}</button>
              <button type="submit" disabled={!name.trim()} className="rounded-lg bg-accent px-4 py-2 font-medium text-accent-foreground disabled:opacity-50">
                {t(step === 'error' ? 'bots.scan.retry' : 'bots.scan.generate')}
              </button>
            </div>
          </form>
        ) : (
          <div role="status" className="mt-4 flex flex-col items-center gap-3 text-center leading-relaxed">
            {step === 'scan' && scan ? (
              <>
                <QRCodeSVG className="h-auto max-w-full" title={t('bots.scan.code')} value={scan.qrUrl} size={224} marginSize={4} />
                <p className="font-medium text-text-primary">{t('bots.scan.wait', { name })}</p>
                <p>{t('bots.scan.hint')}</p>
                <button type="button" className="desk-btn" onClick={() => void start()}>{t('bots.scan.retry')}</button>
              </>
            ) : (
              <><Loader2 className="size-5 animate-spin text-accent" />{t(saving ? 'bots.scan.saving' : 'bots.scan.loading')}</>
            )}
          </div>
        )}
      </div>
    </ModalOverlay>
  )
}
