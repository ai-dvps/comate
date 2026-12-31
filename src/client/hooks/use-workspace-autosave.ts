import { useCallback, useEffect, useRef } from 'react'
import { create } from 'zustand'
import i18n from '../i18n'
import { useToastStore } from '../stores/toast-store'
import { useWorkspaceStore, type Workspace } from '../stores/workspace-store'

export interface WorkspaceFields {
  name: string
  description: string
  wecomFilePromptTemplate: string
  promptHistoryRetentionDays: string
  sensitiveFileDenylist: string
}

type Changes = Partial<WorkspaceFields>
interface Draft {
  editing?: Changes
  pending?: Changes
  sending?: Changes
  failed?: boolean
}

// A request can outlive the editor. Keep newer input visible even if the
// user switches workspaces and comes back before the response arrives.
const useDrafts = create<Record<string, Draft | undefined>>(() => ({}))

function normalize(input: Changes): Changes {
  const changes = { ...input }
  if (!changes.name?.trim()) delete changes.name
  const days = changes.promptHistoryRetentionDays
  if (days !== undefined) {
    if (days.trim() && Number.isSafeInteger(Number(days))) changes.promptHistoryRetentionDays = String(Number(days))
    else delete changes.promptHistoryRetentionDays
  }
  if (changes.sensitiveFileDenylist !== undefined) {
    changes.sensitiveFileDenylist = changes.sensitiveFileDenylist.split('\n').map(line => line.trim()).filter(Boolean).join('\n')
  }
  return changes
}

function workspacePatch({ name, description, wecomFilePromptTemplate, promptHistoryRetentionDays, sensitiveFileDenylist }: Changes) {
  const settings: Workspace['settings'] = {}
  if (wecomFilePromptTemplate !== undefined) settings.wecomFilePromptTemplate = wecomFilePromptTemplate
  if (promptHistoryRetentionDays !== undefined) settings.promptHistoryRetentionDays = Number(promptHistoryRetentionDays)
  if (sensitiveFileDenylist !== undefined) settings.sensitiveFileDenylist = sensitiveFileDenylist ? sensitiveFileDenylist.split('\n') : []
  return {
    ...(name !== undefined && { name }),
    ...(description !== undefined && { description }),
    ...(Object.keys(settings).length > 0 && { settings }),
  }
}

export function useWorkspaceAutosave(workspace: Workspace) {
  const { id, settings } = workspace
  const updateWorkspace = useWorkspaceStore((s) => s.updateWorkspace)
  const draft = useDrafts((s) => s[id])
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mounted = useRef(true)
  const fields: WorkspaceFields = {
    name: workspace.name,
    description: workspace.description,
    wecomFilePromptTemplate: (settings.wecomFilePromptTemplate as string) ?? '',
    promptHistoryRetentionDays: String(settings.promptHistoryRetentionDays ?? 30),
    sensitiveFileDenylist: (settings.sensitiveFileDenylist as string[] | undefined)?.join('\n') ?? '',
    ...draft?.sending,
    ...draft?.pending,
    ...draft?.editing,
  }

  // Serialize writes per workspace. When an earlier write fails, merge it
  // into the next one so that the latest value for each field wins.
  const save = useCallback(async () => {
    for (;;) {
      const current = useDrafts.getState()[id]
      if (!current?.pending || current.sending) return
      const sending = current.pending
      useDrafts.setState({ [id]: { sending, editing: current.editing } })
      try {
        await updateWorkspace(id, workspacePatch(sending))
      } catch {
        const latest = useDrafts.getState()[id]
        const pending = { ...sending, ...latest?.pending }
        useDrafts.setState({ [id]: { editing: latest?.editing, pending, failed: !latest?.pending } })
        if (latest?.pending) continue
        // The inline retry action is only visible while this editor is open.
        if (!mounted.current) {
          const target = useWorkspaceStore.getState().workspaces.find((w) => w.id === id)
          if (target) useToastStore.getState().addToast({
            severity: 'error',
            message: i18n.t('settings:workspace.autosaveFailed', { name: target.name }),
          })
        }
        return
      }
      const latest = useDrafts.getState()[id]
      useDrafts.setState({ [id]: { pending: latest?.pending, editing: latest?.editing } })
    }
  }, [id, updateWorkspace])

  const flush = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
    const current = useDrafts.getState()[id]
    if (!current?.editing) return
    const changes = normalize(current.editing)
    if (Object.keys(changes).length === 0) {
      useDrafts.setState({ [id]: { ...current, editing: undefined } })
      return
    }
    useDrafts.setState({ [id]: { sending: current.sending, pending: { ...current.pending, ...changes } } })
    void save()
  }, [id, save])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      flush()
    }
  }, [flush])

  const update = (changes: Changes) => {
    const current = useDrafts.getState()[id]
    useDrafts.setState({ [id]: { ...current, editing: { ...current?.editing, ...changes } } })
    if (timer.current !== null) clearTimeout(timer.current)
    // Never apply an incomplete security pattern or a partially typed day count.
    if (changes.sensitiveFileDenylist === undefined && changes.promptHistoryRetentionDays === undefined) {
      timer.current = setTimeout(flush, 500)
    }
  }

  return { fields, update, flush, failed: draft?.failed, retry: save }
}
