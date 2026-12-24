import type { ReactNode } from 'react'
import './PageHeader.css'

/** UDS-R38：頁名固定在左，頁級操作在右，說明在標題下方。 */
export function PageHeader({
  title,
  description,
  action,
}: {
  title: string
  description?: string
  action?: ReactNode
}) {
  return (
    <header className="page-header">
      <h1>{title}</h1>
      {description && <p>{description}</p>}
      {action && <div className="page-header-action">{action}</div>}
    </header>
  )
}
