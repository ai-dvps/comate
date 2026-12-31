import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useFiles, useFilesStore } from '../stores/files-store'

describe('file explorer and prompt file search', () => {
  afterEach(() => {
    useFilesStore.getState().clearFilesForWorkspace('sample')
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('keeps simultaneous results independent and clears only the unmounted explorer', async () => {
    vi.useFakeTimers()
    const fetchResults = vi.fn(async (url: string) => {
      const query = new URL(url, 'http://localhost').searchParams.get('q')
      return Response.json({ results: [{ type: 'file', path: 'src/' + query + '.ts' }] })
    })
    vi.stubGlobal('fetch', fetchResults)
    const explorer = renderHook(() => useFiles('sample', 'tree'))
    const picker = renderHook(() => useFiles('sample'))
    act(() => {
      explorer.result.current.search('report')
      picker.result.current.search('index')
    })
    await act(async () => { await vi.advanceTimersByTimeAsync(150) })
    expect(fetchResults).toHaveBeenCalledTimes(2)
    for (const [url] of fetchResults.mock.calls) {
      expect(url).toMatch(/^\/api\/workspaces\/sample\/files\/search\?/)
    }
    expect(explorer.result.current.results[0].path).toBe('src/report.ts')
    expect(picker.result.current.results[0].path).toBe('src/index.ts')
    act(() => explorer.result.current.search('next'))
    expect(explorer.result.current.loading).toBe(true)
    expect(explorer.result.current.results).toHaveLength(0)
    explorer.unmount()
    await act(async () => { await vi.advanceTimersByTimeAsync(150) })
    expect(fetchResults).toHaveBeenCalledTimes(2)
    expect(picker.result.current.results[0].path).toBe('src/index.ts')
    picker.unmount()
  })
})
