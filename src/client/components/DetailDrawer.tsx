import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { Workflow as WorkflowIcon, X } from 'lucide-react'

import { useChatStore } from '../stores/chat-store'
import { getWorkflowPhaseIndex, getCurrentPhaseTitle } from '../lib/workflow-utils'
import { cn } from './ui/utils'
import SubagentBriefStatus from './SubagentBriefStatus'

/* ------------------------------------------------------------------ */
/*  Shell                                                              */
/* ------------------------------------------------------------------ */

const MIN_WIDTH = 300
const MAX_WIDTH = 800
const DRAWER_ANIMATION_DURATION_MS = 200
const FOCUSABLE_SELECTOR =
  'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'

interface DetailDrawerProps {
  runId: string
  sessionId: string
  width: number
  onWidthChange: (width: number) => void
  onClose: () => void
}

export default function DetailDrawer({
  runId,
  sessionId,
  width,
  onWidthChange,
  onClose,
}: DetailDrawerProps) {
  const { t } = useTranslation('chat')
  const asideRef = useRef<HTMLElement>(null)
  const previouslyFocused = useRef<HTMLElement | null>(null)
  const closeTimerRef = useRef<number | null>(null)
  const [isClosing, setIsClosing] = useState(false)

  const handleClose = useCallback(() => {
    if (isClosing) return
    const prefersReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (prefersReducedMotion) {
      onClose()
      return
    }

    setIsClosing(true)
    closeTimerRef.current = window.setTimeout(onClose, DRAWER_ANIMATION_DURATION_MS)
  }, [isClosing, onClose])

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (isClosing) return
    previouslyFocused.current = (document.activeElement as HTMLElement) ?? null
    const aside = asideRef.current
    aside?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        handleClose()
        return
      }
      if (e.key !== 'Tab' || !aside) return
      const focusable = Array.from(aside.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      previouslyFocused.current?.focus?.()
    }
  }, [runId, isClosing, handleClose])

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault()
      const startX = e.clientX
      const startWidth = width
      const handleMouseMove = (moveEvent: MouseEvent) => {
        const delta = startX - moveEvent.clientX
        onWidthChange(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, startWidth + delta)))
      }
      const handleMouseUp = () => {
        document.removeEventListener('mousemove', handleMouseMove)
        document.removeEventListener('mouseup', handleMouseUp)
        document.body.style.userSelect = ''
        document.body.style.cursor = ''
      }
      document.body.style.userSelect = 'none'
      document.body.style.cursor = 'col-resize'
      document.addEventListener('mousemove', handleMouseMove)
      document.addEventListener('mouseup', handleMouseUp)
    },
    [width, onWidthChange],
  )

  const title = t('workflow')
  const drawerStyle = {
    width,
    '--detail-drawer-width': `${width}px`,
  } as CSSProperties

  return (
    <aside
      ref={asideRef}
      tabIndex={-1}
      role="dialog"
      aria-label={title}
      aria-hidden={isClosing || undefined}
      data-state={isClosing ? 'closing' : 'open'}
      className={cn(
        'relative flex h-full flex-shrink-0 flex-col overflow-hidden border-l border-border bg-surface outline-none',
        isClosing ? 'animate-detail-drawer-exit' : 'animate-detail-drawer-enter',
        'motion-reduce:animate-none',
      )}
      style={drawerStyle}
      {...(isClosing ? { inert: 'true' } : {})}
    >
      <div
        className="absolute bottom-0 left-0 top-0 z-10 w-1 cursor-col-resize transition-colors hover:bg-accent/50"
        onMouseDown={handleMouseDown}
      />

      {/* Header */}
      <div className="flex flex-shrink-0 items-center gap-2 border-b border-border/50 px-3 py-3">
        <WorkflowIcon className="size-4 shrink-0 text-text-tertiary" />
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-text-primary">
          {title}
        </span>
        <span aria-live="polite" className="sr-only">
          {title}
        </span>
        <button
          type="button"
          onClick={handleClose}
          aria-label={t('close')}
          title={t('close')}
          className="rounded-md p-1.5 text-text-tertiary transition-colors hover:bg-surface-hover hover:text-text-secondary"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <WorkflowBody runId={runId} sessionId={sessionId} />
      </div>
    </aside>
  )
}

function WorkflowBody({
  runId,
  sessionId,
}: {
  runId: string
  sessionId: string
}) {
  const { t } = useTranslation('chat')
  const workflow = useChatStore((s) =>
    (s.workflows?.[sessionId] || []).find((w) => w.runId === runId),
  )

  if (!workflow) {
    return (
      <div className="flex h-full items-center justify-center p-4 text-sm text-text-secondary">
        {t('workflowNoData')}
      </div>
    )
  }

  const currentPhaseIndex = getWorkflowPhaseIndex(workflow)

  return (
    <div className="h-full overflow-y-auto p-4">
      {workflow.summary && (
        <div className="mb-3 text-sm text-text-secondary">{workflow.summary}</div>
      )}
      {workflow.error && (
        <div className="mb-3 rounded-md border border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive">
          {workflow.error}
        </div>
      )}

      {/* Phases */}
      <div className="mb-4">
        <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-text-tertiary">
          {t('workflowDetailPhases')}
        </h3>
        {workflow.phases.length === 0 ? (
          <div className="text-xs text-text-tertiary">
            {getCurrentPhaseTitle(workflow) || '-'}
          </div>
        ) : (
          <ol className="flex flex-col gap-2">
            {workflow.phases.map((phase, idx) => (
              <li
                key={idx}
                className={cn(
                  'rounded-md border p-2 text-sm',
                  idx === currentPhaseIndex
                    ? 'border-warning/30 bg-warning/5 text-text-primary'
                    : idx < currentPhaseIndex
                      ? 'border-border/50 bg-surface-hover/30 text-text-secondary'
                      : 'border-border bg-surface text-text-secondary',
                )}
              >
                <div className="font-medium">{phase.title}</div>
                {phase.detail && (
                  <div className="mt-0.5 text-xs text-text-tertiary">{phase.detail}</div>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>

      {/* Subagents */}
      <div>
        <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-text-tertiary">
          {t('workflowDetailSubagents')}
        </h3>
        {workflow.subagents.length === 0 ? (
          <div className="text-xs text-text-tertiary">-</div>
        ) : (
          <div className="flex flex-col gap-2">
            {workflow.subagents.map((subagent) => (
              <SubagentBriefStatus
                key={subagent.parentToolUseId}
                sessionId={sessionId}
                fallback={subagent}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
