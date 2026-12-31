import type { KeyboardEvent } from 'react'

/** Arrow navigation for the small action lists inside non-modal popovers. */
export function handleMenuKeys(event: KeyboardEvent<HTMLElement>) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role=menuitem]:not(:disabled)')]
  if (!items.length) return
  const current = items.findIndex(item => item === document.activeElement)
  const target = event.key === 'Home' ? 0
    : event.key === 'End' || (current < 0 && event.key === 'ArrowUp') ? items.length - 1
    : (current + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length
  event.preventDefault()
  items[target].focus()
}
