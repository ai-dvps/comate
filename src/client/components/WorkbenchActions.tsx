import { handleMenuKeys } from '../lib/menu-keys'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Box, Check, Ellipsis, Folder, GitBranch, X, MessageCircleQuestion, Pencil, Search, Settings, ShieldQuestion, Trash2 } from 'lucide-react'
import { compareSessionActivity } from '../lib/session-sort'
import { getSessionDisplayName } from '../lib/session-filter'
import { useChatStore, type ChatSession } from '../stores/chat-store'
import { useWorkspaceStore } from '../stores/workspace-store'
import { openSessionDirect } from '../lib/session-jump'
import { Popover, PopoverTrigger, PopoverContent } from './ui/popover'
import { Portal } from '@radix-ui/react-popover'
import ConfirmDialog from './ConfirmDialog'

type WorkJump = (activate: () => void) => void

export function WorkspaceSearch({ open, onOpenChange, onActivate }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onActivate: WorkJump
}) {
  const { t } = useTranslation('common')
  const [query, setQuery] = useState('')
  const workspaces = useWorkspaceStore(s => s.workspaces)
  const sessions = useChatStore(s => s.sessions)
  const lastActivity = useChatStore(s => s.lastActivityAt)
  const needle = query.trim().toLowerCase()
  const results = open ? workspaces.flatMap(workspace =>
    (sessions[workspace.id] ?? []).map(session => ({ session, workspace })),
  ).filter(({ session, workspace }) => !needle || getSessionDisplayName(session).toLowerCase().includes(needle)
    || workspace.name.toLowerCase().includes(needle))
    .sort((a, b) => compareSessionActivity(a.session, b.session, lastActivity)) : []
  const folders = workspaces.filter(w => w.name.toLowerCase().includes(needle))
  const change = (next: boolean) => {
    onOpenChange(next)
    if (!next) setQuery('')
  }
  const jump = (workspaceId: string, sessionId?: string) => {
    change(false)
    onActivate(() => {
      if (sessionId) openSessionDirect(workspaceId, sessionId)
      else void useWorkspaceStore.getState().openWorkspace(workspaceId)
    })
  }
  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger className="desk-icon" aria-label={t('shell.search')} title={t('shell.search') + ' (⌘/Ctrl K)'}>
        <Search aria-hidden="true" />
      </PopoverTrigger>
      <Portal>
        <PopoverContent className="float-panel w-[410px]" sideOffset={8} align="end" aria-label={t('shell.search')}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
              event.preventDefault()
              event.currentTarget.querySelector<HTMLButtonElement>('.menu-row')?.click()
            }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input,.menu-row'))
              const current = controls.indexOf(document.activeElement as HTMLElement)
              controls[(current + (event.key === 'ArrowDown' ? 1 : -1) + controls.length) % controls.length].focus()
            }
          }}>
          <div className="p-2">
            <h2 className="mb-3 font-semibold">{t('shell.search')}</h2>
            <input type="search" value={query} onChange={event => setQuery(event.target.value)} aria-label={t('shell.search')}
              placeholder={t('shell.search')} className="w-full rounded-lg border border-border bg-work px-3 py-2 outline-none focus:border-accent" />
          </div>
          <div className="max-h-[42vh] overflow-y-auto">
            {results.map(({ session, workspace }) => (
              <button key={session.id} className="menu-row" onClick={() => jump(workspace.id, session.id)}>
                <Box size={14} className="shrink-0 text-text-tertiary" />
                <span className="flex-1 truncate">{getSessionDisplayName(session)}</span>
                <small className="max-w-[34%] truncate text-text-tertiary">{workspace.name}</small>
              </button>
            ))}
            {folders.map(workspace => (
              <button key={workspace.id} className="menu-row" onClick={() => jump(workspace.id)}>
                <Folder size={14} /><span className="truncate">{workspace.name}</span>
              </button>
            ))}
            {!folders.length && !results.length && <p className="p-3 text-text-secondary">{t('shell.noMatchingSessions')}</p>}
          </div>
        </PopoverContent>
      </Portal>
    </Popover>
  )
}

export function SessionRename({ session, workspaceId, onDone }: {
  session: ChatSession
  workspaceId: string
  onDone: () => void
}) {
  const { t } = useTranslation('chat')
  const [value, setValue] = useState(() => getSessionDisplayName(session))
  return (
    <form className="flex min-w-0 flex-1 items-center gap-1" onKeyDown={event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing) onDone()
    }} onSubmit={event => {
      event.preventDefault()
      if (!value.trim()) return
      void useChatStore.getState().renameSession(workspaceId, session.id, value.trim())
      onDone()
    }}>
      <input autoFocus onFocus={event => event.target.select()} aria-label={t('renameSession')} value={value}
        onChange={event => setValue(event.target.value)} className="h-8 min-w-0 max-w-80 flex-1 rounded-lg border border-accent bg-work px-2 outline-none" />
      <button className="desk-icon" title={t('renameSession')} aria-label={t('renameSession')} disabled={!value.trim()}><Check /></button>
      <button type="button" className="desk-icon" title={t('deleteSessionCancel')} aria-label={t('deleteSessionCancel')} onClick={onDone}><X /></button>
    </form>
  )
}

export function PendingActions({ onActivate }: { onActivate: WorkJump }) {
  const { t } = useTranslation('common')
  const workspaces = useWorkspaceStore(s => s.workspaces)
  const sessions = useChatStore(s => s.sessions)
  const statuses = useChatStore(s => s.sessionStatus)
  const [open, setOpen] = useState(false)
  const waiting = workspaces.flatMap(w => (sessions[w.id] ?? [])
    .filter(session => statuses?.[session.id]?.pendingCount > 0)
    .map(session => ({ workspaceId: w.id, session, question: statuses[session.id].pendingKind === 'question' })))
  if (!waiting.length) return null
  const jump = ({ workspaceId, session }: typeof waiting[number]) => {
    setOpen(false)
    onActivate(() => {
      openSessionDirect(workspaceId, session.id)
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-approval]:not([inert] *)')?.focus())
    })
  }
  const question = waiting.some(item => item.question)
  const Icon = question ? MessageCircleQuestion : ShieldQuestion
  return (
    <Popover open={open} onOpenChange={next => next && waiting.length === 1 ? jump(waiting[0]) : setOpen(next)}>
      <PopoverTrigger className="desk-btn attention-chip">
        <Icon aria-hidden="true" />{t(question ? 'shell.question' : 'shell.approval')} <b>{waiting.length}</b>
      </PopoverTrigger>
      <Portal>
        <PopoverContent align="end" sideOffset={7} className="float-panel w-72">
          {waiting.map(item => (
            <button key={item.session.id} className="menu-row" onClick={() => jump(item)}>
              <span className="flex-1 truncate">{getSessionDisplayName(item.session)}</span>
              <span className="attention-chip">{t(item.question ? 'shell.question' : 'shell.approval')}</span>
            </button>
          ))}
        </PopoverContent>
      </Portal>
    </Popover>
  )
}

export function SessionActions({ session, workspaceId, onSettings, onRename }: {
  session: ChatSession
  workspaceId: string
  onSettings: () => void
  onRename: () => void
}) {
  const { t } = useTranslation('chat')
  const { t: common } = useTranslation('common')
  const [open, setOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const name = getSessionDisplayName(session)
  return (
    <>
      <button className="desk-icon" type="button" title={common('shell.searchChat')} aria-label={common('shell.searchChat')}
        onClick={() => window.dispatchEvent(new CustomEvent('comate:message-search', { detail: workspaceId }))}>
        <Search aria-hidden="true" />
      </button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger className="desk-icon" aria-haspopup="menu" aria-label={common('shell.actions')} title={common('shell.actions')}>
          <Ellipsis aria-hidden="true" />
        </PopoverTrigger>
        <Portal>
          <PopoverContent role="menu" onCloseAutoFocus={event => { if (document.activeElement instanceof HTMLInputElement) event.preventDefault() }} onKeyDown={handleMenuKeys} align="end" sideOffset={6} className="float-panel w-52" aria-label={common('shell.actions')}>
            <div role="group">
                <button role="menuitem" className="menu-row" onClick={() => { setOpen(false); onRename() }}><Pencil size={15} />{t('renameSession')}</button>
                {session.backend !== 'deepseek' && (
                  <button role="menuitem" className="menu-row" onClick={() => {
                    setOpen(false)
                    void useChatStore.getState().forkSession(workspaceId, session.id)
                  }}><GitBranch size={15} />{t('forkSession')}</button>
                )}
                <button role="menuitem" className="menu-row" onClick={() => { setOpen(false); onSettings() }}><Settings size={15} />{t('workspaceMenu.editWorkspace')}</button>
                <div className="my-1 border-t border-border" />
                <button role="menuitem" className="menu-row text-destructive" onClick={() => { setOpen(false); setDeleting(true) }}><Trash2 size={15} />{t('deleteSession')}</button>
            </div>
          </PopoverContent>
        </Portal>
      </Popover>
      <ConfirmDialog isOpen={deleting} title={t('deleteSessionConfirmTitle')} message={t('deleteSessionConfirmMessage', { name })}
        confirmLabel={t('deleteSessionConfirm')} cancelLabel={t('deleteSessionCancel')} onCancel={() => setDeleting(false)}
        onConfirm={() => { setDeleting(false); void useChatStore.getState().deleteSession(workspaceId, session.id) }} />
    </>
  )
}
