import { describe, it } from 'node:test'
import assert from 'node:assert'
import { getSessionDisplayName, isBotSession } from './session-filter'
import type { ChatSession } from '../stores/chat-store'

function makeSession(overrides: Partial<ChatSession> = {}): ChatSession {
  return {
    id: 's1',
    workspaceId: 'ws1',
    name: 'Default Name',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  }
}

describe('isBotSession', () => {
  it('returns true for wecom and feishu sources', () => {
    assert.strictEqual(isBotSession('wecom'), true)
    assert.strictEqual(isBotSession('feishu'), true)
  })

  it('returns false for gui, undefined, and unknown sources', () => {
    assert.strictEqual(isBotSession('gui'), false)
    assert.strictEqual(isBotSession(undefined), false)
    assert.strictEqual(isBotSession('other'), false)
  })
})

describe('getSessionDisplayName', () => {
  it('prefers customTitle over summary and name', () => {
    const session = makeSession({ customTitle: 'Custom', summary: 'Summary', name: 'Name' })
    assert.strictEqual(getSessionDisplayName(session), 'Custom')
  })

  it('prefers summary when customTitle is absent', () => {
    const session = makeSession({ summary: 'Summary', name: 'Name' })
    assert.strictEqual(getSessionDisplayName(session), 'Summary')
  })

  it('falls back to name when nothing else is set', () => {
    const session = makeSession({ name: 'Name' })
    assert.strictEqual(getSessionDisplayName(session), 'Name')
  })

  it('strips the WeCom: prefix for wecom sessions', () => {
    const session = makeSession({ source: 'wecom', name: 'WeCom: Support Chat' })
    assert.strictEqual(getSessionDisplayName(session), 'Support Chat')
  })

  it('does not strip WeCom: for non-wecom sessions', () => {
    const session = makeSession({ source: 'gui', name: 'WeCom: Not WeCom' })
    assert.strictEqual(getSessionDisplayName(session), 'WeCom: Not WeCom')
  })
})
