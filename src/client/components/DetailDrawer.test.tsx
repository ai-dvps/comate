import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'

import DetailDrawer from './DetailDrawer'
import i18n from '../i18n'

const renderWithI18n = (ui: React.ReactElement) =>
  render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>)

const state = vi.hoisted(() => ({
  subagents: {} as Record<string, unknown[]>,
  workflows: {} as Record<string, unknown[]>,
}))

vi.mock('../stores/chat-store', () => ({
  useChatStore: (selector: (store: typeof state) => unknown) => selector(state),
}))

vi.mock('streamdown', () => ({
  defaultRehypePlugins: {},
  Streamdown: ({ children }: { children: string }) => <div>{children}</div>,
}))

const defaultProps = {
  sessionId: 's1',
  width: 400,
  onWidthChange: () => {},
  onClose: () => {},
}

describe('DetailDrawer', () => {
  beforeEach(() => {
    state.workflows = {}
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('shows a placeholder for an unavailable workflow', () => {
    renderWithI18n(<DetailDrawer runId="missing" {...defaultProps} />)
    expect(screen.getByRole('dialog')).toHaveTextContent(i18n.t('chat:workflowNoData'))
  })

  it('expands a workflow task in place using its stored child transcript', () => {
    state.workflows.s1 = [{
      runId: 'w1', phases: [], progress: [], status: 'completed',
      subagents: [{
        parentToolUseId: 'agent-1', description: 'Inspect implementation',
        state: 'completed', startTime: 1, endTime: 2, toolCount: 1, progressHint: '',
        messages: [{
          id: 'sub-message-1', role: 'assistant',
          parts: [
            { type: 'thinking', text: 'Reviewing the code' },
            { type: 'tool_use', toolUseId: 'sub-tool-1', toolName: 'Bash', input: { command: 'npm test' } },
          ],
        }],
      }],
    }]
    renderWithI18n(<DetailDrawer runId="w1" {...defaultProps} />)
    fireEvent.click(screen.getByRole('button', { name: /^Inspect implementation/ }))
    fireEvent.click(screen.getByRole('button', { name: /Run npm test/ }))
    expect(screen.getByText('Parameters')).toBeVisible()
    expect(screen.getByRole('button', { name: /Reviewing the code/ })).toBeVisible()
    expect(screen.queryByRole('button', { name: /back/i })).not.toBeInTheDocument()
  })

  it('animates in when opened', () => {
    renderWithI18n(<DetailDrawer runId="a1" {...defaultProps} />)

    expect(screen.getByRole('dialog')).toHaveAttribute('data-state', 'open')
    expect(screen.getByRole('dialog')).toHaveClass('animate-detail-drawer-enter')
  })

  it('animates out before the X button calls onClose (R4, AE4)', () => {
    vi.useFakeTimers()
    const onClose = vi.fn()
    renderWithI18n(
      <DetailDrawer runId="a1" {...defaultProps} onClose={onClose} />,
    )
    fireEvent.click(screen.getByRole('button', { name: /close/i }))

    expect(screen.getByRole('dialog', { hidden: true })).toHaveAttribute('data-state', 'closing')
    expect(screen.getByRole('dialog', { hidden: true })).toHaveClass('animate-detail-drawer-exit')
    expect(onClose).not.toHaveBeenCalled()

    act(() => vi.advanceTimersByTime(200))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('Escape animates out before calling onClose (R9, AE4)', () => {
    vi.useFakeTimers()
    const onClose = vi.fn()
    renderWithI18n(
      <DetailDrawer runId="a1" {...defaultProps} onClose={onClose} />,
    )
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    expect(onClose).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(200))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes immediately when reduced motion is preferred', () => {
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: true }))
    const onClose = vi.fn()
    renderWithI18n(
      <DetailDrawer runId="a1" {...defaultProps} onClose={onClose} />,
    )

    fireEvent.click(screen.getByRole('button', { name: /close/i }))

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('dialog')).toHaveAttribute('data-state', 'open')
  })

  it('restores focus and removes keyboard handling while closing', () => {
    vi.useFakeTimers()
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    const onClose = vi.fn()
    renderWithI18n(
      <DetailDrawer runId="a1" {...defaultProps} onClose={onClose} />,
    )
    expect(screen.getByRole('dialog')).toHaveFocus()

    fireEvent.click(screen.getByRole('button', { name: /close/i }))
    expect(opener).toHaveFocus()

    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    act(() => vi.advanceTimersByTime(200))
    expect(onClose).toHaveBeenCalledTimes(1)
    opener.remove()
  })

  it('keeps resize behavior while the animated drawer is open', () => {
    const onWidthChange = vi.fn()
    renderWithI18n(
      <DetailDrawer
        runId="a1"
        {...defaultProps}
        onWidthChange={onWidthChange}
      />,
    )
    const dialog = screen.getByRole('dialog')
    const resizeHandle = dialog.querySelector<HTMLElement>('.cursor-col-resize')
    expect(resizeHandle).not.toBeNull()
    expect(dialog.style.getPropertyValue('--detail-drawer-width')).toBe('400px')

    fireEvent.mouseDown(resizeHandle!, { clientX: 400 })
    fireEvent.mouseMove(document, { clientX: 250 })
    fireEvent.mouseMove(document, { clientX: -600 })
    fireEvent.mouseUp(document)

    expect(onWidthChange).toHaveBeenNthCalledWith(1, 550)
    expect(onWidthChange).toHaveBeenLastCalledWith(800)
  })

  it('renders a dialog with an accessible label', () => {
    renderWithI18n(<DetailDrawer runId="a1" {...defaultProps} />)
    expect(screen.getByRole('dialog', { name: i18n.t('chat:workflow') })).toBeInTheDocument()
  })
})
