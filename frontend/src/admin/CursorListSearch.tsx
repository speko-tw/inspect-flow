import type { FormEvent } from 'react'

import { Button, Input } from '../components'
import { Form } from '../ui/Form'

/** 管理清單共用搜尋表單，保留原生表單送出與鍵盤操作。 */
export function CursorListSearch({
  label,
  query,
  onQueryChange,
  onSearch,
  disabled,
}: {
  label: string
  query: string
  onQueryChange: (value: string) => void
  onSearch: (event: FormEvent<HTMLFormElement>) => void
  disabled: boolean
}) {
  return (
    <Form className="users-list-search" onSubmit={onSearch}>
      <label className="users-search-label">
        <span className="visually-hidden">{label}</span>
        <Input
          aria-label={label}
          autoComplete="off"
          onChange={(event) => onQueryChange(event.target.value)}
          value={query}
        />
      </label>
      <Button
        type="submit"
        disabled={disabled}
        aria-describedby={disabled ? 'cursor-list-search-loading' : undefined}
        variant="secondary"
      >
        搜尋
      </Button>
      {disabled && (
        <span className="visually-hidden" id="cursor-list-search-loading">
          清單正在載入，請稍候。
        </span>
      )}
    </Form>
  )
}
