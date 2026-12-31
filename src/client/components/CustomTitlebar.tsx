import { createPortal } from 'react-dom'
import logo from '../../../build/icon.png'
import { useEffect, useRef, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import {
  File,
  GitBranch,
  GitCompare,
  Globe2,
  PanelLeftOpen,
  PanelRightClose,
  Box,
  ChevronRight,
  Focus,
  Plus,
  SquarePen,
  X,
} from 'lucide-react'
import type { ContextTab } from '../stores/context-tab-store'
import { cn } from './ui/utils'

interface CustomTitlebarProps {
  headingHost?: HTMLElement | null
  actions?: React.ReactNode
  tools?: React.ReactNode
  leftWidth: number
  rightWidth: number
  leftCollapsed: boolean
  rightCollapsed: boolean
  contextAvailable: boolean
  viewportWidth?: number
  workspaceName?: string
  sessionName?: string
  sessionEditor?: React.ReactNode
  draftFiles?: boolean
  managementTitle?: string
  tabs: ContextTab[]
  activeTabId: string | null
  onSelectTab: (id: string) => void
  onCloseTab: (id: string) => void
  onAddTab: () => void
  onNewChat: () => void
  onToggleLeft: () => void
  onToggleRight: () => void
  isMac?: boolean
  isWindows?: boolean
}

const interactiveStyle = { WebkitAppRegion: 'no-drag' } as CSSProperties
function TabIcon({ tab }: { tab: ContextTab }) {
  const className = 'h-3.5 w-3.5 text-text-tertiary/70 transition-colors group-hover:text-text-secondary'
  if (tab.type === 'browser') {
    return <Globe2 className={className} strokeWidth={1.5} aria-hidden="true" />
  }
  if (tab.type === 'changes') {
    return <GitCompare className={className} strokeWidth={1.5} aria-hidden="true" />
  }
  if (tab.type === 'git-graph') {
    return <GitBranch className={className} strokeWidth={1.5} aria-hidden="true" />
  }
  if (tab.type === 'commit-diff') {
    return <GitCompare className={className} strokeWidth={1.5} aria-hidden="true" />
  }
  return <File className={className} strokeWidth={1.5} aria-hidden="true" />
}

export default function CustomTitlebar({
  headingHost,
  actions,
  tools,
  leftCollapsed,
  rightCollapsed,
  contextAvailable,
  workspaceName,
  sessionName,
  sessionEditor,
  managementTitle,
  draftFiles = false,
  tabs,
  activeTabId,
  onSelectTab,
  onCloseTab,
  onAddTab,
  onNewChat,
  onToggleLeft,
  onToggleRight,
  isMac = false,
  isWindows = false,
}: CustomTitlebarProps) {
  const { t } = useTranslation('common')
  const leftToggleRef = useRef<HTMLButtonElement>(null)
  const previousCollapse = useRef({ left: leftCollapsed, right: rightCollapsed })

  useEffect(() => {
    const activeElement = document.activeElement
    if (
      leftCollapsed
      && !previousCollapse.current.left
      && activeElement
      && document.getElementById('agent-command-center-region')?.contains(activeElement)
    ) {
      leftToggleRef.current?.focus()
    }
    if (
      rightCollapsed
      && !previousCollapse.current.right
      && activeElement
      && document.getElementById('context-workspace-region')?.contains(activeElement)
    ) {
      const trigger = document.getElementById('tools-toggle') ?? document.getElementById('files-toggle')
      trigger?.focus()
    }
    previousCollapse.current = { left: leftCollapsed, right: rightCollapsed }
  }, [leftCollapsed, rightCollapsed])

  const heading = (
    <div className="work-header">
      <div className="work-heading" data-testid="titlebar-conversation">
        {managementTitle ? <><SquarePen size={17} /><strong>{managementTitle}</strong></> : (
          <>
            <Box size={20} strokeWidth={1.5} />
            <span className="text-text-secondary" title={workspaceName}>{workspaceName}</span>
            {workspaceName && sessionName && <ChevronRight size={13} />}
            {sessionEditor ?? <strong title={sessionName}>{sessionName}</strong>}
          </>
        )}
      </div>
      {tools}
      {((contextAvailable && !managementTitle) || draftFiles) && !rightCollapsed && (
        <div className="flex min-w-0 max-w-[34%] items-center" data-testid="titlebar-context">
          {(tabs.length > 1 || tabs[0]?.type === 'file' && !!tabs[0].path) && (
            <div role="tablist" aria-label={t('shell.contextTabs')} className="flex min-w-0 items-center gap-1 overflow-x-auto scrollbar-hide">
              {tabs.map((tab) => {
                const active = tab.id === activeTabId
                const isPreview = 'preview' in tab && tab.preview
                return (
                  <div
                    key={tab.id}
                    role="tab"
                    tabIndex={active ? 0 : -1}
                    aria-selected={active}
                    data-testid="titlebar-interactive"
                    style={interactiveStyle}
                    onClick={() => onSelectTab(tab.id)}
                    onKeyDown={event => {
                      if (event.target !== event.currentTarget) return
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        onSelectTab(tab.id)
                      }
                      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                        const index = tabs.indexOf(tab) + (event.key === 'ArrowLeft' ? -1 : 1)
                        const next = (index + tabs.length) % tabs.length
                        event.preventDefault()
                        onSelectTab(tabs[next].id)
                        event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role=tab]')[next]?.focus()
                      }
                    }}
                    title={isPreview ? t('shell.previewTabHint') : undefined}
                    className={cn(
                      'group flex h-7 min-w-20 max-w-44 flex-shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-[11px]',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                      active
                        ? 'bg-surface-active text-text-primary'
                        : 'text-text-tertiary hover:bg-surface-hover hover:text-text-secondary',
                    )}
                  >
                    <TabIcon tab={tab} />
                    <span title={'path' in tab ? tab.path : tab.name} className={cn('truncate', isPreview && 'italic')}>{tab.name}</span>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation()
                        onCloseTab(tab.id)
                      }}
                      className="rounded p-0.5 opacity-0 hover:bg-surface-hover group-hover:opacity-100 focus:opacity-100"
                      aria-label={t('shell.closeTab', { name: tab.name })}
                      title={t('shell.closeTab', { name: tab.name })}
                    >
                      <X className="h-3 w-3 text-text-tertiary/70 transition-colors group-hover:text-text-secondary" strokeWidth={1.5} aria-hidden="true" />
                    </button>
                  </div>
                )
              })}
            </div>
          )}
            {!draftFiles && <button
              type="button"
              data-testid="titlebar-interactive"
              style={interactiveStyle}
              onClick={onAddTab}
              className="desk-icon"
              aria-label={t('shell.addContextTab')}
              title={t('shell.addContextTab')}
            >
              <Plus className="h-4 w-4 text-text-tertiary/70 transition-colors group-hover:text-text-secondary" strokeWidth={1.5} aria-hidden="true" />
            </button>}
            <button
              type="button"
              onClick={onToggleRight}
              className="desk-icon"
              aria-label={t('shell.collapseContext')}
              title={t('shell.collapseContext')}
              aria-expanded="true"
            >
              <PanelRightClose size={16} aria-hidden="true" />
            </button>
        </div>
      )}
    </div>
  )

  return (
    <header className="desk-bar" data-testid="custom-titlebar" data-electron-drag-region
      style={{ paddingRight: isWindows ? 146 : undefined }}>
      <div className="flex items-center gap-2" data-testid="titlebar-command-center">
        {isMac && <div data-testid="titlebar-macos-traffic-lights" className="w-[64px] shrink-0" />}
        <div className="desk-segment" data-focus={leftCollapsed}>
          <button type="button" ref={leftToggleRef} onClick={leftCollapsed ? onToggleLeft : undefined}
            aria-pressed={!leftCollapsed} aria-label={t('shell.desk')} title={t('shell.expandCommandCenter')}>
            <PanelLeftOpen aria-hidden="true" /><span>{t('shell.desk')}</span>
          </button>
          <button type="button" onClick={leftCollapsed ? undefined : onToggleLeft}
            aria-pressed={leftCollapsed} aria-label={t('shell.focus')} title={t('shell.collapseCommandCenter')}>
            <Focus aria-hidden="true" /><span>{t('shell.focus')}</span>
          </button>
        </div>
        {leftCollapsed && (
          <button type="button" data-testid="titlebar-interactive" style={interactiveStyle} className="desk-icon"
            onClick={onNewChat} aria-label={t('newChat.title')} title={t('newChat.title')}>
            <SquarePen aria-hidden="true" />
          </button>
        )}
      </div>
      <div className="desk-brand"><img src={logo} width="28" alt="" />Comate</div>
      <div className="desk-actions">{actions}</div>
      {headingHost ? createPortal(heading, headingHost) : headingHost === undefined && heading}
    </header>
  )
}
