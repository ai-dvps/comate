/**
 * Adapted from Vercel AI Elements (Apache 2.0).
 * Original source: github.com/vercel/ai-elements (packages/elements/src/conversation.tsx)
 * Modifications: retain only the empty state for the workbench conversation list.
 */
'use client'

import type { ComponentProps } from 'react'

import { cn } from '../ui/utils'

export type ConversationEmptyStateProps = ComponentProps<'div'> & {
  title?: string
  description?: string
  icon?: React.ReactNode
}

export const ConversationEmptyState = ({
  className,
  title = 'No messages yet',
  description = 'Start a conversation to see messages here',
  icon,
  children,
  ...props
}: ConversationEmptyStateProps) => (
  <div
    className={cn(
      'flex size-full flex-col items-center justify-center gap-3 p-8 text-center',
      className,
    )}
    {...props}
  >
    {children ?? (
      <>
        {icon && <div className="text-text-tertiary">{icon}</div>}
        <div className="space-y-1">
          <h3 className="font-medium">{title}</h3>
          {description && (
            <p className="text-text-tertiary">{description}</p>
          )}
        </div>
      </>
    )}
  </div>
)
