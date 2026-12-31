import {
  isNotificationPermissionGranted,
  requestNotificationPermission,
  sendDesktopNotification,
  onNotificationAction,
} from './desktop-api';
import i18next from 'i18next';
import type { SchedulerRunEventPayload } from '@/lib/scheduled-task-events';

let permissionState: 'unknown' | 'granted' | 'denied' = 'unknown';

// Cache OS permission for this renderer so repeated completions only prompt once.
async function ensureNotificationPermission(): Promise<boolean> {
  if (permissionState === 'granted') return true;
  if (permissionState === 'denied') return false;
  try {
    if (await isNotificationPermissionGranted()) {
      permissionState = 'granted';
      return true;
    }
    const granted = await requestNotificationPermission();
    permissionState = granted ? 'granted' : 'denied';
    return granted;
  } catch {
    // The desktop bridge is absent in the plain browser.
    permissionState = 'denied';
    return false;
  }
}

let clickListenerReady = false;
let latestJump: { workspaceId: string; sessionId: string } | null = null;

/**
 * Register the notification-click handler once. The jump callback (KTD-4) is
 * supplied by the app shell so this module stays navigation-agnostic. When
 * several notifications arrive before a click, the latest run wins — noted
 * v1 simplification.
 */
export function initNotificationClickHandler(
  onJumpToSession: (workspaceId: string, sessionId: string) => void,
): void {
  if (clickListenerReady) return;
  clickListenerReady = true;
  void onNotificationAction(() => {
    if (latestJump) {
      onJumpToSession(latestJump.workspaceId, latestJump.sessionId);
      latestJump = null;
    }
  }).catch(() => {
    // Non-desktop environment; clicks are a no-op.
  });
}

/**
 * Send a desktop notification for a finished scheduled-task run. Clicking it
 * jumps to the run session when the run has a session id.
 */
export async function notifyRunFinished(event: SchedulerRunEventPayload): Promise<void> {
  if (event.kind !== 'run-finished') return;
  if (event.status !== 'succeeded' && event.status !== 'failed') return;
  if (!(await ensureNotificationPermission())) return;

  const body = (event.resultText ?? event.reason ?? '').trim();
  const titleKey = event.status === 'succeeded' ? 'notify.runSucceeded' : 'notify.runFailed';
  try {
    sendDesktopNotification({
      title: i18next.t(`scheduledTasks:${titleKey}`, { name: event.taskName }),
      body: body ? (body.length > 120 ? `${body.slice(0, 120)}…` : body) : undefined,
    });
  } catch {
    // Best-effort channel: a failed desktop notification must not break the run flow.
  }

  if (event.sessionId) {
    latestJump = { workspaceId: event.workspaceId, sessionId: event.sessionId };
  }
}
