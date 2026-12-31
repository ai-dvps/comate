/**
 * Adapted from Vercel AI Elements (Apache 2.0).
 * Original source: github.com/vercel/ai-elements (packages/elements/src/tool.tsx)
 * Modifications: keep the input and output sections for inline timeline steps,
 * with local tool renderers and the workbench color palette.
 */
'use client'

import { isValidElement, type ComponentProps, type ReactNode } from 'react'
import { cn } from '../ui/utils'
import { getToolRenderer, StructuredFallback } from '../tool-renderers'
import { CodeBlock } from './code-block'
import LinkifiedText from '../LinkifiedText'

export type ToolInputProps = ComponentProps<'div'> & {
  input: unknown
  toolName?: string
}

export const ToolInput = ({ className, input, toolName, ...props }: ToolInputProps) => {
  const renderer = toolName ? getToolRenderer(toolName) : undefined

  return (
    <div className={cn('space-y-2 overflow-hidden', className)} {...props}>
      <h4 className="font-medium text-text-tertiary uppercase tracking-wide">
        Parameters
      </h4>
      {renderer ? (
        <div className="overflow-x-auto rounded-md">
          <div className="bg-surface-hover/50 px-2 py-1.5 min-w-fit">
            {renderer(input) ?? <StructuredFallback data={input} />}
          </div>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-md">
          <div className="bg-surface-hover/50 min-w-fit">
            <CodeBlock code={JSON.stringify(input, null, 2)} language="json" />
          </div>
        </div>
      )}
    </div>
  )
}

export type ToolOutputProps = ComponentProps<'div'> & {
  output: unknown
  errorText: string | undefined
}

export const ToolOutput = ({
  className,
  output,
  errorText,
  ...props
}: ToolOutputProps) => {
  if (!(output || errorText)) {
    return null
  }

  let Output = <div>{output as ReactNode}</div>

  if (typeof output === 'object' && !isValidElement(output)) {
    Output = <CodeBlock code={JSON.stringify(output, null, 2)} language="json" />
  } else if (typeof output === 'string') {
    Output = <CodeBlock code={output} language="json" />
  }

  return (
    <div className={cn('space-y-2', className)} {...props}>
      <h4 className="font-medium text-text-tertiary uppercase tracking-wide">
        {errorText ? 'Error' : 'Result'}
      </h4>
      <div className="overflow-x-auto rounded-md">
        <div
          className={cn(
            'p-2 [&_table]:w-full min-w-fit',
            errorText
              ? 'bg-destructive/20 text-destructive'
              : 'bg-surface-hover/50 text-text-primary',
          )}
        >
          {errorText && <LinkifiedText text={errorText} />}
          {Output}
        </div>
      </div>
    </div>
  )
}
