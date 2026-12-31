import { prefersReducedMotion } from '../lib/reduce-motion'
import { Close, Portal } from '@radix-ui/react-popover'
import type { TFunction } from 'i18next'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'
import { AgentIcon } from './AgentIcon'
import { createPortal } from 'react-dom'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  BarChart3,
  CheckSquare,
  ChevronRight,
  MessagesSquare,
  SlidersHorizontal,
  Clock3,
  Copy,
  Folder,
  FolderOpen,
  FlaskConical,
  Gauge,
  GitBranch,
  Moon,
  Pencil,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  Settings,
  Check,
  SquarePen,
  Sun,
  Trash2,
  X,
} from 'lucide-react'
import { useWorkspaceStore } from '../stores/workspace-store'
import { useProviderStore } from '../stores/provider-store'
import {
  useProviderUsageStore,
  hasUsageSupport,
  providerUsageAgent,
  usagePercentage,
  usageBarColor,
  formatRemainingPercent,
} from '../stores/provider-usage-store'
import { getSessionDisplayName } from '../lib/session-filter'
import { compareSessionActivity } from '../lib/session-sort'
import { sortWorkspacesByActivity } from '../lib/workspace-sort'
import { openFolder } from '../lib/desktop-api'
import { useToastStore } from '../stores/toast-store'
import { useChatStore, type ChatSession } from '../stores/chat-store'
import {
  CHANNEL_STATUS_CLASS,
  CHANNEL_STATUS_DOT,
  useChannelStatuses,
  type ChannelStatus,
} from '../hooks/use-channel-statuses'
import { useTheme } from '../hooks/use-theme'
import { useTranslation } from 'react-i18next'
import { cn } from './ui/utils'
import ConfirmDialog from './ConfirmDialog'

interface AgentCommandCenterProps {
  accountHost?: HTMLElement | null
  navigationHost?: (node: HTMLDivElement | null) => void
  width: number
  onWidthChange: (width: number) => void
  onCreateWorkspace: () => void
  onNewChat?: () => void
  onOpenTodos: () => void
  onOpenAnalytics: () => void
  onOpenSettings: () => void
  onOpenSettingsForWorkspace?: (workspaceId: string) => void
  onOpenCapabilities: () => void
  onActivateWork?: () => boolean
  activeDestination?: 'work' | 'new-chat' | 'todos' | 'analytics' | 'settings' | 'capabilities'
}

function relativeTime(session: ChatSession, t: TFunction): string {
  const timestamp = session.lastModified ?? new Date(session.updatedAt).getTime()
  const elapsed = Math.max(0, Date.now() - Number(timestamp))
  const minutes = Math.floor(elapsed / 60_000)
  if (minutes < 1) return t('shell.justNow')
  if (minutes < 60) return t('shell.minutesAgo', { count: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t('shell.hoursAgo', { count: hours })
  return t('shell.daysAgo', { count: Math.floor(hours / 24) })
}

/** Compact reset date for the menu usage rows: "Aug 21, 4:00 PM" — month/day
 * and time suffice for a quick glance (the Settings panel keeps the full date). */
function formatResetDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function startSessionNameScroll(row: HTMLElement) {
  if (prefersReducedMotion()) return
  const viewport = row.querySelector<HTMLElement>('[data-session-name-viewport]')
  const content = row.querySelector<HTMLElement>('[data-session-name-content]')
  if (!viewport || !content) return
  const distance = Math.max(0, content.scrollWidth - viewport.clientWidth)
  if (distance === 0) return
  content.style.transitionDuration = `${Math.max(900, (distance / 40) * 1000)}ms`
  content.style.transitionTimingFunction = 'linear'
  content.style.transform = `translateX(-${distance}px)`
}

function resetSessionNameScroll(row: HTMLElement) {
  const content = row.querySelector<HTMLElement>('[data-session-name-content]')
  if (!content) return
  content.style.transitionDuration = '180ms'
  content.style.transitionTimingFunction = 'ease-out'
  content.style.transform = 'translateX(0px)'
}

function BotConnectionStatus({
  channel,
  status,
}: {
  channel: 'WeCom' | 'Feishu'
  status: ChannelStatus
}) {
  const label = `${channel} bot ${status.replace('_', ' ')}`
  const iconSrc = channel === 'WeCom' ? '/wecom-icon.svg' : '/feishu-icon.svg'
  return (
    <span
      className={cn('relative flex h-5 w-5 items-center justify-center', CHANNEL_STATUS_CLASS[status])}
      aria-label={label}
      title={label}
    >
      <img src={iconSrc} alt="" className="h-3.5 w-3.5 object-contain" aria-hidden="true" />
      <span
        className={cn(
          'absolute bottom-0 right-0 h-1.5 w-1.5 rounded-full ring-1 ring-chrome',
          CHANNEL_STATUS_DOT[status],
        )}
        aria-hidden="true"
      />
    </span>
  )
}

/** Quick read-only usage display for the user account menu: one row per
 * provider whose coding-plan usage we support (Kimi / BigModel), refreshed
 * live whenever the menu opens. Purely informational — no actions here;
 * connecting an account stays in Settings or the provider selector. */
function UserMenuUsageSection({ active }: { active: boolean }) {
  const { t } = useTranslation('common')
  const { t: tc } = useTranslation('chat')
  const { t: ts } = useTranslation('settings')
  const providers = useProviderStore((s) => s.providers)
  const fetchProviders = useProviderStore((s) => s.fetchProviders)
  const usageByProvider = useProviderUsageStore((s) => s.usageByProvider)
  const fetchUsage = useProviderUsageStore((s) => s.fetchUsage)

  const supported = providers.filter(hasUsageSupport)

  // Lazily load the provider list and refresh usage for each supported
  // provider whenever the menu opens (on-demand; the client throttle prevents
  // over-fetching, and the server always fetches live).
  useEffect(() => {
    if (!active) return
    if (providers.length === 0) fetchProviders()
    for (const provider of providers) {
      if (hasUsageSupport(provider)) {
        fetchUsage(provider.id, { agent: providerUsageAgent(provider) })
      }
    }
  }, [active, providers, fetchProviders, fetchUsage])

  if (supported.length === 0) return null

  return (
    <>
      <div className="flex items-center gap-1.5 px-3 pb-1 pt-1.5 text-[10px] font-medium uppercase tracking-wider text-text-tertiary">
        <Gauge className="h-3 w-3" aria-hidden="true" />
        {t('header.usage', 'Usage')}
      </div>
      {supported.map((provider) => {
        const entry = usageByProvider[provider.id]
        const status = entry?.status ?? 'idle'
        const summary = entry?.summary ?? null
        const pct = usagePercentage(summary)
        return (
          <div
            key={provider.id}
            data-testid={`menu-usage-row-${provider.id}`}
            className="flex w-full items-center gap-2 px-3 py-1 text-xs"
          >
            <span className="min-w-0 flex-shrink truncate text-text-secondary">{provider.name}</span>
            <span className="ml-auto flex min-w-0 flex-shrink-0 flex-col items-end gap-0.5">
              <span className="flex items-center gap-1.5">
                {status === 'ready' && summary ? (
                  <>
                    <span className="h-1 w-12 overflow-hidden rounded-full bg-border" aria-hidden="true">
                      <span
                        className={cn('block h-full rounded-full transition-all duration-300', usageBarColor(pct))}
                        style={{ width: `${pct ?? 0}%` }}
                      />
                    </span>
                    <span className="whitespace-nowrap text-[10px] text-text-tertiary">
                      {formatRemainingPercent(summary)}
                    </span>
                  </>
                ) : status === 'no-plan' ? (
                  <span className="truncate text-[10px] text-text-tertiary">
                    {tc('provider.usage.noPlan', 'No coding plan')}
                  </span>
                ) : status === 'fetching' || status === 'idle' ? (
                  <span className="text-[10px] text-text-tertiary" aria-hidden="true">…</span>
                ) : (
                  <span className="text-[10px] text-text-tertiary" aria-hidden="true">—</span>
                )}
              </span>
              {status === 'ready' && summary?.resetDate && formatResetDate(summary.resetDate) && (
                <span className="whitespace-nowrap text-[10px] text-text-tertiary">
                  {ts('providers.usage.resets', 'resets')} {formatResetDate(summary.resetDate)}
                </span>
              )}
            </span>
          </div>
        )
      })}
      <div className="my-1 border-t border-border" aria-hidden="true" />
    </>
  )
}

export default function AgentCommandCenter({
  width,
  onWidthChange,
  onCreateWorkspace,
  onNewChat = () => {},
  accountHost,
  navigationHost,
  onOpenTodos,
  onOpenAnalytics,
  onOpenSettings,
  onOpenSettingsForWorkspace,
  onOpenCapabilities,
  onActivateWork,
  activeDestination = 'work',
}: AgentCommandCenterProps) {
  const { t } = useTranslation('common')
  const { t: tc } = useTranslation('chat')
  const workspaces = useWorkspaceStore((state) => state.workspaces)
  const openWorkspaceIds = useWorkspaceStore((state) => state.openWorkspaceIds)
  const activeWorkspaceId = useWorkspaceStore((state) => state.activeWorkspaceId)
  const openWorkspace = useWorkspaceStore((state) => state.openWorkspace)
  const setActiveWorkspace = useWorkspaceStore((state) => state.setActiveWorkspace)
  const sessions = useChatStore((state) => state.sessions)
  const activeSessionIds = useChatStore((state) => state.activeSessionIds)
  const sessionStatus = useChatStore((state) => state.sessionStatus)
  const sessionActivity = useChatStore((state) => state.sessionActivity)
  const isStreaming = useChatStore((state) => state.isStreaming)
  const unreadCompletions = useChatStore((state) => state.unreadCompletions)
  const lastActivityAt = useChatStore((state) => state.lastActivityAt)
  const workspaceLastTurnStartedAt = useChatStore((state) => state.workspaceLastTurnStartedAt)
  const setActiveSession = useChatStore((state) => state.setActiveSession)
  const createSession = useChatStore((state) => state.createSession)
  const renameSession = useChatStore((state) => state.renameSession)
  const deleteSession = useChatStore((state) => state.deleteSession)
  const forkSession = useChatStore((state) => state.forkSession)
  const toggleSessionWip = useChatStore((state) => state.toggleSessionWip)
  const toggleSessionArchive = useChatStore((state) => state.toggleSessionArchive)
  const fetchSessions = useChatStore((state) => state.fetchSessions)
  const workspaceIds = useMemo(
    () => workspaces.map((workspace) => workspace.id),
    [workspaces],
  )
  const sortedWorkspaces = useMemo(
    () => sortWorkspacesByActivity(workspaces, sessions, workspaceLastTurnStartedAt, lastActivityAt),
    [workspaceLastTurnStartedAt, lastActivityAt, sessions, workspaces],
  )
  const wecomStatuses = useChannelStatuses(workspaceIds, '/bot/status')
  const feishuStatuses = useChannelStatuses(workspaceIds, '/feishu/status')
  const { theme, toggleTheme } = useTheme()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'pending' | 'running'>('all')
  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(workspaces.map((workspace) => workspace.id)),
  )
  // Latest-value ref for `expanded`: the focus-refresh effect below must not
  // depend on `expanded`, or every workspace toggle re-subscribes its
  // listeners and clears an armed debounce before it can fire.
  const expandedRef = useRef(expanded)
  const [visibleSessionCounts, setVisibleSessionCounts] = useState<Record<string, number>>({})
  const [creatingWorkspaceId, setCreatingWorkspaceId] = useState<string | null>(null)
  const [newSessionName, setNewSessionName] = useState('')
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null)
  const [editingSessionName, setEditingSessionName] = useState('')
  const [contextMenu, setContextMenu] = useState<
    | { type: 'session'; x: number; y: number; workspaceId: string; sessionId: string }
    | { type: 'workspace'; x: number; y: number; workspaceId: string }
    | null
  >(null)
  const [deleteTarget, setDeleteTarget] = useState<{
    workspaceId: string
    session: ChatSession
  } | null>(null)
  const dragRef = useRef<{ move: (event: MouseEvent) => void; up: () => void } | null>(null)
  const requestedSessionsRef = useRef(new Set<string>())
  const refreshingWorkspacesRef = useRef(new Set<string>())
  const searchInputRef = useRef<HTMLInputElement>(null)
  const userButtonRef = useRef<HTMLButtonElement>(null)
  const userMenuRef = useRef<HTMLDivElement>(null)
  const newSessionInputRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const newSessionTriggerRefs = useRef<Record<string, HTMLButtonElement | null>>({})

  useEffect(() => {
    setExpanded((current) => {
      const next = new Set(current)
      workspaces.forEach((workspace) => next.add(workspace.id))
      return next
    })
  }, [workspaces])

  useEffect(() => {
    for (const workspace of workspaces) {
      if (
        Object.prototype.hasOwnProperty.call(sessions, workspace.id)
        || requestedSessionsRef.current.has(workspace.id)
      ) continue
      requestedSessionsRef.current.add(workspace.id)
      void fetchSessions(workspace.id)
    }
  }, [fetchSessions, sessions, workspaces])

  // Single refetch path for Reload Sessions and the focus refresh: guards
  // against duplicate concurrent fetches per workspace.
  const refreshWorkspaceSessions = useCallback(async (workspaceId: string) => {
    if (refreshingWorkspacesRef.current.has(workspaceId)) return
    refreshingWorkspacesRef.current.add(workspaceId)
    try {
      await fetchSessions(workspaceId)
    } finally {
      refreshingWorkspacesRef.current.delete(workspaceId)
    }
  }, [fetchSessions])

  const openWorkspaceFolder = useCallback(async (folderPath: string) => {
    try {
      await openFolder(folderPath)
    } catch (error) {
      useToastStore.getState().addToast({
        severity: 'error',
        message: tc('workspaceMenu.openFolderFailed'),
      })
      console.error('Failed to open workspace folder:', error)
    }
  }, [tc])

  // Keep expandedRef current for the focus-refresh timer below; this runs on
  // commit, so any toggle lands before the debounce can fire.
  useEffect(() => {
    expandedRef.current = expanded
  }, [expanded])

  // Focus-time session freshness (U4): when the window regains focus,
  // refresh only expanded workspaces' session lists so externally created
  // bot sessions appear without an app restart. The expanded set is read
  // through a ref rather than a dep so toggling a workspace neither
  // re-subscribes these listeners nor cancels an armed debounce. The shared
  // helper's in-flight guard prevents duplicate concurrent fetches; selection
  // and scroll are untouched (the list keys stay stable across refetch).
  useEffect(() => {
    let refreshTimer: ReturnType<typeof setTimeout> | null = null
    const refreshExpanded = () => {
      if (refreshTimer) clearTimeout(refreshTimer)
      refreshTimer = setTimeout(() => {
        refreshTimer = null
        for (const workspaceId of expandedRef.current) {
          void refreshWorkspaceSessions(workspaceId)
        }
      }, 800)
    }
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') refreshExpanded()
    }
    window.addEventListener('focus', refreshExpanded)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      if (refreshTimer) clearTimeout(refreshTimer)
      window.removeEventListener('focus', refreshExpanded)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [refreshWorkspaceSessions])

  const endDrag = useCallback(() => {
    if (!dragRef.current) return
    document.removeEventListener('mousemove', dragRef.current.move)
    document.removeEventListener('mouseup', dragRef.current.up)
    document.body.style.userSelect = ''
    document.body.style.cursor = ''
    dragRef.current = null
  }, [])

  useEffect(() => endDrag, [endDrag])

  useEffect(() => {
    if (creatingWorkspaceId) newSessionInputRefs.current[creatingWorkspaceId]?.focus()
  }, [creatingWorkspaceId])

  useEffect(() => {
    if (!contextMenu) return
    const close = () => setContextMenu(null)
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [contextMenu])

  useEffect(() => {
    if (!userMenuOpen) return
    const closeOnPointerDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (userButtonRef.current?.contains(target) || userMenuRef.current?.contains(target)) return
      setUserMenuOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setUserMenuOpen(false)
      userButtonRef.current?.focus()
    }
    document.addEventListener('mousedown', closeOnPointerDown)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('mousedown', closeOnPointerDown)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [userMenuOpen])

  const handleResizeStart = useCallback((event: React.MouseEvent) => {
    event.preventDefault()
    const startX = event.clientX
    const startWidth = width
    const move = (moveEvent: MouseEvent) => onWidthChange(startWidth + moveEvent.clientX - startX)
    const up = () => endDrag()
    dragRef.current = { move, up }
    document.body.style.userSelect = 'none'
    document.body.style.cursor = 'col-resize'
    document.addEventListener('mousemove', move)
    document.addEventListener('mouseup', up)
  }, [endDrag, onWidthChange, width])

  const normalizedQuery = query.trim().toLowerCase()

  const filtering = !!normalizedQuery || filter !== 'all'
  const [collapsedMatches, setCollapsedMatches] = useState<Set<string>>(new Set())
  const closeSearch = () => {
    setQuery('')
    searchInputRef.current?.blur()
  }

  const toggleWorkspace = useCallback((workspaceId: string) => {
    const update = filtering ? setCollapsedMatches : setExpanded
    update((current) => {
      const next = new Set(current)
      if (next.has(workspaceId)) next.delete(workspaceId)
      else next.add(workspaceId)
      return next
    })
  }, [filtering])

  const activateSession = async (workspaceId: string, sessionId: string) => {
    if (onActivateWork && !onActivateWork()) return
    if (!openWorkspaceIds.includes(workspaceId)) await openWorkspace(workspaceId)
    else if (activeWorkspaceId !== workspaceId) setActiveWorkspace(workspaceId)
    setActiveSession(workspaceId, sessionId)
  }

  const closeNewSessionForm = (workspaceId: string) => {
    newSessionTriggerRefs.current[workspaceId]?.focus()
    setCreatingWorkspaceId(null)
    setNewSessionName('')
  }

  const createWorkspaceSession = async (workspaceId: string, fallbackCount: number) => {
    if (!openWorkspaceIds.includes(workspaceId)) await openWorkspace(workspaceId)
    const name = newSessionName.trim() || tc('newSessionDefaultName', { count: fallbackCount })
    await createSession(workspaceId, { name })
    closeNewSessionForm(workspaceId)
  }

  const startRename = (session: ChatSession) => {
    setEditingSessionId(session.id)
    setEditingSessionName(getSessionDisplayName(session))
    setContextMenu(null)
  }

  const cancelRename = () => {
    setEditingSessionId(null)
    setEditingSessionName('')
  }

  const commitRename = async (workspaceId: string, sessionId: string) => {
    const name = editingSessionName.trim()
    if (name) await renameSession(workspaceId, sessionId, name)
    cancelRename()
  }

  const copySessionId = async (sessionId: string) => {
    try {
      await navigator.clipboard.writeText(sessionId)
    } catch (error) {
      console.error('Failed to copy session ID', error)
    }
    setContextMenu(null)
  }

  const confirmDelete = async () => {
    if (!deleteTarget) return
    const { workspaceId, session } = deleteTarget
    setDeleteTarget(null)
    await deleteSession(workspaceId, session.id)
  }

  const navigation = [
    { id: 'new-chat' as const, label: t('newChat.title'), icon: SquarePen, action: onNewChat },
    { id: 'work' as const, label: t('sidebar.sessions'), icon: MessagesSquare, action: onActivateWork },
    { id: 'todos' as const, label: t('header.todos'), icon: CheckSquare, action: onOpenTodos },
    { id: 'capabilities' as const, label: t('shell.skills'), icon: Puzzle, action: onOpenCapabilities },
    { id: 'analytics' as const, label: t('header.analytics'), icon: BarChart3, action: onOpenAnalytics },
    { id: 'settings' as const, label: t('header.settings'), icon: Settings, action: onOpenSettings },
  ]
  const userDestinationActive = activeDestination === 'analytics' || activeDestination === 'settings'

  const managed = activeDestination !== 'work' && activeDestination !== 'new-chat'
  const account = <>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={toggleTheme}
          className="flex h-8 w-8 items-center justify-center rounded-md text-text-tertiary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          aria-label={t('shell.toggleTheme')}
          title={t('shell.toggleTheme')}
        >
          {theme === 'dark'
            ? <Sun className="h-4 w-4" aria-hidden="true" />
            : <Moon className="h-4 w-4" aria-hidden="true" />}
        </button>
        <button
          ref={userButtonRef}
          type="button"
          onClick={() => setUserMenuOpen((open) => !open)}
          className={cn(
            'flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left text-xs text-text-secondary',
            'hover:bg-surface-hover hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
            userDestinationActive && 'bg-surface-active text-text-primary',
          )}
          aria-label={t('shell.userAccount')}
          title={t('shell.userAccount')}
          aria-haspopup="menu"
          aria-expanded={userMenuOpen}
        >
          <span className="grid h-7 w-7 place-items-center rounded-full bg-[#294e47] text-xs font-medium text-white">D</span>
        </button>
      </div>

      {userMenuOpen ? (
        <div
          ref={userMenuRef}
          role="menu"
          aria-label={t('shell.userAccount')}
          className="fixed top-12 right-4 z-50 max-h-[80vh] w-64 overflow-y-auto rounded-md border border-border bg-surface py-1 shadow-xl"
        >
          <UserMenuUsageSection active={userMenuOpen} />
          <button
            type="button"
            role="menuitem"
            aria-current={activeDestination === 'analytics' ? 'page' : undefined}
            onClick={() => {
              setUserMenuOpen(false)
              onOpenAnalytics()
            }}
            className={cn(
              'flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-text-secondary',
              'hover:bg-surface-hover hover:text-text-primary focus-visible:outline-none focus-visible:bg-surface-hover',
              activeDestination === 'analytics' && 'bg-surface-active text-text-primary',
            )}
          >
            <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
            {t('header.analytics')}
          </button>
          <button
            type="button"
            role="menuitem"
            aria-current={activeDestination === 'settings' ? 'page' : undefined}
            onClick={() => {
              setUserMenuOpen(false)
              onOpenSettings()
            }}
            className={cn(
              'flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-text-secondary',
              'hover:bg-surface-hover hover:text-text-primary focus-visible:outline-none focus-visible:bg-surface-hover',
              activeDestination === 'settings' && 'bg-surface-active text-text-primary',
            )}
          >
            <Settings className="h-3.5 w-3.5" aria-hidden="true" />
            {t('header.settings')}
          </button>
        </div>
      ) : null}

  </>
  const allSessions = Object.values(sessions).flat()
  const pendingCount = allSessions.filter(session => sessionStatus[session.id]?.pendingCount).length
  const runningCount = allSessions.filter(session => isStreaming[session.id] || sessionActivity[session.id]?.active).length

  return (
    <aside aria-label={t('shell.commandCenter')} className="desk-rail" style={{ width }}>
      <nav className="rail-nav" aria-label={t('shell.managementDestinations')}>
        {navigation.map(({ id, label, icon: Icon, action }) => (
          <button key={id} type="button" onClick={action} aria-label={label} title={label}
            aria-current={activeDestination === id ? 'page' : undefined}>
            <i><Icon aria-hidden="true" /></i>
            <span className="max-w-full truncate">{label}</span>
          </button>
        ))}
      </nav>
      <div ref={navigationHost} className={managed ? 'flex min-w-0 flex-1 flex-col' : 'hidden'} />
      <div className={managed ? 'hidden' : 'page-enter flex min-w-0 flex-1 flex-col'}>
        <div className="flex items-center justify-between gap-1 px-4 pb-3 pt-4">
          <span className="rail-heading truncate">{t('shell.workspaces')}</span>
          <button type="button" onClick={onCreateWorkspace} className="desk-btn !border-transparent !bg-surface-hover hover:!bg-surface-active"
            aria-label={t('shell.newWorkspace')} title={t('shell.newWorkspace')}>
            <Plus aria-hidden="true" /> {t('shell.create')}
          </button>
        </div>
        <div id="command-center-search" className="relative mx-3 mb-3">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-text-tertiary" aria-hidden="true" />
          <input ref={searchInputRef} type="search" value={query} onChange={event => { setQuery(event.target.value); setCollapsedMatches(new Set()) }}
            onKeyDown={event => { if (event.key === 'Escape') closeSearch() }}
            aria-label={t('shell.search')} placeholder={t('shell.search')}
            className="h-[34px] w-full rounded-lg border border-border bg-work pl-8 pr-8 text-xs outline-none placeholder:text-text-tertiary focus:border-accent" />
          <Popover>
            <PopoverTrigger aria-label={t('shell.filter')} title={t('shell.filter')}
              className={cn('desk-icon absolute right-0.5 top-0.5', filter !== 'all' && '!text-accent')}>
              <SlidersHorizontal aria-hidden="true" />
            </PopoverTrigger>
            <Portal>
              <PopoverContent align="end" sideOffset={6} className="float-panel w-44" aria-label={t('shell.filter')}>
                {(['all', 'pending', 'running'] as const).map(value => (
                  <Close key={value} asChild>
                    <button className="menu-row" aria-pressed={filter === value} onClick={() => { setCollapsedMatches(new Set()); setFilter(value) }}>
                      <Check className={cn('size-4', filter !== value && 'invisible')} />
                      {t(`shell.${value}`)}
                      <span className="ml-auto tabular-nums text-text-tertiary">{value === 'all' ? allSessions.length : value === 'pending' ? pendingCount : runningCount}</span>
                    </button>
                  </Close>
                ))}
              </PopoverContent>
            </Portal>
          </Popover>
        </div>
        {filter !== 'all' && <button className="desk-btn mx-3 mb-2" onClick={() => setFilter('all')}>
          {t(`shell.${filter}`)} <X aria-hidden="true" />
        </button>}
        <div className="rail-list">
          {sortedWorkspaces.map((workspace) => {
            const workspaceSessions = sessions[workspace.id] ?? []
            const matchingSessions = workspaceSessions
              .filter(session => filter === 'all' || (filter === 'pending'
                ? sessionStatus[session.id]?.pendingCount
                : isStreaming[session.id] || sessionActivity[session.id]?.active))
              .filter((session) => !normalizedQuery
                || getSessionDisplayName(session).toLowerCase().includes(normalizedQuery)
                || workspace.name.toLowerCase().includes(normalizedQuery))
              .sort((left, right) => compareSessionActivity(left, right, lastActivityAt))
            const visibleCount = visibleSessionCounts[workspace.id] ?? 5
            const visibleSessions = matchingSessions.slice(0, visibleCount)
            const hasMoreSessions = visibleSessions.length < matchingSessions.length
            const isExpanded = filtering ? !collapsedMatches.has(workspace.id) : expanded.has(workspace.id)
            const isCreatingSession = creatingWorkspaceId === workspace.id
            const isWorkspaceActive = activeWorkspaceId === workspace.id
              && !activeSessionIds[workspace.id]
            const WorkspaceFolderIcon = isExpanded ? FolderOpen : Folder
            const needsUser = workspaceSessions.filter(
              (session) => (sessionStatus[session.id]?.pendingCount ?? 0) > 0,
            ).length
            const running = workspaceSessions.filter(
              (session) => isStreaming[session.id] || sessionActivity[session.id]?.active,
            ).length
            const unread = workspaceSessions.filter((session) => unreadCompletions[session.id]).length
            const wecomStatus = wecomStatuses[workspace.id]
            const feishuStatus = feishuStatuses[workspace.id]
            return (
              <section key={workspace.id} className="mb-1" aria-label={workspace.name}>
                <div
                  onContextMenu={(event) => {
                    event.preventDefault()
                    setContextMenu({
                      type: 'workspace',
                      x: event.clientX,
                      y: event.clientY,
                      workspaceId: workspace.id,
                    })
                  }}
                  className={cn(
                    'group flex h-9 items-center gap-1 rounded-md px-1.5',
                    isWorkspaceActive ? 'bg-surface-active' : 'hover:bg-surface-hover',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => toggleWorkspace(workspace.id)}
                    className="flex h-7 w-6 items-center justify-center rounded text-text-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${workspace.name}`}
                    title={`${isExpanded ? 'Collapse' : 'Expand'} ${workspace.name}`}
                    aria-expanded={isExpanded}
                  >
                    <ChevronRight
                      className={cn(
                        'h-3.5 w-3.5 transition-transform duration-200 ease-out motion-reduce:transition-none',
                        isExpanded && 'rotate-90',
                      )}
                      aria-hidden="true"
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleWorkspace(workspace.id)}
                    aria-expanded={isExpanded}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs font-medium text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <WorkspaceFolderIcon
                      className="h-3.5 w-3.5 flex-shrink-0 text-text-secondary"
                      aria-hidden="true"
                    />
                    <span className="truncate">{workspace.name}</span>
                  </button>
                  {wecomStatus ? <BotConnectionStatus channel="WeCom" status={wecomStatus} /> : null}
                  {feishuStatus ? <BotConnectionStatus channel="Feishu" status={feishuStatus} /> : null}
                  {needsUser > 0 ? <span className="rounded bg-attention/15 px-1 text-[9px] font-medium text-attention" title={t('shell.pending')}>{!isExpanded && needsUser === 1 ? t(workspaceSessions.some(s => sessionStatus[s.id]?.pendingKind === 'question') ? 'shell.question' : 'shell.approval') : needsUser}</span> : null}
                  {running > 0 ? <span className="text-[9px] tabular-nums text-agent" title={t('shell.running')}>{running}</span> : null}
                  {unread > 0 ? <span className="text-[9px] tabular-nums text-text-secondary" title="Completed unread">{unread}</span> : null}
                  <button
                    type="button"
                    onClick={() => void refreshWorkspaceSessions(workspace.id)}
                    className="rail-action flex h-6 w-6 items-center justify-center rounded text-text-tertiary opacity-0 hover:bg-surface-hover hover:text-text-primary group-hover:opacity-100 focus:opacity-100 focus-visible:ring-2 focus-visible:ring-accent"
                    aria-label={`${tc('workspaceMenu.reloadSessions')} in ${workspace.name}`}
                    title={`${tc('workspaceMenu.reloadSessions')} in ${workspace.name}`}
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    ref={(button) => {
                      newSessionTriggerRefs.current[workspace.id] = button
                    }}
                    type="button"
                    onClick={() => {
                      setExpanded((current) => new Set(current).add(workspace.id))
                      setCreatingWorkspaceId(workspace.id)
                      setNewSessionName('')
                    }}
                    className="rail-action flex h-6 w-6 items-center justify-center rounded text-text-tertiary opacity-0 hover:bg-surface-hover hover:text-text-primary group-hover:opacity-100 focus:opacity-100 focus-visible:ring-2 focus-visible:ring-accent"
                    aria-label={`New session in ${workspace.name}`}
                    title={`New session in ${workspace.name}`}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>

                <div
                  data-testid={`workspace-sessions-${workspace.id}`}
                  className={cn(
                    'workspace-sessions grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none',
                    isExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
                  )}
                  aria-hidden={!isExpanded}
                  {...(!isExpanded ? { inert: '' } : {})}
                >
                  <div className="min-h-0 overflow-hidden">
                    <div className="ml-3 pl-1.5">
                      <div
                        data-testid={`new-session-form-${workspace.id}`}
                        className={cn(
                          'grid transition-[grid-template-rows,opacity,margin] duration-200 ease-out motion-reduce:transition-none',
                          isCreatingSession
                            ? 'mb-1 grid-rows-[1fr] opacity-100'
                            : 'mb-0 grid-rows-[0fr] opacity-0',
                        )}
                        aria-hidden={!isCreatingSession}
                        {...(!isCreatingSession ? { inert: '' } : {})}
                      >
                        <div className="min-h-0 overflow-hidden">
                          <div className="rounded-md border border-border bg-bg p-2">
                            <input
                              ref={(input) => {
                                newSessionInputRefs.current[workspace.id] = input
                              }}
                              value={isCreatingSession ? newSessionName : ''}
                              onChange={(event) => setNewSessionName(event.target.value)}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                                  event.preventDefault()
                                  void createWorkspaceSession(workspace.id, workspaceSessions.length + 1)
                                } else if (event.key === 'Escape') {
                                  closeNewSessionForm(workspace.id)
                                }
                              }}
                              aria-keyshortcuts="Meta+Enter Control+Enter"
                              aria-label={tc('sessionNamePlaceholder')}
                              placeholder={tc('sessionNamePlaceholder')}
                              className="h-7 w-full rounded border border-border bg-surface px-2 text-[11px] text-text-primary outline-none placeholder:text-text-tertiary focus:border-accent"
                            />
                            <div className="mt-1.5 flex justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => closeNewSessionForm(workspace.id)}
                                className="rounded px-2 py-1 text-[10px] text-text-tertiary hover:bg-surface-hover hover:text-text-primary"
                              >
                                {tc('cancel')}
                              </button>
                              <button
                                type="button"
                                onClick={() => void createWorkspaceSession(workspace.id, workspaceSessions.length + 1)}
                                className="rounded bg-accent px-2 py-1 text-[10px] font-medium text-accent-foreground hover:bg-accent/90"
                              >
                                {tc('create')}
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    {visibleSessions.map((session) => {
                      const status = sessionStatus[session.id]
                      const activityCount = sessionActivity[session.id]?.backgroundTasks.length ?? 0
                      const isActive = activeDestination === 'work' && activeWorkspaceId === workspace.id
                        && activeSessionIds[workspace.id] === session.id
                      return (
                        <div
                          key={session.id}
                          onMouseEnter={(event) => startSessionNameScroll(event.currentTarget)}
                          onMouseLeave={(event) => resetSessionNameScroll(event.currentTarget)}
                          onFocus={(event) => startSessionNameScroll(event.currentTarget)}
                          onBlur={(event) => resetSessionNameScroll(event.currentTarget)}
                          onContextMenu={(event) => {
                            event.preventDefault()
                            setContextMenu({
                              type: 'session',
                              x: event.clientX,
                              y: event.clientY,
                              workspaceId: workspace.id,
                              sessionId: session.id,
                            })
                          }}
                          className={cn(
                            'group/session relative flex min-h-9 w-full items-center rounded-md transition-colors',
                            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                            isActive ? 'bg-surface-active' : 'hover:bg-surface-hover',
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => void activateSession(workspace.id, session.id)}
                            className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            aria-current={isActive ? 'true' : undefined}
                          >
                            <span className="relative flex h-5 w-5 flex-shrink-0 items-center justify-center">
                            {session.source === 'scheduled'
                              ? <Clock3 className="h-3.5 w-3.5 text-text-tertiary" aria-label={t('shell.scheduled')} />
                              : session.source === 'wecom' || session.source === 'feishu'
                                ? (
                                    <img
                                      src={session.source === 'wecom' ? '/wecom-icon.svg' : '/feishu-icon.svg'}
                                      alt={session.source === 'wecom' ? 'WeCom' : 'Feishu'}
                                      className="h-3.5 w-3.5 object-contain"
                                    />
                                  )
                                : <AgentIcon className="size-3.5" backendId={session.backend === 'codex' || session.backend === 'opencode' || session.backend === 'deepseek' ? session.backend : 'claude'} />}
                            {(isStreaming[session.id] || sessionActivity[session.id]?.active) ? (
                              <span className="absolute bottom-0 right-0 h-1.5 w-1.5 rounded-full bg-agent ring-1 ring-chrome" title="Running" />
                            ) : null}
                            </span>
                            <span
                              data-testid={`session-line-${session.id}`}
                              className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden text-[9px] text-text-tertiary"
                            >
                              <span
                                data-testid={`session-name-${session.id}`}
                                data-session-name-viewport=""
                                title={getSessionDisplayName(session)}
                                className="min-w-0 flex-1 overflow-hidden"
                              >
                                <span
                                  data-session-name-content=""
                                  className={cn(
                                    'block w-max max-w-none whitespace-nowrap text-[11px] transition-transform motion-reduce:transition-none',
                                    isActive ? 'font-medium text-text-primary' : 'text-text-secondary',
                                  )}
                                >
                                  {getSessionDisplayName(session)}
                                </span>
                              </span>
                              {status?.pendingKind ? (
                                <span className="attention-chip">
                                  {status.pendingKind === 'approval' ? t('shell.approval') : t('shell.question')}
                                </span>
                              ) : null}
                              {session.isDraft ? <span className="flex-shrink-0 whitespace-nowrap rounded bg-surface-active px-1">{tc('draft')}</span> : null}
                              {session.isWip ? <span className="flex-shrink-0 whitespace-nowrap rounded bg-purple-500/15 px-1 text-purple-400">WIP</span> : null}
                              {activityCount > 0 ? <span className="flex-shrink-0 whitespace-nowrap">{activityCount} active</span> : null}
                              {!status?.pendingKind && <span className="flex-shrink-0 whitespace-nowrap tabular-nums">{relativeTime(session, t)}</span>}
                            </span>
                          </button>
                          {editingSessionId === session.id ? (
                            <input
                              autoFocus
                              value={editingSessionName}
                              onChange={(event) => setEditingSessionName(event.target.value)}
                              onBlur={cancelRename}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                  event.preventDefault()
                                  void commitRename(workspace.id, session.id)
                                } else if (event.key === 'Escape') {
                                  cancelRename()
                                }
                              }}
                              aria-label={tc('renameSession')}
                              className="absolute inset-y-1 left-8 right-1 z-10 rounded border border-accent bg-bg px-1.5 text-[11px] text-text-primary outline-none"
                            />
                          ) : (
                            <button
                              type="button"
                              onClick={() => startRename(session)}
                              aria-label={tc('renameSession')}
                              title={`${tc('renameSession')}: ${getSessionDisplayName(session)}`}
                              className="rail-action mr-1 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded text-text-tertiary opacity-0 hover:bg-surface-hover hover:text-text-primary group-hover/session:opacity-100 focus:opacity-100 focus-visible:ring-2 focus-visible:ring-accent"
                            >
                              <Pencil className="h-3 w-3" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      )
                    })}
                    {hasMoreSessions ? (
                      <button
                        type="button"
                        onClick={() => setVisibleSessionCounts((current) => ({
                          ...current,
                          [workspace.id]: visibleCount + 5,
                        }))}
                        className="flex h-8 w-full items-center justify-start rounded-md px-2 text-[10px] font-medium text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        aria-label={t('shell.showMoreSessionsInWorkspace', { workspace: workspace.name })}
                        title={t('shell.showMoreSessionsInWorkspace', { workspace: workspace.name })}
                      >
                        {t('shell.showMore')}
                      </button>
                    ) : null}
                    {filtering && visibleSessions.length === 0 ? (
                      <div className="px-2 py-2 text-[10px] text-text-tertiary">{t('shell.noMatchingSessions')}</div>
                    ) : null}
                    </div>
                  </div>
                </div>
              </section>
            )
          })}
        </div>
        <div className="mx-3 flex h-12 shrink-0 items-center justify-evenly border-t border-border text-xs text-text-secondary">
          <button onClick={() => setFilter(filter === 'pending' ? 'all' : 'pending')} className="flex items-center gap-1.5 hover:text-text-primary">
            <span className="size-2 rounded-full border border-attention" />{pendingCount} {t('shell.pending')}
          </button>
          <button onClick={() => setFilter(filter === 'running' ? 'all' : 'running')} className="flex items-center gap-1.5 hover:text-text-primary">
            <span className="size-2 rounded-full border border-agent" />{runningCount} {t('shell.running')}
          </button>
        </div>
      </div>

      {accountHost ? createPortal(account, accountHost) : accountHost === undefined && account}

      {contextMenu ? (() => {
        if (contextMenu.type === 'workspace') {
          const workspace = workspaces.find((candidate) => candidate.id === contextMenu.workspaceId)
          if (!workspace) return null
          const menuItemClass = 'flex w-full items-center gap-2 px-3 py-1.5 text-left text-[11px] text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-none focus-visible:bg-surface-hover disabled:opacity-50 disabled:pointer-events-none'
          return (
            <div
              role="menu"
              className="fixed z-50 min-w-44 overflow-hidden rounded-md border border-border bg-surface py-1 shadow-xl"
              style={{ left: contextMenu.x, top: contextMenu.y }}
              onMouseDown={(event) => event.stopPropagation()}
            >
              <button
                type="button"
                role="menuitem"
                className={menuItemClass}
                onClick={() => {
                  onOpenSettingsForWorkspace?.(workspace.id)
                  setContextMenu(null)
                }}
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />{tc('workspaceMenu.editWorkspace')}
              </button>
              <button
                type="button"
                role="menuitem"
                className={menuItemClass}
                disabled={!workspace.folderPath}
                onClick={() => {
                  setContextMenu(null)
                  if (workspace.folderPath) void openWorkspaceFolder(workspace.folderPath)
                }}
              >
                <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />{tc('workspaceMenu.openFolder')}
              </button>
            </div>
          )
        }
        const session = sessions[contextMenu.workspaceId]?.find(
          (candidate) => candidate.id === contextMenu.sessionId,
        )
        if (!session) return null
        const menuItemClass = 'flex w-full items-center gap-2 px-3 py-1.5 text-left text-[11px] text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-none focus-visible:bg-surface-hover'
        return (
          <div
            role="menu"
            className="fixed z-50 min-w-44 overflow-hidden rounded-md border border-border bg-surface py-1 shadow-xl"
            style={{ left: contextMenu.x, top: contextMenu.y }}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <button type="button" role="menuitem" className={menuItemClass} onClick={() => startRename(session)}>
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />{tc('renameSession')}
            </button>
            <button type="button" role="menuitem" className={menuItemClass} onClick={() => {
              void toggleSessionWip(contextMenu.workspaceId, session.id, !session.isWip)
              setContextMenu(null)
            }}>
              <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
              {session.isWip ? tc('clearWip') : tc('markAsWip')}
            </button>
            <button type="button" role="menuitem" className={menuItemClass} onClick={() => {
              void toggleSessionArchive(contextMenu.workspaceId, session.id, !session.isArchived)
              setContextMenu(null)
            }}>
              {session.isArchived
                ? <ArchiveRestore className="h-3.5 w-3.5" aria-hidden="true" />
                : <Archive className="h-3.5 w-3.5" aria-hidden="true" />}
              {session.isArchived ? tc('unarchive') : tc('archive')}
            </button>
            <button type="button" role="menuitem" className={cn(menuItemClass, 'text-destructive hover:text-destructive')} onClick={() => {
              setDeleteTarget({ workspaceId: contextMenu.workspaceId, session })
              setContextMenu(null)
            }}>
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />{tc('deleteSession')}
            </button>
            <div className="my-1 border-t border-border" />
            <button type="button" role="menuitem" className={menuItemClass} onClick={() => void copySessionId(session.id)}>
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />{tc('copySessionId')}
            </button>
            {session.backend !== 'deepseek' && <button type="button" role="menuitem" className={menuItemClass} onClick={() => {
              setContextMenu(null)
              void forkSession(contextMenu.workspaceId, session.id)
            }}>
              <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />{tc('forkSession')}
            </button>}
          </div>
        )
      })() : null}

      <ConfirmDialog
        isOpen={deleteTarget !== null}
        title={tc('deleteSessionConfirmTitle')}
        message={tc('deleteSessionConfirmMessage', {
          name: deleteTarget ? getSessionDisplayName(deleteTarget.session) : '',
        })}
        confirmLabel={tc('deleteSessionConfirm')}
        cancelLabel={tc('deleteSessionCancel')}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

      <div
        data-testid="command-center-resize-handle"
        role="separator"
        aria-orientation="vertical"
        aria-label={t('shell.resizeSidebar')}
        className="absolute bottom-0 right-0 top-0 z-10 w-2 cursor-col-resize border-r-2 border-transparent hover:border-accent/50"
        onMouseDown={handleResizeStart}
      />
    </aside>
  )
}
