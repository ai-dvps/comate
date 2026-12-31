import { useChatStore } from '../stores/chat-store'
import type { SubagentState } from '../types/message'
import { AgentRow } from './AgentTimelineStep'
import { agentItem } from './process-timeline'
import { useTimelineExpansion } from './use-timeline-expansion'

interface SubagentBriefStatusProps {
  sessionId: string
  fallback: SubagentState
}

export default function SubagentBriefStatus({
  sessionId, fallback,
}: SubagentBriefStatusProps) {
  const { parentToolUseId } = fallback
  const agent = useChatStore(s => s.subagents[sessionId]?.find(sa => sa.parentToolUseId === parentToolUseId))
  const expansion = useTimelineExpansion()
  const item = agentItem({
    type: 'tool_use', toolName: 'Agent', toolUseId: parentToolUseId, input: undefined, isStreaming: false,
  }, undefined, agent ?? fallback, false)
  return (
    <div className="w-full min-w-0 text-sm">
      <AgentRow item={item} expansion={expansion} sessionId={sessionId} standalone />
    </div>
  )
}
