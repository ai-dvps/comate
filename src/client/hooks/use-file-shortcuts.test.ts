import { act, renderHook } from '@testing-library/react'
import { expect, it } from 'vitest'
import { useFileShortcuts } from './use-file-shortcuts'

it('keeps recent files and favorites local to each workspace, including across remounts', () => {
  const paths = renderHook(({ id, file }) => useFileShortcuts(id, file), {
    initialProps: { id: 'north', file: 'docs/报告.md' },
  })
  act(() => paths.result.current.toggleFavorite('docs/报告.md'))
  paths.rerender({ id: 'south', file: 'notes.md' })
  expect(paths.result.current.favorites).toEqual([])
  expect(paths.result.current.recent).toEqual(['notes.md'])
  paths.rerender({ id: 'north', file: 'second.md' })
  expect(paths.result.current.favorites).toEqual(['docs/报告.md'])
  expect(paths.result.current.recent).toEqual(['second.md', 'docs/报告.md'])
  paths.unmount()
  const reopened = renderHook(() => useFileShortcuts('north'))
  expect(reopened.result.current.favorites).toEqual(['docs/报告.md'])
  expect(reopened.result.current.recent).toEqual(['second.md', 'docs/报告.md'])
  reopened.unmount()
  for (const workspace of ['north', 'south']) {
    for (const key of ['stars', 'recent']) localStorage.removeItem(`comate.files.${workspace}.${key}`)
  }
})
