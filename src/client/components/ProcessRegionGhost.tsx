import { memo, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle, ChevronRight, CircleCheck, History, LoaderCircle, ShieldQuestion } from 'lucide-react'

import { useElapsed } from '../hooks/use-elapsed'
import { truncateStart } from './tool-renderers/path-utils'
import { ghostLatestLabel } from './process-region-ghost-label'
import type { ProcessRegion } from './message-grouping'
import type { RenderablePart } from './chat-message-adapter'
import { cn } from './ui/utils'

interface ProcessRegionGhostProps {
  region: ProcessRegion
  hasError: boolean
  onOpen: () => void
  expanded?: boolean
  running?: boolean
  waiting?: boolean
  summary?: string
  endTime?: number
}

function findFirstTimestamp(timestamps: (number | undefined)[]): number | undefined {
  for (let i = 0; i < timestamps.length; i++) {
    if (timestamps[i] !== undefined) return timestamps[i]
  }
  return undefined
}

function findLastTimestamp(timestamps: (number | undefined)[]): number | undefined {
  for (let i = timestamps.length - 1; i >= 0; i--) {
    if (timestamps[i] !== undefined) return timestamps[i]
  }
  return undefined
}

/** A stable key for the latest part so a new step remounts and replays the slide-in. */
function latestKey(part: RenderablePart): string {
  if (part.type === 'tool_use') return `tool-${part.toolUseId}`
  if (part.type === 'thinking') return 'thinking'
  return part.type
}

// Mirror FilePath's default cap so a long path left-truncates to its filename.
const PATH_DISPLAY_MAX = 40

/** The compact timeline header owns the clock so ticks never re-render open tool details. */
function ProcessRegionGhost({
  region, hasError, onOpen, expanded, running, waiting, summary, endTime: resultEnd,
}: ProcessRegionGhostProps) {
  const { t } = useTranslation('chat')
  const latest = region.latest
  const isStreaming = running ?? ('isStreaming' in latest && latest.isStreaming)

  const info = ghostLatestLabel(latest)
  const toolName = info.kind === 'tool' ? info.name : undefined
  const thinkingLabel = t('displayMode.thinking')
  // While the latest tool streams, its input is incomplete ({}) — show the name
  // only and reveal the parameter once the input lands (KTD4).
  const value = info.kind === 'tool' && latest.type === 'tool_use' && !latest.isStreaming ? info.value : undefined
  const displayValue =
    value !== undefined && info.kind === 'tool' && info.truncate === 'keep-tail'
      ? truncateStart(value, PATH_DISPLAY_MAX)
      : value
  const nameLabel = info.kind === 'thinking' ? thinkingLabel : (toolName ?? latest.type)
  // The aria string carries the full parameter (pre-truncation) for screen readers.
  const label = value !== undefined && toolName ? `${toolName} ▸ ${value}` : nameLabel

  const stepCount = region.parts.length

  const startTime = findFirstTimestamp(region.timestamps)
  const endTime = isStreaming ? undefined : resultEnd ?? findLastTimestamp(region.timestamps)
  const duration = useElapsed(startTime, endTime, isStreaming)
  const durationPlaceholder = t('displayMode.durationPlaceholder')
  const lessThanOneSecond = t('displayMode.durationLessThanOneSecond')
  const displayDuration = duration === '0s' ? lessThanOneSecond : duration

  // Throttle live duration announcements so screen readers are not interrupted
  // every second while a region is streaming.
  const durationRef = useRef(duration)
  const [announcedDuration, setAnnouncedDuration] = useState(duration)
  useEffect(() => {
    durationRef.current = duration
  }, [duration])
  useEffect(() => {
    if (!isStreaming) {
      setAnnouncedDuration(durationRef.current)
      return
    }
    setAnnouncedDuration(durationRef.current)
    const id = setInterval(() => {
      setAnnouncedDuration(durationRef.current)
    }, 5000)
    return () => clearInterval(id)
  }, [isStreaming])
  const displayAnnounced =
    announcedDuration === '0s' ? lessThanOneSecond : announcedDuration

  const ariaLabel = t('displayMode.ghostLabel', { count: stepCount, latest: summary ?? label })
  const Icon = waiting ? ShieldQuestion : isStreaming ? LoaderCircle : hasError ? AlertCircle : summary ? CircleCheck : History
  return (
    <button
      type="button"
      aria-expanded={expanded}
      aria-label={ariaLabel}
      title={ariaLabel}
      onClick={event => {
        const selection = window.getSelection()
        if (selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode)) return
        onOpen()
      }}
      data-testid="process-region-ghost"
      data-error={hasError ? 'true' : undefined}
      className="inline-flex min-h-7 min-w-0 max-w-full select-text items-center gap-1.5 rounded-md py-1 pr-1 text-left text-text-tertiary transition-colors hover:bg-surface-hover/60 hover:text-text-primary focus-visible:ring-2 focus-visible:ring-accent/40"
    >
      <Icon
        aria-hidden="true"
        className={cn(
          'size-4 shrink-0',
          waiting ? 'text-attention' : isStreaming ? 'text-accent motion-safe:animate-spin' :
            hasError ? 'text-destructive' : summary && 'text-success',
        )}
      />
      {summary ? (
        <span className={cn('truncate font-medium', waiting ? 'text-attention' : isStreaming ? 'text-text-primary' : hasError && 'text-destructive')}>
          {summary}
        </span>
      ) : (
        <span className="shrink-0 whitespace-nowrap tabular-nums">{t('displayMode.steps', { count: stepCount })}</span>
      )}
      <span aria-hidden="true">·</span>
      <span className="shrink-0 whitespace-nowrap text-xs tabular-nums text-text-tertiary" data-testid="duration-visible">
        {displayDuration ?? durationPlaceholder}
      </span>
      <span aria-live="polite" aria-atomic="true" className="sr-only" data-testid="duration-live">
        {displayAnnounced ?? durationPlaceholder}
      </span>
      {!summary && <span className="inline-flex min-w-0 items-center gap-1">
        <span aria-hidden="true">·</span>
        {/* Keyed by the latest step so each new step replays the slide-in. */}
        <span
          key={latestKey(latest)}
          className="inline-flex min-w-0 animate-slide-in-from-bottom items-center gap-1 motion-reduce:animate-none"
        >
          {displayValue !== undefined && toolName ? (
            <>
              <span>{toolName}</span>
              <span aria-hidden="true" className="text-text-tertiary/60">▸</span>
              <span className="min-w-0 truncate font-mono">{displayValue}</span>
            </>
          ) : (
            <span>{nameLabel}</span>
          )}
        </span>
      </span>}
      <ChevronRight className={cn('size-3.5 shrink-0 motion-safe:transition-transform', expanded && 'rotate-90')} aria-hidden="true" />
    </button>
  )
}

export default memo(ProcessRegionGhost)
