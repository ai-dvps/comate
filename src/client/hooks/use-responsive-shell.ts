import { useEffect, useState } from 'react'

export const MIN_CONVERSATION_WIDTH = 520
export const MIN_SIDEBAR_WIDTH = 360
export const MIN_TOOL_WIDTH = 360
const CHAT_BUDGET = 435 // Includes the frame margins and the gap next to the sidebar.

interface ResponsiveShellInput {
  viewportWidth: number
  leftWidth: number
  rightWidth: number
  leftPreferredExpanded: boolean
  rightPreferredExpanded: boolean
  forcedExpandedSide?: 'left' | 'right' | null
  minConversationWidth?: number
}

export interface ResponsiveShellState {
  leftExpanded: boolean
  rightExpanded: boolean
}

export function deriveResponsiveShell({
  viewportWidth,
  leftWidth,
  rightWidth,
  leftPreferredExpanded,
  rightPreferredExpanded,
  forcedExpandedSide = null,
  minConversationWidth = MIN_CONVERSATION_WIDTH,
}: ResponsiveShellInput): ResponsiveShellState {
  const leftExpanded = leftPreferredExpanded
  const rightExpanded = rightPreferredExpanded
  const preferredLeftWidth = leftPreferredExpanded ? leftWidth : 0
  const preferredRightWidth = rightPreferredExpanded ? rightWidth : 0

  if (forcedExpandedSide === 'left') {
    return {
      leftExpanded: true,
      rightExpanded: rightPreferredExpanded
        && viewportWidth >= minConversationWidth + leftWidth + rightWidth,
    }
  }

  if (forcedExpandedSide === 'right') {
    return {
      leftExpanded: leftPreferredExpanded
        && viewportWidth >= minConversationWidth + leftWidth + rightWidth,
      rightExpanded: true,
    }
  }

  if (viewportWidth >= minConversationWidth + preferredLeftWidth + preferredRightWidth) {
    return { leftExpanded, rightExpanded }
  }

  if (viewportWidth >= minConversationWidth + preferredLeftWidth) {
    return { leftExpanded, rightExpanded: false }
  }

  return { leftExpanded: false, rightExpanded: false }
}

// Decide which panes fit using their minimums, then allocate the remaining space.
// A narrow window or a temporarily open file must not overwrite the saved widths.
export function deriveWorkbenchLayout(input: ResponsiveShellInput, resizePriority: 'left' | 'right') {
  const { viewportWidth, leftWidth, rightWidth } = input
  const stacked = viewportWidth < 880
  const shell = deriveResponsiveShell({
    ...input,
    minConversationWidth: CHAT_BUDGET,
    leftWidth: MIN_SIDEBAR_WIDTH,
    rightWidth: stacked ? 0 : MIN_TOOL_WIDTH,
  })
  const available = viewportWidth - CHAT_BUDGET
  const besideChat = shell.rightExpanded && !stacked
  const maxSidebarWidth = Math.max(MIN_SIDEBAR_WIDTH, available - (besideChat ? MIN_TOOL_WIDTH : 0))
  const maxToolWidth = Math.max(MIN_TOOL_WIDTH, available - (shell.leftExpanded ? MIN_SIDEBAR_WIDTH : 0))
  const reserved = besideChat && resizePriority === 'right' ? Math.min(rightWidth, maxToolWidth) : 0
  const sidebarWidth = shell.leftExpanded
    ? Math.max(MIN_SIDEBAR_WIDTH, Math.min(leftWidth, maxSidebarWidth, available - reserved))
    : 0
  const panelWidth = stacked ? viewportWidth - sidebarWidth - 16
    : Math.max(MIN_TOOL_WIDTH, Math.min(rightWidth, available - sidebarWidth))
  return { ...shell, stacked, sidebarWidth, panelWidth, maxSidebarWidth, maxToolWidth }
}

function readViewportWidth(): number {
  return typeof window === 'undefined' ? 1280 : window.innerWidth
}

export function useViewportWidth(): number {
  const [viewportWidth, setViewportWidth] = useState(readViewportWidth)

  useEffect(() => {
    const handleResize = () => setViewportWidth(readViewportWidth())
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  return viewportWidth
}
