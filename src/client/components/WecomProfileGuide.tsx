import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BadgeCheck, Check, ChevronDown, Copy, ExternalLink, Loader2, PencilLine, Users } from 'lucide-react'
import { openWecom } from '../lib/desktop-api'

interface Props {
  wecomId?: string
  suggestedName: string
  justScanned?: boolean
  appAccess: 'enabled' | 'pending' | 'disabled'
  onDisableApps: () => void
}

function CopyField({ label, value, onChange, multiline }: {
  label: string
  value: string
  onChange: (value: string) => void
  multiline?: boolean
}) {
  const { t } = useTranslation('settings', { keyPrefix: 'bots.profile' })
  const id = useId()
  const [copied, setCopied] = useState<string>()
  const [failed, setFailed] = useState(false)
  const success = copied === value
  const buttonLabel = t(success ? 'copied' : 'copy', { label })
  const Field = multiline ? 'textarea' : 'input'

  useEffect(() => {
    if (copied === undefined) return
    const timer = window.setTimeout(() => setCopied(undefined), 1800)
    return () => window.clearTimeout(timer)
  }, [copied])

  async function copy() {
    setFailed(false)
    try {
      await navigator.clipboard.writeText(value)
      setCopied(value)
    } catch {
      setCopied(undefined)
      setFailed(true)
    }
  }

  return (
    <div>
      <label className="block text-[11px] font-medium" htmlFor={id}>{label}</label>
      <div className="mt-1 flex items-start gap-1.5">
        <Field id={id} value={value} rows={multiline ? 2 : undefined} maxLength={multiline ? 120 : 64}
          className="min-w-0 flex-1 resize-y rounded-lg border border-border bg-bg px-2.5 py-1.5 text-xs leading-relaxed text-text-primary"
          onChange={e => { setCopied(undefined); setFailed(false); onChange(e.target.value) }} />
        <button type="button" className="desk-btn disabled:opacity-50" title={buttonLabel}
          aria-label={buttonLabel} disabled={!value.trim()} onClick={() => void copy()}>
          {success ? <Check className="text-accent" /> : <Copy />}
          <span aria-live="polite">{t(success ? 'done' : 'copyAction')}</span>
        </button>
      </div>
      {failed && <p className="mt-1 text-warning" role="alert">{t('copyFailed')}</p>}
    </div>
  )
}

export default function WecomProfileGuide({ wecomId, suggestedName, justScanned, appAccess, onDisableApps }: Props) {
  const { t } = useTranslation('settings', { keyPrefix: 'bots' })
  const id = useId()
  const [expanded, setExpanded] = useState(!!justScanned)
  const [launch, setLaunch] = useState<'idle' | 'opening' | 'failed'>('idle')
  // Scratch text only. Never derive public profile content from the bot's private persona.
  const [name, setName] = useState<string>()
  const [intro, setIntro] = useState<string>()

  async function launchWecom() {
    setExpanded(true)
    setLaunch('opening')
    try {
      await openWecom()
      setLaunch('idle')
    } catch {
      setLaunch('failed')
    }
  }

  return (
    <div className="space-y-2 border-t border-border pt-3 text-xs leading-relaxed text-text-secondary">
      {justScanned && <p role="status" className="flex items-start gap-1.5 text-accent">
        <BadgeCheck className="mt-0.5 size-4 shrink-0" />{t('access.linked')}
      </p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" className="flex items-center gap-2 text-left font-medium text-text-primary"
          aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(!expanded)}>
          <PencilLine className="size-4 shrink-0 text-accent" />{t('profile.title')}
          <ChevronDown className={expanded ? 'size-3.5 rotate-180' : 'size-3.5'} />
        </button>
        <button type="button" className="desk-btn disabled:opacity-50" disabled={launch === 'opening'}
          onClick={() => void launchWecom()}>
          {launch === 'opening' ? <Loader2 className="animate-spin" /> : <ExternalLink />}{t('access.open')}
        </button>
      </div>
      {launch === 'failed' && <p role="alert" className="text-warning">{t('access.openFailed')}</p>}
      <div id={id} hidden={!expanded} className="space-y-3">
        <p>{t('profile.path')}</p>
        {wecomId && <p className="text-[11px] text-text-tertiary">{t('profile.match')} <code
          className="select-all text-text-secondary [overflow-wrap:anywhere]">{wecomId}</code></p>}
        <div className="space-y-2 rounded-lg bg-surface p-3">
          <p>{t('profile.draft')}</p>
          <CopyField label={t('profile.name')} value={name ?? suggestedName} onChange={setName} />
          <CopyField label={t('profile.intro')} value={intro ?? t('profile.example')} onChange={setIntro} multiline />
        </div>
        <div className="space-y-1">
          <h5 className="flex items-center gap-1.5 font-medium text-text-primary">
            <Users className="size-3.5" />{t('profile.mode')}
          </h5>
          <p>{t('profile.personal')}</p>
          <p>{t('profile.team')}</p>
        </div>
        <div className="space-y-1 rounded-lg border border-warning/30 bg-warning/5 p-3">
          <p>{t('profile.warning')}</p>
          {appAccess === 'enabled' && <button type="button" className="text-left font-medium text-accent hover:underline"
            onClick={onDisableApps}>{t('profile.restrict')}</button>}
          <p className="text-[11px]" role="status">{t('profile.' + appAccess)}</p>
        </div>
      </div>
    </div>
  )
}
