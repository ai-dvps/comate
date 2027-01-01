import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, QrCode, X } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import type { Bot } from '../stores/bot-store'
import type { Workspace } from '../stores/workspace-store'
import ModalOverlay from './ModalOverlay'
import WecomAccess from './WecomAccess'
import { FEISHU_OPTIONAL, FEISHU_OPTION_SCOPES, FEISHU_REQUIRED, FEISHU_SCOPES, type FeishuOption, type WecomCliService } from '@comate/api-contracts'

type Scan = { id: string; qrUrl: string; expiresAt: number }
export type ScanBinding = { activeWorkspaceId: string; botId: string; scanId: string; disabled: WecomCliService[]; name: string }

interface Props {
  channel: 'wecom' | 'feishu'
  initialName?: string
  target?: Bot
  bots: Bot[]
  workspaces: Workspace[]
  initialWorkspace: string
  initialDisabled?: WecomCliService[]
  onBind: (binding: ScanBinding) => Promise<void>
  onClose: () => void
}

async function request(path: string, params: object, signal: AbortSignal) {
  const response = await fetch(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params), signal,
  })
  if (!response.ok) throw new Error()
  return response.json()
}

export default function BotScanDialog({ channel, target, bots, workspaces, initialWorkspace, initialName, initialDisabled, onBind, onClose }: Props) {
  const { t } = useTranslation('settings')
  const endpoint = '/api/bots/' + channel + '/scan'
  const feishu = channel === 'feishu'
  const appId = feishu ? target?.channelSettings.feishu?.appId : undefined
  const copy = feishu ? 'bots.fs' : 'bots.scan'
  const [name, setName] = useState((initialName?.trim() || 'Comate').slice(0, 60))
  const [description, setDescription] = useState(t('bots.fs.defaultDescription'))
  const [optional, setOptional] = useState<FeishuOption[]>([])
  const [autoMenu, setAutoMenu] = useState(true)
  const available = workspaces.filter(ws => !bots.some(b => b.id !== target?.id && b.activeWorkspaceId === ws.id))
  const [workspace, setWorkspace] = useState(available.find(ws => ws.id === initialWorkspace)?.id ?? '')
  const [disabled, setDisabled] = useState(initialDisabled ?? [])
  const [step, setStep] = useState<'setup' | 'loading' | 'scan' | 'saving' | 'error'>('setup')
  const [error, setError] = useState('')
  const [scan, setScan] = useState<Scan>()
  const [verified, setVerified] = useState<string>()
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

  // Keep a confirmed Feishu ticket through a failed local save. Retrying
  // registration here would create a second app in the user's tenant.
  async function save(ticket: Scan, botId: string) {
    setStep('saving')
    setError('')
    try {
      await onBind({ scanId: ticket.id, botId, activeWorkspaceId: workspace, disabled, name: name.trim() })
      pending.current = undefined
    } catch (err) {
      if (!feishu) throw err
      setVerified(botId)
      setError(err instanceof Error && err.message ? err.message : t('bots.fs.failed'))
      setStep('error')
    }
  }

  // Each attempt owns one polling request at a time. Invalidate the server
  // ticket on close, timeout or retry, even during a slow status response.
  async function start() {
    if (verified && scan) {
      if (Date.now() < scan.expiresAt) return save(scan, verified)
      setVerified(undefined)
      setError(t('bots.scan.expired'))
      return
    }
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    const { signal } = controller
    setStep('loading')
    setError('')
    try {
      const ticket: Scan = await request(endpoint, {
        target: target?.id, ...(feishu && { appId, name, description, optional, autoMenu }),
      }, signal)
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
        let result: { state: string; botId?: string; appId?: string }
        try {
          result = await request(endpoint + '/status', { id: ticket.id }, signal)
          failures = 0
        } catch (error) {
          // Keep the same session through brief connection drops.
          if (!signal.aborted && ++failures < 3) continue
          throw error
        }
        if (signal.aborted) return
        if (result.state === 'waiting') continue
        if (result.state === 'expired') break
        if (result.state === 'denied') throw new Error(t('bots.fs.denied'))
        const botId = feishu ? result.appId : result.botId
        if (result.state !== 'ready' || !botId) throw new Error()
        if (bots.some(bot => bot.id !== target?.id &&
            (feishu ? bot.channelSettings.feishu?.appId : bot.channelSettings.wecom?.botId) === botId)) {
          throw new Error(t(`${copy}.duplicate`))
        }
        return await save(ticket, botId)
      }
      throw new Error(t('bots.scan.expired'))
    } catch (err) {
      if (signal.aborted) return
      controller.abort()
      setError(err instanceof Error && err.message && !(err instanceof TypeError) ? err.message : t(`${copy}.failed`))
      setStep('error')
    }
  }

  const saving = step === 'saving'
  return (
    <ModalOverlay className="z-[60] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-overlay/60 backdrop-blur-sm" onClick={saving ? undefined : onClose} />
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="bot-scan-title" tabIndex={-1}
        className="relative max-h-full w-full max-w-md overflow-y-auto rounded-xl border border-border bg-bg p-5 text-xs text-text-secondary shadow-2xl outline-none"
        onKeyDown={e => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            if (!saving) onClose()
          }
          if (e.key === 'Tab') {
            const controls = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button:enabled,input:enabled,textarea:enabled,select:enabled,summary'))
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
          <h3 id="bot-scan-title" className="flex-1 text-sm font-medium text-text-primary">
            {t(appId ? 'bots.fs.reauthorize' : target ? `${copy}.connect` : `${copy}.create`)}
          </h3>
          <button type="button" className="desk-icon" onClick={onClose} disabled={saving} title={t('actions.cancel')} aria-label={t('actions.cancel')}><X /></button>
        </header>
        {(step === 'setup' || step === 'error') ? (
          <form className="mt-4 space-y-4" onSubmit={e => { e.preventDefault(); void start() }}>
            {target ? <p>{target.name}</p> : (
              <label className="block">
                {t('bots.activeWorkspace')}
                <select value={workspace} onChange={e => setWorkspace(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary">
                  <option value="">{t('bots.noActiveWorkspace')}</option>
                  {available.map(ws => <option key={ws.id} value={ws.id}>{ws.name}</option>)}
                </select>
              </label>
            )}
            {verified ? <p>{t('bots.fs.verified', { appId: verified })}</p> : feishu ? (
              <>
                {!appId && (
                  <div className="space-y-3">
                    <label className="block">{t('bots.feishuBotName')}
                      <input required maxLength={60} value={name} onChange={e => setName(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary" />
                    </label>
                    <label className="block">{t('bots.fs.description')}
                      <textarea rows={2} maxLength={200} value={description} onChange={e => setDescription(e.target.value)}
                        className="mt-1 w-full resize-none rounded-lg border border-border bg-bg px-3 py-2 text-text-primary" />
                    </label>
                  </div>
                )}
                <fieldset className="space-y-2 rounded-lg border border-border p-3">
                  <legend className="px-1 font-medium text-text-primary">{t('bots.fs.permissions')}</legend>
                  <p className="leading-relaxed">{t('bots.fs.required')} · {FEISHU_REQUIRED.map(key => t(`bots.fs.scopes.${key}`)).join(' / ')}</p>
                  {FEISHU_OPTIONAL.map(key => (
                    <label key={key} className="flex items-start gap-2">
                      <input type="checkbox" className="mt-0.5" checked={optional.includes(key)}
                        onChange={e => setOptional(e.target.checked ? [...optional, key] : optional.filter(item => item !== key))} />
                      <span>{t(`bots.fs.scopes.${key}`)}
                        {FEISHU_OPTION_SCOPES[key].map(scope => (
                          <code key={scope} className="block break-all text-[10px] text-text-tertiary">{FEISHU_SCOPES[scope]}</code>
                        ))}
                      </span>
                    </label>
                  ))}
                </fieldset>
                <label className="flex items-start gap-2">
                  <input className="mt-0.5" type="checkbox" checked={autoMenu} onChange={e => setAutoMenu(e.target.checked)} />
                  {t(appId ? 'bots.fs.requestMenu' : 'bots.fs.initialMenu')}
                </label>
              </>
            ) : <WecomAccess setup disabled={disabled} onChange={setDisabled} />}
            <p className="leading-relaxed">{t(appId ? 'bots.fs.addOnly' : `${copy}.intro`)}</p>
            <p className="rounded-lg bg-surface p-3 leading-relaxed">{t(`${copy}.owner`)}</p>
            {error && <p className="text-destructive" role="alert">{error}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="desk-btn" onClick={onClose}>{t('actions.cancel')}</button>
              <button type="submit" disabled={feishu && !appId && !name.trim()} className="rounded-lg bg-accent px-4 py-2 font-medium text-accent-foreground disabled:opacity-50">
                {t(verified ? 'bots.fs.retrySave' : step === 'error' ? 'bots.scan.retry' : 'bots.scan.generate')}
              </button>
            </div>
          </form>
        ) : (
          <div role="status" className="mt-4 flex flex-col items-center gap-3 text-center leading-relaxed">
            {step === 'scan' && scan ? (
              <>
                <QRCodeSVG className="h-auto max-w-full" title={t(`${copy}.code`)} value={scan.qrUrl} size={feishu ? 304 : 224} marginSize={4} />
                <p className="font-medium text-text-primary">{t(`${copy}.wait`)}</p>
                <p>{t(`${copy}.hint`)}</p>
                <button type="button" className="desk-btn" onClick={() => void start()}>{t('bots.scan.retry')}</button>
              </>
            ) : (
              <><Loader2 className="size-5 animate-spin text-accent" />{t(saving ? 'bots.scan.saving' : `${copy}.loading`)}</>
            )}
          </div>
        )}
      </div>
    </ModalOverlay>
  )
}
