import { memo, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot, ChevronDown, ChevronRight, CircleAlert, LoaderCircle, MessageSquare } from 'lucide-react'

import { getSubagentInput, isAsyncPlaceholder } from '../lib/subagent-display'
import { detectStructuredReport } from '../lib/structured-report'
import { useChatStore, type SubagentMessage } from '../stores/chat-store'
import { adaptSubagentMessage, buildResultMap, type RenderablePart } from './chat-message-adapter'
import { agentItem, itemLabel, stepIcon, type AgentItem } from './process-timeline'
import type { TimelineExpansion } from './use-timeline-expansion'
import CompactableText from './ai-elements/compactable-text'
import { MessageResponse } from './ai-elements/message'
import { StructuredReport } from './ai-elements/structured-report'
import ToolInvocationBody from './ToolInvocationBody'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible'
import { cn } from './ui/utils'

const RECENT = 2
type Step = {
  key: string
  part: Extract<RenderablePart, { type: 'tool_use' | 'thinking' | 'text' }>
  result?: AgentItem['result']
}

// Results can arrive out of order in separate user messages. Count the call
// once, in launch order, and keep the final answer outside the step limit.
function collectSteps(messages: SubagentMessage[], live: boolean) {
  const results = buildResultMap(messages)
  const steps: Step[] = []
  const prompts: string[] = []
  for (const message of messages) {
    if (message.role === 'user') {
      for (const part of message.parts) {
        if (part.type === 'text' && part.text.trim()) prompts.push(part.text)
      }
      continue
    }
    const adapted = adaptSubagentMessage(message, live)
    adapted.parts.forEach((part, index) => {
      if (part.type === 'tool_use') {
        steps.push({ key: 'tool:' + part.toolUseId, part, result: results.get(part.toolUseId) })
      } else if ((part.type === 'thinking' || part.type === 'text') && part.text.trim()) {
        steps.push({ key: message.id + ':' + index, part })
      }
    })
  }
  const last = steps.at(-1)?.part
  const answer = last?.type === 'text' ? last.text : undefined
  if (answer) steps.pop()
  return { steps, answer, prompt: prompts.join('\n\n') }
}

function AgentText({ text, expanded, onToggle }: { text: string; expanded: boolean; onToggle: () => void }) {
  const { t } = useTranslation('chat')
  const report = useMemo(() => detectStructuredReport(text), [text])
  if (report) return <StructuredReport raw={text} {...report} />
  const long = text.length > 240 || text.split('\n', 5).length > 4
  return (
    <>
      {long && !expanded
        ? <div className="line-clamp-4 whitespace-pre-wrap">{text.slice(0, 240).trimEnd()}…</div>
        : <CompactableText>{text}</CompactableText>}
      {long && (
        <button type="button" aria-expanded={expanded} onClick={onToggle} className="py-1 text-accent hover:underline">
          {expanded ? t('collapseUserPrompt') : t('timeline.expandOutput')}
        </button>
      )}
    </>
  )
}

interface Props {
  item: AgentItem
  sessionId: string
  expansion: TimelineExpansion
}

function NestedAgent({ id, part, result, sessionId, expansion }: Omit<Props, 'item'> & Pick<AgentItem, 'part' | 'result'> & { id: string }) {
  const agent = useChatStore(s => s.subagents[sessionId]?.find(child => child.parentToolUseId === part.toolUseId))
  const child = agentItem(part, result, agent, false)
  return <SubagentConversation item={{ ...child, key: id }} sessionId={sessionId} expansion={expansion} />
}

function SubagentConversation({ item, sessionId, expansion }: Props) {
  const { t } = useTranslation('chat')
  const { details, setStepOpen } = expansion
  const { agent, live, result } = item
  const { steps, answer, prompt: transcriptPrompt } = useMemo(
    () => collectSteps(agent?.messages ?? [], live), [agent?.messages, live],
  )
  const prompt = getSubagentInput(item.part.input).prompt || transcriptPrompt
  const failed = item.status === 'error'
  const output = isAsyncPlaceholder(result) ? undefined : result?.output.trim()
  const moreKey = item.key + ':all'
  const showAll = details.get(moreKey) ?? expansion.showAll
  const promptKey = item.key + ':prompt'
  const toggle = (key: string, open: boolean) => setStepOpen(key, open, item.key)

  return (
    <div className="min-w-0 space-y-0.5 break-words" data-testid="subagent-message-list">
      {[answer, output !== answer?.trim() && output].map((text, index) => {
        if (!text) return null
        const key = item.key + ':output:' + index
        return (
          <div key={key} className={cn('py-1 text-text-primary', failed && 'text-destructive')}>
            <AgentText text={text} expanded={!!details.get(key)} onToggle={() => toggle(key, !details.get(key))} />
          </div>
        )
      })}
      {!answer && !output && !steps.length && (
        <div className={cn('py-1', failed && 'text-destructive')}>
          {failed ? t('timeline.failed') : live ? t('timeline.running')
            : item.status === 'completed' ? t('subagentStatus.completed')
            : isAsyncPlaceholder(result) ? t('timeline.agentLaunched') : t('timeline.agentUnknown')}
        </div>
      )}
      {steps.map(({ part, key, result: stepResult }, index) => {
        const id = item.key + ':' + key
        const open = !!details.get(id)
        // A step opened by hand stays visible as more events arrive.
        if (!showAll && !open && index < steps.length - RECENT) return null
        const error = stepResult?.isError
        const running = live && part.type === 'tool_use' && !stepResult
        const Icon = error ? CircleAlert : running ? LoaderCircle : part.type === 'text' ? MessageSquare
          : part.type === 'tool_use' && part.toolName === 'Agent' ? Bot : stepIcon(part)
        const { name, target } = part.type === 'text'
          ? { name: part.text.slice(0, 120), target: undefined } : itemLabel(part, t)
        const label = target ? `${name} ${target}` : name
        return (
          <Collapsible key={id} open={open} onOpenChange={next => toggle(id, next)}>
            <CollapsibleTrigger asChild>
              <button
                type="button" title={label}
                className={cn('group/child flex min-h-7 w-full items-center gap-2 rounded px-1 text-left hover:bg-surface-hover/60', error && 'text-destructive')}
              >
                <Icon aria-hidden="true" className={cn('size-3.5 shrink-0', running && 'text-accent motion-safe:animate-spin')} />
                <span className="min-w-0 flex-1 truncate">{label}</span>
                {error && <span className="shrink-0">{t('timeline.failed')}</span>}
                <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 motion-safe:transition-transform group-aria-expanded/child:rotate-90" />
              </button>
            </CollapsibleTrigger>
            <CollapsibleContent className="animate-process-item max-h-[40vh] overflow-auto rounded-md bg-surface/60 p-2">
              {part.type !== 'tool_use' ? <MessageResponse>{part.text}</MessageResponse>
                : part.toolName === 'Agent' ? (
                  <NestedAgent id={id} part={part} result={stepResult} sessionId={sessionId} expansion={expansion} />
                ) : <ToolInvocationBody part={part} result={stepResult} />}
            </CollapsibleContent>
          </Collapsible>
        )
      })}
      <div className="flex flex-wrap items-center gap-x-3">
        {steps.length > RECENT && (
          <button type="button" className="flex min-h-7 items-center gap-1 px-1 text-accent hover:underline"
            aria-expanded={showAll} onClick={() => toggle(moreKey, !showAll)}>
            {showAll ? t('timeline.recentSteps', { count: RECENT }) : t('timeline.showSteps', { count: steps.length })}
            <ChevronDown aria-hidden="true" className={cn('size-3.5', showAll && 'rotate-180')} />
          </button>
        )}
        {prompt && (
          <button type="button" className="flex min-h-7 items-center gap-1 px-1 text-text-tertiary hover:underline"
            aria-expanded={!!details.get(promptKey)} onClick={() => toggle(promptKey, !details.get(promptKey))}>
            {t('prompt')}
            <ChevronDown aria-hidden="true" className={cn('size-3.5', details.get(promptKey) && 'rotate-180')} />
          </button>
        )}
      </div>
      {prompt && details.get(promptKey) && <div className="max-h-[40vh] overflow-auto whitespace-pre-wrap p-1">{prompt}</div>}
    </div>
  )
}

export default memo(SubagentConversation)
