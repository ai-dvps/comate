import type { TFunction } from 'i18next'
import { Brain, FilePenLine, Files, Search, Terminal, Wrench } from 'lucide-react'
import { getSubagentDisplayState, getSubagentInput, isAsyncPlaceholder, type SubagentDisplayState } from '../lib/subagent-display'
import type { SubagentState } from '../types/message'
import type { RenderablePart } from './chat-message-adapter'
import type { ProcessRegion } from './message-grouping'
import { ghostLatestLabel } from './process-region-ghost-label'
import { basename, normalizePath, truncateStart } from './tool-renderers/path-utils'

type ToolCall = Extract<RenderablePart, { type: 'tool_use' }>
type ToolResult = Extract<RenderablePart, { type: 'tool_result' }>
type StepPart = ToolCall | Extract<RenderablePart, { type: 'thinking' }>
type Kind = 'think' | 'read' | 'search' | 'edit' | 'command' | 'tool'
const icons = { think: Brain, read: Files, search: Search, edit: FilePenLine, command: Terminal, tool: Wrench }

export function stepIcon(part: StepPart) {
  return icons[kindOf(part)]
}

interface StandardItem {
  part: StepPart
  result?: ToolResult
  key: string
  kind: Kind
}

export interface TimelineStep {
  items: StandardItem[]
  kind: Kind
  key: string
}

export interface AgentItem {
  kind: 'agent'
  key: string
  part: ToolCall
  result?: ToolResult
  agent?: SubagentState
  description?: string
  agentType?: string
  status: SubagentDisplayState | 'unknown'
  live: boolean
  startTime?: number
  endTime?: number
}

export type TimelineItem = StandardItem | AgentItem
interface AgentStep {
  kind: 'agent'
  key: string
  items: AgentItem[]
}

export function agentItem(
  part: ToolCall, result: ToolResult | undefined, agent: SubagentState | undefined, executing: boolean,
): AgentItem {
  const { description, agentType } = getSubagentInput(part.input)
  // A stopped turn with no result or child record has no known outcome.
  let status: AgentItem['status']
  if (result?.isError) status = 'error'
  else if (agent || result) status = getSubagentDisplayState(agent, result)
  else status = executing || part.isStreaming ? 'running' : 'unknown'
  // A historical dispatch receipt alone cannot tell us whether the agent
  // is still running. Keep it visible without starting a perpetual timer.
  const live = status === 'running' || status === 'running_in_background' ||
    (status === 'async_launched' && (!!agent || executing))
  return {
    kind: 'agent', key: 'agent:' + part.toolUseId, part, result, agent, status, agentType, live,
    description: description || agent?.description || agentType,
    startTime: agent?.startTime ?? part.timestamp,
    // An async tool result timestamps dispatch, not completion.
    endTime: agent?.endTime ?? (isAsyncPlaceholder(result) ? undefined : result?.timestamp),
  }
}

function kindOf(part: StepPart): Kind {
  if (part.type === 'thinking') return 'think'
  switch (part.toolName) {
    case 'Read': return 'read'
    case 'Glob':
    case 'Grep':
    case 'WebSearch': return 'search'
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
    case 'Write': return 'edit'
    case 'Bash': return 'command'
    default: return 'tool'
  }
}

// The first member anchors a group even as further calls and results arrive.
export function timelineSteps(
  region: ProcessRegion, results: ReadonlyMap<string, ToolResult>, agents: readonly SubagentState[], executing: boolean,
  groupTools = true,
) {
  const steps: (TimelineStep | AgentStep)[] = []
  const byId = new Map(agents.map(agent => [agent.parentToolUseId, agent]))
  const items: TimelineItem[] = []
  let group: AgentStep | undefined
  let groupEnd = 0
  let endTime: number | undefined
  region.parts.forEach((part, index) => {
    if (part.type !== 'thinking' && part.type !== 'tool_use') return
    const key = part.type === 'tool_use' ? 'tool:' + part.toolUseId : 'think:' + region.partIndices[index]
    const result = part.type === 'tool_use' ? results.get(part.toolUseId) : undefined
    if (part.type === 'tool_use' && part.toolName === 'Agent') {
      const item = agentItem(part, result, byId.get(part.toolUseId), executing)
      // Keep overlapping calls in launch order at their first timeline position.
      // Other tools may run between launches. Text starts a fresh region.
      const start = item.startTime
      const previous = group?.items.at(-1)
      const sameLaunch = previous && previous.part.sourceMessageId === part.sourceMessageId && previous.startTime === start
      if (!group || (!sameLaunch && start !== undefined && start >= groupEnd)) {
        group = { kind: 'agent', key, items: [] }
        steps.push(group)
        groupEnd = 0
      }
      group.items.push(item)
      groupEnd = Math.max(groupEnd, item.live ? Infinity : item.endTime ?? start ?? 0)
      items.push(item)
      const lastTime = item.endTime ?? start
      if (lastTime !== undefined && (endTime === undefined || lastTime > endTime)) endTime = lastTime
      return
    }
    const kind = kindOf(part)
    const item = { part, kind, key, result }
    items.push(item)
    const last = steps.at(-1)
    if (groupTools && last?.kind === kind && (kind === 'read' || kind === 'search')) {
      last.items.push(item)
    } else {
      steps.push({ kind, key, items: [item] })
    }
    for (const ts of [part.timestamp, result?.timestamp]) {
      if (ts !== undefined && (endTime === undefined || ts > endTime)) endTime = ts
    }
  })
  const errors = items.filter(item => item.kind === 'agent' ? item.status === 'error' : item.result?.isError)
  const pending = items.filter(item => item.kind === 'agent' ? item.live : item.part.type === 'tool_use' && !item.result)
  return { steps, items, endTime, errors, pending }
}

function filePaths(part: ToolCall): string[] {
  if (part.isStreaming || !part.input || typeof part.input !== 'object') return []
  const input = part.input as Record<string, unknown>
  const paths = Array.isArray(input.changes)
    ? input.changes.map(change => change?.path)
    : [input.file_path ?? input.notebook_path ?? input.path]
  return paths.filter((p): p is string => typeof p === 'string' && !!p).map(normalizePath)
}

function fileCount(items: TimelineItem[]) {
  return new Set(items.flatMap(({ part }) => part.type === 'tool_use' ? filePaths(part) : [])).size
}

export function itemLabel(part: StepPart, t: TFunction<'chat'>) {
  const kind = kindOf(part)
  if (part.type === 'thinking') {
    return {
      name: t('timeline.thought'),
      target: part.isStreaming ? '' : part.text.slice(0, 120).trim().split(/\r?\n/)[0].replace(/^#+\s*/, ''),
    }
  }
  const tool = part.meta?.displayName ?? part.toolName
  const input = part.input as { command?: unknown } | undefined
  if (kind === 'command' && !part.isStreaming && typeof input?.command === 'string') {
    return { name: t('timeline.command'), target: input.command.slice(0, 160) }
  }
  const info = ghostLatestLabel(part)
  const paths = kind === 'edit' || kind === 'read' ? filePaths(part) : []
  const value = !part.isStreaming && info.kind === 'tool' ? info.value : undefined
  const target = paths.length
    ? basename(paths[0])
    : value && info.kind === 'tool' && info.truncate === 'keep-tail' ? truncateStart(value, 40) : value
  if (kind === 'edit' && paths.length > 1) {
    return { name: t('timeline.edits', { count: paths.length }), target }
  }
  return { name: kind === 'tool' ? tool : t(`timeline.${kind}`), target }
}

export function stepLabel({ items, kind }: TimelineStep, t: TFunction<'chat'>) {
  const label = itemLabel(items[0].part, t)
  if (items.length === 1) return label
  if (kind === 'read' && fileCount(items) === items.length) {
    return { ...label, name: t('timeline.files', { count: items.length }) }
  }
  return { ...label, name: t(kind === 'read' ? 'timeline.reads' : 'timeline.searches', { count: items.length }) }
}

export function activeSummary(item: TimelineItem, t: TFunction<'chat'>) {
  if (item.kind === 'agent') return item.description || t('timeline.agent')
  const { part, kind } = item
  if (part.type === 'thinking') return t('displayMode.thinking')
  const input = part.input as { description?: unknown } | undefined
  if (!part.isStreaming && typeof input?.description === 'string' && input.description.trim()) {
    return t('timeline.active.task', { description: input.description.trim().slice(0, 120) })
  }
  const { name, target } = itemLabel(part, t)
  const action = kind === 'tool' ? name : t(`timeline.active.${kind}`)
  return target ? `${action} ${target}` : action
}

export function agentActivity(agent: SubagentState, t: TFunction<'chat'>) {
  const last = agent.messages.at(-1)?.parts.at(-1)
  if (last?.type === 'thinking') return t('displayMode.thinking')
  if (last?.type === 'tool_use') {
    if (last.toolName === 'Agent') return getSubagentInput(last.input).description || t('timeline.agent')
    const part = { ...last, isStreaming: false }
    return activeSummary({ part, kind: kindOf(part), key: part.toolUseId }, t)
  }
  if (!last) return agent.progressHint
}

// Only report a passing test count when the runner confirms the whole suite.
function passedTests({ part, result }: TimelineItem) {
  if (part.type !== 'tool_use' || !result || result.isError) return
  const input = part.input as { command?: unknown } | undefined
  if (typeof input?.command !== 'string' || !/\b(?:vitest|jest|test)\b/.test(input.command)) return
  // eslint-disable-next-line no-control-regex -- strip ANSI colour sequences emitted by test runners
  const output = result.output.slice(-4096).replace(/\u001b\[[\d;]*m/g, '')
  const match = /^\s*Tests:?\s+(\d+) passed(?: \((\d+)\)|,\s+(\d+) total)\s*$/m.exec(output)
  if (match && match[1] === (match[2] ?? match[3])) return Number(match[1])
}

export function completedSummary(items: TimelineItem[], t: TFunction<'chat'>) {
  const calls = items.filter(item => item.kind !== 'think')
  if (!calls.length) return t('timeline.thought')
  // A stopped turn can leave calls without results. Never claim they succeeded.
  if (calls.some(item => item.kind === 'agent' ? item.status !== 'completed' : !item.result || item.result.isError)) return undefined
  const counts = new Map<TimelineItem['kind'], TimelineItem[]>()
  for (const call of calls) {
    const list = counts.get(call.kind)
    if (list) list.push(call)
    else counts.set(call.kind, [call])
  }
  const labels: string[] = []
  // Put changes and checks first so they survive truncation in a narrow panel.
  for (const kind of ['agent', 'edit', 'command', 'search', 'read', 'tool'] as const) {
    const group = counts.get(kind)
    if (!group) continue
    const count = group.length
    if (kind === 'edit' || kind === 'read') {
      const files = fileCount(group)
      if (files) {
        labels.push(t(kind === 'edit' ? 'timeline.edited' : 'timeline.readFiles', { count: files }))
        continue
      }
    }
    if (kind === 'agent') labels.push(t('timeline.agentsDone', { count }))
    else if (kind === 'search') labels.push(t('timeline.searched', { count }))
    else if (kind === 'command') {
      const tests = count === 1 && passedTests(group[0])
      labels.push(tests ? t('timeline.passed', { count: tests }) : t('timeline.ran', { count }))
    } else if (count === 1 && group[0].part.type === 'tool_use') {
      const part = group[0].part
      labels.push(part.meta?.displayName ?? part.toolName)
    } else labels.push(t('timeline.calls', { count }))
  }
  return labels.join(t('timeline.separator'))
}

// Use reported hunks in preference to the requested replacement (replace_all,
// partial edits, and multi-file Codex patches can differ from the input).
export function lineCounts({ part, result, kind }: TimelineItem) {
  if (kind !== 'edit' || part.type !== 'tool_use' || !result || result.isError) return null
  const metadata = result.toolUseResult as { structuredPatch?: unknown } | undefined
  const input = part.input as { changes?: unknown } | undefined
  let added = 0
  let removed = 0
  const count = (line: unknown) => {
    if (typeof line !== 'string') return
    if (line.startsWith('+')) added++
    if (line.startsWith('-')) removed++
  }
  if (Array.isArray(metadata?.structuredPatch)) {
    for (const hunk of metadata.structuredPatch) {
      if (Array.isArray(hunk?.lines)) hunk.lines.forEach(count)
    }
  } else if (Array.isArray(input?.changes)) {
    for (const change of input.changes) {
      if (typeof change?.diff !== 'string') continue
      for (const line of change.diff.split('\n')) {
        if (!line.startsWith('+++ ') && !line.startsWith('--- ')) count(line)
      }
    }
  }
  return added || removed ? { added, removed } : null
}
