import { Bot, ChevronRight, CircleAlert, CircleCheck, CircleDashed, LoaderCircle, ShieldQuestion } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useElapsed } from '../hooks/use-elapsed'
import { agentActivity, type AgentItem } from './process-timeline'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible'
import { cn } from './ui/utils'
import SubagentConversation from './SubagentConversation'
import type { TimelineExpansion } from './use-timeline-expansion'

interface AgentProps {
  sessionId: string
  expansion: TimelineExpansion
  pendingToolUseId?: string
  selected?: AgentItem
}

const rowClass = 'relative flex min-h-8 w-full min-w-0 items-center gap-2 rounded-md py-1 pr-1 text-left text-text-secondary transition-colors hover:bg-surface-hover/50 focus-visible:ring-2 focus-visible:ring-accent/40'

export function AgentRow({
  item, sessionId, expansion, selected, pendingToolUseId, standalone,
}: AgentProps & { item: AgentItem; standalone?: boolean }) {
  const { t } = useTranslation('chat')
  const { agent, part, live, startTime, endTime, status, agentType } = item
  const waiting = live && pendingToolUseId === part.toolUseId
  const elapsed = useElapsed(live || endTime !== undefined ? startTime : undefined, endTime, live)
  const failed = status === 'error'
  const done = status === 'completed'
  const background = status === 'async_launched' || status === 'running_in_background'
  const name = item.description || t('timeline.agent')
  const label = waiting ? t('timeline.waiting') : failed ? t('subagentStatus.error')
    : standalone && status === 'async_launched' ? t('subagentStatus.asyncLaunched')
    : done ? t('subagentStatus.completed') : background ? t(live ? 'subagentStatus.runningInBackground' : 'timeline.agentLaunched')
    : live ? t('timeline.running') : t('timeline.agentUnknown')
  const activity = live && !waiting && agent ? agentActivity(agent, t) : undefined
  const expanded = selected === item || (expansion.details.get(item.key) ??
    (expansion.showAll || (live && !waiting && !!agent?.messages.length)))
  const detail = [agentType !== name && agentType, activity || label].filter(Boolean).join(' · ')
  const Icon = waiting ? ShieldQuestion : failed ? CircleAlert : live ? LoaderCircle : done ? CircleCheck : CircleDashed
  const tone = waiting ? 'text-attention' : failed ? 'text-destructive' : live ? 'text-accent' : done ? 'text-success' : 'text-text-tertiary'
  return (
    <Collapsible open={expanded} onOpenChange={open => expansion.setStepOpen(item.key, open)} className="min-w-0">
      <CollapsibleTrigger asChild>
        <button
          type="button"
          className={cn(rowClass, 'group/agent', selected === item && 'bg-accent/10')}
          data-search-active={selected === item || undefined}
          title={`${name} · ${label}`}
        >
          <span className="relative z-10 flex h-5 w-4 shrink-0 items-center bg-work">
            <Icon aria-hidden="true" className={cn('size-4', tone, live && !waiting && 'motion-safe:animate-spin')} />
          </span>
          <span className="min-w-0 flex-1">
            <span className={cn('block truncate', failed && 'text-destructive', expanded && 'text-text-primary')}>{name}</span>
            {live && !expanded && !standalone && (
              <span className={cn('block truncate text-xs text-text-tertiary', waiting && tone)}>{detail}</span>
            )}
          </span>
          <span aria-live="polite" className={cn('inline-flex truncate text-xs', tone,
            !standalone && (done || (live && !expanded)) && 'sr-only')}>{label}</span>
          {agent && (standalone || (done && agent.toolCount > 0)) && (
            <span className="truncate text-xs text-text-tertiary">{t('toolCount', { count: agent.toolCount })}</span>
          )}
          {elapsed && <span className="shrink-0 text-xs tabular-nums text-text-tertiary">{elapsed}</span>}
          <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-text-tertiary motion-safe:transition-transform group-aria-expanded/agent:rotate-90" />
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent className={cn(
        'animate-process-item mb-2 ml-[7px] min-w-0 border-l border-border pl-3 text-xs text-text-secondary',
        live && 'border-accent/40', failed && 'border-destructive/40',
      )}>
        <SubagentConversation item={item} sessionId={sessionId} expansion={expansion} />
      </CollapsibleContent>
    </Collapsible>
  )
}

interface GroupProps extends AgentProps {
  items: AgentItem[]
  open: boolean
  onOpenChange: (open: boolean) => void
}

function AgentGroup({ items, open, onOpenChange, ...rowProps }: GroupProps) {
  const { t } = useTranslation('chat')
  const live = items.some(item => item.live)
  const completed = items.filter(item => item.status === 'completed').length
  const failed = items.filter(item => item.status === 'error').length
  const done = completed === items.length
  const end = Math.max(...items.map(item => item.endTime ?? 0)) || undefined
  const elapsed = useElapsed(live || end ? items[0].startTime : undefined, end, live)
  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <CollapsibleTrigger asChild>
        <button type="button" className={cn(rowClass, 'group/agents')}>
          <span className="relative z-10 flex h-5 w-4 shrink-0 items-center bg-work">
            <Bot aria-hidden="true" className={cn('size-4', live && 'text-accent', failed > 0 && 'text-destructive')} />
          </span>
          <span className="truncate">
            {done ? t('timeline.agentsDone', { count: completed }) : t('timeline.agentGroup')}
          </span>
          {failed > 0 && <span className="truncate text-xs text-destructive">{t('timeline.agentsFailed', { count: failed })}</span>}
          <span className="ml-auto flex shrink-0 items-center gap-2 text-xs tabular-nums text-text-tertiary">
            {!done && <span>{t('workflowSubagentCount', { completed, total: items.length })}</span>}
            {elapsed}
          </span>
          <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-text-tertiary motion-safe:transition-transform group-aria-expanded/agents:rotate-90" />
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent className="animate-process-item ml-6">
        {items.map(item => <AgentRow key={item.key} item={item} {...rowProps} />)}
      </CollapsibleContent>
    </Collapsible>
  )
}

export default function AgentTimelineStep(props: GroupProps) {
  if (props.items.length === 1) return <AgentRow item={props.items[0]} {...props} />
  return <AgentGroup {...props} />
}
