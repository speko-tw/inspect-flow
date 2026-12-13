import type { Ref } from 'react'
import { Button } from './Button'
import './patterns.css'

/** UDS-R37：五種原因分開說明，呼叫端依權限選擇是否提供唯一補救動作。 */
export function EmptyState({
  kind,
  subject,
  title,
  headingLevel = 2,
  description,
  action,
  actionRef,
}: {
  kind: 'empty' | 'filtered' | 'forbidden' | 'error' | 'loading'
  subject: string
  title?: string
  /** 呼叫端依頁面標題結構選擇層級，避免跳級。 */
  headingLevel?: 2 | 3 | 4 | 5 | 6
  description?: string
  /** 將補救動作按鈕交給頁面管理焦點復原。 */
  actionRef?: Ref<HTMLButtonElement>
  action?: {
    label: string
    onClick: () => void
  }
}) {
  const titles = {
    empty: `還沒有${subject}`,
    filtered: `找不到符合的${subject}`,
    forbidden: `沒有權限查看${subject}`,
    error: `無法載入${subject}`,
    loading: '載入中…',
  }
  const Heading = `h${headingLevel}` as const
  return (
    <section
      className="empty-state"
      role={
        kind === 'loading' ? 'status' : kind === 'error' ? 'alert' : undefined
      }
    >
      <Heading>{title ?? titles[kind]}</Heading>
      {description && <p>{description}</p>}
      {action && (
        <Button
          type="button"
          variant={
            kind === 'empty'
              ? 'primary'
              : kind === 'error'
                ? 'secondary'
                : 'text'
          }
          onClick={action.onClick}
          ref={actionRef}
        >
          {action.label}
        </Button>
      )}
    </section>
  )
}
