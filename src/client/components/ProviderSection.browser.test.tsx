import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { I18nextProvider } from 'react-i18next'
import i18n from '../i18n'
import { useProviderStore } from '../stores/provider-store'
import ProviderSection from './ProviderSection'
import '../index.css'
import '../workbench.css'

afterEach(() => {
  cleanup()
  useProviderStore.setState(useProviderStore.getInitialState(), true)
})

it('keeps the provider list and save actions visible while scrolling long configurations', async () => {
  await i18n.changeLanguage('en')
  useProviderStore.setState({
    fetchProviders: vi.fn().mockResolvedValue(undefined),
    fetchPresets: vi.fn().mockResolvedValue(undefined),
  })
  const { container } = render(
    <I18nextProvider i18n={i18n}>
      <div className="settings-page" data-settings-tab="providers">
        <div className="settings-content" style={{ height: 450 }}>
          <ProviderSection />
        </div>
      </div>
    </I18nextProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Create First Provider' }))
  const panel = await screen.findByRole('tabpanel')
  await Promise.all(panel.getAnimations().map((animation) => animation.finished))
  fireEvent.click(screen.getByRole('button', { name: 'Advanced' }))
  await screen.findByText('Advanced OpenCode capabilities')
  await Promise.all(panel.getAnimations({ subtree: true }).filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished))
  const list = screen.getByRole('tablist')
  const fields = panel.querySelector('fieldset')!
  const save = screen.getByRole('button', { name: 'Save' })
  for (const width of [1000, 550, 360]) {
    container.style.width = width + 'px'
    fields.scrollTop = 0
    const listBox = list.getBoundingClientRect()
    const saveBox = save.getBoundingClientRect()
    expect(listBox.right).toBeLessThanOrEqual(panel.getBoundingClientRect().left)
    expect(fields.scrollWidth).toBeLessThanOrEqual(fields.clientWidth)
    expect(saveBox.bottom).toBeLessThanOrEqual(container.getBoundingClientRect().bottom)
    fields.scrollTop = fields.scrollHeight
    expect(fields.scrollTop).toBeGreaterThan(0)
    expect(save.getBoundingClientRect().top).toBe(saveBox.top)
    expect(list.getBoundingClientRect().top).toBe(listBox.top)
  }
})
