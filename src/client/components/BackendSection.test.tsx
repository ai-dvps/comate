import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { I18nextProvider } from 'react-i18next'
import i18n from '../i18n'
import { useBackendStore } from '../stores/backend-store'
import BackendSection from './BackendSection'

const setDefaultBackend = vi.fn().mockResolvedValue(undefined)

function renderSection() {
  return render(
    <I18nextProvider i18n={i18n}>
      <BackendSection />
    </I18nextProvider>,
  )
}

function enableOpenCode() {
  useBackendStore.setState((state) => ({
    backends: state.backends.map((backend) => backend.id === 'opencode'
      ? { ...backend, availability: { status: 'available' as const } }
      : backend),
  }))
}

describe('BackendSection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ outputStyle: null }),
    }))
    setDefaultBackend.mockResolvedValue(undefined)
    useBackendStore.setState({
      backends: [
        {
          id: 'claude',
          availability: { status: 'available' },
          capabilities: {},
        },
        {
          id: 'opencode',
          availability: { status: 'unavailable', reason: 'Runtime missing' },
          capabilities: {},
        },
      ],
      defaultBackend: 'claude',
      isLoading: false,
      error: null,
      codexAccount: null,
      codexModels: [],
      codexUsage: null,
      codexUsageLoading: false,
      codexUsageError: null,
      fetchBackends: vi.fn().mockResolvedValue(undefined),
      setDefaultBackend,
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('opens the default agent with a separate list and settings panel', () => {
    renderSection()

    expect(screen.getByRole('tablist', { name: 'Agent' })).toHaveAttribute('aria-orientation', 'vertical')
    const claude = screen.getByRole('tab', { name: /Claude Code/, selected: true })
    const openCode = screen.getByRole('tab', { name: /Open Code/, selected: false })
    expect(claude.querySelector('[data-agent-icon="claude"]')).toBeInTheDocument()
    expect(openCode.querySelector('[data-agent-icon="opencode"]')).toBeInTheDocument()
    const panel = screen.getByRole('tabpanel', { name: /Claude Code/ })
    expect(claude).toHaveAttribute('aria-controls', panel.id)
    expect(panel).toContainElement(screen.getByRole('combobox', { name: 'Output style' }))
    expect(panel).toHaveTextContent('Default for new chats')
  })

  it('falls back to the first agent if the configured default is missing', () => {
    useBackendStore.setState({ defaultBackend: 'codex' })
    renderSection()
    expect(screen.getByRole('tab', { name: /Claude Code/, selected: true })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Set as default' })).toBeEnabled()
    expect(setDefaultBackend).not.toHaveBeenCalled()
  })

  it('saves output style from the Agent settings page', async () => {
    const user = userEvent.setup()
    renderSection()

    const outputStyle = screen.getByRole('combobox', { name: 'Output style' })
    await waitFor(() => expect(outputStyle).toBeEnabled())
    await user.click(outputStyle)
    await user.click(screen.getByRole('option', { name: 'Concise' }))

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith('/api/settings/output-style', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ outputStyle: 'concise' }),
      })
    })
  })

  it('shows the reason an agent is unavailable without allowing it as the default', async () => {
    renderSection()
    await userEvent.click(screen.getByRole('tab', { name: /Open Code/ }))

    expect(screen.getByRole('tabpanel', { name: /Open Code/ })).toHaveTextContent('Runtime missing')
    expect(screen.queryByRole('combobox', { name: 'Output style' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Set as default' })).toBeDisabled()
    expect(setDefaultBackend).not.toHaveBeenCalled()
  })

  it('keeps DeepSeek a per-chat choice even when available', () => {
    useBackendStore.setState({ backends: [
      { id: 'deepseek', availability: { status: 'available' }, capabilities: {} },
    ] })
    renderSection()
    expect(screen.getByRole('tabpanel')).toHaveTextContent('COMATE_DEEPSEEK_RUNTIME_DIR')
    expect(screen.queryByRole('button', { name: 'Set as default' })).not.toBeInTheDocument()
  })

  it('changes the default only on explicit confirmation and marks it in the list', async () => {
    enableOpenCode()
    setDefaultBackend.mockImplementationOnce(async (backend) => useBackendStore.setState({ defaultBackend: backend }))
    renderSection()
    await userEvent.click(screen.getByRole('tab', { name: /Open Code/ }))
    expect(setDefaultBackend).not.toHaveBeenCalled()
    expect(screen.getByRole('tab', { name: /Claude Code/ })).toHaveTextContent('Default')

    await userEvent.click(screen.getByRole('button', { name: 'Set as default' }))
    expect(setDefaultBackend).toHaveBeenCalledWith('opencode')
    expect(screen.getByRole('tab', { name: /Open Code/, selected: true })).toHaveTextContent('Default')
    expect(screen.getByRole('tab', { name: /Claude Code/ })).not.toHaveTextContent('Default')
  })

  it('navigates with arrow keys, Home and End without changing the default', async () => {
    enableOpenCode()
    const user = userEvent.setup()
    renderSection()

    const claude = screen.getByRole('tab', { name: /Claude Code/ })
    const openCode = screen.getByRole('tab', { name: /Open Code/ })
    claude.focus()
    await user.keyboard('{ArrowDown}')
    expect(openCode).toHaveFocus()
    expect(screen.getByRole('tabpanel', { name: /Open Code/ })).toBeVisible()
    await user.keyboard('{ArrowDown}')
    expect(claude).toHaveFocus()
    await user.keyboard('{End}')
    expect(openCode).toHaveFocus()
    await user.keyboard('{Home}')
    expect(claude).toHaveFocus()
    expect(setDefaultBackend).not.toHaveBeenCalled()
  })

  it('keeps a failed save on the affected panel and allows retry', async () => {
    setDefaultBackend.mockRejectedValueOnce(new Error('Could not switch agent'))
    enableOpenCode()
    renderSection()
    await userEvent.click(screen.getByRole('tab', { name: /Open Code/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Set as default' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not switch agent')
    expect(screen.getByRole('button', { name: 'Set as default' })).toBeEnabled()
    await userEvent.click(screen.getByRole('tab', { name: /Claude Code/ }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('offers native ChatGPT and API-key login for Codex', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/codex/account')) {
        return { ok: true, json: async () => ({ account: null, requiresOpenaiAuth: true }) }
      }
      if (url.endsWith('/codex/login') && init?.method === 'POST') {
        return { ok: true, json: async () => ({ type: 'apiKey' }) }
      }
      return { ok: true, json: async () => ({ data: [], nextCursor: null }) }
    })
    vi.stubGlobal('fetch', fetchMock)
    useBackendStore.setState((state) => ({
      backends: [
        ...state.backends,
        { id: 'codex', availability: { status: 'available' as const }, capabilities: {} },
      ],
      codexAccount: null,
      codexAccountError: null,
    }))
    const user = userEvent.setup()
    renderSection()

    await user.click(screen.getByRole('tab', { name: /Codex/ }))
    expect(await screen.findByRole('button', { name: 'Sign in with ChatGPT' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('OpenAI API key'), 'sk-secret')
    await user.click(screen.getByRole('tab', { name: /Claude Code/ }))
    expect(screen.queryByRole('button', { name: 'Use API key' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: /Codex/ }))
    expect(screen.getByLabelText('OpenAI API key')).toHaveValue('sk-secret')
    await user.click(screen.getByRole('button', { name: 'Use API key' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/backends/codex/login', expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ type: 'apiKey', apiKey: 'sk-secret' }),
      }))
    })
    expect(screen.getByLabelText('OpenAI API key')).toHaveValue('')
  })

  it('offers model, effort, and speed defaults for a signed-in Codex account', async () => {
    const setCodexDefaults = vi.fn().mockResolvedValue(undefined)
    useBackendStore.setState((state) => ({
      backends: [
        ...state.backends,
        { id: 'codex', availability: { status: 'available' as const }, capabilities: {} },
      ],
      defaultBackend: 'codex',
      codexAccount: { type: 'chatgpt', email: 'user@example.com', planType: 'plus' },
      codexModels: [{
        id: 'model-1',
        model: 'gpt-5.6-codex',
        displayName: 'GPT-5.6 Codex',
        description: '',
        hidden: false,
        isDefault: true,
        supportedReasoningEfforts: [
          { reasoningEffort: 'medium', description: '' },
          { reasoningEffort: 'high', description: '' },
        ],
        defaultReasoningEffort: 'medium',
        serviceTiers: [{ id: 'fast', name: 'Fast', description: '' }],
        defaultServiceTier: null,
      }],
      codexDefaultModel: 'gpt-5.6-codex',
      codexDefaultEffort: null,
      codexDefaultSpeed: null,
      fetchCodexAccount: vi.fn().mockResolvedValue(undefined),
      fetchCodexModels: vi.fn().mockResolvedValue(undefined),
      setCodexDefaults,
    }))
    const user = userEvent.setup()
    renderSection()

    await user.selectOptions(screen.getByLabelText('Default effort'), 'high')
    await user.selectOptions(screen.getByLabelText('Default speed'), 'fast')

    expect(setCodexDefaults).toHaveBeenNthCalledWith(1, {
      model: 'gpt-5.6-codex', effort: 'high', speed: null,
    })
    expect(setCodexDefaults).toHaveBeenNthCalledWith(2, {
      model: 'gpt-5.6-codex', effort: null, speed: 'fast',
    })
  })

  it('shows Codex account rate limits, credits, and token usage', async () => {
    useBackendStore.setState((state) => ({
      backends: [
        ...state.backends,
        { id: 'codex', availability: { status: 'available' as const }, capabilities: {} },
      ],
      defaultBackend: 'codex',
      codexAccount: { type: 'chatgpt', email: 'user@example.com', planType: 'plus' },
      codexModels: [],
      codexUsage: {
        rateLimit: {
          limitId: 'codex',
          limitName: 'Codex',
          primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: 1_800_000_000 },
          secondary: { usedPercent: 18, windowDurationMins: 10_080, resetsAt: 1_800_500_000 },
          credits: { hasCredits: true, unlimited: false, balance: '12.50' },
          planType: 'plus',
          spendControlReached: false,
          rateLimitReachedType: null,
        },
        tokenUsage: {
          lifetimeTokens: '9007199254740993',
          peakDailyTokens: '4200',
          currentStreakDays: '3',
          longestStreakDays: '8',
          dailyUsageBuckets: Array.from({ length: 30 }, (_, index) => ({
            startDate: `2026-08-${String(index + 1).padStart(2, '0')}`,
            tokens: '1000',
          })),
        },
      },
      codexUsageLoading: false,
      codexUsageError: null,
      fetchCodexAccount: vi.fn().mockResolvedValue(undefined),
      fetchCodexModels: vi.fn().mockResolvedValue(undefined),
      fetchCodexUsage: vi.fn().mockResolvedValue(undefined),
    }))

    renderSection()

    expect(await screen.findByText('5-hour limit')).toBeInTheDocument()
    expect(screen.getByText('42% used')).toBeInTheDocument()
    expect(screen.getByText('Weekly limit')).toBeInTheDocument()
    expect(screen.getByText('12.50 credits')).toBeInTheDocument()
    expect(screen.getByText('7,000')).toBeInTheDocument()
    expect(screen.getByText('30,000')).toBeInTheDocument()
    expect(screen.getByText('9,007,199,254,740,993')).toBeInTheDocument()
  })

  it('renders loading, load-error, and empty states', async () => {
    const { rerender } = renderSection()

    useBackendStore.setState({ backends: [], isLoading: true })
    rerender(
      <I18nextProvider i18n={i18n}>
        <BackendSection />
      </I18nextProvider>,
    )
    expect(screen.getByRole('status')).toBeInTheDocument()

    useBackendStore.setState({ isLoading: false, error: 'Could not load agents' })
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Could not load agents'))
    expect(screen.getByText('No agent available')).toBeInTheDocument()
  })
})
