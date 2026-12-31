import { fireEvent, render, screen } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import type { MessageSearchMatch } from '../hooks/useMessageSearch'
import type { ChatMessage, MessagePart } from '../types/message'
import MessageList from './MessageList'

vi.mock('streamdown', () => ({
  defaultRehypePlugins: {},
  Streamdown: ({ children }: { children: string }) => <div>{children}</div>,
}))
vi.mock('../hooks/use-app-settings', () => ({
  useAppSettings: () => ({ chatFontSize: 14, displayMode: 'result' }),
}))
const state = {
  messages: { session: [] as ChatMessage[] },
  isStreaming: { session: true },
  approvalQueue: { session: [] as { toolUseId: string }[] },
  isCompacting: {},
  autoApprovedTools: {},
}
vi.mock('../stores/chat-store', () => ({
  useChatStore: (selector: (s: typeof state) => unknown) => selector(state),
}))

function append(id: string, ...parts: MessagePart[]) {
  const message: ChatMessage = {
    id, parts, timestamp: Date.now() + state.messages.session.length * 1000,
    role: parts[0].type === 'tool_result' ? 'user' : 'assistant',
  }
  state.messages.session = [...state.messages.session, message]
}

function call(toolUseId: string, toolName: string, input: unknown): MessagePart {
  return { type: 'tool_use', toolUseId, toolName, input, state: 'complete' }
}

function result(toolUseId: string, toolUseResult?: unknown): MessagePart {
  return { type: 'tool_result', toolUseId, output: 'ok', isError: false, toolUseResult }
}

const header = () => screen.getByTestId('process-region-ghost')
function chat(visible = true, currentMatch?: MessageSearchMatch) {
  return (
    <I18nextProvider i18n={i18n}>
      <MessageList
        sessionId="session" workspaceId="workspace" isVisible={visible}
        currentMatch={currentMatch}
      />
    </I18nextProvider>
  )
}

describe('inline process timeline', () => {
  beforeEach(() => {
    state.messages.session = []
    state.isStreaming.session = true
    state.approvalQueue.session = []
  })

  it('keeps the live tail open between tool results, merges adjacent reads, and collapses when text starts', () => {
    append('a', call('1', 'Read', { file_path: 'src/one.ts' }))
    const { rerender } = render(chat())
    expect(header()).toHaveTextContent('Reading one.ts')
    expect(header()).toHaveAttribute('aria-expanded', 'true')
    append('r', result('1'))
    rerender(chat())
    expect(header()).toHaveAttribute('aria-expanded', 'true')
    append('b', call('2', 'Read', { file_path: 'src/two.ts' }))
    rerender(chat())
    expect(screen.getByRole('button', { name: /^Read 2 files/ })).toBeInTheDocument()
    append('s', result('2'))
    append('c', { type: 'text', text: 'Final response' })
    rerender(chat())
    expect(header()).toHaveTextContent('Read 2 files')
    expect(header()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('Final response')).toBeInTheDocument()
    expect(screen.queryByText('Parameters')).not.toBeInTheDocument()
  })

  it('settles even without a final text block and uses the actual tool completion time', () => {
    append('a', call('1', 'Bash', { command: 'pwd' }))
    append('r', result('1'))
    const { rerender } = render(chat())
    state.isStreaming.session = false
    rerender(chat())
    expect(header()).toHaveAttribute('aria-expanded', 'false')
    expect(header()).toHaveTextContent('Ran 1 command')
    expect(screen.getByTestId('duration-visible')).toHaveTextContent('1s')
  })

  it('respects manual collapse during execution and manual reopen through a merged message and visibility changes', () => {
    append('a', call('1', 'Grep', { pattern: 'hello' }))
    const { rerender } = render(chat())
    fireEvent.click(header())
    append('r', result('1'))
    append('b', call('2', 'Glob', { pattern: '*ts' }))
    rerender(chat())
    expect(header()).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(header())
    expect(screen.getByRole('button', { name: /2 searches/ })).toBeInTheDocument()
    append('s', result('2'))
    append('c', { type: 'text', text: 'Final response' })
    state.isStreaming.session = false
    rerender(chat(false))
    rerender(chat())
    expect(header()).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'All steps' }))
    expect(screen.queryByRole('button', { name: /2 searches/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Collapse all steps' })).toBeVisible()
    fireEvent.click(header())
    expect(header()).toHaveAttribute('aria-expanded', 'false')
  })

  it('keeps an inspected step open as more calls join it and after completion', () => {
    append('a', call('1', 'Read', { file_path: 'a.ts' }))
    const { rerender } = render(chat())
    fireEvent.click(screen.getByRole('button', { name: /^Read a.ts/ }))
    append('r', result('1'))
    append('b', call('2', 'Read', { file_path: 'b.ts' }))
    append('s', result('2'))
    state.isStreaming.session = false
    rerender(chat())
    expect(header()).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: /^Read 2 files/ })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getAllByText('Parameters')).toHaveLength(2)
    expect(screen.getAllByText('Result')).toHaveLength(2)
    fireEvent.click(header())
    fireEvent.click(header())
    expect(screen.getByRole('button', { name: /^Read 2 files/ })).toHaveAttribute('aria-expanded', 'true')
  })

  it('preserves thinking details, limits preview, matches approvals and never marks previous blocks active', () => {
    append('a', { type: 'thinking', text: 'First line\nMore details', state: 'complete' },
      { type: 'text', text: 'Checkpoint' }, call('1', 'Bash', { command: 'pwd' }))
    state.approvalQueue.session = [{ toolUseId: '1' }]
    const { rerender } = render(chat())
    const [first, second] = screen.getAllByTestId('process-region-ghost')
    expect(first).toHaveAttribute('aria-expanded', 'false')
    expect(second).toHaveTextContent('Waiting for approval')
    fireEvent.click(first)
    expect(screen.queryByText(/More details/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /First line/ }))
    state.approvalQueue.session = []
    rerender(chat())
    expect(second).toHaveTextContent('Running pwd')
    expect(screen.getByText(/More details/)).toBeInTheDocument()
  })

  it('uses real patch counts, counts unique files and keeps edits separate', () => {
    append('a', call('1', 'Edit', { file_path: 'a.ts' }))
    append('r', result('1', { structuredPatch: [{ lines: [' same', '-old', '+new', '+more'] }] }))
    append('b', call('2', 'Edit', { changes: [{ path: 'a.ts', diff: '--- a\n+++ b\n+next' }] }))
    append('s', result('2'))
    state.isStreaming.session = false
    render(chat())
    expect(header()).toHaveTextContent('Edited 1 file')
    fireEvent.click(header())
    expect(screen.getAllByRole('button', { name: /^Edit a.ts/ })).toHaveLength(2)
    for (const change of ['+2', '−1', '+1']) expect(screen.getByText(change)).toBeInTheDocument()
  })

  it('shows the intent in the header, the command in the step and verified test counts on completion', () => {
    append('a', call('1', 'Bash', { command: 'npm run test:client', description: 'Check client' }))
    const { rerender } = render(chat())
    expect(header()).toHaveTextContent('Check client')
    expect(screen.getByText('npm run test:client')).toBeInTheDocument()
    append('r', { type: 'tool_result', toolUseId: '1', isError: false, output: 'Tests  8 passed (8)' })
    state.isStreaming.session = false
    rerender(chat())
    expect(header()).toHaveTextContent('8 tests passed')
  })

  it('temporarily reveals a search hit in a result without pinning the timeline', () => {
    append('a', call('1', 'Read', { file_path: 'a.ts' }))
    append('r', result('1'))
    append('b', { type: 'text', text: 'Done' })
    state.isStreaming.session = false
    const { rerender } = render(chat())
    rerender(chat(true, { messageId: 'r', partIndex: 0, start: 0, end: 2 }))
    expect(header()).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Result').closest('[data-search-active]')).toBeTruthy()
    rerender(chat())
    expect(header()).toHaveAttribute('aria-expanded', 'false')
  })
})
