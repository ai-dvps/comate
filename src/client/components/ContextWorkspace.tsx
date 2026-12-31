import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { File, GitCompare, LoaderCircle, PanelLeftClose, PanelLeftOpen, Star } from 'lucide-react'
import { useContextTabStore } from '../stores/context-tab-store'
import { useWorkspaceStore } from '../stores/workspace-store'
import { cn } from './ui/utils'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'
import { useFileShortcuts } from '../hooks/use-file-shortcuts'
import FileExplorer from './FileExplorer'
import GitChangesPanel from './GitChangesPanel'
import CodeMirrorFileViewer from './CodeMirrorFileViewer'
import CodeMirrorDiffViewer from './CodeMirrorDiffViewer'
import BrowserPane from './browser/BrowserPane'
import GitGraphPanel from './git-graph/GitGraphPanel'
import { useGitRepositoryStore } from '../stores/git-repository-store'

const DEFAULT_NAVIGATOR_WIDTH = 244
const MIN_NAVIGATOR_WIDTH = 180
const MAX_NAVIGATOR_WIDTH = 420
const PANEL_RESIZE_GUTTER = 4

interface ContextWorkspaceProps {
  stacked?: boolean
  width: number
  isCollapsed: boolean
  onWidthChange: (width: number) => void
  workspaceId: string
  workspacePath?: string
}

export default function ContextWorkspace({
  width,
  stacked = false,
  isCollapsed,
  onWidthChange,
  workspaceId,
  workspacePath,
}: ContextWorkspaceProps) {
  const { t } = useTranslation('common')
  const openTabs = useContextTabStore((state) => state.openTabs)
  const activeTabId = useContextTabStore((state) => state.activeTabId)
  const openWorkspaceIds = useWorkspaceStore((state) => state.openWorkspaceIds)
  const activeTab = openTabs.find((tab) => tab.id === activeTabId && tab.workspaceId === workspaceId) ?? null
  const gitCatalog = useGitRepositoryStore((state) => state.workspaces[workspaceId])
  const [navigatorWidth, setNavigatorWidth] = useState(DEFAULT_NAVIGATOR_WIDTH)
  const [navigatorCollapsedByTab, setNavigatorCollapsedByTab] = useState<Record<string, boolean>>({})
  const dragRef = useRef<{ move: (event: MouseEvent) => void; up: () => void } | null>(null)
  const [isDragging, setIsDragging] = useState(false)

  const filePath = activeTab?.type === 'file' ? activeTab.path : undefined
  const shortcuts = useFileShortcuts(workspaceId, filePath)
  const fileKey = 'files:' + workspaceId
  const navigatorKey = activeTab?.type === 'file' ? fileKey : activeTab?.id
  const visibleWidth = Math.min(navigatorWidth, Math.max(128, width * 0.46))

  useEffect(() => {
    const showTree = () => setNavigatorCollapsedByTab(current => ({ ...current, [fileKey]: false }))
    window.addEventListener('comate:file-search', showTree)
    window.addEventListener('comate:reveal-file', showTree)
    return () => {
      window.removeEventListener('comate:file-search', showTree)
      window.removeEventListener('comate:reveal-file', showTree)
    }
  }, [fileKey])

  const hasNavigator = activeTab?.type === 'file' || activeTab?.type === 'changes'
  const navigatorCollapsed = navigatorKey ? navigatorCollapsedByTab[navigatorKey] === true : false
  const showNavigator = hasNavigator && !navigatorCollapsed && !isCollapsed
  const showBrowser = activeTab?.type === 'browser'
  const primaryWidth = Math.max(0, width - (showNavigator ? visibleWidth : 0))

  const endDrag = useCallback(() => {
    if (!dragRef.current) return
    document.removeEventListener('mousemove', dragRef.current.move)
    document.removeEventListener('mouseup', dragRef.current.up)
    document.body.style.userSelect = ''
    document.body.style.cursor = ''
    dragRef.current = null
    setIsDragging(false)
  }, [])

  useEffect(() => endDrag, [endDrag])
  useEffect(() => {
    if (isCollapsed) endDrag()
  }, [endDrag, isCollapsed])

  const handlePanelResize = useCallback((event: React.MouseEvent) => {
    event.preventDefault()
    const startX = event.clientX
    const startWidth = width
    const move = (moveEvent: MouseEvent) => onWidthChange(startWidth + startX - moveEvent.clientX)
    const up = () => endDrag()
    setIsDragging(true)
    dragRef.current = { move, up }
    document.body.style.userSelect = 'none'
    document.body.style.cursor = 'col-resize'
    document.addEventListener('mousemove', move)
    document.addEventListener('mouseup', up)
  }, [endDrag, onWidthChange, width])

  const handleNavigatorResize = useCallback((event: React.MouseEvent) => {
    event.preventDefault()
    const startX = event.clientX
    const startWidth = visibleWidth
    const move = (moveEvent: MouseEvent) => setNavigatorWidth(Math.max(
      MIN_NAVIGATOR_WIDTH,
      Math.min(MAX_NAVIGATOR_WIDTH, startWidth + moveEvent.clientX - startX),
    ))
    const up = () => endDrag()
    setIsDragging(true)
    dragRef.current = { move, up }
    document.body.style.userSelect = 'none'
    document.body.style.cursor = 'col-resize'
    document.addEventListener('mousemove', move)
    document.addEventListener('mouseup', up)
  }, [endDrag, visibleWidth])

  const toggleNavigator = () => {
    if (!navigatorKey) return
    setNavigatorCollapsedByTab((current) => ({
      ...current,
      [navigatorKey]: !current[navigatorKey],
    }))
  }

  const navigatorToggle = hasNavigator ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={toggleNavigator}
          data-testid="navigator-toggle"
          aria-expanded={!navigatorCollapsed}
          aria-controls="file-navigator"
          className="desk-btn tree-toggle"
          aria-label={navigatorCollapsed ? t('shell.expandNavigator') : t('shell.collapseNavigator')}
        >
          {navigatorCollapsed ? (
            <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
          ) : (
            <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
          )}
          <span>{activeTab?.type === 'file' ? t('shell.tree') : t('shell.changedFiles')}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {navigatorCollapsed ? t('shell.expandNavigator') : t('shell.collapseNavigator')}
      </TooltipContent>
    </Tooltip>
  ) : undefined

  const previewFile = (path: string, name: string) => {
    void useContextTabStore.getState().openFile(workspaceId, path, name, { preview: true })
  }
  const openFile = (path: string, name: string) => {
    void useContextTabStore.getState().openFile(workspaceId, path, name)
  }

  const renderPrimary = () => {
    if (!activeTab) {
      return (
        <div className="flex h-full items-center justify-center px-6 text-center text-xs text-text-tertiary">
          {t('shell.emptyContext')}
        </div>
      )
    }
    if (activeTab.type === 'file') {
      return activeTab.path ? (
        <CodeMirrorFileViewer
          tab={activeTab}
          workspacePath={workspacePath}
          headerActions={
            <button className="desk-icon" aria-pressed={shortcuts.favorites.includes(activeTab.path)}
              title={t(shortcuts.favorites.includes(activeTab.path) ? 'shell.unstar' : 'shell.star')}
              aria-label={t(shortcuts.favorites.includes(activeTab.path) ? 'shell.unstar' : 'shell.star')}
              onClick={() => shortcuts.toggleFavorite(activeTab.path)}>
              <Star className={shortcuts.favorites.includes(activeTab.path) ? 'fill-warning text-warning' : ''} />
            </button>
          }
        />
      ) : (
        <div className="flex h-full flex-col items-center justify-center gap-2 text-text-tertiary">
          <File className="h-7 w-7" aria-hidden="true" />
          <span className="text-xs">{t('shell.selectFile')}</span>
        </div>
      )
    }
    if (activeTab.type === 'changes') {
      if (!activeTab.path) {
        return (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-text-tertiary">
            <GitCompare className="h-7 w-7" aria-hidden="true" />
            <span className="text-xs">{t('shell.selectChange')}</span>
          </div>
        )
      }
      const diffTab = { ...activeTab, type: 'diff' as const }
      return (
        <CodeMirrorDiffViewer
          tab={diffTab}
          workspacePath={workspacePath}
          width={primaryWidth}
        />
      )
    }
    if (activeTab.type === 'git-graph') {
      return <GitGraphPanel workspaceId={workspaceId} />
    }
    if (activeTab.type === 'commit-diff') {
      const repository = activeTab.repository
      const sourceErrors = repository ? gitCatalog?.errors.filter((error) => error.relativePath === '.'
        || error.relativePath === repository.relativePath || repository.relativePath.startsWith(`${error.relativePath}/`)) ?? [] : []
      const unavailable = repository && gitCatalog?.done && !gitCatalog.loading
        && (sourceErrors.some((error) => error.relativePath === repository.relativePath)
          || (!sourceErrors.length && !gitCatalog.repositories.some((repo) => repo.id === repository.id)))
      const withSource = (content: React.ReactNode) => (
        <div className="flex h-full min-h-0 flex-col">
          {repository ? <div className="shrink-0 border-b border-border px-3 py-1 text-xs text-text-secondary" title={`${repository.name} — ${repository.relativePath}`}>
            <p className="truncate">{repository.name} — {repository.relativePath}</p>
            {unavailable ? <p role="status" className="text-destructive">{t('gitGraph.repositoryUnavailable')}</p> : null}
            {!unavailable && (sourceErrors.length || gitCatalog?.error) ? <p role="status" className="text-destructive">{gitCatalog?.error || t('gitGraph.partialScan')}</p> : null}
          </div> : null}
          <div className="min-h-0 flex-1">{content}</div>
        </div>
      )
      if (activeTab.loading) {
        return withSource(
          <div className="flex h-full items-center justify-center gap-2 text-xs text-text-tertiary">
            <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
            {t(unavailable ? 'gitGraph.repositoryUnavailable' : 'shell.loadingCommitDiff')}
          </div>
        )
      }
      if (activeTab.error) {
        return withSource(
          <div className="flex h-full items-center justify-center px-6 text-center text-xs text-destructive">
            {activeTab.error}
          </div>
        )
      }
      if (activeTab.isGitlink) {
        return withSource(
          <div data-testid="gitlink-diff-placeholder" className="flex h-full items-center justify-center px-6 text-center text-xs text-text-tertiary">
            {t('shell.gitlinkDiffUnavailable')}
          </div>
        )
      }
      const diffTab = {
        type: 'diff' as const,
        id: activeTab.id,
        workspaceId: activeTab.workspaceId,
        path: activeTab.path,
        name: activeTab.name,
        statusCode: activeTab.statusCode,
        staged: false,
        original: activeTab.original,
        modified: activeTab.modified,
        isBinary: activeTab.isBinary,
        truncated: activeTab.truncated,
        isDeleted: activeTab.isDeleted,
        isUntracked: false,
        preview: false,
        error: activeTab.error,
      }
      return withSource(
        <CodeMirrorDiffViewer
          tab={diffTab}
          workspacePath={repository && repository.relativePath !== '.' && workspacePath ? `${workspacePath.replace(/[\\/]$/, '')}/${repository.relativePath}` : workspacePath}
          width={primaryWidth}
        />
      )
    }
    return null
  }

  return (
    <aside
      id="context-workspace-region"
      data-testid="context-workspace"
      className={cn(
        'tool-workspace relative flex h-full flex-shrink-0 flex-col overflow-hidden bg-work',
        stacked && 'stacked-tools',
        'transition-[width] duration-200 ease-out motion-reduce:transition-none',
        !isCollapsed && 'border-l border-border',
        isDragging && 'transition-none',
      )}
      style={stacked ? { height: isCollapsed ? 0 : '51%' } : { width: isCollapsed ? 0 : width }}
      {...(isCollapsed ? { inert: '' } : {})}
      aria-hidden={isCollapsed}
    >
      <div className="relative flex min-h-0 flex-1">
        {navigatorToggle}
        <div data-testid="context-primary" className={cn('tool-primary relative min-w-0 flex-1 overflow-hidden', hasNavigator && navigatorCollapsed && 'tree-hidden')}>
          {!showBrowser ? renderPrimary() : null}
          {openWorkspaceIds.map((openWorkspaceId) => (
            <div
              key={openWorkspaceId}
              className={cn(
                'absolute inset-y-0 right-0',
                openWorkspaceId === workspaceId && showBrowser
                  ? 'visible'
                  : 'invisible pointer-events-none',
              )}
              style={{ left: PANEL_RESIZE_GUTTER }}
              aria-hidden={openWorkspaceId !== workspaceId || !showBrowser}
            >
              <BrowserPane
                workspaceId={openWorkspaceId}
                surfaceVisible={!isCollapsed && openWorkspaceId === workspaceId && showBrowser}
              />
            </div>
          ))}

        </div>

        <div
          id="file-navigator"
          data-testid={showNavigator ? 'context-navigator' : undefined}
          aria-hidden={!showNavigator}
          {...(!showNavigator ? { inert: '' } : {})}
          className={cn('file-navigator relative order-first flex h-full shrink-0 flex-col overflow-hidden bg-chrome', isDragging && 'transition-none')}
          style={{ width: showNavigator ? visibleWidth : 0 }}
        >
          <div className="flex min-h-0 flex-1 flex-col" style={{ width: visibleWidth }}>
            {activeTab?.type === 'file' && (
              <FileExplorer key={workspaceId} workspaceId={workspaceId} selectedPath={activeTab.path} shortcuts={shortcuts}
                onFilePreview={previewFile} onFileClick={openFile} />
            )}
            {!isCollapsed && activeTab?.type === 'changes' && (
              <div className="h-full pt-11"><GitChangesPanel /></div>
            )}
          </div>
          {showNavigator ? (
            <div
              role="separator"
              aria-label={t('shell.resizeNavigator')}
              className="absolute bottom-0 right-0 top-0 z-10 w-1 cursor-col-resize hover:bg-accent/50"
              onMouseDown={handleNavigatorResize}
            />
          ) : null}
        </div>
      </div>

      {!isCollapsed && !stacked ? (
        <div
          data-testid="context-workspace-resize-handle"
          role="separator"
          aria-label={t('shell.resizeContext')}
          className="absolute bottom-0 left-0 top-0 z-20 w-1 cursor-col-resize hover:bg-accent/50"
          onMouseDown={handlePanelResize}
        />
      ) : null}
    </aside>
  )
}
