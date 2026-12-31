import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { I18nextProvider } from 'react-i18next'
import i18n from '../i18n'
import { useBackendStore } from '../stores/backend-store'
import BackendSection from './BackendSection'
import '../index.css'
import '../workbench.css'

afterEach(() => {
  cleanup()
  useBackendStore.setState(useBackendStore.getInitialState(), true)
})

it('keeps the agent list beside a separately scrollable panel at different settings widths', async () => {
  await i18n.changeLanguage('en')
  useBackendStore.setState({
    backends: [
      { id: 'codex', availability: { status: 'available' }, capabilities: {} },
      { id: 'opencode', availability: { status: 'available' }, capabilities: {} },
    ],
    defaultBackend: 'codex',
    fetchCodexAccount: vi.fn().mockResolvedValue(undefined),
  })
  const { container } = render(
    <I18nextProvider i18n={i18n}>
      <div className="settings-page" data-settings-tab="backend">
        <div className="settings-content" style={{ height: 220 }}>
          <BackendSection />
        </div>
      </div>
    </I18nextProvider>,
  )
  const list = screen.getByRole('tablist')
  const panel = screen.getByRole('tabpanel', { name: /Codex/ })
  await Promise.all(panel.getAnimations().map((animation) => animation.finished))
  for (const width of [1000, 530, 360]) {
    container.style.width = width + 'px'
    const bounds = list.getBoundingClientRect()
    const details = panel.getBoundingClientRect()
    expect(bounds.right).toBeLessThanOrEqual(details.left)
    expect(bounds.top).toBeCloseTo(details.top)
    expect(details.right).toBeLessThanOrEqual(container.getBoundingClientRect().right)
    expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth)
    panel.scrollTop = 80
    expect(panel.scrollTop).toBeGreaterThan(0)
    expect(list.getBoundingClientRect().top).toBe(bounds.top)
  }
})
