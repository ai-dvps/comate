import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import i18n from '../i18n'
import { useBotStore, type Bot } from '../stores/bot-store'
import { useWorkspaceStore } from '../stores/workspace-store'
import SettingsPanel from './SettingsPanel'
import '../index.css'
import '../workbench.css'

const bot: Bot = {
  id: 'support', name: 'Support', activeWorkspaceId: null,
  rolePolicy: { normalToolPolicy: {}, skillAllowlist: [], bashWhitelist: [] },
  channelSettings: {
    wecom: {
      enabled: true, botId: 'example-bot-00123456789', botName: 'Support',
      corpId: 'example-corp-12345', botSecret: 'x'.repeat(42), corpSecret: 'y'.repeat(42),
    },
    feishu: { enabled: true, appId: 'example-app', botName: 'Support', encryptKey: 'z'.repeat(48) },
  },
  createdAt: '', updatedAt: '',
}

beforeEach(async () => {
  await page.viewport(1200, 880)
  await i18n.changeLanguage('en')
  useWorkspaceStore.setState({
    fetchWorkspaces: vi.fn(),
    workspaces: [{
      id: 'demo', name: 'Demo workspace', folderPath: '/demo', settings: {}, description: '',
      skills: [], mcpServers: [], hooks: [], createdAt: '', updatedAt: '',
    }],
  })
  useBotStore.setState({
    bots: [bot, { ...bot, id: 'review', name: 'Review' }],
    channelStatusByBotId: { new: { wecom: 'connected', feishu: 'not_configured' }, support: { wecom: 'connected', feishu: 'disconnected' } },
    fetchBots: vi.fn(), fetchMembers: vi.fn(), fetchStatus: vi.fn(),
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useBotStore.setState(useBotStore.getInitialState(), true)
  useWorkspaceStore.setState(useWorkspaceStore.getInitialState(), true)
})

function renderSettings() {
  const onClose = vi.fn()
  const { container } = render(
    <I18nextProvider i18n={i18n}>
      <SettingsPanel initialWorkspaceId="demo" onClose={onClose} />
    </I18nextProvider>,
  )
  // Model a settings panel offset from the window inside an animated workbench.
  Object.assign(container.style, { height: '800px', width: '1024px', margin: '0 auto', transform: 'translateY(40px)' })
  return { container, onClose }
}

function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }))
}

function expectFullBackdrop() {
  const overlay = screen.getByRole('dialog').closest('[data-modal-overlay]')!
  const backdrop = overlay.querySelector('.backdrop-blur-sm')!
  expect(backdrop.getBoundingClientRect()).toMatchObject({
    left: 0, top: 0, width: window.innerWidth, height: window.innerHeight,
  })
  expect(document.elementFromPoint(2, 2)).toBe(backdrop)
  expect(document.elementFromPoint(window.innerWidth - 2, window.innerHeight - 2)).toBe(backdrop)
}

it('scans, saves the bot with an opaque ticket and lets the operator check and restrict WeCom access', async () => {
  const created: Bot = {
    ...bot, id: 'new', name: 'WeCom bot', activeWorkspaceId: 'demo',
    channelSettings: { wecom: { enabled: true, botId: 'demo-bot', botSecret: true, disabledServices: ['chat'] } },
  }
  const requests: Record<string, unknown> = {}
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (path, options) => {
    const key = options?.method + ' ' + path
    requests[key] = JSON.parse(String(options?.body || '{}'))
    switch (key) {
      case 'POST /api/bots/wecom/scan':
        return Response.json({ id: 'ticket', expiresAt: Date.now() + 300000, qrUrl: 'https://example.org/test-qr' })
      case 'POST /api/bots/wecom/scan/status': return Response.json({ state: 'ready', botId: 'demo-bot' })
      case 'POST /api/bots': return Response.json({ bot: created })
      case 'POST /api/bots/new/wecom/authorization':
        if ((requests[key] as { service?: string }).service === 'doc') return Response.json({ verified: true, service: 'doc' })
        return Response.json({ verified: true, identity: '企微身份说明（示例）' })
      case 'PUT /api/bots/new': return Response.json({ bot: { ...created, channelSettings: {
        wecom: { ...created.channelSettings.wecom, disabledServices: ['chat', 'mail'] },
      } } })
      case 'DELETE /api/bots/wecom/scan': return new Response(null, { status: 204 })
      default: throw new Error(key)
    }
  })
  const { container } = renderSettings()
  click('Bots')
  click('Scan to create a WeCom bot')
  fireEvent.change(screen.getByRole('combobox', { name: 'Active workspace' }), { target: { value: 'demo' } })
  fireEvent.click(screen.getByText('Services allowed in Comate'))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Chat history' }))
  click('Get QR code')
  await screen.findByTitle('WeCom bot QR code')
  expectFullBackdrop()
  await screen.findByDisplayValue('demo-bot', {}, { timeout: 6000 })
  expect(requests['POST /api/bots']).toMatchObject({
    name: 'WeCom bot', wecomScanId: 'ticket', activeWorkspaceId: 'demo',
    channelSettings: { wecom: { disabledServices: ['chat'] } },
  })
  expect(JSON.stringify(requests['POST /api/bots'])).not.toContain('botSecret')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByLabelText('Bot Secret')).toHaveValue('')
  expect(screen.getByRole('checkbox', { name: 'Chat history' })).not.toBeChecked()
  click('Check WeCom access')
  await screen.findByText('企微身份说明（示例）')
  expect(screen.queryByRole('option', { name: 'List group chats' })).toBeNull()
  fireEvent.change(screen.getByRole('combobox', { name: 'Choose a read operation' }), { target: { value: 'doc' } })
  click('Test query')
  await screen.findByText(/Query succeeded/)
  expect(requests['POST /api/bots/new/wecom/authorization']).toEqual({ service: 'doc' })
  const mail = screen.getByRole('checkbox', { name: 'Mail' })
  fireEvent.click(mail)
  expect(screen.queryByRole('option', { name: 'Search mail subjects' })).toBeNull()
  const fields = mail.closest<HTMLElement>('.overflow-y-auto')!
  for (const width of [360, 581, 740, 1024]) {
    container.style.width = width + 'px'
    expect(fields.scrollWidth).toBeLessThanOrEqual(fields.clientWidth)
  }
  click('Save')
  expect(requests['PUT /api/bots/new']).toMatchObject({ channelSettings: { wecom: { disabledServices: ['chat', 'mail'], botSecret: true } } })
  expect(requests['GET /api/bots/new/channels/wecom/credentials']).toBeUndefined()
}, 12000)

it('invalidates the previous QR code on refresh and cancels the new one on Escape', async () => {
  const cancelled: string[] = []
  let issued = 0
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (path, options) => {
    if (path !== '/api/bots/wecom/scan') throw new Error('Unexpected request')
    if (options?.method === 'DELETE') {
      cancelled.push(JSON.parse(String(options.body)).id)
      return new Response(null, { status: 204 })
    }
    return Response.json({ id: String(++issued), expiresAt: Date.now() + 300000, qrUrl: 'https://example.org/qr' })
  })
  const { onClose } = renderSettings()
  click('Bots')
  click('Scan to create a WeCom bot')
  click('Get QR code')
  await screen.findByTitle('WeCom bot QR code')
  click('Refresh QR code')
  await screen.findByTitle('WeCom bot QR code')
  expect(cancelled).toEqual(['1'])
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(cancelled).toEqual(['1', '2'])
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(onClose).not.toHaveBeenCalled()
})

it('keeps workspace actions reachable in narrow settings and covers the whole window on delete', () => {
  const { container, onClose } = renderSettings()
  container.style.width = '360px'
  const listItem = screen.getByRole('button', { name: 'Demo workspace' })
  const danger = screen.getByRole('button', { name: 'Danger Zone' })
  expect(listItem.getBoundingClientRect().bottom).toBeLessThanOrEqual(danger.getBoundingClientRect().top)
  expect(danger.getBoundingClientRect().right).toBeLessThanOrEqual(container.getBoundingClientRect().right)
  click('Danger Zone')
  click('Delete')
  expectFullBackdrop()
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(onClose).not.toHaveBeenCalled()
})

it('covers the viewport when switching bots or deleting one, and closes only the top dialog', () => {
  const { onClose } = renderSettings()
  click('Bots')
  click('Channels')
  fireEvent.change(screen.getByDisplayValue('example-corp-12345'), { target: { value: 'changed' } })
  click('Review')
  expectFullBackdrop()
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByDisplayValue('changed')).toBeInTheDocument()
  click('Cancel')
  click('Danger')
  click('Delete bot')
  expectFullBackdrop()
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(onClose).not.toHaveBeenCalled()
})

it('fits channel credentials to the available panel width independently of the window', () => {
  const { container } = renderSettings()
  click('Bots')
  click('Channels')
  const secretInputs = container.querySelectorAll('input[type="password"]')
  expect(secretInputs).toHaveLength(5)
  const fields = screen.getByLabelText('Corp Secret').closest<HTMLElement>('.overflow-y-auto')!
  const panel = fields.parentElement!
  const danger = screen.getByRole('button', { name: 'Danger' })
  const save = screen.getByRole('button', { name: 'Save' })

  for (const width of [1024, 740, 662, 581, 580, 360]) {
    container.style.width = width + 'px'
    const corp = screen.getByDisplayValue('example-corp-12345').getBoundingClientRect()
    const secret = screen.getByLabelText('Corp Secret').getBoundingClientRect()
    const encrypt = screen.getByLabelText('Encrypt Key').getBoundingClientRect()
    const token = screen.getByLabelText('Verification Token').getBoundingClientRect()
    expect(secret.top === corp.top).toBe(width === 1024)
    expect(encrypt.top === token.top).toBe(width === 1024)
    for (const input of secretInputs) {
      const row = input.parentElement!
      const eye = row.querySelector('button')!
      expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
      expect(eye.getBoundingClientRect().right).toBeLessThanOrEqual(row.getBoundingClientRect().right + 0.5)
      expect(eye.getBoundingClientRect().width).toBeGreaterThanOrEqual(32)
    }
    expect(fields.scrollWidth).toBeLessThanOrEqual(fields.clientWidth)
    expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth)
    expect(danger.getBoundingClientRect().right).toBeLessThanOrEqual(panel.getBoundingClientRect().right)
    expect(save.getBoundingClientRect().right).toBeLessThanOrEqual(container.getBoundingClientRect().right)
  }
})
