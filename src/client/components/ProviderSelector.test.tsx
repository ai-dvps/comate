import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nextProvider } from 'react-i18next'
import i18n from '../i18n'
import ProviderSelector from './ProviderSelector'

const setSessionProvider = vi.fn()
const backendState = vi.hoisted(() => ({
  defaultBackend: 'claude',
}))
const sessions: Record<string, Array<{
  id: string
  providerId: string | null
}>> = {
  'ws-1': [{ id: 'session-1', providerId: null }],
}

vi.mock('../stores/chat-store', () => ({
  useChatStore: (selector: (state: unknown) => unknown) => selector({
    sessions,
    isRestartingRuntime: {},
    setSessionProvider,
  }),
}))

vi.mock('../stores/backend-store', () => ({
  useBackendStore: (selector: (state: unknown) => unknown) => selector(backendState),
}))

vi.mock('../stores/provider-store', () => ({
  providerReasonKey: (reason?: string) => `provider.reasons.${reason ?? 'unavailable'}`,
  useProviderStore: (selector: (state: unknown) => unknown) => selector({
    providers: [
      {
        id: 'provider-1', name: 'Provider One', baseUrl: 'https://one.example', protocol: 'anthropic', isDefault: true,
        availability: {
          claude: { available: true },
          opencode: { available: true },
        },
      },
      {
        id: 'provider-2', name: 'Provider Two', baseUrl: 'https://two.example', protocol: 'openai-responses', isDefault: false,
        availability: {
          claude: { available: true },
          opencode: { available: false, reason: 'protocol-unsupported' },
          deepseek: { available: true, model: 'kimi-k2.5' },
        },
      },
    ],
    fetchProviders: vi.fn(),
  }),
}))

vi.mock('../stores/provider-usage-store', () => ({
  useProviderUsageStore: (selector: (state: unknown) => unknown) => selector({
    usageByProvider: {},
    fetchUsage: vi.fn(),
    startUsageLogin: vi.fn(),
    login: null,
  }),
  hasUsageSupport: () => false,
  formatRemaining: () => null,
  usagePercentage: () => null,
  usageBarColor: () => '',
}))

describe('ProviderSelector', () => {
  beforeEach(() => {
    setSessionProvider.mockClear()
    backendState.defaultBackend = 'claude'
    sessions['ws-1'] = [{ id: 'session-1', providerId: null }]
  })

  it('selects a provider without requiring an existing session in New Chat mode', () => {
    const onProviderChange = vi.fn()
    render(
      <I18nextProvider i18n={i18n}>
        <ProviderSelector
          mode="new-chat"
          workspaceId="ws-1"
          providerId={null}
          onProviderChange={onProviderChange}
        />
      </I18nextProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: /Provider One/i }))
    fireEvent.click(screen.getByText('Provider Two'))

    expect(onProviderChange).toHaveBeenCalledWith('provider-2')
    expect(setSessionProvider).not.toHaveBeenCalled()
  })

  it('keeps the existing session provider update path unchanged', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <ProviderSelector workspaceId="ws-1" sessionId="session-1" />
      </I18nextProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: /Provider One/i }))
    fireEvent.click(screen.getByText('Provider Two'))

    expect(setSessionProvider).toHaveBeenCalledWith('ws-1', 'session-1', 'provider-2')
  })

  it('shows the native DeepSeek route and selects a compatible Provider in New Chat', () => {
    const onProviderChange = vi.fn()
    render(<I18nextProvider i18n={i18n}>
      <ProviderSelector mode="new-chat" workspaceId="ws-1" backendId="deepseek" providerId={null} onProviderChange={onProviderChange} />
    </I18nextProvider>)
    fireEvent.click(screen.getByRole('button', { name: /DeepSeek Official/i }))
    expect(screen.getByRole('button', { name: /Provider One/i })).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(screen.getByText('Provider Two'))
    expect(onProviderChange).toHaveBeenCalledWith('provider-2')
  })
})
