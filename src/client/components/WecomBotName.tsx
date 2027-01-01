import { RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { WecomIdentity } from '../hooks/use-wecom-identity'

export default function WecomBotName({ name, sync }: { name: string; sync: WecomIdentity }) {
  const { t } = useTranslation('settings', { keyPrefix: 'bots.wecomName' })
  const syncing = sync?.status === 'syncing'
  return (
    <div className="min-w-0 space-y-1">
      <div className="text-[11px] font-medium text-text-tertiary">{t('label')}</div>
      {sync && (
        <div className="flex items-center gap-2">
          <span className="min-w-0 text-sm font-medium text-text-primary [overflow-wrap:anywhere]">{name}</span>
          <button type="button" className="desk-icon shrink-0 disabled:opacity-50"
            aria-label={t('refresh')} title={t('refresh')} disabled={syncing} onClick={() => void sync.refresh()}>
            <RefreshCw className={syncing ? 'size-3.5 animate-spin' : 'size-3.5'} />
          </button>
        </div>
      )}
      <p role="status" className={sync?.status === 'failed' ? 'text-[11px] text-warning' : 'text-[11px] text-text-tertiary'}>
        {t(sync?.status ?? 'pending')}
      </p>
    </div>
  )
}
