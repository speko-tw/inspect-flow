import type { ReactNode, Ref } from 'react'
import './PageHeader.css'

/** UDS-R38：頁名固定在左，頁級操作在右，說明在標題下方。 */
export function PageHeader({
  title,
  description,
  action,
  titleRef,
}: {
  title: string
  description?: ReactNode
  action?: ReactNode
  /** 文章換頁後可聚焦標題；省略時保留原本的 Tab 順序。 */
  titleRef?: Ref<HTMLHeadingElement>
}) {
  return (
    <header className="page-header">
      <h1 ref={titleRef} tabIndex={titleRef ? -1 : undefined}>
        {title}
      </h1>
      {description && <p>{description}</p>}
      {action && <div className="page-header-action">{action}</div>}
    </header>
  )
}
