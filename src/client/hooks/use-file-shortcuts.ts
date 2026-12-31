import { useCallback, useEffect, useState } from 'react'

/** Per-workspace paths only. Never persist file contents or selections. */
function readPaths(key: string): string[] {
  try {
    const items: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(items) ? items.filter(item => typeof item === 'string') : []
  } catch { return [] }
}

function loadPaths(key: string) {
  return { key, recent: readPaths(key + '.recent'), favorites: readPaths(key + '.stars') }
}

export function useFileShortcuts(workspaceId: string, selectedPath?: string) {
  const key = 'comate.files.' + workspaceId
  const [paths, setPaths] = useState(() => loadPaths(key))
  if (paths.key !== key) setPaths(loadPaths(key))

  useEffect(() => {
    if (!selectedPath) return
    setPaths(current => current.recent[0] === selectedPath ? current : {
      ...current,
      recent: [selectedPath, ...current.recent.filter(path => path !== selectedPath)].slice(0, 24),
    })
  }, [key, selectedPath])

  useEffect(() => {
    try {
      localStorage.setItem(paths.key + '.recent', JSON.stringify(paths.recent))
      localStorage.setItem(paths.key + '.stars', JSON.stringify(paths.favorites))
    } catch { /* Storage may be disabled. */ }
  }, [paths])

  const toggleFavorite = useCallback((path: string) => {
    setPaths(current => ({
      ...current,
      favorites: current.favorites.includes(path)
        ? current.favorites.filter(item => item !== path)
        : [path, ...current.favorites],
    }))
  }, [])
  return { recent: paths.recent, favorites: paths.favorites, toggleFavorite }
}
