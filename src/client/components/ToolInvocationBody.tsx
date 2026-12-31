import { ToolInput, ToolOutput } from './ai-elements/tool'
import type { RenderablePart } from './chat-message-adapter'
import StreamingToolInputPreview from './StreamingToolInputPreview'

interface Props {
  part: Extract<RenderablePart, { type: 'tool_use' }>
  result?: Extract<RenderablePart, { type: 'tool_result' }>
}

export default function ToolInvocationBody({ part, result }: Props) {
  return (
    <>
      {part.isStreaming && part.inputJsonStream ? (
        <StreamingToolInputPreview partialJson={part.inputJsonStream} />
      ) : (
        <ToolInput input={part.input} toolName={part.toolName} />
      )}
      {result && (
        <div className="pt-2">
          <ToolOutput
            errorText={result.isError ? result.output : undefined}
            output={result.isError ? undefined : result.output}
          />
        </div>
      )}
    </>
  )
}
