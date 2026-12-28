import type { DetailsHTMLAttributes, ReactNode } from 'react'
import { Link, type LinkProps } from 'react-router'

import styles from './RouteNavigation.module.css'

/** 原生路由連結保留 to/state 與開分頁行為；目前項目加上非色彩線索。 */
export function RouteLink({ children, className, ...props }: LinkProps) {
  const current = props['aria-current']
  const selected = Boolean(current && current !== 'false')
  return (
    <Link
      {...props}
      className={[styles.link, selected ? styles.selected : '', className]
        .filter(Boolean)
        .join(' ')}
    >
      <span className={styles.mark} aria-hidden="true">
        {selected ? '✓' : ''}
      </span>
      <span className={styles.label}>{children}</span>
    </Link>
  )
}

/** 路由分頁使用 nav/anchor，與頁內 tablist 的方向鍵語意分開。 */
export function RouteTabs({
  label,
  children,
  className,
}: {
  label: string
  children: ReactNode
  className?: string
}) {
  return (
    <nav
      aria-label={label}
      className={[styles.tabs, className].filter(Boolean).join(' ')}
    >
      {children}
    </nav>
  )
}

/** 手冊目錄保留原生 details；開合與斷點狀態仍由呼叫端控制。 */
export function NavigationDisclosure({
  summary,
  hint,
  children,
  className,
  ...props
}: Omit<DetailsHTMLAttributes<HTMLDetailsElement>, 'children'> & {
  summary: ReactNode
  hint?: ReactNode
  children: ReactNode
}) {
  return (
    <details
      {...props}
      className={[styles.disclosure, className].filter(Boolean).join(' ')}
    >
      <summary aria-expanded={props.open}>
        {summary}
        {hint && (
          <span className={styles.hint} aria-hidden="true">
            {hint}
          </span>
        )}
      </summary>
      {children}
    </details>
  )
}

/** 路由與說明搜尋的命中片段，保留原生 mark 語意與原文字級。 */
export function RouteMatch({ children }: { children: ReactNode }) {
  return <mark className={styles.match}>{children}</mark>
}
