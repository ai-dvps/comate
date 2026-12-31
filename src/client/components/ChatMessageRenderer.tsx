import { memo, useMemo, type ComponentProps } from 'react'
import { AlertCircle } from 'lucide-react'
import type { PluggableList } from 'unified'
import { defaultRehypePlugins } from 'streamdown'
import { useMessageLabels, type MessageLabels } from './use-message-labels'

import { detectStructuredReport } from '../lib/structured-report'
import type { MessageSearchMatch, SearchHighlightRange } from '../hooks/useMessageSearch'

import { Message, MessageContent, MessageResponse } from './ai-elements/message'
import CompactableText from './ai-elements/compactable-text'
import { CompactableContainer } from './ai-elements/compactable-container'
import { StructuredReport } from './ai-elements/structured-report'
import type { BackendId } from '../stores/backend-store'
import HighlightText from './HighlightText'
import AssistantLink from './AssistantLink'
import CompactBoundary from './CompactBoundary'
import HistoricalImageRail from './HistoricalImageRail'
import { cn } from './ui/utils'
import { formatMessageTimestamp } from '../lib/format-message-timestamp'
import {
  type RenderableMessage,
  type RenderablePart,
  getPartSearchRanges,
} from './chat-message-adapter'
import { groupMessageParts } from './message-grouping'
import ProcessTimeline from './ProcessTimeline'
import type { ResultFocusRegion } from '../lib/result-focus-view'
import TokenSettlement from './TokenSettlement'
import {
  rehypePromptReferenceChips,
  rehypePromptSearchHighlights,
} from '../lib/prompt-reference-markdown'

export type { RenderableMessage, RenderablePart } from './chat-message-adapter'

function UserPromptLink(props: ComponentProps<typeof AssistantLink>) {
  return <AssistantLink {...props} modifierOnly />
}

const USER_PROMPT_MARKDOWN_COMPONENTS = { a: UserPromptLink }
const USER_PROMPT_DEFAULT_REHYPE_PLUGINS = Object.values(defaultRehypePlugins)

function userPromptRehypePlugins(
  text: string,
  ranges: readonly SearchHighlightRange[],
) {
  const plugins: PluggableList = [...USER_PROMPT_DEFAULT_REHYPE_PLUGINS]
  if (text.includes('@') || text.includes('/')) {
    plugins.push(rehypePromptReferenceChips)
  }
  if (ranges.length > 0) {
    plugins.push([rehypePromptSearchHighlights, { ranges }])
  }
  return plugins
}

function userPromptRenderKey(ranges: readonly SearchHighlightRange[]) {
  return ranges.map((range) => `${range.start}:${range.end}:${range.isActive}`).join(',')
}

/* ------------------------------------------------------------------ */
/*  Component props                                                     */
/* ------------------------------------------------------------------ */

export interface ChatMessageRendererProps {
  backend?: BackendId
  message: RenderableMessage
  resultMap: Map<string, Extract<RenderablePart, { type: 'tool_result' }>>
  sessionId: string
  autoApprovedTools?: Record<string, 'auto' | 'readonly'>
  searchMatches?: MessageSearchMatch[]
  currentMatch?: MessageSearchMatch | null
  executing?: boolean
  pendingToolUseId?: string
  resultRegions?: ResultFocusRegion[]
}

interface ResultTextRegionProps {
  region: Extract<ResultFocusRegion, { type: 'text' }>
  messageId: string
  searchMatches?: MessageSearchMatch[]
  currentMatch?: MessageSearchMatch | null
}

function ResultTextRegion({
  region,
  messageId,
  searchMatches,
  currentMatch,
}: ResultTextRegionProps) {
  const ranges = getPartSearchRanges(searchMatches, currentMatch, messageId, region.partIndex)
  const isCurrentInPart = ranges.some((range) => range.isActive)
  const hasMatchInPart = ranges.length > 0
  const report = detectStructuredReport(region.part.text)
  if (report) {
    return (
      <StructuredReport
        {...report}
        raw={region.part.text}
        forceExpanded={isCurrentInPart}
        hasSearchMatch={hasMatchInPart}
        isCurrentSearchMatch={isCurrentInPart}
      />
    )
  }
  return (
    <CompactableText
      hasSearchMatch={hasMatchInPart}
      isCurrentSearchMatch={isCurrentInPart}
    >
      {region.part.text}
    </CompactableText>
  )
}

function textRegionHasSearch(
  props: ResultTextRegionProps,
): boolean {
  return props.searchMatches?.some(
    (match) => match.messageId === props.messageId && match.partIndex === props.region.partIndex,
  ) === true || (
    props.currentMatch?.messageId === props.messageId &&
    props.currentMatch.partIndex === props.region.partIndex
  )
}

const MemoizedResultTextRegion = memo(ResultTextRegion, (previous, next) => {
  if (previous.region !== next.region) return false
  const hadSearch = textRegionHasSearch(previous)
  const hasSearch = textRegionHasSearch(next)
  if (!hadSearch && !hasSearch) return true
  return previous.messageId === next.messageId &&
    previous.searchMatches === next.searchMatches &&
    previous.currentMatch === next.currentMatch
})

/* ------------------------------------------------------------------ */
/*  Timestamp helper                                                  */
/* ------------------------------------------------------------------ */

function MessageTimestamp({
  timestamp,
  align,
}: {
  timestamp?: number
  align: 'left' | 'right'
}) {
  const label = formatMessageTimestamp(timestamp)
  if (!label) return null

  return (
    <div
      className={cn(
        'mt-1 text-xs text-text-tertiary opacity-0 transition-opacity duration-200 group-hover:opacity-100',
        align === 'right' ? 'text-right' : 'text-left',
      )}
    >
      {label}
    </div>
  )
}

type ConversationMessageProps = ChatMessageRendererProps & { labels: MessageLabels }

function MessageBody({
  message,
  resultMap,
  sessionId,
  autoApprovedTools,
  labels,
  searchMatches = [],
  currentMatch = null,
  executing,
  pendingToolUseId,
  resultRegions,
}: ConversationMessageProps) {
  const hasAnyMatch = searchMatches.some((m) => m.messageId === message.id)
  const isAssistant = message.role === 'assistant'
  const regions = useMemo(
    () => isAssistant ? resultRegions ?? groupMessageParts(message.parts) : [],
    [isAssistant, message.parts, resultRegions],
  )

  if (message.role === 'system') {
    // Compact boundary is handled externally; generic system messages
    // are rendered as a simple error-style banner. API retry notices are
    // rendered as subtle inline text instead.
    const text = message.parts.find((p) => p.type === 'text')?.text ?? ''
    const ranges = getPartSearchRanges(searchMatches, currentMatch, message.id, 0)
    const showTimestamp = message.subType === 'Interrupt'
    if (message.subType === 'api_retry') {
      return (
        <div className="group flex flex-col items-start">
          <div className="px-3 py-1 text-xs text-text-muted/70">
            {ranges.length > 0 ? (
              <HighlightText text={text} ranges={ranges} />
            ) : (
              text
            )}
          </div>
          {showTimestamp && (
            <MessageTimestamp timestamp={message.timestamp} align="left" />
          )}
        </div>
      )
    }
    return (
      <div className="group flex flex-col items-start">
        <div
          className={cn(
            'flex items-start gap-2 rounded-lg border px-3 py-2',
            hasAnyMatch
              ? 'border-accent/50 bg-accent/10'
              : 'border-destructive/20 bg-destructive/10 text-destructive',
          )}
        >
          <AlertCircle className="mt-0.5 size-4 flex-shrink-0" />
          <span className={hasAnyMatch ? 'text-text-primary' : undefined}>
            {ranges.length > 0 ? (
              <HighlightText text={text} ranges={ranges} />
            ) : (
              text
            )}
          </span>
        </div>
        {showTimestamp && (
          <MessageTimestamp timestamp={message.timestamp} align="left" />
        )}
      </div>
    )
  }

  const showTimestamp = message.role === 'user' || message.parts.every((part) => part.type === 'text')

  return (
    <div className="turn group flex w-full flex-col">
      <div className="turn-meta">
        {isAssistant ? labels.assistant : labels.user}
        {showTimestamp && <MessageTimestamp timestamp={message.timestamp} align="right" />}
      </div>
      <Message from={message.role}>
        <MessageContent
          className={cn(
            isAssistant && 'w-full',
            hasAnyMatch && isAssistant && 'ring-1 ring-accent/30 rounded-lg',
          )}
        >
          {isAssistant
            ? regions.map((region, regionIndex) =>
                region.type === 'text' ? (
                  <MemoizedResultTextRegion
                    key={region.key}
                    region={region}
                    messageId={message.id}
                    searchMatches={searchMatches}
                    currentMatch={currentMatch}
                  />
                ) : (
                  <ProcessTimeline
                    key={sessionId + ':' + region.key}
                    sessionId={sessionId}
                    region={region}
                    resultMap={resultMap}
                    executing={regionIndex === regions.length - 1 ? executing : false}
                    pendingToolUseId={pendingToolUseId}
                    autoApprovedTools={autoApprovedTools}
                    currentMatch={currentMatch}
                  />
                ),
              )
            : message.parts.map((part, idx) => {
                const partKey = `${message.id}-${idx}`
                if (part.type === 'text') {
                  const ranges = getPartSearchRanges(searchMatches, currentMatch, message.id, idx)
                  return (
                    <CompactableContainer
                      key={partKey}
                      compactHeight={300}
                      fadeWhenCollapsed
                      alwaysExpanded={ranges.length > 0}
                      showMoreLabel={labels.expand}
                      showLessLabel={labels.collapse}
                    >
                      <MessageResponse
                        components={USER_PROMPT_MARKDOWN_COMPONENTS}
                        rehypePlugins={userPromptRehypePlugins(part.text, ranges)}
                        renderKey={userPromptRenderKey(ranges)}
                      >
                        {part.text}
                      </MessageResponse>
                    </CompactableContainer>
                  )
                }
                if (part.type === 'image') {
                  if (idx > 0 && message.parts[idx - 1]?.type === 'image') return null
                  const images: Array<Extract<RenderablePart, { type: 'image' }>> = []
                  for (let imageIndex = idx; imageIndex < message.parts.length; imageIndex += 1) {
                    const candidate = message.parts[imageIndex]
                    if (candidate?.type !== 'image') break
                    images.push(candidate)
                  }
                  return <HistoricalImageRail key={partKey} images={images} />
                }
                return null
              })}
        </MessageContent>
      </Message>
      {isAssistant && message.tokenUsage && (
        <TokenSettlement usage={message.tokenUsage} />
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/*  Memoized export                                                   */
/* ------------------------------------------------------------------ */

function messageHasToolUse(message: RenderableMessage): boolean {
  return (
    message.role === 'assistant' &&
    message.parts.some((p) => p.type === 'tool_use')
  )
}

function resultMapAffectsMessage(
  prevResultMap: Map<string, Extract<RenderablePart, { type: 'tool_result' }>>,
  nextResultMap: Map<string, Extract<RenderablePart, { type: 'tool_result' }>>,
  message: RenderableMessage,
): boolean {
  if (!messageHasToolUse(message)) return false
  for (const part of message.parts) {
    if (part.type === 'tool_use') {
      const prevResult = prevResultMap.get(part.toolUseId)
      const nextResult = nextResultMap.get(part.toolUseId)
      if (prevResult !== nextResult) return true
    }
  }
  return false
}

function searchPropsAffectMessage(
  searchMatches: MessageSearchMatch[] | undefined,
  currentMatch: MessageSearchMatch | null | undefined,
  messageId: string,
): boolean {
  if (searchMatches?.some((m) => m.messageId === messageId)) return true
  if (currentMatch?.messageId === messageId) return true
  return false
}

function hasProcessMatch({ currentMatch, message, resultMap }: ChatMessageRendererProps) {
  if (!currentMatch) return false
  return message.parts.some(part =>
    part.sourceMessageId === currentMatch.messageId ||
    (part.type === 'tool_use' && resultMap.get(part.toolUseId)?.sourceMessageId === currentMatch.messageId),
  )
}

function areEqual(
  prevProps: ChatMessageRendererProps,
  nextProps: ChatMessageRendererProps,
): boolean {
  if (prevProps.message !== nextProps.message) return false
  if (prevProps.executing !== nextProps.executing) return false
  if (prevProps.pendingToolUseId !== nextProps.pendingToolUseId) return false
  if (prevProps.backend !== nextProps.backend || prevProps.sessionId !== nextProps.sessionId) return false
  if (prevProps.autoApprovedTools !== nextProps.autoApprovedTools) return false
  if (prevProps.resultRegions !== nextProps.resultRegions) return false
  if (prevProps.currentMatch !== nextProps.currentMatch &&
    (hasProcessMatch(prevProps) || hasProcessMatch(nextProps))) return false

  if (
    searchPropsAffectMessage(
      nextProps.searchMatches,
      nextProps.currentMatch,
      nextProps.message.id,
    ) ||
    searchPropsAffectMessage(
      prevProps.searchMatches,
      prevProps.currentMatch,
      prevProps.message.id,
    )
  ) {
    if (prevProps.searchMatches !== nextProps.searchMatches) return false
    if (prevProps.currentMatch !== nextProps.currentMatch) return false
  }

  if (
    resultMapAffectsMessage(
      prevProps.resultMap,
      nextProps.resultMap,
      nextProps.message,
    )
  ) {
    return false
  }

  return true
}

export const ConversationMessage = memo(MessageBody, (prev, next) =>
  prev.labels === next.labels && areEqual(prev, next))

export default function ChatMessageRenderer(props: ChatMessageRendererProps) {
  const labels = useMessageLabels(props.backend)
  return <ConversationMessage {...props} labels={labels} />
}

/* ------------------------------------------------------------------ */
/*  Re-export compact boundary for consumers that need it               */
/* ------------------------------------------------------------------ */

export { CompactBoundary }
