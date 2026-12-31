import { render } from '@testing-library/react'
import { page } from 'vitest/browser'
import { I18nextProvider } from 'react-i18next'
import { expect, it, vi } from 'vitest'
import i18n from '../i18n'
import '../index.css'
import '../workbench.css'
import CustomTitlebar from './CustomTitlebar'

it('sizes the sliding selection to both Workspace and Focus without moving the buttons', async () => {
  await page.viewport(1280, 800)
  const en = i18n.cloneInstance({ lng: 'en' })
  const titlebar = (focus: boolean) => (
    <I18nextProvider i18n={en}>
      <CustomTitlebar
        leftWidth={focus ? 0 : 376} rightWidth={0} leftCollapsed={focus} rightCollapsed
        contextAvailable={false} tabs={[]} activeTabId={null}
        onSelectTab={vi.fn()} onCloseTab={vi.fn()} onAddTab={vi.fn()}
        onNewChat={vi.fn()} onToggleLeft={vi.fn()} onToggleRight={vi.fn()}
      />
    </I18nextProvider>
  )
  const view = render(titlebar(false))
  const workspace = view.getByRole('button', { name: 'Workspace' })
  const focus = view.getByRole('button', { name: 'Focus' })
  const selectionWidth = () => parseFloat(getComputedStyle(workspace.parentElement!, '::before').width)
  const initial = workspace.getBoundingClientRect()
  expect(selectionWidth()).toBeCloseTo(initial.width, 1)
  view.rerender(titlebar(true))
  expect(selectionWidth()).toBeCloseTo(focus.getBoundingClientRect().width, 1)
  expect(workspace.getBoundingClientRect().right).toBeCloseTo(initial.right, 1)
})
