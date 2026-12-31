import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { BackendId } from '../stores/backend-store'
import { AgentIcon } from './AgentIcon'

// Subscribe to locale changes once per transcript, even for long histories.
export function useMessageLabels(backend: BackendId = 'claude') {
  const { t } = useTranslation('chat')
  return useMemo(() => ({
    user: <><span className="turn-user">D</span><strong>{t('common:shell.you')}</strong></>,
    assistant: <><AgentIcon backendId={backend} className="turn-agent" /><strong>{t(`backend.${backend}`)}</strong></>,
    expand: t('expandUserPrompt'),
    collapse: t('collapseUserPrompt'),
  }), [backend, t])
}

export type MessageLabels = ReturnType<typeof useMessageLabels>
