import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { handleWsEvent, useChatStore } from '../stores/chat-store'
import { isNotificationPermissionGranted, onNotificationAction, sendDesktopNotification } from './desktop-api'
import { initNotificationClickHandler } from './notifications'
import type { SchedulerRunEventPayload } from './scheduled-task-events'

vi.mock('./desktop-api')

function relay(data: Partial<SchedulerRunEventPayload>) {
  handleWsEvent(useChatStore.setState, useChatStore.getState, {
    type: 'event',
    eventType: 'scheduled_task_event',
    data: { workspaceId: 'workspace', taskId: 'task', taskName: 'nightly', sessionId: 'run', ...data },
  })
}

describe('scheduled task notifications', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('notifies on completion and opens the run session without fetching a task list', async () => {
    vi.stubGlobal('fetch', vi.fn())
    vi.mocked(isNotificationPermissionGranted).mockResolvedValue(true)
    const jump = vi.fn()
    initNotificationClickHandler(jump)
    relay({ kind: 'run-finished', status: 'succeeded', resultText: 'Summary ready' })

    await vi.waitFor(() => expect(sendDesktopNotification).toHaveBeenCalledWith({
      title: i18n.t('scheduledTasks:notify.runSucceeded', { name: 'nightly' }),
      body: 'Summary ready',
    }))
    vi.mocked(onNotificationAction).mock.calls[0][0]()
    expect(jump).toHaveBeenCalledWith('workspace', 'run')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('includes the failure reason in a failed run notification', async () => {
    vi.mocked(isNotificationPermissionGranted).mockResolvedValue(true)
    relay({ kind: 'run-finished', status: 'failed', reason: 'Offline' })
    await vi.waitFor(() => expect(sendDesktopNotification).toHaveBeenCalledWith({
      title: i18n.t('scheduledTasks:notify.runFailed', { name: 'nightly' }),
      body: 'Offline',
    }))
  })

  it('ignores draft, start and skipped events without network requests', async () => {
    vi.stubGlobal('fetch', vi.fn())
    relay({ kind: 'task-created' })
    relay({ kind: 'run-started' })
    relay({ kind: 'run-finished', status: 'skipped' })
    await Promise.resolve()
    expect(sendDesktopNotification).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })
})
