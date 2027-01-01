import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ verified: true }))
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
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

it('links Feishu by ticket and manages permissions and per-user menus without exposing the secret', async () => {
  const created: Bot = {
    ...bot, id: 'fs', name: 'Comate', activeWorkspaceId: 'demo',
    channelSettings: { feishu: { enabled: true, scanned: true, appId: 'cli_demo', appSecret: true, autoMenu: true } },
  }
  const people = ['owner', 'normal'].map((roleKey, i) => ({
    id: String(i), botId: 'fs', channelKey: 'feishu' as const, channelId: 'f', roleId: 'r',
    roleKey: roleKey as 'normal' | 'owner', channelUserId: 'ou_' + i, plaintextUserId: 'User ' + i,
    resolutionStatus: 'resolved' as const, createdAt: '', updatedAt: '',
  }))
  useBotStore.setState({ bots: [], membersByBotId: { fs: people } })
  let registrations = 0
  let saves = 0
  const requests: Record<string, unknown> = {}
  vi.mocked(fetch).mockImplementation(async (path, options) => {
    const body = JSON.parse(String(options?.body || '{}'))
    const key = options?.method + ' ' + path
    requests[key] = body
    switch (key) {
      case 'POST /api/bots/feishu/scan':
        registrations++
        return Response.json({ id: 'ticket', expiresAt: Date.now() + 300000, qrUrl: 'https://open.feishu.cn/fixture' })
      case 'DELETE /api/bots/feishu/scan': return new Response(null, { status: 204 })
      case 'POST /api/bots/feishu/scan/status': return Response.json({ state: 'ready', appId: 'cli_demo' })
      case 'POST /api/bots':
        if (++saves === 1) return Response.json({ error: 'Local write failed' }, { status: 409 })
        return Response.json({ bot: created })
      case 'POST /api/bots/fs/feishu/access': return Response.json({
        botName: 'My Feishu bot', openId: 'ou_agent', scopes: [
          { type: 'tenant', granted: true, name: 'im:message:send_as_bot' },
          { type: 'tenant', granted: false, name: 'cardkit:card:write' },
        ],
      })
      case 'POST /api/bots/fs/feishu/apply': return Response.json({ submitted: true })
      case 'POST /api/bots/fs/feishu/menu': return Response.json({ items: [] })
      default: throw new Error(key)
    }
  })
  const { container } = renderSettings()
  click('Bots')
  click('Scan to create a Feishu bot')
  fireEvent.change(screen.getByRole('combobox', { name: 'Active workspace' }), { target: { value: 'demo' } })
  fireEvent.click(screen.getByText('Read member names'))
  click('Get QR code')
  await screen.findByTitle('Feishu bot QR code')
  expectFullBackdrop()
  expect(requests['POST /api/bots/feishu/scan']).toMatchObject({ name: 'Comate', optional: ['contacts'], autoMenu: true })
  await screen.findByRole('button', { name: 'Retry saving' }, { timeout: 6000 })
  click('Retry saving')
  await screen.findByRole('button', { name: 'My Feishu bot' })
  expect(registrations).toBe(1)
  expect(requests['POST /api/bots']).toMatchObject({ feishuScanId: 'ticket', activeWorkspaceId: 'demo' })
  expect(JSON.stringify(requests)).not.toContain('appSecret')
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  expect(screen.getByText(/Required 1\/3/)).toBeVisible()
  expect(screen.getByText(/· User 0/)).toBeVisible()
  click('Request approval')
  expect(requests['POST /api/bots/fs/feishu/apply']).toBeUndefined()
  click('Submit request')
  await screen.findByText(/Submitted. Refresh/)
  expect(await screen.findByText(/Current Feishu menu/)).toBeVisible()
  expect(screen.getByLabelText('Workspaces', { selector: 'input' })).toBeChecked()
  fireEvent.change(screen.getByRole('combobox', { name: 'Feishu member' }), { target: { value: '1' } })
  await screen.findByText('ou_1')
  expect(screen.queryByLabelText('Workspaces', { selector: 'input' })).toBeNull()
  fireEvent.click(screen.getByLabelText('Stop'))
  click('Publish menu')
  click('Confirm')
  await screen.findByText('Personal menu published.')
  expect(requests['POST /api/bots/fs/feishu/menu']).toEqual({
    operation: 'publish', openId: 'ou_1', appId: 'cli_demo', keys: ['new', 'resume', 'status'],
  })
  const scroller = screen.getByText('Personalized menus').closest<HTMLElement>('.overflow-y-auto')!
  for (const language of ['zh-CN', 'en']) {
    await act(async () => { await i18n.changeLanguage(language) })
    if (language === 'zh-CN') {
      expect(screen.getByText('千人千面菜单')).toBeVisible()
      expect(screen.getByText('发布和重置成员的个人菜单')).toBeVisible()
    }
    for (const width of [1024, 680, 360]) {
      container.style.width = width + 'px'
      expect(scroller.scrollWidth).toBeLessThanOrEqual(scroller.clientWidth)
    }
  }
  click('Add access via QR')
  click('Get QR code')
  await screen.findByTitle('Feishu bot QR code')
  expect(requests['POST /api/bots/feishu/scan']).toMatchObject({ target: 'fs', appId: 'cli_demo' })
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  expect(requests['DELETE /api/bots/feishu/scan']).toEqual({ id: 'ticket' })
}, 15000)

it('repairs Feishu member names on entry, reuses them in menus and refreshes them on demand', async () => {
  const selected = { ...bot, channelSettings: { feishu: { enabled: true, appId: 'cli_demo', appSecret: true as const } } }
  const member = {
    id: 'member', channelKey: 'feishu', roleKey: 'owner', channelUserId: 'ou_' + 'a'.repeat(32),
    plaintextUserId: null, resolutionStatus: 'pending',
  }
  const syncs: boolean[] = []
  useBotStore.setState({ bots: [selected], fetchMembers: useBotStore.getInitialState().fetchMembers })
  vi.mocked(fetch).mockImplementation(async (path, init) => {
    if (path === '/api/bots/support') return Response.json({ bot: selected, members: [member] })
    if (path === '/api/bots/support/feishu/members') {
      const { appId, refresh } = JSON.parse(String(init?.body))
      expect(appId).toBe('cli_demo')
      syncs.push(refresh)
      const displayName = refresh ? 'Alice Chen' : 'Alice'
      return Response.json({ members: [{ ...member, displayName, resolutionStatus: 'resolved',
        feishuProfile: { displayName, department: 'Design', avatarUrl: '/feishu-icon.svg', syncedAt: 1 },
      }] })
    }
    return Response.json({ botName: 'Remote bot', openId: 'ou_profile', scopes: [] })
  })
  const { container } = renderSettings()
  click('Bots')
  click('Members')
  await screen.findByText('Alice')
  expect(screen.getAllByText(member.channelUserId)).toHaveLength(1)
  expect(screen.getByText('Design')).toBeInTheDocument()
  for (const width of [1024, 662, 360]) {
    container.style.width = width + 'px'
    const card = screen.getByText('Owner assigned').parentElement!.parentElement!
    expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth)
  }
  fireEvent.click(screen.getByTitle('Refresh members'))
  await screen.findByText('Alice Chen')
  expect(syncs).toEqual([false, true])
  click('Channels')
  expect(screen.getByText(/· Alice Chen/)).toBeInTheDocument()
})

it('shows a fallback for a broken Feishu avatar and retries the same URL on profile refresh', async () => {
  useBotStore.setState({ bots: [{ ...bot, channelSettings: {
    feishu: { enabled: true, appId: 'cli_demo', appSecret: true },
  } }] })
  vi.mocked(fetch).mockImplementation(async () => Response.json({
    botName: 'Remote bot', openId: 'ou_profile', avatarUrl: '/feishu-icon.svg', scopes: [],
  }))
  const { container } = renderSettings()
  click('Bots')
  click('Channels')
  const avatar = () => container.querySelector<HTMLImageElement>('img[src="/feishu-icon.svg"]')
  await waitFor(() => expect(avatar()?.naturalWidth).toBeGreaterThan(0))
  const slot = avatar()!.parentElement!
  fireEvent.error(avatar()!)
  expect(avatar()).toBeNull()
  expect(slot.querySelector('svg')).toBeInTheDocument()
  click('Sync Feishu profile and permissions')
  await waitFor(() => expect(avatar()?.naturalWidth).toBeGreaterThan(0))
})

it('keeps manual names editable and allows explicit owner binding without metadata access', async () => {
  const manual = { ...bot, channelSettings: {
    feishu: { enabled: true, appId: 'cli_manual', appSecret: true as const, botName: 'My alias' },
  } }
  const addMember = vi.fn().mockResolvedValue(null)
  useBotStore.setState({ bots: [manual], addMember })
  vi.mocked(fetch).mockImplementation(async () => Response.json({
    botName: 'Remote profile', openId: 'ou_bot', scopes: null,
  }))
  renderSettings()
  click('Bots')
  click('Channels')
  await waitFor(() => expect(screen.getByText('Remote profile')).toBeVisible())
  expect(screen.getByRole('button', { name: 'Support' })).toBeVisible()
  fireEvent.click(screen.getByText('Feishu permissions'))
  expect(screen.getByText(/Permission status unavailable/)).toBeVisible()
  const owner = screen.getByLabelText('Owner’s Feishu Open ID')
  fireEvent.change(owner, { target: { value: 'arbitrary' } })
  expect(screen.getByRole('button', { name: 'Assign owner' })).toBeDisabled()
  fireEvent.change(owner, { target: { value: 'ou_confirmed' } })
  await act(async () => { click('Assign owner') })
  expect(addMember).toHaveBeenCalledWith(manual.id, { channel: 'feishu', channelUserId: 'ou_confirmed', role: 'owner' })
  const alias = screen.getByDisplayValue('My alias')
  expect(alias).not.toHaveAttribute('readonly')
  fireEvent.change(alias, { target: { value: 'My edit' } })
  expect(screen.getByDisplayValue('My edit')).toBeVisible()
})

it('scans, saves the bot with an opaque ticket and lets the operator check and restrict WeCom access', async () => {
  const created: Bot = {
    ...bot, id: 'new', name: 'WeCom · mo-bot', activeWorkspaceId: 'demo',
    channelSettings: { wecom: { enabled: true, botId: 'demo-bot', botSecret: true, disabledServices: ['chat'] } },
  }
  const requests: Record<string, unknown> = {}
  vi.mocked(fetch).mockImplementation(async (path, options) => {
    const key = options?.method + ' ' + path
    requests[key] = JSON.parse(String(options?.body || '{}'))
    switch (key) {
      case 'POST /api/bots/support/wecom/authorization': return Response.json({ verified: true, botName: 'Support' })
      case 'POST /api/bots/wecom/scan':
        return Response.json({ id: 'ticket', expiresAt: Date.now() + 300000, qrUrl: 'https://example.org/test-qr' })
      case 'POST /api/bots/wecom/scan/status': return Response.json({ state: 'ready', botId: 'demo-bot' })
      case 'POST /api/bots': return Response.json({ bot: created })
      case 'POST /api/bots/new/wecom/authorization':
        if ((requests[key] as { service?: string }).service === 'doc') return Response.json({ verified: true, service: 'doc' })
        if ((requests[key] as { nameOnly?: boolean }).nameOnly) return Response.json({ verified: true, botName: '企微助手' })
        return Response.json({ verified: true, botName: '企微新名称', identity: '企微身份说明（示例）' })
      case 'PUT /api/bots/new': return Response.json({ bot: { ...created, name: '企微新名称', channelSettings: {
        wecom: { ...created.channelSettings.wecom, disabledServices: ['chat', 'mail'] },
      } } })
      case 'DELETE /api/bots/wecom/scan': return new Response(null, { status: 204 })
      default: throw new Error(key)
    }
  })
  const { container } = renderSettings()
  click('Bots')
  click('Scan to create a WeCom bot')
  expect(screen.queryByLabelText('Bot name in Comate')).toBeNull()
  fireEvent.change(screen.getByRole('combobox', { name: 'Active workspace' }), { target: { value: 'demo' } })
  fireEvent.click(screen.getByText('Services allowed in Comate'))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Chat history' }))
  click('Get QR code')
  await screen.findByTitle('WeCom bot QR code')
  expectFullBackdrop()
  await screen.findByDisplayValue('demo-bot', {}, { timeout: 6000 })
  expect(requests['POST /api/bots']).toMatchObject({
    name: 'WeCom · mo-bot', wecomScanId: 'ticket', activeWorkspaceId: 'demo',
    channelSettings: { wecom: { disabledServices: ['chat'] } },
  })
  expect(JSON.stringify(requests['POST /api/bots'])).not.toContain('botSecret')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('button', { name: 'WeCom profile and usage mode' })).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByText('demo-bot')).toBeVisible()
  await screen.findByRole('button', { name: '企微助手' })
  expect(requests['POST /api/bots/new/wecom/authorization']).toEqual({ nameOnly: true, syncNameFor: 'demo-bot' })
  expect(screen.getByLabelText('Name')).toHaveValue('企微助手')
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  expect(screen.getByText(/Multi-user mode shares/)).toBeVisible()
  expect(screen.getByLabelText('Bot Secret')).toHaveValue('')
  expect(screen.getByRole('checkbox', { name: 'Chat history' })).not.toBeChecked()
  click('Check WeCom access')
  await screen.findByText('企微身份说明（示例）')
  expect(screen.getByLabelText('Name')).toHaveValue('企微新名称')
  expect(screen.getByRole('button', { name: '企微新名称' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  expect(screen.queryByRole('option', { name: 'List group chats' })).toBeNull()
  fireEvent.change(screen.getByRole('combobox', { name: 'Choose a read operation' }), { target: { value: 'doc' } })
  click('Test query')
  await screen.findByText(/Query succeeded/)
  expect(requests['POST /api/bots/new/wecom/authorization']).toEqual({ service: 'doc' })
  const mail = screen.getByRole('checkbox', { name: 'Mail' })
  fireEvent.change(screen.getByLabelText('Introduction'), { target: { value: 'Temporary public text' } })
  fireEvent.click(mail)
  expect(screen.queryByRole('option', { name: 'Search mail subjects' })).toBeNull()
  const fields = mail.closest<HTMLElement>('.overflow-y-auto')!
  for (const width of [360, 581, 740, 1024]) {
    container.style.width = width + 'px'
    expect(fields.scrollWidth).toBeLessThanOrEqual(fields.clientWidth)
  }
  click('Save')
  expect(requests['PUT /api/bots/new']).not.toHaveProperty('name')
  expect(requests['PUT /api/bots/new']).not.toHaveProperty('channelSettings.wecom.botName')
  expect(JSON.stringify(requests['PUT /api/bots/new'])).not.toContain('Temporary public text')
  expect(requests['PUT /api/bots/new']).toMatchObject({ channelSettings: { wecom: { disabledServices: ['chat', 'mail'], botSecret: true } } })
  expect(requests['GET /api/bots/new/channels/wecom/credentials']).toBeUndefined()
}, 12000)

it('refreshes only the selected bot on entry and keeps the last name and unrelated edits on failure', async () => {
  const refreshes: string[] = []
  const names = ['Support team', 'Customer support', undefined, 'Support desk']
  vi.mocked(fetch).mockImplementation(async (path, init) => {
    refreshes.push(String(path))
    expect(JSON.parse(String(init?.body))).toEqual({ nameOnly: true, syncNameFor: bot.channelSettings.wecom!.botId })
    const botName = names.shift()
    return botName ? Response.json({ verified: true, botName }) : new Response(null, { status: 502 })
  })
  useBotStore.setState({ bots: [bot, { ...bot, name: 'Local', id: 'local', channelSettings: {} }] })
  renderSettings()
  click('Bots')
  await screen.findByRole('button', { name: 'Support team' })
  expect(screen.queryByPlaceholderText('My Bot')).toBeNull()
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  click('Local')
  expect(screen.getByPlaceholderText('My Bot')).toHaveValue('Local')
  click('Support team')
  await screen.findByRole('button', { name: 'Customer support' })
  click('Channels')
  expect(screen.queryByText('Bot alias (Comate only)')).toBeNull()
  fireEvent.change(screen.getByDisplayValue('example-corp-12345'), { target: { value: 'keep my draft' } })
  click('Refresh name from WeCom')
  await screen.findByText(/Showing the saved name/)
  await waitFor(() => expect(screen.getByRole('button', { name: 'Customer support' })).toBeVisible())
  click('Refresh name from WeCom')
  await screen.findByRole('button', { name: 'Support desk' })
  expect(screen.getByDisplayValue('keep my draft')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  click('Cancel')
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Support desk' })).toBeVisible()
  expect(refreshes).toEqual(Array(4).fill('/api/bots/support/wecom/authorization'))
})

it('ignores a late WeCom response after switching bots', async () => {
  let resolve!: (response: Response) => void
  vi.mocked(fetch).mockImplementationOnce(() => new Promise(r => { resolve = r }))
    .mockImplementationOnce(async () => Response.json({ verified: true, botName: 'New review' }))
  renderSettings()
  click('Bots')
  click('Review')
  await screen.findByRole('button', { name: 'New review' })
  await act(async () => resolve(Response.json({ verified: true, botName: 'Obsolete' })))
  click('Channels')
  await screen.findByText('New review', { selector: 'span.text-text-primary' })
  expect(useBotStore.getState().bots.map(b => b.name)).toEqual(['Support', 'New review'])
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
})

it('reopens WeCom setup, copies only the edited drafts and stages local restrictions without changing a bot', async () => {
  const launch = vi.fn().mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue(undefined)
  vi.stubGlobal('comate', { openWecom: launch })
  const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined)
  const updateBot = vi.fn()
  useBotStore.setState({ updateBot })
  renderSettings()
  click('Bots')
  click('Channels')
  const showGuide = 'WeCom profile and usage mode'
  expect(screen.getByRole('button', { name: showGuide })).toHaveAttribute('aria-expanded', 'false')
  click('Open WeCom')
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not launch WeCom')
  expect(screen.getByRole('button', { name: showGuide })).toHaveAttribute('aria-expanded', 'true')
  click('Open WeCom')
  await screen.findByText(/In WeCom, open Workbench/)
  expect(launch.mock.calls).toEqual([[], []])
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Help desk' } })
  fireEvent.change(screen.getByLabelText('Introduction'), { target: { value: 'Ask me a question' } })
  click('Copy Name')
  await screen.findByRole('button', { name: 'Copied Name' })
  click('Copy Introduction')
  await screen.findByRole('button', { name: 'Copied Introduction' })
  expect(write.mock.calls).toEqual([['Help desk'], ['Ask me a question']])
  write.mockRejectedValueOnce(new Error('clipboard unavailable'))
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'New value' } })
  click('Copy Name')
  expect(await screen.findByRole('alert')).toHaveTextContent('copy it manually')
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  click('Keep only messages and files in Comate')
  await waitFor(() => expect(screen.getByText(/Select Save at the bottom/)).toBeVisible())
  expect(screen.getByText('0 / 13 enabled in Comate')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  expect(updateBot).not.toHaveBeenCalled()
  click('Cancel')
  expect(screen.getByText('13 / 13 enabled in Comate')).toBeVisible()
  click('Review')
  click('Channels')
  click(showGuide)
  await screen.findByText(/Showing the saved name/)
  expect(screen.getByLabelText('Introduction')).not.toHaveValue('Ask me a question')
})

it('invalidates the previous QR code on refresh and cancels the new one on Escape', async () => {
  const cancelled: string[] = []
  let issued = 0
  vi.mocked(fetch).mockImplementation(async (path, options) => {
    if (path === '/api/bots/support/wecom/authorization') return Response.json({ verified: true, botName: 'Support' })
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

it('covers the viewport when switching bots or deleting one, and closes only the top dialog', async () => {
  const { onClose } = renderSettings()
  click('Bots')
  await screen.findByText(/Showing the saved name/)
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

it('keeps QR actions separate and visible while a long bot list scrolls or narrows', async () => {
  const bots = Array.from({ length: 20 }, (_, index) => ({
    ...bot, id: 'test-' + index, name: 'Team ' + index, channelSettings: {},
  }))
  useBotStore.setState({ bots })
  const { container } = renderSettings()
  click('Bots')
  const first = screen.getByRole('button', { name: 'Team 0' })
  const last = screen.getByRole('button', { name: 'Team 19' })
  const list = first.parentElement!
  const actions = screen.getByRole('group', { name: 'Scan to create' })
  const create = screen.getByRole('button', { name: 'Scan to create a WeCom bot' })
  expect(getComputedStyle(first).backgroundColor).not.toBe(getComputedStyle(create).backgroundColor)
  const top = actions.getBoundingClientRect().top
  expect(list.scrollHeight).toBeGreaterThan(list.clientHeight)
  list.scrollTop = list.scrollHeight
  expect(actions.getBoundingClientRect().top).toBe(top)
  click('Team 19')
  await waitFor(() => expect(last).toHaveAttribute('aria-current', 'true'))
  for (const width of [1024, 662, 360]) {
    container.style.width = width + 'px'
    await waitFor(() => {
      const row = last.getBoundingClientRect()
      const area = list.getBoundingClientRect()
      expect(row.top).toBeGreaterThanOrEqual(area.top - 1)
      expect(row.bottom).toBeLessThanOrEqual(area.bottom + 1)
      expect(actions.getBoundingClientRect().top).toBeGreaterThanOrEqual(area.bottom - 1)
    })
    expect(actions.scrollWidth).toBeLessThanOrEqual(actions.clientWidth)
  }
  container.style.height = '610px'
  const search = screen.getByRole('textbox', { name: /Search bots/ })
  fireEvent.change(search, { target: { value: 'Team 1' } })
  fireEvent.keyDown(search, { key: 'Enter' })
  await waitFor(() => {
    expect(first).not.toBeInTheDocument()
    expect(list.clientHeight).toBeGreaterThanOrEqual(last.offsetHeight)
    expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(list.getBoundingClientRect().bottom + 1)
  })
})

it('fits channel credentials to the available panel width independently of the window', async () => {
  vi.mocked(fetch).mockImplementation(async () => Response.json({ verified: true, botName: 'Support'.repeat(12) }))
  const { container } = renderSettings()
  click('Bots')
  await screen.findByRole('button', { name: 'Support'.repeat(12) })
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
