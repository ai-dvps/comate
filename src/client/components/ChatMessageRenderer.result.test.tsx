import { describe, it, expect, vi } from 'vitest'
import React from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'

import ChatMessageRenderer from './ChatMessageRenderer'
import type { RenderableMessage, RenderablePart } from './chat-message-adapter'
import i18n from '../i18n'

vi.mock('streamdown', () => ({
  defaultRehypePlugins: {},
  Streamdown: ({ children }: { children: string }) => <div>{children}</div>,
}))

function renderWithI18n(ui: React.ReactElement) {
  return render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>)
}

const think = (t = 'hmm'): RenderablePart => ({ type: 'thinking', text: t, isStreaming: false })
const tool = (name: string, id = name): RenderablePart => ({
  type: 'tool_use',
  toolUseId: id,
  toolName: name,
  input: {},
  isStreaming: false,
})
const toolInput = (name: string, input: unknown, id = name): RenderablePart => ({
  type: 'tool_use',
  toolUseId: id,
  toolName: name,
  input,
  isStreaming: false,
})
const text = (t: string): RenderablePart => ({ type: 'text', text: t })

function assistantMessage(parts: RenderablePart[], id = 'm1'): RenderableMessage {
  return { id, role: 'assistant', timestamp: 1, parts }
}

const GHOST_NAME = /Process region/

describe('ChatMessageRenderer inline timeline', () => {
  it('renders process regions as ghosts and keeps text visible (R5/R6/R8)', () => {
    const msg = assistantMessage([
      think(),
      tool('Bash'),
      text('mid text'),
      think(),
      tool('Edit'),
      text('final answer'),
    ])
    renderWithI18n(
      <ChatMessageRenderer
        message={msg}
        resultMap={new Map()}
        sessionId="s1"
      />,
    )
    const ghosts = screen.getAllByRole('button', { name: GHOST_NAME })
    expect(ghosts).toHaveLength(2)
    expect(ghosts[0].getAttribute('aria-label')).toMatch(/2 steps/)
    expect(ghosts[0].getAttribute('aria-label')).toMatch(/Bash/)
    expect(screen.getByText('mid text')).toBeInTheDocument()
    expect(screen.getByText('final answer')).toBeInTheDocument()
  })

  it('shows the latest tool key parameter in the process summary (R1)', () => {
    const msg = assistantMessage([
      think(),
      toolInput('Bash', { command: 'npm test' }),
      text('done'),
    ])
    renderWithI18n(
      <ChatMessageRenderer
        message={msg}
        resultMap={new Map()}
        sessionId="s1"
      />,
    )
    const ghosts = screen.getAllByRole('button', { name: GHOST_NAME })
    expect(ghosts).toHaveLength(1)
    expect(ghosts[0].getAttribute('aria-label')).toMatch(/Bash ▸ npm test/)
    expect(screen.getByTestId('process-region-ghost').textContent).toContain('npm test')
  })

  it('renders process region duration (U4)', () => {
    const msg = assistantMessage([
      { ...think(), timestamp: 1000 },
      { ...tool('Bash'), timestamp: 2000 },
      text('final answer'),
    ])
    renderWithI18n(
      <ChatMessageRenderer
        message={msg}
        resultMap={new Map()}
        sessionId="s1"
      />,
    )
    const ghost = screen.getByTestId('process-region-ghost')
    expect(ghost.textContent).toMatch(/2 steps/)
    expect(ghost.textContent).toMatch(/1s/)
    expect(ghost.textContent).toMatch(/Bash/)
  })

  it('expands and collapses All steps inside the current conversation', () => {
    const msg = assistantMessage([think(), tool('Bash'), text('done')])
    renderWithI18n(
      <ChatMessageRenderer
        message={msg}
        resultMap={new Map()}
        sessionId="s1"
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: GHOST_NAME }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: GHOST_NAME })).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'All steps' }))
    expect(screen.getByRole('button', { name: 'Collapse all steps' })).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all steps' }))
    expect(screen.getByRole('button', { name: 'All steps' })).toHaveAttribute('aria-expanded', 'false')
  })

  it('flags a ghost when a tool in its region errored (R8 error indicator)', () => {
    const msg = assistantMessage([tool('Bash'), text('done')])
    const resultMap = new Map([
      ['Bash', { type: 'tool_result' as const, toolUseId: 'Bash', output: 'boom', isError: true }],
    ])
    renderWithI18n(
      <ChatMessageRenderer
        message={msg}
        resultMap={resultMap}
        sessionId="s1"
      />,
    )
    expect(screen.getByTestId('process-region-ghost')).toHaveAttribute('data-error', 'true')
    expect(screen.getByRole('button', { name: GHOST_NAME })).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(screen.getByRole('button', { name: /Show error output/ }))
    expect(screen.getByText('Error')).toBeInTheDocument()
  })

  it.each([false, true])('shows stored subagent output inline without a transcript (error=%s)', isError => {
    const msg = assistantMessage([toolInput('Agent', { description: 'Inspect changes', prompt: 'Check the patch' })])
    const resultMap = new Map([
      ['Agent', { type: 'tool_result' as const, toolUseId: 'Agent', output: 'Stored result', isError }],
    ])
    renderWithI18n(<ChatMessageRenderer message={msg} resultMap={resultMap} sessionId="s1" />)
    fireEvent.click(screen.getByRole('button', { name: GHOST_NAME }))
    const task = screen.getByRole('button', { name: /^Inspect changes (Error|Completed)/ })
    expect(task).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(task)
    expect(screen.getByText('Stored result')).toBeVisible()
    expect(screen.queryByText('Check the patch')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Prompt' }))
    expect(screen.getByText('Check the patch')).toBeVisible()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('keeps an expanded command inside a scrollable step', () => {
    const msg = assistantMessage([toolInput('Bash', { command: 'npm test' })])
    renderWithI18n(<ChatMessageRenderer message={msg} resultMap={new Map()} sessionId="s1" />)
    expect(screen.queryByText('Parameters')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: GHOST_NAME }))
    const step = screen.getByRole('button', { name: /^Run npm test/ })
    expect(step).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(step)
    expect(screen.getByText('Parameters').closest('[data-tool-content]')).toHaveClass('max-h-[40vh]', 'overflow-y-auto')
    fireEvent.click(step)
    expect(step).toHaveAttribute('aria-expanded', 'false')
  })
})
