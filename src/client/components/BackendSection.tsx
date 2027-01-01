import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Loader2 } from 'lucide-react'
import { useBackendStore, type BackendId } from '../stores/backend-store'
import { cn } from './ui/utils'
import SettingsTabs from './SettingsTabs'
import OutputStyleSetting from './OutputStyleSetting'
import { AgentIcon } from './AgentIcon'

const BACKEND_LABEL_KEYS: Record<string, string> = {
  claude: 'backend.claude',
  opencode: 'backend.opencode',
  deepseek: 'backend.deepseek',
}

export default function BackendSection() {
  const { t } = useTranslation('chat')
  const backends = useBackendStore((s) => s.backends)
  const defaultBackend = useBackendStore((s) => s.defaultBackend)
  const isLoading = useBackendStore((s) => s.isLoading)
  const loadError = useBackendStore((s) => s.error)
  const fetchBackends = useBackendStore((s) => s.fetchBackends)
  const setDefaultBackend = useBackendStore((s) => s.setDefaultBackend)
  const id = useId()
  const [selected, setSelected] = useState<BackendId | null>(null)
  const active = backends.find((item) => item.id === selected)
    ?? backends.find((item) => item.id === defaultBackend)
    ?? backends[0]
  const [saving, setSaving] = useState<BackendId | null>(null)
  const [saveError, setSaveError] = useState<{ backend: BackendId; message: string } | null>(null)

  useEffect(() => {
    if (backends.length === 0) {
      fetchBackends()
    }
  }, [fetchBackends, backends.length])

  async function makeDefault(backend: BackendId) {
    if (saving || backend === defaultBackend) return
    setSaving(backend)
    setSaveError(null)
    try {
      await setDefaultBackend(backend)
    } catch (err) {
      setSaveError({ backend, message: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(null)
    }
  }

  return (
    <section className="settings-split flex h-full flex-col" aria-label={t('backend.selectorTitle')}>
      {loadError && (
        <div role="alert" className="mb-4 rounded-lg border border-destructive/20 bg-destructive/10 px-3.5 py-3 text-xs text-destructive">
          {loadError}
        </div>
      )}
      {isLoading && !active ? (
        <div className="flex min-h-28 items-center justify-center rounded-xl border border-border bg-surface" role="status">
          <Loader2 className="h-5 w-5 animate-spin text-text-tertiary motion-reduce:animate-none" aria-hidden="true" />
          <span className="sr-only">{t('common:loading')}</span>
        </div>
      ) : active ? (
        <div className="settings-split-grid">
          <div className="settings-split-list">
            <SettingsTabs<BackendId>
              id={id}
              label={t('backend.selectorTitle')}
              selected={active.id}
              onSelect={setSelected}
              items={backends.map((backend) => {
                const name = t(BACKEND_LABEL_KEYS[backend.id] ?? backend.id)
                const available = backend.availability.status === 'available'
                const badge = backend.id === defaultBackend ? t('backend.isDefault') : undefined
                const status = t(available ? 'backend.available' : 'backend.unavailable')
                return {
                  id: backend.id, name, badge,
                  icon: <AgentIcon backendId={backend.id} className="size-5" />,
                  title: [name, status, badge].filter(Boolean).join(' · '),
                  subtitle: <>
                    <span className={cn('size-1.5 rounded-full', available ? 'bg-accent' : 'bg-text-tertiary/60')} />
                    {status}
                  </>,
                }
              })}
            />
          </div>
          {/* Keep pending logins, draft keys and saves alive when switching agents. */}
          {backends.map((backend) => {
            const available = backend.availability.status === 'available'
            const isDefault = backend.id === defaultBackend
            return (
              <div
                key={backend.id}
                role="tabpanel"
                id={`${id}-panel-${backend.id}`}
                aria-labelledby={`${id}-tab-${backend.id}`}
                hidden={active.id !== backend.id}
                tabIndex={0}
                className="settings-detail page-enter"
              >
                <header className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="flex items-center gap-2.5 text-lg font-semibold text-text-primary">
                    <AgentIcon backendId={backend.id} className="size-6" />
                    {t(BACKEND_LABEL_KEYS[backend.id] ?? backend.id)}
                  </h3>
                  {isDefault ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-accent">
                      <Check className="size-4" aria-hidden="true" />{t('backend.currentDefault')}
                    </span>
                  ) : backend.id !== 'deepseek' && (
                    <button type="button" className="desk-btn inline-flex items-center gap-2 px-3 text-xs disabled:opacity-50"
                      disabled={!available || saving !== null}
                      onClick={() => void makeDefault(backend.id)}>
                      {saving === backend.id && <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
                      {t('backend.makeDefault')}
                    </button>
                  )}
                </header>
                {!available ? (
                  <p className="mt-2 break-words text-xs leading-5 text-destructive">
                    {backend.availability.reason || t('backend.unavailable')}
                  </p>
                ) : backend.id !== 'deepseek' && (
                  <p className="mt-2 text-xs leading-5 text-text-tertiary">{t('backend.defaultDescription')}</p>
                )}
                {saveError?.backend === backend.id && <p role="alert" className="mt-2 text-xs text-destructive">{saveError.message}</p>}
                <div className="mt-5 border-t border-border pt-5 empty:hidden">
                  {backend.id === 'claude' && <OutputStyleSetting />}
                  {backend.id === 'deepseek' && (
                    <p className="break-words text-xs leading-5 text-text-secondary">{t('backend.deepseekPerChat')}</p>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-border px-5 py-10 text-center text-sm text-text-tertiary">
          {t('backend.noneAvailable')}
        </div>
      )}
    </section>
  )
}
