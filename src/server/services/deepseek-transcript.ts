import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { ChatMessage } from '../types/message.js';
import { isPlainObject } from '../utils/plain-object.js';

export function deepSeekText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content) && content.every(block =>
    isPlainObject(block) && block.type === 'text' && typeof block.text === 'string')) {
    return content.map(block => block.text as string).join('\n');
  }
  return '';
}

export function deepSeekToolInput(value: unknown, redact: (text: string) => string): Record<string, unknown> | undefined {
  if (typeof value !== 'string' || value.length > 32_768 || redact(value) !== value) return undefined;
  try {
    const input: unknown = JSON.parse(value);
    return isPlainObject(input) ? input : undefined;
  } catch {
    return undefined;
  }
}

export function deepSeekTranscriptEvent(
  sessionId: string,
  event: Record<string, unknown>,
  redact: (text: string) => string,
): { live: SDKMessage; history: ChatMessage; done?: SDKMessage } | undefined {
  const data = event.data;
  if (!Number.isSafeInteger(event.seq) || !isPlainObject(data) || !isPlainObject(data.message)) return;
  const id = `dsh-${sessionId}-${event.seq}`;
  const timestamp = typeof event.time === 'number' ? event.time : Date.now();
  const content = Array.isArray(data.message.content) ? data.message.content : [];
  if (event.type === 'assistant/message') {
    const parts: ChatMessage['parts'] = [];
    const sdkContent: Record<string, unknown>[] = [];
    for (const block of content) {
      if (!isPlainObject(block)) continue;
      if (block.type === 'text' && typeof block.text === 'string' && block.text.length > 0) {
        const text = redact(block.text);
        parts.push({ type: 'text', text });
        sdkContent.push({ type: 'text', text });
      }
      if (block.type === 'tool-call' && typeof block.id === 'string' && typeof block.name === 'string') {
        const input = deepSeekToolInput(block.arguments, redact) ?? {};
        parts.push({ type: 'tool_use', toolUseId: block.id, toolName: redact(block.name), input, state: 'complete' });
        sdkContent.push({ type: 'tool_use', id: block.id, name: redact(block.name), input });
      }
    }
    if (!parts.length) return;
    return {
      history: { id, role: 'assistant', parts, timestamp },
      live: {
        type: 'assistant', uuid: id, session_id: sessionId, parent_tool_use_id: null,
        message: { id, role: 'assistant', content: sdkContent },
      } as unknown as SDKMessage,
      done: {
        type: 'stream_event', uuid: id, session_id: sessionId, parent_tool_use_id: null,
        event: { type: 'message_stop' },
      } as unknown as SDKMessage,
    };
  }
  if (event.type === 'tool/result' && typeof data.message.toolCallId === 'string') {
    const toolUseId = data.message.toolCallId;
    const isError = data.message.isError === true;
    const output = redact(content.filter(block => isPlainObject(block) && block.type === 'text')
      .map(block => typeof block.text === 'string' ? block.text : '').join('\n')).slice(0, 32_768);
    return {
      history: { id, role: 'user', parts: [{ type: 'tool_result', toolUseId, output, isError }], timestamp },
      live: {
        type: 'user', uuid: id, session_id: sessionId, parent_tool_use_id: null,
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: output, is_error: isError }] },
      } as unknown as SDKMessage,
    };
  }
}
