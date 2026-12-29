import { useRef, type InputHTMLAttributes } from 'react'

import { FieldError, RequiredMark } from '../ui/Form'

/**
 * 認證類頁面的欄位（UDS-R32）：標籤、必填標記、錯誤文字在欄位下方，
 * `aria-invalid` 與 `aria-describedby` 指向錯誤文字，送出後的錯誤把焦點
 * 帶到該欄位。與登入頁同一套寫法，讓新頁面不必各自拼裝。
 */
export default function AuthField({
  id,
  label,
  error,
  focusRequest,
  required = true,
  ...inputProps
}: {
  id: string
  label: string
  /** 有值才顯示錯誤並標記欄位無效。 */
  error?: string | null
  /** 每次送出遞增；有錯誤時把焦點移到本欄位。 */
  focusRequest?: number
  required?: boolean
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'required'>) {
  const input = useRef<HTMLInputElement>(null)
  const errorId = `${id}-error`
  return (
    <div className="form-pattern-field">
      <label htmlFor={id}>
        {label} {required ? <RequiredMark /> : null}
      </label>
      <input
        {...inputProps}
        id={id}
        ref={input}
        required={required}
        aria-required={required ? 'true' : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
      />
      {error ? (
        <FieldError
          focusRequest={focusRequest}
          focusTarget={input}
          id={errorId}
          tabIndex={-1}
        >
          {error}
        </FieldError>
      ) : null}
    </div>
  )
}
