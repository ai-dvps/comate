import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { I18nextProvider } from 'react-i18next'
import i18n from '../../i18n'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { useTodoStore } from '../../stores/todo-store'
import CreateTodo from './CreateTodo'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useWorkspaceStore.setState({ workspaces: [] })
  useTodoStore.setState({ todos: [] })
})

it('ignores Escape during IME composition and dismisses on backdrop click or Escape', async () => {
  const onCreated = vi.fn()
  render(<I18nextProvider i18n={i18n}><CreateTodo onCreated={onCreated} /></I18nextProvider>)
  const trigger = screen.getByRole('button', { name: 'New to-do' })
  fireEvent.click(trigger)
  const title = await screen.findByLabelText('Title')
  fireEvent.click(title)
  fireEvent.keyDown(title, { key: 'Escape', isComposing: true })
  const dialog = screen.getByRole('dialog')
  expect(dialog).toContainElement(title)

  const backdrop = dialog.querySelector<HTMLElement>('[aria-hidden="true"]')!
  fireEvent.click(backdrop)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

  fireEvent.click(trigger)
  fireEvent.keyDown(await screen.findByLabelText('Title'), { key: 'Escape' })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

  fireEvent.click(trigger)
  fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(onCreated).not.toHaveBeenCalled()
})

it('requires a workspace and a schedule, then posts the title and content together once', async () => {
  useWorkspaceStore.setState({ workspaces: [{
    id: 'ws', name: 'Reports', description: '', folderPath: '/reports', settings: {},
    skills: [], mcpServers: [], hooks: [], createdAt: '', updatedAt: '',
  }] })
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    const input = JSON.parse(init.body as string)
    return Response.json({ todo: { id: 'saved', ...input } })
  })
  vi.stubGlobal('fetch', fetch)
  const onCreated = vi.fn()
  render(<I18nextProvider i18n={i18n}><CreateTodo onCreated={onCreated} /></I18nextProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'New to-do' }))
  fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Read report' } })
  fireEvent.change(screen.getByLabelText('Content'), { target: { value: 'Check totals' } })
  fireEvent.click(screen.getByRole('button', { name: 'Scheduled once' }))
  const submit = screen.getByRole('button', { name: 'Add' })
  expect(submit).toBeDisabled()
  const local = '2030-04-02T09:00'
  fireEvent.change(screen.getByLabelText('Run at'), { target: { value: local } })
  expect(submit).toBeDisabled()
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'ws' } })
  expect(submit).toBeEnabled()
  fireEvent.click(submit)
  await waitFor(() => expect(onCreated).toHaveBeenCalledOnce())
  expect(fetch).toHaveBeenCalledOnce()
  expect(fetch.mock.calls[0][0]).toBe('/api/todos')
  expect(JSON.parse(fetch.mock.calls[0][1].body as string)).toMatchObject({
    text: 'Read report', content: 'Check totals', workspaceId: 'ws', executionType: 'once',
    scheduleTime: new Date(local).toISOString(), cronExpr: null,
  })
})
