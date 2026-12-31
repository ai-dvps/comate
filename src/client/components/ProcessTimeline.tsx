import { memo, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { ChevronRight, CircleAlert, ListTree, Shield } from 'lucide-react'
import type { MessageSearchMatch } from '../hooks/useMessageSearch'
import { formatDuration } from '../lib/time'
import { useChatStore } from '../stores/chat-store'
import AgentTimelineStep from './AgentTimelineStep'
import { MessageResponse } from './ai-elements/message'
import type { RenderablePart } from './chat-message-adapter'
import type { ProcessRegion } from './message-grouping'
import ProcessRegionGhost from './ProcessRegionGhost'
import {
  activeSummary, completedSummary, lineCounts, stepIcon, stepLabel, timelineSteps, type TimelineItem, type TimelineStep,
} from './process-timeline'
import ToolInvocationBody from './ToolInvocationBody'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible'
import { cn } from './ui/utils'
import { useTimelineExpansion } from './use-timeline-expansion'

interface Props {
  region: ProcessRegion
  sessionId: string
  resultMap: ReadonlyMap<string, Extract<RenderablePart, { type: 'tool_result' }>>
  executing?: boolean
  pendingToolUseId?: string
  autoApprovedTools?: Record<string, 'auto' | 'readonly'>
  currentMatch?: MessageSearchMatch | null
}

function matches(item: TimelineItem, match?: MessageSearchMatch | null) {
  return match && [item.part, item.result].some(part =>
    part?.sourceMessageId === match.messageId && part.sourcePartIndex === match.partIndex,
  )
}

function stepDuration(items: TimelineItem[]) {
  const start = items[0].part.timestamp
  if (start === undefined) return
  let end = start
  for (const item of items) {
    if (!item.result?.timestamp) return
    end = Math.max(end, item.result.timestamp)
  }
  return end > start ? formatDuration(end - start) : undefined
}

function StepDetails({ item, selected }: { item: TimelineItem; selected: boolean }) {
  const { part, result } = item
  return (
    <div
      data-search-active={selected || undefined}
      className={cn('min-w-0 p-2', selected && 'bg-accent/10')}
    >
      {part.type === 'thinking' ? (
        <MessageResponse className="text-text-secondary">{part.text}</MessageResponse>
      ) : (
        <>
          <div className="mb-1 font-mono text-xs text-text-tertiary">{part.meta?.displayName ?? part.toolName}</div>
          <ToolInvocationBody part={part} result={result} />
        </>
      )}
    </div>
  )
}

interface StepProps extends Pick<Props, 'autoApprovedTools' | 'currentMatch' | 'pendingToolUseId'> {
  step: TimelineStep
  running: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
}

function Step({ step, running, open, onOpenChange, autoApprovedTools, currentMatch, pendingToolUseId }: StepProps) {
  const { t } = useTranslation('chat')
  const { items, kind } = step
  const Icon = stepIcon(items[0].part)
  const { name, target } = stepLabel(step, t)
  const diff = useMemo(() => lineCounts(items[0]), [items])
  const error = items.some(item => item.result?.isError)
  const waiting = items.some(({ part, result }) => part.type === 'tool_use' && !result && part.toolUseId === pendingToolUseId)
  const live = running && items.some(({ part, result }) => part.type === 'thinking' ? part.isStreaming : !result)
  const approved = items.some(({ part }) => part.type === 'tool_use' && autoApprovedTools?.[part.toolUseId])
  const status = error ? t('timeline.failed') : waiting ? t('timeline.waiting') : live ? t('timeline.running') : stepDuration(items)
  const tone = error ? 'text-destructive' : waiting ? 'text-attention' : live ? 'text-accent' : undefined
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className="relative">
      <CollapsibleTrigger asChild>
        <button
          type="button"
          title={target ? `${name} ${target}` : name}
          onClick={event => {
            const selection = window.getSelection()
            if (selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode)) event.preventDefault()
          }}
          className={cn(
            'group/step relative flex min-h-8 w-full min-w-0 select-text items-center gap-2 rounded-md py-1 pr-1 text-left text-text-secondary transition-colors',
            'hover:bg-surface-hover/50 focus-visible:ring-2 focus-visible:ring-accent/40',
            tone,
          )}
        >
          <span className="relative z-10 flex h-5 w-4 shrink-0 items-center bg-work">
            <Icon className="size-4" aria-hidden="true" />
          </span>
          <span className="max-w-[55%] shrink-0 truncate">{name}</span>
          {target && (
            <span className={cn('min-w-0 truncate', kind === 'think' || items.length > 1
              ? 'text-text-tertiary' : 'font-mono text-text-primary', tone)}>
              {target}
            </span>
          )}
          {diff && (
            <span className="inline-flex shrink-0 gap-1 font-mono text-xs">
              {diff.added > 0 && <span className="text-success">+{diff.added}</span>}
              {diff.removed > 0 && <span className="text-destructive">−{diff.removed}</span>}
            </span>
          )}
          {approved && <span title={t('autoApproved')}><Shield className="size-3.5 text-text-tertiary" aria-label={t('autoApproved')} /></span>}
          <span className={cn('ml-auto shrink-0 whitespace-nowrap text-xs tabular-nums text-text-tertiary', tone)}>{status}</span>
          <ChevronRight className="size-3.5 shrink-0 text-text-tertiary motion-safe:transition-transform group-aria-expanded/step:rotate-90" aria-hidden="true" />
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent
        data-tool-content=""
        className="animate-process-item mb-1 ml-6 max-h-[40vh] divide-y divide-border overflow-y-auto rounded-md bg-surface/60"
      >
        {items.map(item => <StepDetails key={item.key} item={item} selected={!!matches(item, currentMatch)} />)}
      </CollapsibleContent>
    </Collapsible>
  )
}

function ProcessTimeline({
  region, sessionId, resultMap, executing, pendingToolUseId, autoApprovedTools, currentMatch,
}: Props) {
  const { t } = useTranslation('chat')
  const agentIds = useMemo(() => new Set(region.parts.flatMap(part =>
    part.type === 'tool_use' && part.toolName === 'Agent' ? [part.toolUseId] : [],
  )), [region])
  const agents = useChatStore(useShallow(state => agentIds.size
    ? state.subagents[sessionId]?.filter(agent => agentIds.has(agent.parentToolUseId))
    : undefined))
  const [showAll, setShowAll] = useState(false)
  const { steps, items, endTime, errors, pending } = useMemo(
    () => timelineSteps(region, resultMap, agents ?? [], !!executing, !showAll), [region, resultMap, agents, executing, showAll],
  )
  // Undefined follows the lifecycle of this region. Explicit choices survive
  // streaming updates, including new source messages merged into the turn.
  const [manualOpen, setManualOpen] = useState<boolean>()
  const expansion = useTimelineExpansion(showAll)
  const { details, setStepOpen } = expansion
  const { latest } = region
  const waiting = pending.some(({ part }) => part.type === 'tool_use' && part.toolUseId === pendingToolUseId)
  const running = waiting || (executing ?? ('isStreaming' in latest && latest.isStreaming))
  const liveAgents = pending.filter(item => item.kind === 'agent').length
  const thinking = latest.type === 'thinking' && latest.isStreaming
  const hit = currentMatch && steps.find(step => step.items.some(item => matches(item, currentMatch)))
  const pinned = steps.some(step => details.get(step.key) ??
    (step.kind === 'agent' && step.items.some(item => details.get(item.key))))
  const expanded = !!hit || (manualOpen ?? (pinned || (running && !(thinking && items.length === 1))))
  const active = pending.at(-1)
  const firstError = errors[0]
  let summary: string | undefined
  if (waiting) summary = t('timeline.waiting')
  else if (liveAgents && (!expanded || !running || (active?.kind === 'agent' && !thinking))) {
    const progress = t('timeline.agentsRunning', { count: liveAgents })
    summary = !expanded && items.length > liveAgents
      ? `${t('displayMode.steps', { count: items.length })} · ${progress}`
      : progress
  } else if (running && thinking) summary = t('displayMode.thinking')
  else if (running && active) summary = activeSummary(active, t)
  else if (running) summary = t('timeline.processing')
  else if (errors.length) {
    const key = errors.every(item => item.kind === 'agent') ? 'timeline.agentsFailed' : 'timeline.failureCount'
    summary = t(key, { count: errors.length })
  } else summary = completedSummary(items, t)

  return (
    <div className="not-prose min-w-0 w-full">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <ProcessRegionGhost
          region={region}
          hasError={errors.length > 0}
          expanded={expanded}
          running={running || liveAgents > 0}
          waiting={waiting}
          summary={summary}
          endTime={endTime}
          onOpen={() => setManualOpen(!expanded)}
        />
        {expanded && (
          <button
            type="button"
            title={showAll ? t('common:shell.compactSteps') : t('timeline.allSteps')}
            aria-expanded={showAll}
            onClick={() => { setManualOpen(true); setShowAll(current => !current) }}
            className="steps-control inline-flex shrink-0 items-center gap-1 rounded-md p-1 text-xs text-text-tertiary hover:bg-surface-hover hover:text-text-primary"
          >
            <ListTree aria-hidden="true" className="size-3.5" />
            {showAll ? t('common:shell.compactSteps') : t('timeline.allSteps')}
          </button>
        )}
      </div>
      <Collapsible open={expanded}>
        <CollapsibleContent className="animate-process-item">
        <div className="relative mt-1 text-[max(12px,0.93em)] before:absolute before:bottom-4 before:left-[7.5px] before:top-4 before:w-px before:bg-border">
          {steps.map(step => step.kind === 'agent' ? (
            <AgentTimelineStep
              key={step.key}
              items={step.items}
              selected={hit === step ? step.items.find(item => matches(item, currentMatch)) : undefined}
              open={hit === step || (details.get(step.key) ?? (showAll || step.items.some(item => item.live || details.get(item.key))))}
              onOpenChange={open => setStepOpen(step.key, open)}
              expansion={expansion}
              sessionId={sessionId}
              pendingToolUseId={pendingToolUseId}
            />
          ) : (
            <Step
              key={step.key}
              step={step}
              open={hit === step || !!details.get(step.key)}
              onOpenChange={open => setStepOpen(step.key, open)}
              running={running}
              pendingToolUseId={pendingToolUseId}
              autoApprovedTools={autoApprovedTools}
              currentMatch={currentMatch}
            />
          ))}
        </div>
        </CollapsibleContent>
      </Collapsible>
      {firstError && (
        <button
          type="button"
          className="mt-1 flex max-w-full items-center gap-1.5 rounded py-1 text-left text-xs text-destructive hover:underline"
          onClick={() => {
            const failed = steps.find(step => step.items.some(item => item === firstError))
            if (failed) {
              setManualOpen(true)
              setStepOpen(failed.key, true)
              if (firstError.kind === 'agent') {
                setStepOpen(firstError.key, true)
                // Reveal the failing tool even when newer calls have displaced it.
                const messages = firstError.agent?.messages ?? []
                for (let i = messages.length - 1; i >= 0; i--) {
                  const error = messages[i].parts.find(part => part.type === 'tool_result' && part.isError)
                  if (error?.type !== 'tool_result') continue
                  setStepOpen(firstError.key + ':tool:' + error.toolUseId, true)
                  break
                }
              }
            }
          }}
        >
          <CircleAlert className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{firstError.kind === 'agent'
            ? firstError.description || t('timeline.agent')
            : firstError.result?.output.slice(0, 180).trim().split('\n', 1)[0] || t('timeline.failed')}</span>
          <span className="shrink-0">{t('timeline.showError')}</span>
        </button>
      )}
    </div>
  )
}

export default memo(ProcessTimeline)
