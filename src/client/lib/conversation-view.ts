import type { ChatMessage } from '../types/message'
import { createResultFocusProjector, type ResultFocusTurn } from './result-focus-view'

export interface ConversationProjection {
  rows: ResultFocusTurn[]
  prependedRowCount: number
  tailRevision: number
  sourceMessageToRowKey: Map<string, string>
}

export interface ConversationProjector {
  project(messages: ChatMessage[]): ConversationProjection
}

function countPrependedRows(previous: ResultFocusTurn[], next: ResultFocusTurn[]): number {
  const firstKey = previous[0]?.key
  if (!firstKey) return 0
  const nextIndex = next.findIndex((row) => row.key === firstKey)
  if (nextIndex <= 0) return 0
  for (let index = 0; index < previous.length && nextIndex + index < next.length; index += 1) {
    if (previous[index].key !== next[nextIndex + index].key) return 0
  }
  return nextIndex
}

function buildSourceIndex(rows: ResultFocusTurn[]): Map<string, string> {
  const index = new Map<string, string>()
  for (const row of rows) {
    for (const sourceMessageId of row.message.id.split('|')) {
      index.set(sourceMessageId, row.key)
    }
  }
  return index
}

export function createConversationProjector(): ConversationProjector {
  const resultProjector = createResultFocusProjector()
  let previousRows: ResultFocusTurn[] = []
  let tailRevision = 0

  return {
    project(messages) {
      const rows = resultProjector.project(messages).turns
      const previousTail = previousRows.at(-1)
      const nextTail = rows.at(-1)
      if (previousTail !== nextTail) tailRevision += 1

      const projection = {
        rows,
        prependedRowCount: countPrependedRows(previousRows, rows),
        tailRevision,
        sourceMessageToRowKey: buildSourceIndex(rows),
      }
      previousRows = rows
      return projection
    },
  }
}
