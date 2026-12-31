import { useMemo, useState } from 'react'
import logo from '../../../build/icon.png'
import { insertInPrompt } from '../lib/prompt-insertion'
import { FileText, GitPullRequest, FolderPlus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { BackendId } from '../stores/backend-store'
import type { ApprovalMode, PromptTurnDraft } from '../stores/chat-store'
import type { Workspace } from '../stores/workspace-store'
import PromptInput from './PromptInput'
import NewChatWorkspaceSelector from './NewChatWorkspaceSelector'
import { chooseDefaultNewChatWorkspace } from './new-chat-workspace'

interface NewChatPageProps {
  workspaces: Workspace[]
  defaultWorkspaceId?: string | null
  defaultApprovalMode?: ApprovalMode
  selectedWorkspaceId?: string | null
  onWorkspaceChange: (workspaceId: string) => void
  onCreateWorkspace: () => void
  onSubmit: (
    workspaceId: string,
    turn: PromptTurnDraft,
    options: {
      backend?: BackendId
      providerId?: string
      codexModel?: string
      codexEffort?: string
      codexSpeed?: string
      fastMode: boolean
      approvalMode: ApprovalMode
    },
  ) => Promise<void>
  isSubmitting?: boolean
  error?: string | null
}

interface NewChatComposerOptions {
  backendId: BackendId | null
  providerId: string | null
  codexModel: string | null
  codexEffort: string | null
  codexSpeed: string | null
  fastMode: boolean
  approvalMode: ApprovalMode
}

const DEFAULT_COMPOSER_OPTIONS: Omit<NewChatComposerOptions, 'approvalMode'> = {
  backendId: null,
  providerId: null,
  codexModel: null,
  codexEffort: null,
  codexSpeed: null,
  fastMode: false,
}

export default function NewChatPage({
  workspaces,
  defaultWorkspaceId,
  defaultApprovalMode = 'auto',
  selectedWorkspaceId,
  onWorkspaceChange,
  onCreateWorkspace,
  onSubmit,
  isSubmitting = false,
  error,
}: NewChatPageProps) {
  const { t } = useTranslation('common')
  const resolvedDefault = useMemo(
    () => chooseDefaultNewChatWorkspace(workspaces, defaultWorkspaceId),
    [defaultWorkspaceId, workspaces],
  )
  const workspaceId = selectedWorkspaceId && workspaces.some((workspace) => workspace.id === selectedWorkspaceId)
    ? selectedWorkspaceId
    : resolvedDefault ?? ''
  const [optionsByWorkspace, setOptionsByWorkspace] = useState<Record<string, Partial<NewChatComposerOptions>>>({})
  const composerOptions: NewChatComposerOptions = {
    ...DEFAULT_COMPOSER_OPTIONS,
    approvalMode: defaultApprovalMode,
    ...optionsByWorkspace[workspaceId],
  }
  const updateComposerOptions = (patch: Partial<NewChatComposerOptions>) => {
    setOptionsByWorkspace((current) => ({
      ...current,
      [workspaceId]: {
        ...current[workspaceId],
        ...patch,
      },
    }))
  }

  if (workspaces.length === 0) {
    return (
      <main className="flex h-full w-full items-center justify-center bg-work px-6" data-testid="new-chat-workspace-gate">
        <div className="flex max-w-sm flex-col items-center text-center">
          <span className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-surface shadow-sm">
            <FolderPlus className="h-5 w-5 text-text-secondary" aria-hidden="true" />
          </span>
          <h1 className="text-lg font-semibold text-text-primary">{t('newChat.workspaceGateTitle')}</h1>
          <p className="mt-2 text-sm leading-6 text-text-secondary">{t('newChat.workspaceGateDescription')}</p>
          <button
            type="button"
            onClick={onCreateWorkspace}
            className="mt-6 inline-flex h-9 items-center gap-2 rounded-lg bg-accent px-4 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-work"
          >
            <FolderPlus className="h-4 w-4" aria-hidden="true" />
            {t('newChat.createWorkspace')}
          </button>
        </div>
      </main>
    )
  }

  return (
    <main className="flex h-full w-full flex-col items-center overflow-auto bg-work px-6 py-5" data-testid="new-chat-page">
      <div className="my-auto w-full max-w-[710px]">
        <div className="mb-7 text-center">
          <img src={logo} alt="" className="mx-auto mb-2 h-11 w-11" />
          <h1 className="text-[26px] font-semibold tracking-tight text-text-primary">{t('shell.heading')}</h1>
        </div>
      <div data-testid="new-chat-composer-dock" className="w-full shrink-0">
        {error ? (
          <div className="mb-3 px-4">
            <div role="alert" className="rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          </div>
        ) : null}

        <div
          data-testid="new-chat-composer"
          className="relative"
        >
          <div
            data-testid="new-chat-workspace-context"
            className="flex items-center justify-between mb-3"
          >
            <NewChatWorkspaceSelector
              workspaces={workspaces}
              workspaceId={workspaceId}
              onSelect={onWorkspaceChange}
              onCreateWorkspace={onCreateWorkspace}
            />
            <button className="desk-btn !border-0" onClick={onCreateWorkspace}><FolderPlus />{t('shell.newWorkspace')}</button>
          </div>

          <div className="new-composer relative z-10 rounded-2xl border border-border bg-work">
            <PromptInput
              workspaceId={workspaceId}
              mode="new-chat"
              backendId={composerOptions.backendId}
              onBackendChange={(backendId) => updateComposerOptions({
                backendId,
                ...((backendId === 'deepseek') !== (composerOptions.backendId === 'deepseek') ? { providerId: null } : {}),
              })}
              providerId={composerOptions.providerId}
              onProviderChange={(providerId) => updateComposerOptions({ providerId })}
              codexModel={composerOptions.codexModel}
              codexEffort={composerOptions.codexEffort}
              codexSpeed={composerOptions.codexSpeed}
              onCodexSettingsChange={(settings) => updateComposerOptions(settings)}
              fastMode={composerOptions.fastMode}
              onFastModeChange={(fastMode) => updateComposerOptions({ fastMode })}
              approvalMode={composerOptions.approvalMode}
              onApprovalModeChange={(approvalMode) => updateComposerOptions({ approvalMode })}
              onSend={(turn) => {
                if (!workspaceId || isSubmitting) return
                void onSubmit(workspaceId, turn, {
                  backend: composerOptions.backendId ?? undefined,
                  providerId: composerOptions.providerId ?? undefined,
                  codexModel: composerOptions.codexModel ?? undefined,
                  codexEffort: composerOptions.codexEffort ?? undefined,
                  codexSpeed: composerOptions.codexSpeed ?? undefined,
                  fastMode: composerOptions.fastMode,
                  approvalMode: composerOptions.approvalMode,
                })
              }}
              disabled={isSubmitting}
            />
          </div>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        {(['quickReport', 'quickReview', 'quickSummarize'] as const).map(key => (
          <button key={key} className="desk-btn" disabled={isSubmitting}
            onClick={() => insertInPrompt(workspaceId, { text: t(`shell.${key}`) + ' ' })}>
            {key === 'quickReview' ? <GitPullRequest /> : <FileText />}{t(`shell.${key}`)}
          </button>
        ))}
      </div>
      </div>
    </main>
  )
}
