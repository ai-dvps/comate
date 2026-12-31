import i18next from 'i18next'
import { useToastStore } from '../stores/toast-store'

/** Only the visible, editable composer can receive a workspace insertion. */
export type PromptInsertion = { path: string; excerpt?: string } | { text: string }

export function insertInPrompt(workspaceId: string, detail: PromptInsertion) {
  const target = Array.from(document.querySelectorAll<HTMLElement>('[data-prompt-workspace]'))
    .find(el => el.dataset.promptWorkspace === workspaceId &&
      el.isContentEditable && !el.closest('[inert], [aria-hidden=true]'))
  if (!target) {
    useToastStore.getState().addToast({ severity: 'info', message: i18next.t('common:shell.promptUnavailable') })
    return false
  }
  target.dispatchEvent(new CustomEvent('comate:insert-prompt', { detail }))
  return true
}

export function promptInsertion(input: string, start: number, detail: PromptInsertion) {
  if ('text' in detail) return { text: detail.text }
  const path = detail.path.replace(/\\/g, '/').replace(/^\.\//, '')
  const space = input[start - 1] === ' ' ? '' : ' '
  const reference = '@' + path
  const excerpt = detail.excerpt ? '\n' + detail.excerpt.split('\n').map(line => '> ' + line).join('\n') + '\n' : ''
  return {
    text: space + reference + ' ' + excerpt,
    file: {
      kind: 'file' as const, value: path, start: start + space.length,
      end: start + space.length + reference.length, status: 'valid' as const,
    },
  }
}
