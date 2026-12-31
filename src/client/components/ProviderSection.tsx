import { forwardRef, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Check, CheckCircle2, ChevronDown, Eye, EyeOff, Loader2, Plus, RefreshCw, Save, Server, Trash2, XCircle } from 'lucide-react'
import { useProviderStore, type Provider, type ProviderAuthTokenRevealResult, type ProviderConfiguration, type ProviderFormData, type ProviderPreset } from '../stores/provider-store'
import type { BackendId } from '../stores/backend-store'
import { hasUsageSupport, providerUsageAgent, usageBarColor, usagePercentage, useProviderUsageStore } from '../stores/provider-usage-store'
import ConfirmDialog from './ConfirmDialog'
import ProviderAdvancedCapabilities from './ProviderAdvancedCapabilities'
import { validateProviderCapabilities } from './provider-capability-validation'
import SettingsTabs from './SettingsTabs'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible'
import { cn } from './ui/utils'

type EndpointState = 'idle' | 'checking' | 'reachable' | 'unreachable' | 'disabled' | 'invalid'
type EndpointKind = 'anthropic' | 'openai'

const EMPTY_CONFIGURATION: ProviderConfiguration = {
  schemaVersion: 1,
  endpoints: {
    anthropic: { enabled: true, baseUrl: 'https://api.anthropic.com' },
    openai: { enabled: false, baseUrl: '', format: 'openai-responses' },
  },
  models: {}, openCode: { protocol: 'anthropic' }, claude: {},
  codex: {},
}

function emptyForm(): ProviderFormData {
  return { name: '', authToken: '', configuration: structuredClone(EMPTY_CONFIGURATION) }
}

function providerToForm(provider: Provider): ProviderFormData {
  return {
    name: provider.name,
    authToken: '',
    configuration: structuredClone(provider.configuration ?? EMPTY_CONFIGURATION),
  }
}

function endpointState(enabled: boolean, baseUrl: string): EndpointState {
  if (!enabled) return 'disabled'
  try {
    const url = new URL(baseUrl)
    return (url.protocol === 'http:' || url.protocol === 'https:')
      && Boolean(url.hostname) && url.port !== '0'
      && !url.username && !url.password && !url.hash ? 'idle' : 'invalid'
  } catch { return 'invalid' }
}

function providerSummary(provider: Provider): string {
  const endpoints = provider.configuration?.endpoints
  return endpoints?.openai?.enabled ? endpoints.openai.baseUrl : endpoints?.anthropic?.baseUrl ?? provider.baseUrl
}

function healthAgent(kind: EndpointKind, form: ProviderFormData): BackendId {
  const config = form.configuration
  if (config.models.deepseek && deepSeekProtocol(config) === kind &&
      !(kind === 'anthropic' ? config.models.claudeCode : config.models.codex)) return 'deepseek'
  if (kind === 'anthropic') return 'claude'
  return form.configuration.openCode.protocol === 'openai' && !form.configuration.models.codex ? 'opencode' : 'codex'
}

function deepSeekProtocol(config: ProviderConfiguration): EndpointKind {
  return config.deepseek?.protocol ?? (config.endpoints.openai?.enabled && !config.endpoints.anthropic?.enabled ? 'openai' : 'anthropic')
}

function firstHealthAgent(form: ProviderFormData): BackendId {
  const config = form.configuration
  if (config.endpoints.anthropic?.enabled && config.models.claudeCode) return 'claude'
  if (config.endpoints.openai?.enabled && config.models.codex) return 'codex'
  if (config.models.deepseek && config.endpoints[deepSeekProtocol(config)]?.enabled) return 'deepseek'
  return 'opencode'
}

function ProviderAuthTokenInput({
  value, saved, onChange, onReveal,
}: {
  value: string
  saved: boolean
  onChange: (value: string) => void
  onReveal: () => Promise<ProviderAuthTokenRevealResult>
}) {
  const { t } = useTranslation('settings')
  const [show, setShow] = useState(false)
  const [revealed, setRevealed] = useState<string | null>(null)
  const [isRevealing, setIsRevealing] = useState(false)
  const [revealError, setRevealError] = useState<string | null>(null)
  const displayValue = value || revealed || ''

  const toggle = async () => {
    if (!show && !displayValue && saved) {
      setRevealError(null)
      setIsRevealing(true)
      try {
        const result = await onReveal()
        if (result.authToken !== null) {
          setRevealed(result.authToken)
          setShow(true)
        } else {
          setRevealError(result.error ?? t('providers.authTokenRevealFailed'))
        }
      } finally {
        setIsRevealing(false)
      }
      return
    }
    setShow((current) => !current)
  }

  return (
    <label className="text-[11px] font-medium text-text-tertiary">{t('providers.authToken')} *
      <span className="mt-1 flex gap-2">
        <input
          type={show ? 'text' : 'password'}
          value={displayValue}
          onChange={(event) => {
            setRevealed(null)
            setRevealError(null)
            onChange(event.target.value)
          }}
          placeholder={saved ? '••••••••' : 'sk-…'}
          className="min-w-0 flex-1 rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
        />
        <button
          type="button"
          onClick={() => void toggle()}
          disabled={isRevealing}
          aria-label={show ? t('providers.hideToken') : t('providers.showToken')}
          title={show ? t('providers.hideToken') : t('providers.showToken')}
          className="rounded-lg border border-border p-2 text-text-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-50"
        >
          {isRevealing ? <Loader2 className="h-4 w-4 animate-spin" /> : show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </span>
      {revealError && <span role="alert" className="mt-1 block text-[10px] text-destructive">{revealError}</span>}
    </label>
  )
}

function ProviderUsagePanel({ providerId, agent }: { providerId: string; agent: BackendId }) {
  const { t } = useTranslation('settings')
  const entry = useProviderUsageStore((state) => state.usageByProvider[providerId])
  const fetchUsage = useProviderUsageStore((state) => state.fetchUsage)
  const startLogin = useProviderUsageStore((state) => state.startUsageLogin)
  const loginOpen = useProviderUsageStore((state) => state.login !== null)
  const status = entry?.status ?? 'idle'
  const summary = entry?.summary ?? null

  useEffect(() => {
    void fetchUsage(providerId, { agent })
  }, [agent, fetchUsage, providerId])

  if (status === 'unsupported') return null

  const fmt = (value: number | null | undefined) => (
    value === null || value === undefined ? '—' : String(value)
  )
  const fmtDate = (value: string | null | undefined) => (
    value ? new Date(value).toLocaleString() : '—'
  )
  const percentage = usagePercentage(summary)

  return (
    <div className="mb-4 space-y-2">
      {status === 'fetching' && (
        <div role="status" className="flex items-center gap-1.5 text-[10px] text-text-tertiary">
          <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
          {t('providers.usage.loading')}
        </div>
      )}
      {status === 'ready' && summary && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="h-1.5 min-w-[60px] flex-1 overflow-hidden rounded-full bg-border">
              <div
                className={cn('h-full rounded-full transition-all duration-300', usageBarColor(percentage))}
                style={{ width: `${percentage ?? 0}%` }}
              />
            </div>
            <span className="whitespace-nowrap text-[10px] font-medium text-text-secondary">
              {fmt(summary.used)} / {fmt(summary.total)} {t('providers.usage.used')}
            </span>
            <button
              type="button"
              onClick={() => void fetchUsage(providerId, { force: true, agent })}
              className="rounded p-0.5 text-text-tertiary hover:text-text-secondary"
              title={t('providers.usage.refresh')}
              aria-label={t('providers.usage.refresh')}
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-text-tertiary">
            <span className={cn(
              'font-medium',
              percentage !== null && percentage > 80
                ? 'text-destructive'
                : percentage !== null && percentage > 60 ? 'text-warning' : 'text-success',
            )}>
              {summary.remaining !== null
                ? `${summary.remaining} ${t('providers.usage.left')}`
                : '—'}
            </span>
            {summary.resetDate && (
              <span>{t('providers.usage.resets')} {fmtDate(summary.resetDate)}</span>
            )}
            {summary.rolling && (summary.rolling.remaining !== null || summary.rolling.resetDate) && (
              <span>
                {t('providers.usage.rolling')}:{' '}
                {summary.rolling.remaining !== null
                  ? `${summary.rolling.remaining} ${t('providers.usage.left')}`
                  : '—'}
                {summary.rolling.resetDate ? ` · ${fmtDate(summary.rolling.resetDate)}` : ''}
              </span>
            )}
            {entry?.lastUpdated && (
              <span>{fmtDate(new Date(entry.lastUpdated).toISOString())}</span>
            )}
          </div>
        </>
      )}
      {(status === 'idle' || status === 'relogin') && (
        <button
          type="button"
          disabled={loginOpen}
          onClick={() => void startLogin(providerId, agent)}
          className="text-[10px] text-accent hover:underline disabled:opacity-50"
        >
          {status === 'idle' ? t('providers.usage.connect') : t('providers.usage.reconnect')}
        </button>
      )}
      {status === 'no-plan' && (
        <span className="text-[10px] text-text-tertiary">{t('providers.usage.noPlan')}</span>
      )}
      {status === 'error' && (
        <span className="inline-flex items-center gap-1 text-[10px] text-text-tertiary">
          <span>{t('providers.usage.unavailable')}</span>
          <button
            type="button"
            onClick={() => void fetchUsage(providerId, { force: true, agent })}
            className="text-accent hover:underline"
          >
            {t('providers.usage.retry')}
          </button>
        </span>
      )}
    </div>
  )
}

function endpointStatusLabel(t: ReturnType<typeof useTranslation>['t'], state: EndpointState): string {
  return t(`providers.endpointStatus.${state}`)
}

function EndpointCard({
  kind, form, state, error, editable, onChange, onTest,
}: {
  kind: EndpointKind
  form: ProviderFormData
  state: EndpointState
  error?: string
  editable: boolean
  onChange: (configuration: ProviderConfiguration) => void
  onTest?: () => void
}) {
  const { t } = useTranslation('settings')
  const configuration = form.configuration
  const endpoint = kind === 'anthropic'
    ? configuration.endpoints.anthropic ?? { enabled: false, baseUrl: '' }
    : configuration.endpoints.openai ?? { enabled: false, baseUrl: '', format: 'openai-responses' as const }
  const id = `provider-${kind}-endpoint`
  const statusId = `${id}-status`
  const update = (patch: { enabled?: boolean; baseUrl?: string; format?: 'openai-responses' | 'openai-chat-completions' }) => {
    const next = structuredClone(configuration)
    if (kind === 'anthropic') next.endpoints.anthropic = { enabled: patch.enabled ?? endpoint.enabled, baseUrl: patch.baseUrl ?? endpoint.baseUrl }
    else {
      const openai = configuration.endpoints.openai ?? { enabled: false, baseUrl: '', format: 'openai-responses' as const }
      next.endpoints.openai = { enabled: patch.enabled ?? openai.enabled, baseUrl: patch.baseUrl ?? openai.baseUrl, format: patch.format ?? openai.format }
    }
    onChange(next)
  }
  return (
    <fieldset className="min-w-0 rounded-xl border border-border bg-bg/40 p-4" aria-describedby={statusId}>
      <legend className="px-1 text-xs font-semibold text-text-primary">{t(`providers.${kind}Endpoint`)}</legend>
      <label className="mb-3 flex items-center gap-2 text-xs text-text-secondary">
        <input type="checkbox" checked={endpoint.enabled} disabled={!editable} onChange={(event) => update({ enabled: event.target.checked })} />
        {t('providers.endpointEnabled')}
      </label>
      <label className="block text-[11px] font-medium text-text-tertiary" htmlFor={`${id}-url`}>{t('providers.baseUrl')}</label>
      <input
        id={`${id}-url`} aria-label={`${t(`providers.${kind}Endpoint`)} ${t('providers.baseUrl')}`} value={endpoint.baseUrl} disabled={!editable || !endpoint.enabled}
        onChange={(event) => update({ baseUrl: event.target.value })}
        aria-invalid={state === 'invalid'} aria-describedby={statusId}
        placeholder={kind === 'anthropic' ? 'https://api.example.com/anthropic' : 'https://api.example.com/v1'}
        className="mt-1 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-50"
      />
      {endpoint.enabled && endpoint.baseUrl.trim().toLowerCase().startsWith('http://') && (
        <p className="mt-2 text-[11px] text-warning">{t('providers.httpWarning')}</p>
      )}
      {kind === 'openai' && (
        <label className="mt-3 block text-[11px] font-medium text-text-tertiary" htmlFor={`${id}-format`}>
          {t('providers.upstreamFormat')}
          <select
            id={`${id}-format`} disabled={!editable || !endpoint.enabled}
            value={configuration.endpoints.openai?.format ?? 'openai-responses'}
            onChange={(event) => update({ format: event.target.value as 'openai-responses' | 'openai-chat-completions' })}
            className="mt-1 block w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-50"
          >
            <option value="openai-responses">{t('providers.formatResponses')}</option>
            <option value="openai-chat-completions">{t('providers.formatChatCompletions')}</option>
          </select>
        </label>
      )}
      <div id={statusId} role="status" aria-live="polite" className={cn(
        'mt-3 flex min-w-0 items-start gap-1.5 text-[11px]',
        state === 'reachable' ? 'text-green-600 dark:text-green-400' : state === 'unreachable' || state === 'invalid' ? 'text-destructive' : 'text-text-tertiary',
      )}>
        {state === 'checking' ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" /> : state === 'reachable' ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> : state === 'unreachable' || state === 'invalid' ? <XCircle className="h-3.5 w-3.5 shrink-0" /> : null}
        <span className="break-words">{error || endpointStatusLabel(t, state)}</span>
      </div>
      {onTest && endpoint.enabled && state !== 'invalid' && (
        <button type="button" onClick={onTest} disabled={state === 'checking'} className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs text-text-secondary hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-50">
          <RefreshCw className={cn('h-3.5 w-3.5', state === 'checking' && 'animate-spin')} />
          {state === 'unreachable' ? t('providers.retryEndpoint') : t('providers.testEndpoint')}
        </button>
      )}
    </fieldset>
  )
}

const NEW = 'new'

export interface ProviderSectionHandle {
  hasDrafts: () => boolean
}

const ProviderSection = forwardRef<ProviderSectionHandle>(function ProviderSection(_, ref) {
  const { t } = useTranslation('settings')
  const { providers, presets, isLoading, isSaving, error, fetchProviders, fetchPresets, clearError } = useProviderStore()
  const id = useId()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [drafts, setDrafts] = useState(() => new Map<string, ProviderFormData>())
  const [busy, setBusy] = useState(false)
  const selected = providers.find((provider) => provider.id === selectedId)
    ?? providers.find((provider) => provider.isDefault)
    ?? providers[0]
  const activeId = creating ? NEW : selected?.id
  const locked = isSaving || busy

  useImperativeHandle(ref, () => ({ hasDrafts: () => drafts.size > 0 }), [drafts])

  useEffect(() => {
    if (!providers.length) void fetchProviders()
    if (!presets.length) void fetchPresets()
  }, [fetchPresets, fetchProviders, presets.length, providers.length])

  function select(nextId: string) {
    if (locked || nextId === activeId) return
    clearError()
    setCreating(nextId === NEW)
    if (nextId !== NEW) setSelectedId(nextId)
  }

  // Draft credentials stay in this settings page only. Revealed tokens live in
  // the keyed input and are discarded as soon as its editor is unmounted.
  function updateDraft(form?: ProviderFormData) {
    setDrafts((previous) => {
      const next = new Map(previous)
      if (form) next.set(activeId, form)
      else next.delete(activeId)
      return next
    })
  }

  function finish(nextId?: string) {
    updateDraft()
    clearError()
    setCreating(false)
    if (nextId) setSelectedId(nextId)
  }

  const items = providers.map((provider) => {
    const endpoint = providerSummary(provider)
    const badge = provider.isDefault ? t('providers.defaultBadge') : undefined
    const dirtyLabel = drafts.has(provider.id) ? t('providers.unsaved') : undefined
    return {
      id: provider.id, name: provider.name, badge, dirtyLabel,
      icon: <span className="provider-initial" aria-hidden="true">{Array.from(provider.name.trim())[0]?.toUpperCase()}</span>,
      subtitle: <span className="truncate">{endpoint.replace(/^https?:\/\//i, '')}</span>,
      title: [provider.name, endpoint, badge, dirtyLabel].filter(Boolean).join(' · '),
    }
  })
  if (creating || drafts.has(NEW)) {
    const name = drafts.get(NEW)?.name.trim() || t('providers.add')
    items.unshift({
      id: NEW, name, badge: undefined, title: name,
      icon: <Plus className="size-4 shrink-0" aria-hidden="true" />,
      subtitle: <span>{t('providers.draft')}</span>,
      dirtyLabel: drafts.has(NEW) ? t('providers.unsaved') : undefined,
    })
  }

  return (
    <section className="settings-split provider-settings flex h-full flex-col" aria-label={t('providers.title')}>
      {activeId ? (
        <div className="settings-split-grid">
          <div className="settings-split-list flex flex-col">
            <button type="button" className="desk-btn provider-add mb-3 shrink-0" disabled={locked}
              onClick={() => select(NEW)} title={t('providers.add')} aria-label={t('providers.add')}>
              <Plus aria-hidden="true" /><span>{t('providers.add')}</span>
            </button>
            <SettingsTabs
              id={id} label={t('providers.title')} items={items} selected={activeId}
              onSelect={select} disabled={locked}
            />
          </div>
          <div key={activeId} role="tabpanel" id={`${id}-panel-${activeId}`} aria-labelledby={`${id}-tab-${activeId}`}
            className="settings-detail provider-detail page-enter">
            <ProviderEditor
              existing={creating ? undefined : selected}
              draft={drafts.get(activeId)}
              onChange={updateDraft}
              onDone={finish}
              locked={locked}
              setBusy={setBusy}
            />
          </div>
        </div>
      ) : (
        <>
          {error && <div role="alert" className="mb-4 text-xs text-destructive">{error}</div>}
          {isLoading ? (
            <div role="status" className="flex justify-center py-8"><Loader2 className="size-5 animate-spin text-text-tertiary" /></div>
          ) : (
            <div className="rounded-lg border border-dashed border-border py-8 text-center">
              <Server className="mx-auto mb-2 size-8 text-text-tertiary" />
              <p className="text-sm text-text-secondary">{t('providers.emptyTitle')}</p>
              <button type="button" onClick={() => select(NEW)} className="mt-3 rounded-lg bg-accent px-4 py-1.5 text-xs font-medium text-accent-foreground">{t('providers.createFirst')}</button>
            </div>
          )}
        </>
      )}
    </section>
  )
})

export default ProviderSection

interface ProviderEditorProps {
  existing?: Provider
  draft?: ProviderFormData
  onChange: (form?: ProviderFormData) => void
  onDone: (nextId?: string) => void
  locked: boolean
  setBusy: (busy: boolean) => void
}

function ProviderEditor({ existing, draft, onChange, onDone, locked, setBusy }: ProviderEditorProps) {
  const { t } = useTranslation('settings')
  const store = useProviderStore()
  const initial = useMemo(() => existing ? providerToForm(existing) : emptyForm(), [existing])
  const form = draft ?? initial
  const [credentialVersion, setCredentialVersion] = useState(0)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [pendingPreset, setPendingPreset] = useState<ProviderPreset | null>(null)
  const [saveFailure, setSaveFailure] = useState<string | null>(null)
  const [deleteImpact, setDeleteImpact] = useState<number | null>(null)
  const [checkingDelete, setCheckingDelete] = useState(false)
  const [health, setHealth] = useState<Record<string, { state: EndpointState; error?: string }>>({})
  const errorSummaryRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<HTMLFieldSetElement>(null)

  useEffect(() => {
    if (formError || store.error) errorSummaryRef.current?.focus()
  }, [formError, store.error])

  const setForm = (next: ProviderFormData) => {
    onChange(JSON.stringify(next) === JSON.stringify(initial) ? undefined : next)
  }

  const resetEditor = (nextId?: string) => {
    setCredentialVersion((version) => version + 1)
    setFormError(null)
    setHealth({})
    setShowAdvanced(false)
    if (editorRef.current) editorRef.current.scrollTop = 0
    onDone(nextId)
  }

  const endpointStates = useMemo(() => ({
    anthropic: health.anthropic ?? { state: endpointState(Boolean(form.configuration.endpoints.anthropic?.enabled), form.configuration.endpoints.anthropic?.baseUrl ?? '') },
    openai: health.openai ?? { state: endpointState(Boolean(form.configuration.endpoints.openai?.enabled), form.configuration.endpoints.openai?.baseUrl ?? '') },
  }), [form.configuration.endpoints, health])

  const applyPreset = (preset: ProviderPreset) => {
    const next = { ...form, name: preset.name, configuration: structuredClone(preset.configuration) }
    setForm(next); setHealth({}); setPendingPreset(null)
  }
  const selectPreset = (preset: ProviderPreset) => {
    if (draft) setPendingPreset(preset)
    else applyPreset(preset)
  }

  const validate = (): string | null => {
    if (!form.name.trim()) return t('providers.nameRequired')
    if (!form.authToken.trim() && !existing?.authTokenPresent) return t('providers.authTokenRequired')
    const enabled = Object.values(form.configuration.endpoints).filter((endpoint) => endpoint?.enabled)
    if (enabled.length === 0) return t('providers.endpointRequired')
    if (endpointStates.anthropic.state === 'invalid' || endpointStates.openai.state === 'invalid') return t('providers.validHttpRequired')
    const capabilityError = validateProviderCapabilities(form.configuration)
    if (capabilityError) return t(`providers.capabilityErrors.${capabilityError}`)
    return null
  }

  const save = async (skipHealthCheck = false) => {
    const validation = validate()
    setFormError(validation); setSaveFailure(null)
    if (validation) return
    const agent = firstHealthAgent(form)
    const result = existing
      ? await store.updateProvider(existing.id, form, { skipHealthCheck, agent })
      : await store.createProvider(form, { skipHealthCheck, agent })
    if (!result.provider && result.status === 422) {
      const reason = result.error ?? t('providers.endpointUnreachable')
      if (reason.toLowerCase().includes('unreachable')) setSaveFailure(reason)
      else setFormError(reason)
      return
    }
    if (result.provider) resetEditor(result.provider.id)
  }

  const testEndpoint = async (kind: EndpointKind) => {
    if (!existing) return
    const check = { state: 'checking' as const }
    setHealth((current) => ({ ...current, [kind]: check }))
    const result = await store.runHealthCheck(existing.id, healthAgent(kind, form))
    setHealth((current) => current[kind] !== check ? current : {
      ...current,
      [kind]: result.ok ? { state: 'reachable' } : { state: 'unreachable', error: result.error },
    })
  }

  const updateConfiguration = (configuration: ProviderConfiguration) => {
    setForm({ ...form, configuration })
    setHealth({})
  }

  const requestDelete = async () => {
    if (!existing) return
    setCheckingDelete(true)
    try {
      const result = await store.getDeleteImpact(existing.id)
      if (result.ok) setDeleteImpact(result.affectedSessionCount ?? 0)
    } finally {
      setCheckingDelete(false)
    }
  }

  const deleteProvider = async () => {
    if (!existing || locked) return
    setDeleteImpact(null)
    setBusy(true)
    try {
      const result = await store.deleteProvider(existing.id)
      if (result.ok) onDone()
    } finally {
      setBusy(false)
    }
  }

  const makeDefault = async () => {
    if (!existing || locked) return
    setBusy(true)
    store.clearError()
    try {
      await store.setDefaultProvider(existing.id)
    } finally {
      setBusy(false)
    }
  }

  const deleteLabel = checkingDelete ? t('providers.deleteImpactLoading') : t('providers.deleteProvider', { name: existing?.name })
  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
        <h3 className="flex min-w-0 items-center gap-2.5 text-lg font-semibold text-text-primary">
          <Server className="size-5 shrink-0" aria-hidden="true" />
          <span className="truncate" title={existing?.name}>{existing?.name ?? t('providers.add')}</span>
        </h3>
        {existing && (
          <div className="flex items-center gap-2">
            {existing.isDefault ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-accent">
                <Check className="size-4" aria-hidden="true" />{t('providers.defaultBadge')}
              </span>
            ) : (
              <button type="button" className="desk-btn" disabled={locked} onClick={() => void makeDefault()}>
                {t('providers.setDefault')}
              </button>
            )}
            <button type="button" disabled={locked || checkingDelete} onClick={() => void requestDelete()}
              aria-label={deleteLabel} title={deleteLabel} className="desk-icon hover:!text-destructive">
              {checkingDelete ? <Loader2 className="animate-spin" /> : <Trash2 />}
            </button>
          </div>
        )}
      </header>
      <fieldset ref={editorRef} disabled={locked} className="provider-fields min-h-0 min-w-0 flex-1 overflow-y-auto py-4">
        {(formError || store.error) && <div ref={errorSummaryRef} tabIndex={-1} role="alert" className="mb-4 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">{formError || store.error}</div>}
        {existing && hasUsageSupport(existing) && (
          <ProviderUsagePanel providerId={existing.id} agent={providerUsageAgent(existing)} />
        )}

        <fieldset className="mb-4 min-w-0">
          <legend className="mb-2 text-xs font-semibold text-text-primary">{t('providers.preset')}</legend>
          <div className="flex flex-wrap gap-2">
            {store.presets.map((preset) => <button key={preset.id} type="button" onClick={() => selectPreset(preset)} className={cn('rounded-lg border px-3 py-1.5 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40', form.configuration.preset?.id === preset.id ? 'border-accent bg-accent/10 text-accent' : 'border-border text-text-secondary hover:bg-surface-hover')}>{preset.name}</button>)}
            {store.presetsLoading && <Loader2 aria-label={t('providers.loadingPresets')} className="h-4 w-4 animate-spin text-text-tertiary" />}
          </div>
        </fieldset>

        <fieldset className="mb-4 grid gap-4 rounded-xl border border-border p-4 provider-grid">
          <legend className="px-1 text-xs font-semibold text-text-primary">{t('providers.sharedSettings')}</legend>
          <label className="text-[11px] font-medium text-text-tertiary">{t('providers.name')} *
            <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} aria-invalid={Boolean(formError && !form.name.trim())} className="mt-1 block w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary outline-none focus-visible:ring-2 focus-visible:ring-accent/40" />
          </label>
          <ProviderAuthTokenInput
            key={credentialVersion}
            value={form.authToken}
            saved={existing?.authTokenPresent === true}
            onChange={(authToken) => setForm({ ...form, authToken })}
            onReveal={() => existing
              ? store.revealAuthToken(existing.id)
              : Promise.resolve({ authToken: null })}
          />
        </fieldset>

        <div className="mb-4 grid min-w-0 gap-4 provider-grid">
          <EndpointCard kind="anthropic" form={form} state={endpointStates.anthropic.state} error={endpointStates.anthropic.error} editable onChange={updateConfiguration} onTest={existing ? () => testEndpoint('anthropic') : undefined} />
          <EndpointCard kind="openai" form={form} state={endpointStates.openai.state} error={endpointStates.openai.error} editable onChange={updateConfiguration} onTest={existing ? () => testEndpoint('openai') : undefined} />
        </div>

        <fieldset className="mb-4 grid gap-4 rounded-xl border border-border p-4 provider-grid">
          <legend className="px-1 text-xs font-semibold text-text-primary">{t('providers.agentModels')}</legend>
          {(['claudeCode', 'codex', 'openCode', 'deepseek'] as const).map((agent) => <label key={agent} className="text-[11px] font-medium text-text-tertiary">{t(`providers.models.${agent}`)}<input value={form.configuration.models[agent] ?? ''} onChange={(event) => updateConfiguration({ ...form.configuration, models: { ...form.configuration.models, [agent]: event.target.value } })} className="mt-1 block w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary outline-none focus-visible:ring-2 focus-visible:ring-accent/40" /></label>)}
          <label className="text-[11px] font-medium text-text-tertiary">{t('providers.openCodeProtocol')}
            <select value={form.configuration.openCode.protocol} onChange={(event) => {
              const protocol = event.target.value as 'anthropic' | 'openai'
              const modelProfiles = Object.fromEntries(Object.entries(form.configuration.openCode.modelProfiles ?? {}).map(([model, profile]) => [model, { ...profile, variants: undefined, reasoningField: undefined }]))
              updateConfiguration({ ...form.configuration, openCode: { protocol, ...(Object.keys(modelProfiles).length && { modelProfiles }) } })
            }} className="mt-1 block w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary outline-none focus-visible:ring-2 focus-visible:ring-accent/40"><option value="anthropic">Anthropic</option><option value="openai">OpenAI</option></select>
          </label>
          <label className="text-[11px] font-medium text-text-tertiary">{t('providers.deepSeekProtocol')}
            <select value={deepSeekProtocol(form.configuration)} onChange={(event) => {
              const protocol = event.target.value as EndpointKind
              updateConfiguration({ ...form.configuration, deepseek: { protocol } })
            }} className="mt-1 block w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary outline-none focus-visible:ring-2 focus-visible:ring-accent/40">
              <option value="anthropic">Anthropic</option>
              <option value="openai">OpenAI</option>
            </select>
          </label>
        </fieldset>

        <Collapsible open={showAdvanced} onOpenChange={setShowAdvanced}>
          <CollapsibleTrigger className="mb-4 inline-flex items-center gap-1 text-xs text-text-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40">
            <ChevronDown className={cn('size-3.5 transition-transform', showAdvanced && 'rotate-180')} />
            {t('providers.advanced')}
          </CollapsibleTrigger>
          <CollapsibleContent className="animate-process-item overflow-hidden">
            <ProviderAdvancedCapabilities configuration={form.configuration} onChange={updateConfiguration} />
          </CollapsibleContent>
        </Collapsible>

      </fieldset>
      <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
        {draft && <span className="mr-auto text-xs text-text-tertiary">{t('providers.unsaved')}</span>}
        <button type="button" onClick={() => resetEditor()} disabled={locked} className="desk-btn">
          {t('actions.cancel')}
        </button>
        <button type="button" onClick={() => void save()} disabled={locked}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-4 text-xs font-medium text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-50">
          {store.isSaving ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />}
          {store.isSaving ? t('providers.checkingHealth') : t('actions.save')}
        </button>
      </footer>
      {createPortal(<>
        <ConfirmDialog isOpen={Boolean(pendingPreset)} title={t('providers.discardPresetTitle')}
          message={t('providers.discardPresetMessage')} confirmLabel={t('providers.applyPreset')} cancelLabel={t('actions.cancel')}
          onConfirm={() => pendingPreset && applyPreset(pendingPreset)} onCancel={() => setPendingPreset(null)} />
        <ConfirmDialog isOpen={Boolean(saveFailure)} title={t('providers.saveAnywayTitle')}
          message={t('providers.saveAnywayNamedMessage', { reason: saveFailure })} confirmLabel={t('providers.saveAnywayConfirm')}
          cancelLabel={t('actions.cancel')} onConfirm={() => { setSaveFailure(null); void save(true) }} onCancel={() => setSaveFailure(null)} />
        <ConfirmDialog isOpen={deleteImpact !== null} title={t('providers.deleteConfirmTitle')}
          message={t('providers.deleteConfirmAffectedMessage', { count: deleteImpact ?? 0 })}
          confirmLabel={t('providers.delete')} cancelLabel={t('actions.cancel')}
          onConfirm={() => void deleteProvider()} onCancel={() => setDeleteImpact(null)} />
      </>, document.body)}
    </>
  )
}
