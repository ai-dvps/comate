import { useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { NavigationHost } from './navigation-host'

/** Keep filters and forms owned by their page, including in focus mode. */
export default function ManagementNavigation({ title, children }: { title: string; children: ReactNode }) {
  const host = useContext(NavigationHost)
  if (!host) return <div className="page-filters">{children}</div>
  return createPortal(
    <div className="page-nav page-enter">
      <h2 className="rail-heading">{title}</h2>
      {children}
    </div>, host)
}
