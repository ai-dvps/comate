import { useState } from 'react'

// Keep choices above the rows: a single task can join a group, and a closed
// group unmounts its children. Missing keys follow the execution lifecycle.
export function useTimelineExpansion(showAll = false) {
  const [details, setDetails] = useState<Map<string, boolean>>(() => new Map())
  function setStepOpen(key: string, open: boolean, pin?: string) {
    setDetails(previous => {
      const next = new Map(previous).set(key, open)
      if (pin) next.set(pin, true)
      return next
    })
  }
  return { details, setStepOpen, showAll }
}

export type TimelineExpansion = ReturnType<typeof useTimelineExpansion>
