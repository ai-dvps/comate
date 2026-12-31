import { act, fireEvent, render, screen } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { handleSseEvent, useChatStore } from '../stores/chat-store'
import MessageList from './MessageList'

vi.mock('streamdown', () => ({
  defaultRehypePlugins: {},
  Streamdown: ({ children }: { children: string }) => <div>{children}</div>,
}))
vi.mock('../hooks/use-app-settings', () => ({
  useAppSettings: () => ({ chatFontSize: 14 }),
}))

const sessionId = 'agents'
const header = () => screen.getByTestId('process-region-ghost')
const group = () => screen.getByRole('button', { name: /^Subagent tasks/ })
const completed = () => screen.getByRole('button', { name: /^\d subagents completed/ })
function emit(event: string, data: object) {
  act(() => handleSseEvent(useChatStore.setState, 'workspace', sessionId, event, data))
}

function launch(id: string, description: string) {
  emit('assistant_start', { messageId: id })
  emit('tool_use_start', { messageId: id, partIndex: 0, toolUseId: id, toolName: 'Agent' })
  emit('subagent_start', { parentToolUseId: id })
  emit('tool_use_done', { toolUseId: id, input: { description, subagent_type: 'Explore', prompt: 'Long instructions' } })
}

function finish(id: string) {
  emit('subagent_done', { parentToolUseId: id, state: 'completed' })
}

function read(parentToolUseId: string, name: string) {
  emit('subagent_delta', {
    parentToolUseId,
    delta: { kind: 'tool_use', toolUseId: name, toolName: 'Read', input: { file_path: '/src/' + name } },
  })
}

function respond(parentToolUseId: string, name: string) {
  emit('subagent_delta', {
    parentToolUseId, delta: { kind: 'tool_result', toolUseId: name, output: 'Contents of ' + name },
  })
}

const task = (name: string) => screen.getByRole('button', { name: new RegExp('^' + name) })

function reply() {
  emit('assistant_start', { messageId: 'reply' })
  emit('text_delta', { messageId: 'reply', partIndex: 0, text: 'Final answer' })
}

function renderChat() {
  render(
    <I18nextProvider i18n={i18n}>
      <MessageList workspaceId="workspace" sessionId={sessionId} />
    </I18nextProvider>,
  )
}

describe('inline subagents', () => {
  beforeEach(() => {
    let now = Date.now()
    vi.spyOn(Date, 'now').mockImplementation(() => ++now)
    useChatStore.setState({ messages: {}, subagents: {}, isStreaming: { [sessionId]: true } })
  })
  afterEach(() => { vi.restoreAllMocks() })

  it('previews live steps in place and folds automatically when the last parallel task finishes', () => {
    launch('a', 'Inspect rendering')
    renderChat()
    emit('subagent_delta', {
      parentToolUseId: 'a',
      delta: { kind: 'tool_use', toolUseId: 'read', toolName: 'Read', input: { file_path: '/src/List.tsx' } },
    })
    expect(screen.getByRole('button', { name: 'Read List.tsx' })).toBeVisible()
    expect(screen.queryByText(/Long instructions/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Inspect rendering/ }))
    expect(screen.getByText('Explore · Reading List.tsx')).toBeVisible()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    launch('b', 'Check tests')
    expect(group()).toHaveAttribute('aria-expanded', 'true')
    finish('b')
    expect(group()).toHaveTextContent('1/2 done')
    expect(screen.getByRole('button', { name: /^Check tests/ })).toHaveAttribute('aria-expanded', 'false')
    finish('a')
    expect(completed()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Check tests')).not.toBeInTheDocument()
    reply()
    expect(header()).toHaveAttribute('aria-expanded', 'false')
    expect(header()).toHaveTextContent('2 subagents completed')
  })

  it('remembers overrides while the group grows, completes and its parent closes and reopens', () => {
    launch('a', 'First')
    launch('b', 'Second')
    renderChat()
    fireEvent.click(group())
    launch('c', 'Third')
    expect(group()).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(group())
    finish('c')
    finish('a')
    finish('b')
    reply()
    expect(header()).toHaveAttribute('aria-expanded', 'true')
    expect(completed()).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(header())
    fireEvent.click(header())
    expect(screen.getByText('Third')).toBeInTheDocument()
  })

  it('counts calls once with out-of-order results, reveals all steps and preserves a pinned tool across completion', () => {
    launch('a', 'Inspect')
    read('a', 'one.ts')
    read('a', 'two.ts')
    read('a', 'three.ts')
    respond('a', 'three.ts')
    respond('a', 'one.ts')
    renderChat()
    expect(task('Inspect')).toHaveAttribute('aria-expanded', 'true')
    expect(screen.queryByText('Read one.ts')).toBeNull()
    expect(task('Read two.ts')).toBeVisible()
    expect(task('Read three.ts')).toBeVisible()
    fireEvent.click(task('Show all 3 steps'))
    expect(task('Read one.ts')).toBeVisible()
    fireEvent.click(task('Show last 2 steps'))
    expect(screen.queryByText('Read one.ts')).toBeNull()
    fireEvent.click(task('Read two.ts'))
    expect(screen.getByText('Parameters')).toBeVisible()
    respond('a', 'two.ts')
    expect(screen.getByText('Result')).toBeVisible()
    expect(screen.getByTestId('subagent-message-list')).toHaveTextContent('Contents of two.ts')
    read('a', 'four.ts')
    expect(task('Read two.ts')).toHaveAttribute('aria-expanded', 'true')
    expect(task('Read four.ts')).toBeVisible()
    launch('b', 'Second')
    finish('a')
    finish('b')
    reply()
    expect(header()).toHaveAttribute('aria-expanded', 'true')
    expect(completed()).toHaveAttribute('aria-expanded', 'true')
    expect(task('Inspect')).toHaveAttribute('aria-expanded', 'true')
    expect(task('Read two.ts')).toHaveAttribute('aria-expanded', 'true')
    expect(task('Second')).toHaveAttribute('aria-expanded', 'false')
  })

  it('folds untouched task details on completion even when another agent is still running', () => {
    launch('a', 'First')
    launch('b', 'Second')
    read('a', 'one.ts')
    read('b', 'two.ts')
    renderChat()
    expect(task('First')).toHaveAttribute('aria-expanded', 'true')
    finish('a')
    expect(task('First')).toHaveAttribute('aria-expanded', 'false')
    expect(task('Second')).toHaveAttribute('aria-expanded', 'true')
    expect(group()).toHaveAttribute('aria-expanded', 'true')
    finish('b')
    expect(completed()).toHaveAttribute('aria-expanded', 'false')
  })

  it('keeps multiple explicitly opened agents and their steps through group collapse, final text and child-only updates', () => {
    launch('a', 'First')
    launch('b', 'Second')
    renderChat()
    fireEvent.click(task('First'))
    fireEvent.click(task('Second'))
    read('a', 'one.ts')
    read('b', 'two.ts')
    fireEvent.click(task('Read one.ts'))
    fireEvent.click(group())
    fireEvent.click(group())
    expect(task('Read one.ts')).toHaveAttribute('aria-expanded', 'true')
    reply()
    finish('a')
    finish('b')
    expect(header()).toHaveAttribute('aria-expanded', 'true')
    expect(task('First')).toHaveAttribute('aria-expanded', 'true')
    expect(task('Second')).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getAllByTestId('subagent-message-list')).toHaveLength(2)
  })

  it('keeps the answer separate from the last two steps, suppresses duplicate output and reveals the prompt on request', () => {
    launch('a', 'First')
    emit('subagent_delta', { parentToolUseId: 'a', delta: { kind: 'thinking', text: 'Consider files' } })
    read('a', 'one.ts')
    respond('a', 'one.ts')
    emit('subagent_delta', { parentToolUseId: 'a', delta: { kind: 'text', text: 'Child answer' } })
    emit('tool_result', { toolUseId: 'a', output: 'Child answer' })
    finish('a')
    renderChat()
    expect(task('First')).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(task('First'))
    expect(screen.getAllByText('Child answer')).toHaveLength(1)
    expect(task('Thinking summary')).toBeVisible()
    expect(task('Read one.ts')).toBeVisible()
    expect(screen.queryByText('Long instructions')).toBeNull()
    fireEvent.click(task('Prompt'))
    expect(screen.getByText('Long instructions')).toBeVisible()
  })

  it('keeps sequential agents separate even when their calls are adjacent', () => {
    launch('a', 'First')
    finish('a')
    launch('b', 'Second')
    renderChat()
    expect(screen.queryByText('Subagent tasks')).not.toBeInTheDocument()
    expect(screen.getByText('First')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Second/ })).toBeInTheDocument()
  })

  it('reconstructs overlap from call and result timestamps with other tools in between', () => {
    const call = (toolUseId: string, toolName = 'Agent') => {
      emit('assistant_start', { messageId: toolUseId })
      emit('tool_use_start', { messageId: toolUseId, partIndex: 0, toolUseId, toolName })
      emit('tool_use_done', { toolUseId, input: { description: toolUseId } })
    }
    call('First')
    call('Lookup', 'Read')
    call('Second')
    for (const id of ['Second', 'Lookup', 'First']) emit('tool_result', { toolUseId: id, output: 'Done' })
    call('Third')
    emit('tool_result', { toolUseId: 'Third', output: 'Done' })
    reply()
    renderChat()
    expect(header()).toHaveTextContent('3 subagents completed')
    fireEvent.click(header())
    expect(completed()).toHaveTextContent('2 subagents completed')
    expect(screen.getByText('Third')).toBeVisible()
    expect(screen.queryByText('First')).not.toBeInTheDocument()
    fireEvent.click(completed())
    expect(screen.getByText('First')).toBeVisible()
    expect(screen.getByText('Second')).toBeVisible()
  })

  it('does not treat a historical launch receipt without a child transcript as a running or completed agent', () => {
    emit('assistant_start', { messageId: 'a' })
    emit('tool_use_start', { messageId: 'a', partIndex: 0, toolUseId: 'a', toolName: 'Agent' })
    emit('tool_use_done', { toolUseId: 'a', input: { prompt: 'Long instructions' } })
    emit('tool_result', { toolUseId: 'a', output: 'Launched', toolUseResult: { status: 'async_launched' } })
    reply()
    renderChat()
    expect(header()).not.toHaveTextContent(/running|completed|Long instructions/i)
    fireEvent.click(header())
    expect(screen.getByText('Dispatched')).toHaveAttribute('aria-live', 'polite')
    expect(screen.getByText('Dispatched')).toBeVisible()
    expect(screen.queryByText('Launched')).not.toBeInTheDocument()
  })

  it('keeps a collapsed parent live across background dispatch and updates it on child-only events', () => {
    launch('a', 'First')
    launch('b', 'Second')
    for (const id of ['a', 'b']) {
      emit('tool_result', { toolUseId: id, output: 'Launched', toolUseResult: { status: 'async_launched' } })
    }
    reply()
    renderChat()
    expect(header()).toHaveAttribute('aria-expanded', 'false')
    expect(header()).toHaveTextContent('2 subagents running')
    finish('a')
    expect(header()).toHaveTextContent('1 subagent running')
    fireEvent.click(header())
    expect(group()).toHaveTextContent('1/2 done')
    expect(screen.getByText(/Explore · Running in background/)).toBeInTheDocument()
    finish('b')
    expect(header()).toHaveTextContent('2 subagents completed')
    expect(header()).toHaveAttribute('aria-expanded', 'true')
    expect(completed()).toHaveAttribute('aria-expanded', 'false')
  })

  it('preserves failed child access after the group and timeline fold', () => {
    launch('a', 'First')
    launch('b', 'Second')
    finish('b')
    read('a', 'broken.ts')
    emit('subagent_delta', {
      parentToolUseId: 'a',
      delta: { kind: 'tool_result', toolUseId: 'broken.ts', output: 'File is missing', isError: true },
    })
    read('a', 'later.ts')
    read('a', 'last.ts')
    emit('subagent_done', { parentToolUseId: 'a', state: 'error' })
    reply()
    renderChat()
    expect(header()).toHaveAttribute('aria-expanded', 'false')
    expect(header()).toHaveTextContent('1 subagent failed')
    fireEvent.click(screen.getByRole('button', { name: /First Show error output/ }))
    expect(group()).toHaveAttribute('aria-expanded', 'true')
    expect(task('First Error')).toHaveAttribute('aria-expanded', 'true')
    expect(task('Read broken.ts')).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByTestId('subagent-message-list')).toHaveTextContent('File is missing')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('keeps nested task details inline and limits long output until explicitly expanded', () => {
    launch('a', 'Parent')
    emit('subagent_delta', {
      parentToolUseId: 'a',
      delta: { kind: 'tool_use', toolName: 'Agent', toolUseId: 'b', input: { description: 'Check routes' } },
    })
    emit('subagent_start', { parentToolUseId: 'b' })
    read('b', 'routes.ts')
    respond('b', 'routes.ts')
    emit('subagent_delta', { parentToolUseId: 'b', delta: { kind: 'text', text: 'Info '.repeat(60) + 'Last entry' } })
    finish('b')
    renderChat()
    fireEvent.click(task('Agent Check routes'))
    expect(task('Read routes.ts')).toBeVisible()
    expect(screen.queryByText(/Last entry/)).toBeNull()
    fireEvent.click(task('Show full output'))
    finish('a')
    reply()
    expect(screen.getByText(/Last entry/)).toBeVisible()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
