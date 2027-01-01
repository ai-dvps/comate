import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ExternalLink, RefreshCw, ShieldCheck } from 'lucide-react'
import { WECOM_CLI_SERVICES, WECOM_READ_CHECKS, type WecomCliService, type WecomReadCheck } from '@comate/api-contracts'
import { openWecom } from '../lib/desktop-api'

interface Props {
  botId?: string
  setup?: boolean
  justScanned?: boolean
  disabled: WecomCliService[]
  savedDisabled?: WecomCliService[]
  onChange: (services: WecomCliService[]) => void
}

async function checkAccess(botId: string, service?: WecomReadCheck) {
  const response = await fetch('/api/bots/' + encodeURIComponent(botId) + '/wecom/authorization', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ service }),
  })
  if (!response.ok) throw new Error()
  const result = await response.json()
  if (!result.verified || result.service !== service) throw new Error()
  return result.identity as string | undefined
}

function ReadCheck({ botId, services }: { botId: string; services: WecomReadCheck[] }) {
  const { t } = useTranslation('settings', { keyPrefix: 'bots.access' })
  const [selected, setSelected] = useState<WecomReadCheck>()
  const [state, setState] = useState<'idle' | 'checking' | 'passed' | 'failed'>('idle')
  const service = services.find(key => key === selected) ?? services[0]
  if (!service) return null

  async function testRead(key: WecomReadCheck) {
    setSelected(key)
    setState('checking')
    try {
      await checkAccess(botId, key)
      setState('passed')
    } catch {
      setState('failed')
    }
  }

  return (
    <div className="space-y-2">
      <p className="text-[11px] leading-relaxed text-text-tertiary">{t('read.hint')}</p>
      <div className="flex flex-wrap gap-2">
        <select className="min-w-0 flex-1 rounded-lg border border-border bg-bg px-2 py-1.5 text-text-primary"
          value={service} aria-label={t('read.label')} disabled={state === 'checking'}
          onChange={e => { setSelected(e.target.value as WecomReadCheck); setState('idle') }}>
          {services.map(key => <option key={key} value={key}>{t('read.' + key)}</option>)}
        </select>
        <button type="button" className="desk-btn disabled:opacity-50" onClick={() => void testRead(service)}
          disabled={state === 'checking'}>
          {state === 'checking' && <RefreshCw className="size-3 animate-spin" />}{t('read.test')}
        </button>
      </div>
      {selected === service && (state === 'passed' || state === 'failed') && (
        <p role="status" className={state === 'passed' ? 'text-accent' : 'text-warning'}>{t('read.' + state)}</p>
      )}
    </div>
  )
}

export default function WecomAccess({ botId, disabled, savedDisabled, onChange, setup, justScanned }: Props) {
  const { t } = useTranslation('settings', { keyPrefix: 'bots.access' })
  const [check, setCheck] = useState<'idle' | 'checking' | 'verified' | 'failed' | 'linked'>(justScanned ? 'linked' : 'idle')
  const [identity, setIdentity] = useState('')
  const [launchError, setLaunchError] = useState(false)

  async function verify() {
    if (!botId) return
    setCheck('checking')
    setIdentity('')
    try {
      setIdentity(await checkAccess(botId) || '')
      setCheck('verified')
    } catch {
      setCheck('failed')
    }
  }

  return (
    <details open={justScanned} className="group border-t border-border pt-3 text-xs text-text-secondary">
      <summary className="flex cursor-pointer flex-wrap items-center gap-2 rounded-md font-medium">
        <ShieldCheck className="size-4 text-accent" />
        <span>{t(setup ? 'local' : 'title')}</span>
        <span className="ml-auto text-[11px] font-normal text-text-tertiary">
          {t('count', { enabled: WECOM_CLI_SERVICES.length - disabled.length, total: WECOM_CLI_SERVICES.length })}
        </span>
        <ChevronDown className="size-3.5 group-open:rotate-180" />
      </summary>
      <div className="mt-4 space-y-3">
        {!setup && (
          <>
            <p className="leading-relaxed">{t('guide')}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="desk-btn" onClick={() => {
                setLaunchError(false)
                void openWecom().catch(() => setLaunchError(true))
              }}>
                <ExternalLink className="size-3" />{t('open')}
              </button>
              <button type="button" className="desk-btn disabled:opacity-50" disabled={!botId || check === 'checking'}
                onClick={() => void verify()}>
                <RefreshCw className={check === 'checking' ? 'size-3 animate-spin' : 'size-3'} />{t('check')}
              </button>
            </div>
            {launchError && <p role="alert" className="text-warning">{t('openFailed')}</p>}
            {!botId && <p className="text-text-tertiary">{t('saveFirst')}</p>}
            {botId && check !== 'idle' && (
              <div role="status" className="space-y-1 rounded-lg bg-surface p-3 leading-relaxed">
                <p className={check === 'failed' ? 'text-warning' : 'text-text-primary'}>{t(check)}</p>
                {check === 'verified' && !identity && <p>{t('unavailable')}</p>}
                {identity && <p className="max-h-40 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]">{identity}</p>}
              </div>
            )}
            {botId && <ReadCheck botId={botId} services={WECOM_READ_CHECKS.filter(key =>
              !disabled.includes(key) && !savedDisabled?.includes(key))} />}
          </>
        )}
        <div className={setup ? '' : 'border-t border-border pt-3'}>
          {!setup && <h5 className="font-medium text-text-primary">{t('local')}</h5>}
          <p className="mt-1 text-[11px] leading-relaxed text-text-tertiary">{t('hint')}</p>
          <div className="mt-2 flex gap-3 text-accent">
            <button type="button" onClick={() => onChange([])}>{t('all')}</button>
            <button type="button" onClick={() => onChange([...WECOM_CLI_SERVICES])}>{t('none')}</button>
          </div>
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-x-3 gap-y-1">
          {WECOM_CLI_SERVICES.map(service => (
            <label key={service} className="flex cursor-pointer items-center gap-2 py-1">
              <input type="checkbox" className="size-3.5 accent-accent" checked={!disabled.includes(service)}
                onChange={e => onChange(WECOM_CLI_SERVICES.filter(key =>
                  key === service ? !e.target.checked : disabled.includes(key)))} />
              {t('services.' + service)}
            </label>
          ))}
        </div>
      </div>
    </details>
  )
}
