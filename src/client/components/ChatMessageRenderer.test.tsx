import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import ChatMessageRenderer, {
  type RenderableMessage,
} from './ChatMessageRenderer'
import type { MessageSearchMatch } from '../hooks/useMessageSearch'
import {
  rehypePromptReferenceChips,
  rehypePromptSearchHighlights,
} from '../lib/prompt-reference-markdown'

const openUrlMock = vi.fn()
let streamdownProps: Record<string, unknown> | undefined

vi.mock('../lib/open-url', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/open-url')>()
  return {
    ...actual,
    openUrlInBrowser: (...args: unknown[]) => openUrlMock(...args),
  }
})

vi.mock('streamdown', () => ({
  defaultRehypePlugins: {},
  Streamdown: ({ children, components, rehypePlugins }: { children: string; components?: Record<string, unknown>; rehypePlugins?: unknown[] }) => {
    streamdownProps = { children, components, rehypePlugins }
    const Anchor = components?.a as React.ComponentType<{ href?: string; children?: React.ReactNode }> | undefined
    if (Anchor && /https?:\/\//.test(children)) {
      return (
        <div>
          <Anchor href="https://example.com">https://example.com</Anchor>
        </div>
      )
    }
    return <div>{children}</div>
  },
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: '3rdParty', init: () => {} },
  I18nextProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

vi.mock('../stores/chat-store', () => ({
  useChatStore: (selector: (state: { subagents: Record<string, never[]> }) => unknown) =>
    selector({ subagents: {} }),
}))

function makeTextMessage(text: string, role: 'user' | 'assistant' | 'system' = 'assistant'): RenderableMessage {
  return {
    id: 'msg-1',
    role,
    parts: [{ type: 'text', text }],
  }
}

const baseProps = {
  resultMap: new Map(),
  sessionId: 'session-1',
}

describe('ChatMessageRenderer width', () => {
  it('keeps the standard chat width constraint by default', () => {
    const { container } = render(
      <ChatMessageRenderer {...baseProps} message={makeTextMessage('hello')} />,
    )

    expect(container.firstElementChild).toHaveClass('w-full', 'turn')
    expect(container.firstElementChild).not.toHaveClass('max-w-none')
  })
})

describe('ChatMessageRenderer token settlement', () => {
  it('renders one settlement line for an assistant message', () => {
    render(<ChatMessageRenderer {...baseProps} message={{
      ...makeTextMessage('done'),
      tokenUsage: { quality: 'estimated', totalTokens: 1200 },
    }} />)

    expect(screen.getByRole('button', { name: /tokenUsage.turn.*1k/i })).toBeInTheDocument()
  })
})

describe('ChatMessageRenderer historical images', () => {
  const imageMessage: RenderableMessage = {
    id: 'image-message',
    role: 'user',
    parts: [
      {
        type: 'image',
        mediaType: 'image/png',
        name: 'first.png',
        source: { type: 'base64', data: 'iVBORw0KGgo=' },
      },
      {
        type: 'image',
        mediaType: 'image/jpeg',
        name: 'second.jpg',
        source: { type: 'url', url: 'https://example.com/second.jpg' },
      },
    ],
  }

  it('renders ordered accessible thumbnails and previews the selected image', async () => {
    const user = userEvent.setup()
    render(<ChatMessageRenderer {...baseProps} message={imageMessage} />)

    const thumbnails = screen.getAllByRole('button', { name: /imageInput.preview/ })
    expect(thumbnails).toHaveLength(2)
    expect(thumbnails[0]).toHaveAccessibleName('imageInput.preview')
    expect(thumbnails[0].querySelector('img')).toHaveAttribute('src', 'data:image/png;base64,iVBORw0KGgo=')
    expect(thumbnails[1].querySelector('img')).toHaveAttribute('src', 'https://example.com/second.jpg')

    await user.click(thumbnails[1])
    expect(screen.getByRole('dialog', { name: 'second.jpg' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'second.jpg' })).toHaveAttribute('src', 'https://example.com/second.jpg')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await waitFor(() => expect(thumbnails[1]).toHaveFocus())
  })

  it('renders an explicit placeholder when historical bytes are unavailable', () => {
    const message: RenderableMessage = {
      id: 'missing-image',
      role: 'user',
      parts: [{
        type: 'image',
        mediaType: 'image/gif',
        name: 'old.gif',
        source: { type: 'unavailable', reason: 'Image removed during compaction.' },
      }],
    }

    render(<ChatMessageRenderer {...baseProps} message={message} />)
    expect(screen.getByRole('status', { name: 'old.gif' })).toHaveTextContent('Image removed during compaction.')
  })
})

describe('ChatMessageRenderer search highlights', () => {
  it('renders inline highlights for user text', () => {
    const message = makeTextMessage('hello world', 'user')
    const matches: MessageSearchMatch[] = [
      { messageId: 'msg-1', partIndex: 0, start: 6, end: 11 },
    ]
    render(<ChatMessageRenderer {...baseProps} message={message} searchMatches={matches} currentMatch={matches[0]} />)

    const searchPlugin = (streamdownProps?.rehypePlugins as unknown[][] | undefined)
      ?.find((plugin) => Array.isArray(plugin) && plugin[0] === rehypePromptSearchHighlights)
    expect(searchPlugin?.[0]).toBe(rehypePromptSearchHighlights)
    expect(searchPlugin?.[1]).toEqual({
      ranges: [{ start: 6, end: 11, isActive: true }],
    })
  })

  it('renders user messages through the Markdown path with prompt-reference chips', () => {
    const message = makeTextMessage('## Review\n\n/review @src/client/App.tsx', 'user')
    render(<ChatMessageRenderer {...baseProps} message={message} />)

    expect(document.body).toHaveTextContent('/review @src/client/App.tsx')
    expect(streamdownProps?.rehypePlugins).toContain(rehypePromptReferenceChips)
    expect(streamdownProps?.components).toHaveProperty('a')
  })

  it('renders inline highlights for system text', () => {
    const message: RenderableMessage = {
      id: 'msg-1',
      role: 'system',
      parts: [{ type: 'text', text: 'system warning' }],
    }
    const matches: MessageSearchMatch[] = [
      { messageId: 'msg-1', partIndex: 0, start: 7, end: 14 },
    ]
    render(<ChatMessageRenderer {...baseProps} message={message} searchMatches={matches} currentMatch={matches[0]} />)

    const active = document.querySelector('[data-search-active="true"]')
    expect(active).toHaveTextContent('warning')
  })

  it('auto-expands assistant text when current match is inside', () => {
    const message = makeTextMessage('hello world', 'assistant')
    const matches: MessageSearchMatch[] = [
      { messageId: 'msg-1', partIndex: 0, start: 6, end: 11 },
    ]
    render(<ChatMessageRenderer {...baseProps} message={message} searchMatches={matches} currentMatch={matches[0]} />)

    expect(screen.getByText('hello world')).toBeInTheDocument()
  })

  it('reveals the matching tool step and its display name inline', () => {
    const message: RenderableMessage = {
      id: 'msg-1',
      role: 'assistant',
      parts: [{
        type: 'tool_use',
        toolUseId: 'tu-1',
        toolName: 'mcp__server__fetch',
        input: { url: 'https://example.com' },
        isStreaming: false,
        sourceMessageId: 'msg-1',
        sourcePartIndex: 0,
        meta: { displayName: 'Web Fetch' },
      }],
    }
    const match = { messageId: 'msg-1', partIndex: 0, start: 0, end: 6 }
    const { rerender } = render(<ChatMessageRenderer {...baseProps} message={message} />)
    expect(screen.queryByText('Parameters')).not.toBeInTheDocument()
    rerender(<ChatMessageRenderer {...baseProps} message={message} searchMatches={[match]} currentMatch={match} />)
    expect(screen.getByText('Parameters').closest('[data-search-active]')).toBeVisible()
    expect(screen.getByRole('button', { name: /^Web Fetch/ })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('renders api_retry system messages as subtle inline text', () => {
    const message: RenderableMessage = {
      id: 'msg-1',
      role: 'system',
      subType: 'api_retry',
      parts: [{ type: 'text', text: 'Retrying API request (1/3) after 1000ms' }],
    }
    render(<ChatMessageRenderer {...baseProps} message={message} />)

    expect(screen.getByText('Retrying API request (1/3) after 1000ms')).toBeInTheDocument()
    const alert = document.querySelector('[data-icon]')
    expect(alert).not.toBeInTheDocument()
  })
})

describe('ChatMessageRenderer URL modifier-click', () => {
  beforeEach(() => {
    openUrlMock.mockClear()
  })

  it('opens a URL in a user message on Cmd+click', async () => {
    const user = userEvent.setup()
    const message = makeTextMessage('see https://example.com for details', 'user')
    render(<ChatMessageRenderer {...baseProps} message={message} />)

    await user.keyboard('{Meta>}')
    await user.click(screen.getByText('https://example.com'))
    await user.keyboard('{/Meta}')

    expect(openUrlMock).toHaveBeenCalledWith('https://example.com')
  })

  it('does not open a URL in a user message on plain click', async () => {
    const user = userEvent.setup()
    const message = makeTextMessage('see https://example.com for details', 'user')
    render(<ChatMessageRenderer {...baseProps} message={message} />)

    await user.click(screen.getByText('https://example.com'))

    expect(openUrlMock).not.toHaveBeenCalled()
  })

  it('opens a URL in an assistant message via the components.a override on Cmd+click', async () => {
    const user = userEvent.setup()
    const message = makeTextMessage('see https://example.com for details', 'assistant')
    render(<ChatMessageRenderer {...baseProps} message={message} />)

    const link = screen.getByText('https://example.com')
    expect(link.tagName).toBe('A')
    expect(link).toHaveClass('underline')

    await user.keyboard('{Meta>}')
    await user.click(link)
    await user.keyboard('{/Meta}')

    expect(openUrlMock).toHaveBeenCalledWith('https://example.com')
  })

  it('preserves search highlighting in a user message with a URL', () => {
    const message = makeTextMessage('see https://example.com for details', 'user')
    const matches: MessageSearchMatch[] = [
      { messageId: 'msg-1', partIndex: 0, start: 4, end: 23 },
    ]
    render(<ChatMessageRenderer {...baseProps} message={message} searchMatches={matches} currentMatch={matches[0]} />)

    const searchPlugin = (streamdownProps?.rehypePlugins as unknown[][] | undefined)
      ?.find((plugin) => Array.isArray(plugin) && plugin[0] === rehypePromptSearchHighlights)
    expect(searchPlugin?.[0]).toBe(rehypePromptSearchHighlights)
  })
})

describe('ChatMessageRenderer timestamps', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('renders todays timestamp for a user message', () => {
    const now = new Date(2026, 6, 9, 10, 0).getTime()
    vi.useFakeTimers({ now })
    const message = makeTextMessage('hello world', 'user')
    message.timestamp = new Date(2026, 6, 9, 14, 32).getTime()

    render(<ChatMessageRenderer {...baseProps} message={message} />)
    const timestamp = screen.getByText('14:32')
    expect(timestamp).toBeInTheDocument()
    expect(timestamp).toHaveClass('opacity-0')
  })

  it('renders older timestamp for an assistant message', () => {
    const message = makeTextMessage('hello world', 'assistant')
    message.timestamp = new Date(2026, 6, 8, 14, 32).getTime()

    render(<ChatMessageRenderer {...baseProps} message={message} />)
    const timestamp = screen.getByText('2026-07-08 14:32')
    expect(timestamp).toBeInTheDocument()
    expect(timestamp).toHaveClass('opacity-0')
  })

  it('does not render timestamp for api_retry system messages', () => {
    const message: RenderableMessage = {
      id: 'msg-1',
      role: 'system',
      subType: 'api_retry',
      parts: [{ type: 'text', text: 'Retrying API request' }],
      timestamp: new Date(2026, 6, 8, 14, 32).getTime(),
    }

    render(<ChatMessageRenderer {...baseProps} message={message} />)
    expect(screen.queryByText('2026-07-08 14:32')).not.toBeInTheDocument()
  })

  it('does not render timestamp for generic system messages', () => {
    const message: RenderableMessage = {
      id: 'msg-1',
      role: 'system',
      parts: [{ type: 'text', text: 'system warning' }],
      timestamp: new Date(2026, 6, 8, 14, 32).getTime(),
    }

    render(<ChatMessageRenderer {...baseProps} message={message} />)
    expect(screen.queryByText('2026-07-08 14:32')).not.toBeInTheDocument()
  })

  it('does not render timestamp for assistant messages with thinking part', () => {
    const message: RenderableMessage = {
      id: 'msg-1',
      role: 'assistant',
      parts: [{ type: 'thinking', text: 'thinking...', isStreaming: false }],
      timestamp: new Date(2026, 6, 8, 14, 32).getTime(),
    }

    render(<ChatMessageRenderer {...baseProps} message={message} />)
    expect(screen.queryByText('2026-07-08 14:32')).not.toBeInTheDocument()
  })

  it('does not render timestamp for assistant messages with tool_use part', () => {
    const message: RenderableMessage = {
      id: 'msg-1',
      role: 'assistant',
      parts: [
        {
          type: 'tool_use',
          toolUseId: 'tu-1',
          toolName: 'read_file',
          input: { path: '/config.json' },
          isStreaming: false,
        },
      ],
      timestamp: new Date(2026, 6, 8, 14, 32).getTime(),
    }

    render(<ChatMessageRenderer {...baseProps} message={message} />)
    expect(screen.queryByText('2026-07-08 14:32')).not.toBeInTheDocument()
  })

  it('does not render timestamp for assistant messages with subagent part', () => {
    const message: RenderableMessage = {
      id: 'msg-1',
      role: 'assistant',
      parts: [
        {
          type: 'tool_use',
          toolUseId: 'tu-1',
          toolName: 'Agent',
          input: { task: 'research' },
          isStreaming: false,
        },
      ],
      timestamp: new Date(2026, 6, 8, 14, 32).getTime(),
    }

    render(<ChatMessageRenderer {...baseProps} message={message} />)
    expect(screen.queryByText('2026-07-08 14:32')).not.toBeInTheDocument()
  })

  it('renders timestamp for Interrupt system messages', () => {
    const message: RenderableMessage = {
      id: 'msg-1',
      role: 'system',
      subType: 'Interrupt',
      parts: [{ type: 'text', text: 'Interrupted' }],
      timestamp: new Date(2026, 6, 8, 14, 32).getTime(),
    }

    render(<ChatMessageRenderer {...baseProps} message={message} />)
    const timestamp = screen.getByText('2026-07-08 14:32')
    expect(timestamp).toBeInTheDocument()
    expect(timestamp).toHaveClass('opacity-0')
  })
})

describe('ChatMessageRenderer JSON text parts', () => {
  it('renders an assistant JSON text part as StructuredReport (AE1)', () => {
    const message = makeTextMessage('{"a":1}', 'assistant')
    render(<ChatMessageRenderer {...baseProps} message={message} />)

    expect(screen.getByText('structuredReport.label')).toBeInTheDocument()
    expect(document.querySelector('[data-language="json"]')).toBeInTheDocument()
  })

  it('leaves assistant prose on the markdown path (R9)', () => {
    const message = makeTextMessage('hello world', 'assistant')
    render(<ChatMessageRenderer {...baseProps} message={message} />)

    expect(screen.getByText('hello world')).toBeInTheDocument()
    expect(screen.queryByText('structuredReport.label')).not.toBeInTheDocument()
    expect(document.querySelector('[data-language="json"]')).not.toBeInTheDocument()
  })

  it('flips from markdown to StructuredReport once a streaming part becomes valid JSON (AE4)', () => {
    const partial = makeTextMessage('{"status":"com', 'assistant')
    const { rerender } = render(<ChatMessageRenderer {...baseProps} message={partial} />)

    expect(screen.queryByText('structuredReport.label')).not.toBeInTheDocument()

    const complete = makeTextMessage('{"status":"complete"}', 'assistant')
    rerender(<ChatMessageRenderer {...baseProps} message={complete} />)

    expect(screen.getByText('structuredReport.label')).toBeInTheDocument()
  })

  it('renders only the JSON text part as StructuredReport in a mixed message', () => {
    const message: RenderableMessage = {
      id: 'msg-mix',
      role: 'assistant',
      parts: [
        { type: 'text', text: 'intro' },
        { type: 'text', text: '{"a":1}' },
        {
          type: 'tool_use',
          toolUseId: 'tu-read',
          toolName: 'read_file',
          input: { path: '/config.json' },
          isStreaming: false,
        },
      ],
    }
    render(<ChatMessageRenderer {...baseProps} message={message} />)

    expect(screen.getByText('intro')).toBeInTheDocument()
    expect(screen.getByText('read_file')).toBeInTheDocument()
    expect(screen.getAllByText('structuredReport.label')).toHaveLength(1)
  })

  it('keeps a user JSON message as a plain paragraph (AE8)', () => {
    const message = makeTextMessage('{"a":1}', 'user')
    render(<ChatMessageRenderer {...baseProps} message={message} />)

    expect(screen.getByText('{"a":1}')).toBeInTheDocument()
    expect(screen.queryByText('structuredReport.label')).not.toBeInTheDocument()
  })

  it('renders StructuredReport for an assistant JSON reply on the shared render path (AE6)', () => {
    const message = makeTextMessage('{"ok":true}', 'assistant')
    render(<ChatMessageRenderer {...baseProps} message={message} />)

    expect(screen.getByText('structuredReport.label')).toBeInTheDocument()
  })

  it('passes search props to StructuredReport for a matched JSON part', () => {
    const message = makeTextMessage('{"a":1}', 'assistant')
    const matches: MessageSearchMatch[] = [
      { messageId: 'msg-1', partIndex: 0, start: 0, end: 1 },
    ]
    render(
      <ChatMessageRenderer
        {...baseProps}
        message={message}
        searchMatches={matches}
        currentMatch={matches[0]}
      />,
    )

    const container = document.querySelector('[data-language="json"]')
    expect(container).toHaveClass('ring-1')
    expect(screen.getByTestId('structured-report-body')).toBeVisible()
  })
})

describe('ChatMessageRenderer tool expansion', () => {
  const toolMessage = (
    parts: RenderableMessage['parts'],
    id = 'msg-tool',
  ): RenderableMessage => ({ id, role: 'assistant', parts })

  it('follows streaming input inside an expanded step until the user scrolls away', async () => {
    const user = userEvent.setup()
    const message = toolMessage(
      [
        {
          type: 'tool_use',
          toolUseId: 'tu-stream',
          toolName: 'Bash',
          input: {},
          isStreaming: true,
          inputJsonStream: '{"command":"npm ',
        },
      ],
      'msg-stream',
    )

    const { rerender } = render(<ChatMessageRenderer {...baseProps} message={message} />)

    expect(
      screen.queryByText((content) => content.includes('command":"npm')),
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /^timeline.command/ }))
    const preview = screen.getByText((content) => content.includes('command":"npm'))
    expect(preview).toBeInTheDocument()
    // The preview itself carries no nested expand toggle.
    expect(screen.queryByRole('button', { name: /show more/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /show less/i })).not.toBeInTheDocument()

    // Pin-to-bottom follow retargets the outer 40vh scroll container.
    const scrollContainer = preview.closest('[data-tool-content]') as HTMLElement
    expect(scrollContainer).not.toBeNull()
    let mockScrollTop = 0
    let followWrite = -1
    Object.defineProperty(scrollContainer, 'scrollHeight', {
      configurable: true,
      value: 500,
    })
    Object.defineProperty(scrollContainer, 'scrollTop', {
      configurable: true,
      get: () => mockScrollTop,
      set: (value: number) => {
        followWrite = value
      },
    })

    const streamed = (json: string): RenderableMessage =>
      toolMessage(
        [
          {
            type: 'tool_use',
            toolUseId: 'tu-stream',
            toolName: 'Bash',
            input: {},
            isStreaming: true,
            inputJsonStream: json,
          },
        ],
        'msg-stream',
      )

    rerender(<ChatMessageRenderer {...baseProps} message={streamed('{"command":"npm test"')} />)
    expect(followWrite).toBe(500)

    // User scrolls away from the bottom: forced follow pauses.
    followWrite = -1
    fireEvent.scroll(scrollContainer)
    rerender(<ChatMessageRenderer {...baseProps} message={streamed('{"command":"npm test -- --watch"')} />)
    expect(followWrite).toBe(-1)

    // Back near the bottom: follow resumes.
    mockScrollTop = 480
    fireEvent.scroll(scrollContainer)
    rerender(<ChatMessageRenderer {...baseProps} message={streamed('{"command":"npm test -- --watch --ci"')} />)
    expect(followWrite).toBe(500)
  })
})
