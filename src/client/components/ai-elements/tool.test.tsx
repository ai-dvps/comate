import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ToolOutput } from './tool'

const openUrlMock = vi.fn()

vi.mock('../../lib/open-url', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/open-url')>()
  return {
    ...actual,
    openUrlInBrowser: (...args: unknown[]) => openUrlMock(...args),
  }
})

describe('ToolOutput', () => {
  beforeEach(() => {
    openUrlMock.mockClear()
  })

  it('renders error text with modifier-clickable URLs', async () => {
    const user = userEvent.setup()
    render(
      <ToolOutput errorText="Failed to fetch https://example.com/data" output={undefined} />,
    )

    const urlSpan = screen.getByText('https://example.com/data')
    await user.keyboard('{Meta>}')
    await user.click(urlSpan)
    await user.keyboard('{/Meta}')

    expect(openUrlMock).toHaveBeenCalledWith('https://example.com/data')
  })

  it('does not open URLs in error text on plain click', async () => {
    const user = userEvent.setup()
    render(
      <ToolOutput errorText="Failed to fetch https://example.com/data" output={undefined} />,
    )

    await user.click(screen.getByText('https://example.com/data'))
    expect(openUrlMock).not.toHaveBeenCalled()
  })

  it('keeps string output in CodeBlock without linkification', () => {
    render(
      <ToolOutput output="result: https://example.com/data" errorText={undefined} />,
    )

    expect(document.querySelector('[data-language="json"]')).toBeInTheDocument()
    const urlSpan = screen.getByText(/https:\/\/example\.com\/data/)
    expect(urlSpan.closest('a')).toBeNull()
  })
})
