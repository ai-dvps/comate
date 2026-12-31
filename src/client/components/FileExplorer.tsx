import { createPortal } from 'react-dom'
import { prefersReducedMotion } from '../lib/reduce-motion'
import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useWorkspaceStore } from '../stores/workspace-store'
import { useFiles } from '../stores/files-store'
import { revealInFileManager } from '../lib/desktop-api'
import { insertInPrompt } from '../lib/prompt-insertion'
import type { useFileShortcuts } from '../hooks/use-file-shortcuts'
import { AtSign, ChevronsDownUp, Crosshair, Search, Star, ChevronRight, Folder, Loader2, RefreshCw, X } from 'lucide-react'
import { cn } from './ui/utils'
import { getFileIcon } from '../lib/file-helpers'
import { isAncestorPath } from '../lib/file-tree-path'

function Mention({ workspaceId, path }: { workspaceId: string; path: string }) {
  const { t } = useTranslation('common')
  return <button className="mention-path" type="button" title={t('shell.mention')} aria-label={t('shell.mention')}
    onClick={event => { event.stopPropagation(); insertInPrompt(workspaceId, { path }) }}
    onDoubleClick={event => event.stopPropagation()}><AtSign size={14} /></button>
}

interface FileNode {
  name: string
  type: 'file' | 'folder'
  children?: FileNode[]
}

interface TreeNodeProps {
  node: FileNode
  path: string
  workspaceId: string
  selectedPath?: string
  onSelectPath?: (path: string) => void
  onFilePreview?: (path: string, name: string) => void
  onFileOpen: (path: string, name: string) => void
  onContextMenu?: (e: React.MouseEvent, nodePath: string, nodeType: 'file' | 'folder') => void
  refreshToken: number
  revealPath?: string
  level: number
  onScope: (path: string) => void
}

function TreeNode({
  node,
  path,
  workspaceId,
  selectedPath,
  onSelectPath,
  onFilePreview,
  onFileOpen,
  onContextMenu,
  refreshToken,
  revealPath,
  level,
  onScope,
}: TreeNodeProps) {
  const { t } = useTranslation('common')
  const [expanded, setExpanded] = useState(false)
  const [children, setChildren] = useState<FileNode[]>([])
  const [loading, setLoading] = useState(false)
  const requestRef = useRef<AbortController | null>(null)
  const lastRefreshTokenRef = useRef(refreshToken)
  const rowRef = useRef<HTMLDivElement>(null)

  const nodePath = path ? `${path}/${node.name}` : node.name

  const loadChildren = useCallback(async () => {
    requestRef.current?.abort()
    const controller = new AbortController()
    requestRef.current = controller
    setLoading(true)
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/files?path=${encodeURIComponent(nodePath)}`, {
        signal: controller.signal,
      })
      if (res.ok) {
        const data = await res.json()
        if (requestRef.current === controller) {
          setChildren(data.nodes || [])
        }
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        console.error('Failed to load folder:', err)
      }
    } finally {
      if (requestRef.current === controller) {
        setLoading(false)
      }
    }
  }, [nodePath, workspaceId])

  useEffect(() => () => requestRef.current?.abort(), [])

  useEffect(() => {
    if (lastRefreshTokenRef.current === refreshToken) return

    lastRefreshTokenRef.current = refreshToken
    if (expanded) {
      void loadChildren()
    }
  }, [expanded, loadChildren, refreshToken])

  const toggleExpand = useCallback(async () => {
    if (node.type !== 'folder') return

    if (expanded) {
      setExpanded(false)
      return
    }

    setExpanded(true)
    if (children.length === 0) {
      await loadChildren()
    }
  }, [children.length, expanded, loadChildren, node.type])

  useEffect(() => {
    if (node.type !== 'folder' || !revealPath || !isAncestorPath(nodePath, revealPath)) return

    let cancelled = false
    void (async () => {
      if (!cancelled) {
        setExpanded(true)
      }
      if (children.length === 0) {
        await loadChildren()
      }
    })()

    return () => {
      cancelled = true
    }
  }, [children.length, loadChildren, node.type, nodePath, revealPath])

  useEffect(() => {
    if (node.type !== 'file' || revealPath !== nodePath || !rowRef.current) return
    const element = rowRef.current
    // Start smooth scroll on the next frame so layout can commit; avoid a long
    // post-click delay before the scrollbar moves.
    const raf = requestAnimationFrame(() => {
      element.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
    })
    return () => cancelAnimationFrame(raf)
  }, [node.type, nodePath, revealPath])

  if (node.type === 'folder') {
    const showChildren = expanded || children.length > 0 || loading

    return (
      <div>
        <div
          className="flex items-center gap-1.5 py-1 px-2 hover:bg-surface-hover rounded-lg cursor-pointer group text-xs"
          onClick={toggleExpand}
          role="button" aria-expanded={expanded} tabIndex={0} title={nodePath}
          onKeyDown={event => { if (event.key === 'Enter' && event.target === event.currentTarget) void toggleExpand() }}
          onContextMenu={(e) => onContextMenu?.(e, nodePath, 'folder')}
          style={{ paddingLeft: `${Math.min(level, 6) * 12 + 8}px` }}
        >
          <ChevronRight
            className={cn(
              'w-3 h-3 text-text-tertiary flex-shrink-0 transition-transform duration-150 ease-out motion-reduce:transition-none',
              expanded && 'rotate-90',
            )}
          />
          <Folder className="w-3.5 h-3.5 text-text-secondary flex-shrink-0" />
          <span className="truncate text-text-secondary">{node.name}</span>
          <button className="mention-path" onClick={event => { event.stopPropagation(); onScope(nodePath) }}
            aria-label={t('shell.scope')} title={t('shell.scope')}><Crosshair size={13} /></button>
        </div>
        {showChildren && (
          <div
            className={cn(
              'grid transition-[grid-template-rows] duration-150 ease-out motion-reduce:transition-none',
              expanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
            )}
            aria-hidden={!expanded}
            {...(!expanded ? { inert: '' } : {})}
          >
            <div
              className={cn(
                'min-h-0 overflow-hidden transition-opacity duration-150 ease-out motion-reduce:transition-none',
                expanded ? 'opacity-100' : 'opacity-0',
              )}
            >
              {loading ? (
                <div className="py-1 px-2 text-[11px] text-text-tertiary" style={{ paddingLeft: `${(level + 1) * 12 + 8}px` }}>
                  {t('loadingFiles')}
                </div>
              ) : children.length === 0 ? (
                <div className="py-1 px-2 text-[11px] text-text-tertiary" style={{ paddingLeft: `${(level + 1) * 12 + 8}px` }}>
                  {t('emptyFolder')}
                </div>
              ) : (
                children.map((child) => (
                  <TreeNode
                    key={`${workspaceId}-${child.name}`}
                    node={child}
                    path={nodePath}
                    workspaceId={workspaceId}
                    selectedPath={selectedPath}
                    onSelectPath={onSelectPath}
                    onFilePreview={onFilePreview}
                    onFileOpen={onFileOpen}
                    onContextMenu={onContextMenu}
                    refreshToken={refreshToken}
                    revealPath={revealPath}
                    level={level + 1}
                    onScope={onScope}
                  />
                ))
              )}
            </div>
          </div>
        )}
      </div>
    )
  }

  const isSelected = selectedPath === nodePath

  return (
    <div
      ref={rowRef}
      data-testid="file-tree-item"
      data-path={nodePath}
      title={nodePath}
      tabIndex={0}
      onKeyDown={event => { if (event.key === 'Enter' && event.target === event.currentTarget) onFileOpen(nodePath, node.name) }}
      className={cn(
        'flex items-center gap-1.5 py-1 px-2 rounded-lg cursor-pointer text-xs transition-colors duration-150 ease-out motion-reduce:transition-none',
        isSelected ? 'bg-accent/10 text-text-primary' : 'hover:bg-surface-hover text-text-secondary',
      )}
      onClick={() => {
        onSelectPath?.(nodePath)
        onFilePreview?.(nodePath, node.name)
      }}
      onDoubleClick={() => onFileOpen(nodePath, node.name)}
      onContextMenu={(e) => onContextMenu?.(e, nodePath, 'file')}
      style={{ paddingLeft: `${Math.min(level, 6) * 12 + 8}px` }}
    >
      <span className="w-3 flex-shrink-0" />
      {getFileIcon(node.name)}
      <span className="truncate">{node.name}</span>
      <Mention workspaceId={workspaceId} path={nodePath} />
    </div>
  )
}

interface FileExplorerProps {
  workspaceId?: string
  shortcuts?: ReturnType<typeof useFileShortcuts>
  selectedPath?: string
  onSelectPath?: (path: string) => void
  onFilePreview?: (path: string, name: string) => void
  onFileClick: (path: string, name: string) => void
}

function getRevealLabel(): string {
  if (typeof navigator !== 'undefined' && /Win/i.test(navigator.platform)) {
    return 'contextMenu.revealInExplorer'
  }
  if (typeof navigator !== 'undefined' && /Linux/i.test(navigator.platform)) {
    return 'contextMenu.revealInFileManager'
  }
  return 'contextMenu.revealInFinder'
}

export default function FileExplorer({ workspaceId, shortcuts, selectedPath, onSelectPath, onFilePreview, onFileClick }: FileExplorerProps) {
  const { t } = useTranslation('common')
  const { activeWorkspaceId: currentId, workspaces } = useWorkspaceStore()
  const activeWorkspaceId = workspaceId ?? currentId
  const [scope, setScope] = useState('')
  const [folderVersion, setFolderVersion] = useState(0)
  const [view, setView] = useState<'directory' | 'recent' | 'stars'>('directory')
  const searchRef = useRef<HTMLInputElement>(null)
  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId)
  const { results, loading: searchLoading, error: searchError, search, clear } = useFiles(activeWorkspaceId ?? '', 'tree')
  const matches = useMemo(
    () => results.filter((entry) => entry.type === 'file'),
    [results],
  )
  const [searchQuery, setSearchQuery] = useState('')
  const fileResults = searchQuery.trim() || !shortcuts ? matches
    : (view === 'stars' ? shortcuts.favorites : shortcuts.recent).map(path => ({ path }))
  const [rootNodes, setRootNodes] = useState<FileNode[]>([])
  const [treeLoading, setTreeLoading] = useState(false)
  const [treeError, setTreeError] = useState<string | null>(null)
  const [treeRefreshToken, setTreeRefreshToken] = useState(0)
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; itemPath: string; itemType: 'file' | 'folder' } | null>(null)
  const prevSelectedPathRef = useRef<string | undefined>(undefined)
  const rootRequestRef = useRef<AbortController | null>(null)
  const [revealPath, setRevealPath] = useState<string | undefined>(undefined)

  const locate = useCallback(() => {
    clear()
    setView('directory')
    setScope('')
    setSearchQuery('')
    setRevealPath(undefined)
    requestAnimationFrame(() => setRevealPath(selectedPath))
  }, [selectedPath, clear])
  useEffect(() => {
    const focusSearch = () => requestAnimationFrame(() => searchRef.current?.select())
    window.addEventListener('comate:file-search', focusSearch)
    window.addEventListener('comate:reveal-file', locate)
    return () => {
      window.removeEventListener('comate:file-search', focusSearch)
      window.removeEventListener('comate:reveal-file', locate)
    }
  }, [locate])
  useEffect(() => {
    setSearchQuery('')
  }, [activeWorkspaceId])

  useEffect(() => {
    if (!selectedPath || selectedPath === prevSelectedPathRef.current) return

    prevSelectedPathRef.current = selectedPath
    if (scope && !isAncestorPath(scope, selectedPath)) setScope('')
    if (shortcuts) {
      setRevealPath(selectedPath)
      return
    }
    setSearchQuery((query) => {
      if (query.trim()) {
        clear()
      }
      return ''
    })
    setRevealPath(selectedPath)
  }, [clear, scope, selectedPath, shortcuts])

  const loadRoot = useCallback(async () => {
    if (!activeWorkspaceId) {
      setRootNodes([])
      return
    }

    rootRequestRef.current?.abort()
    const controller = new AbortController()
    rootRequestRef.current = controller
    setTreeLoading(true)
    setTreeError(null)
    try {
      const suffix = scope ? '?path=' + encodeURIComponent(scope) : ''
      const res = await fetch(`/api/workspaces/${activeWorkspaceId}/files${suffix}`, {
        signal: controller.signal,
      })
      if (!res.ok) throw new Error(t('failedToLoadFiles'))
      const data = await res.json()
      if (rootRequestRef.current === controller) {
        setRootNodes(data.nodes || [])
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      if (rootRequestRef.current === controller) {
        setTreeError(err instanceof Error ? err.message : t('unknownError'))
      }
    } finally {
      if (rootRequestRef.current === controller) {
        setTreeLoading(false)
      }
    }
  }, [activeWorkspaceId, scope, t])

  useEffect(() => {
    void loadRoot()
    return () => rootRequestRef.current?.abort()
  }, [loadRoot])

  const handleSearchChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const query = e.target.value
      setSearchQuery(query)
      if (query.trim()) {
        search(query)
      } else {
        clear()
      }
    },
    [search, clear]
  )

  const isSearching = searchQuery.trim().length > 0 || view !== 'directory'
  const changeScope = (next: string) => {
    if (next !== scope) {
      setRootNodes([])
      setScope(next)
    }
    setView('directory')
    setSearchQuery('')
    setRevealPath(undefined)
  }

  const handleRefresh = useCallback(() => {
    setTreeRefreshToken((token) => token + 1)
    void loadRoot()
    if (searchQuery.trim()) {
      search(searchQuery)
    }
  }, [loadRoot, search, searchQuery])

  useEffect(() => {
    if (!contextMenu) return
    const handleClick = () => setContextMenu(null)
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null)
    }
    document.addEventListener('mousedown', handleClick)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handleClick)
      document.removeEventListener('keydown', handleKey)
    }
  }, [contextMenu])

  const resolveAbsolutePath = (relativePath: string): string => {
    if (!activeWorkspace?.folderPath) return relativePath
    const base = activeWorkspace.folderPath.replace(/\\/g, '/')
    const relative = relativePath.startsWith('/') ? relativePath.slice(1) : relativePath
    return `${base}/${relative}`
  }

  const handleContextMenu = (e: React.MouseEvent, itemPath: string, itemType: 'file' | 'folder') => {
    e.preventDefault()
    if (!activeWorkspace?.folderPath) return
    setContextMenu({ x: e.clientX, y: e.clientY, itemPath, itemType })
  }

  const handleReveal = async () => {
    if (!contextMenu) return
    const absolutePath = resolveAbsolutePath(contextMenu.itemPath)
    setContextMenu(null)
    try {
      await revealInFileManager(absolutePath)
    } catch (err) {
      console.error('Failed to reveal file:', err)
    }
  }

  const handleCopyPath = async () => {
    if (!contextMenu) return
    const absolutePath = resolveAbsolutePath(contextMenu.itemPath)
    setContextMenu(null)
    try {
      await navigator.clipboard.writeText(absolutePath)
    } catch (err) {
      console.error('Failed to copy path:', err)
    }
  }

  if (!activeWorkspaceId) {
    return (
      <div className="p-3 text-xs text-text-tertiary text-center">
        {t('noWorkspaceToBrowse')}
      </div>
    )
  }

  return (
    <div className="file-tree flex flex-col h-full overflow-hidden">
      <div className="tree-actions">
        <button className="desk-icon" type="button" aria-label={t('shell.locate')} title={t('shell.locate')} onClick={locate}>
          <Crosshair />
        </button>
        <button className="desk-icon" type="button" aria-label={t('shell.collapseFolders')} title={t('shell.collapseFolders')}
          onClick={() => { setRevealPath(undefined); setFolderVersion(version => version + 1); setView('directory'); setSearchQuery('') }}>
          <ChevronsDownUp />
        </button>
      </div>
      {/* Search input */}
      <div className="tree-search">
        <Search size={14} />
        <input
          type="text"
          ref={searchRef}
          value={searchQuery}
          onKeyDown={event => {
            if (event.key === 'Escape') { clear(); setSearchQuery('') }
            if (event.key === 'Enter' && searchQuery && !searchLoading && fileResults[0] && !event.nativeEvent.isComposing) {
              const path = fileResults[0].path
              onFilePreview?.(path, path.split('/').pop() || path)
            }
          }}
          onChange={handleSearchChange}
          placeholder={t(shortcuts ? 'shell.findFile' : 'searchFiles')}
          className="min-w-0 flex-1 bg-transparent text-xs text-text-primary placeholder:text-text-tertiary outline-none"
        />
        {searchQuery.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setSearchQuery('')
              clear()
            }}
            className="p-0.5 rounded text-text-tertiary hover:text-text-primary transition-colors"
            title={t('clear')}
            aria-label={t('clear')}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={handleRefresh}
          disabled={treeLoading}
          className="p-0.5 rounded text-text-tertiary hover:text-text-primary transition-colors disabled:cursor-not-allowed"
          title={t('refreshFiles')}
          aria-label={t('refreshFiles')}
        >
          <RefreshCw className={cn('w-3.5 h-3.5', treeLoading && 'animate-spin')} />
        </button>
      </div>

      {shortcuts && <div className="tree-views">
        {(['directory', 'recent', 'stars'] as const).map(id =>
          <button key={id} type="button" aria-pressed={!searchQuery && view === id} onClick={() => { clear(); setSearchQuery(''); setView(id) }}>
            {t(`shell.${id}`)}
          </button>)}
      </div>}
      {!isSearching && <div className="tree-scope">
        <button onClick={() => changeScope('')} title={activeWorkspace?.name}>{activeWorkspace?.name}</button>
        {scope && scope.split('/').map((part, index, parts) => (
          <button key={index} onClick={() => changeScope(parts.slice(0,index+1).join('/'))}>› {part}</button>
        ))}
      </div>}
      {/* Content */}
      <div className="flex-1 overflow-y-auto py-1">
        {isSearching ? (
          <>
            {searchLoading && fileResults.length === 0 && (
              <div className="flex items-center gap-2 px-3 py-3 text-xs text-text-tertiary">
                <Loader2 className="w-3 h-3 animate-spin" />
                {t('loadingFiles')}
              </div>
            )}
            {searchError && fileResults.length === 0 && (
              <div className="px-3 py-3 text-xs text-accent">{searchError}</div>
            )}
            {!searchLoading && !searchError && fileResults.length === 0 && (
              <div className="px-3 py-3 text-xs text-text-tertiary">
                {t('noFilesMatch', { filter: searchQuery ? ` \`${searchQuery}\`` : '' })}
              </div>
            )}
            {fileResults.map((entry) => {
              const basename = entry.path.split('/').pop() || entry.path
              const isSelected = selectedPath === entry.path
              return (
                <div
                  key={entry.path}
                  title={entry.path}
                  tabIndex={0}
                  data-path={entry.path}
                  onKeyDown={event => {
                    if (event.key === 'Enter' && event.target === event.currentTarget) onFileClick(entry.path, basename)
                  }}
                  className={cn(
                    'flex items-center gap-2 px-3 py-1.5 rounded-lg cursor-pointer text-xs',
                    isSelected ? 'bg-accent/10 text-text-primary' : 'hover:bg-surface-hover text-text-secondary',
                  )}
                  onClick={() => {
                    onSelectPath?.(entry.path)
                    onFilePreview?.(entry.path, basename)
                  }}
                  onDoubleClick={() => onFileClick(entry.path, basename)}
                  onContextMenu={(e) => handleContextMenu(e, entry.path, 'file')}
                >
                  {getFileIcon(basename)}
                  {shortcuts ? (
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{basename}</span>
                      {entry.path !== basename && <span className="block break-all text-[11px] text-text-tertiary">{entry.path.slice(0, -basename.length)}</span>}
                    </span>
                  ) : <span className="min-w-0 flex-1 break-all">{entry.path}</span>}
                  <Mention path={entry.path} workspaceId={activeWorkspaceId} />
                </div>
              )
            })}
          </>
        ) : null}
        <div className={isSearching ? 'hidden' : undefined}>
            {treeLoading && rootNodes.length === 0 && (
              <div className="p-3 text-xs text-text-tertiary">{t('loadingFiles')}</div>
            )}
            {treeError && (
              <div className="p-3 text-xs text-destructive">{treeError}</div>
            )}
            {!treeLoading && !treeError && rootNodes.length === 0 && (
              <div className="p-3 text-xs text-text-tertiary">{t('emptyWorkspace')}</div>
            )}
            {rootNodes.map((node) => (
              <TreeNode
                key={`${activeWorkspaceId}-${folderVersion}-${scope}-${node.name}`}
                node={node}
                path={scope}
                onScope={changeScope}
                workspaceId={activeWorkspaceId}
                selectedPath={selectedPath}
                onSelectPath={onSelectPath}
                onFilePreview={onFilePreview}
                onFileOpen={onFileClick}
                onContextMenu={handleContextMenu}
                refreshToken={treeRefreshToken}
                revealPath={revealPath}
                level={0}
              />
            ))}
        </div>
      </div>
      {shortcuts && <div className="tree-hint"><AtSign size={13} />{t('shell.pathHint')}</div>}

      {/* Context Menu */}
      {contextMenu && createPortal(
        <div
          className="fixed z-50 min-w-[180px] bg-surface-active border border-border rounded-lg shadow-lg py-1"
          role="menu" style={{ left: Math.min(contextMenu.x, window.innerWidth - 210), top: Math.min(contextMenu.y, window.innerHeight - 175) }}
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {shortcuts && contextMenu.itemType === 'file' && (
            <button className="menu-row" onClick={() => { shortcuts.toggleFavorite(contextMenu.itemPath); setContextMenu(null) }}>
              <Star size={14} />{t(shortcuts.favorites.includes(contextMenu.itemPath) ? 'shell.unstar' : 'shell.star')}
            </button>
          )}
          <button
            onClick={handleReveal}
            className="w-full px-3 py-2 text-left text-xs text-text-secondary hover:bg-surface-hover transition-colors"
          >
            {t(getRevealLabel())}
          </button>
          <button
            onClick={handleCopyPath}
            className="w-full px-3 py-2 text-left text-xs text-text-secondary hover:bg-surface-hover transition-colors"
          >
            {t('contextMenu.copyFullPath')}
          </button>
        </div>, document.body
      )}
    </div>
  )
}
