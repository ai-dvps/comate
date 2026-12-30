import { useChatStore } from '../stores/chat-store'
import type { MessagePart, SubagentState } from '../types/message'
import { AgentRow } from './AgentTimelineStep'
import { agentItem } from './process-timeline'
import { useTimelineExpansion } from './use-timeline-expansion'

interface SubagentBriefStatusProps {
  parentToolUseId: string
  sessionId: string
  input?: unknown
  result?: Extract<MessagePart, { type: 'tool_result' }>
  fallback?: SubagentState
}

// Linear messages and workflow details use the same inline task as the timeline.
export default function SubagentBriefStatus({
  parentToolUseId, sessionId, input, result, fallback,
}: SubagentBriefStatusProps) {
  const agent = useChatStore(s => s.subagents[sessionId]?.find(sa => sa.parentToolUseId === parentToolUseId))
  const expansion = useTimelineExpansion()
  const item = agentItem({
    type: 'tool_use', toolName: 'Agent', toolUseId: parentToolUseId, input, isStreaming: false,
  }, result, agent ?? fallback, false)
  return (
    <div className="w-full min-w-0 text-sm">
      <AgentRow item={item} expansion={expansion} sessionId={sessionId} standalone />
    </div>
  )
}
