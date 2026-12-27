import { useRef, useState, type RefObject } from 'react'

/**
 * 起訖時間欄位（含標籤、提示、清除鈕與錯誤）。
 *
 * 欄位永遠是 `datetime-local`（不換 input 型態，鍵盤輸入、Backspace 清
 * 段、行動裝置的原生選擇器都照常運作）。空值且沒有焦點時，Safari 仍會
 * 畫出淡色的日期，看起來像已填值；這時把原生文字隱藏，改用覆蓋層顯示
 * 「不限」。聚焦或有值時顯示原生欄位。表單送出的值（本地時間字串，
 * 空字串代表不限）不變。
 */
export function AuditDateTimeField({
  id,
  label,
  clearLabel,
  value,
  onChange,
  error,
  inputRef,
}: {
  id: string
  label: string
  clearLabel: string
  value: string
  onChange: (value: string) => void
  error?: string
  inputRef: RefObject<HTMLInputElement | null>
}) {
  const [focused, setFocused] = useState(false)
  // 只有點在「不限」覆蓋層上才開選擇器；平常點欄位是編輯各段，不該
  // 每次都彈視窗。
  const openOnClickRef = useRef(false)
  const showUnlimited = value === '' && !focused

  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  return (
    <div className="audit-datetime">
      <label htmlFor={id}>{label}</label>
      <div
        className="audit-datetime-control"
        data-unlimited={showUnlimited || undefined}
      >
        <input
          aria-describedby={error ? `${errorId} ${hintId}` : hintId}
          aria-invalid={Boolean(error)}
          id={id}
          onBlur={() => setFocused(false)}
          onChange={(event) => onChange(event.target.value)}
          onClick={() => {
            if (!openOnClickRef.current) return
            openOnClickRef.current = false
            try {
              inputRef.current?.showPicker?.()
            } catch {
              // 瀏覽器不支援或沒有使用者啟用狀態時，維持可直接輸入。
            }
          }}
          onFocus={() => setFocused(true)}
          onPointerDown={() => {
            openOnClickRef.current = showUnlimited
          }}
          ref={inputRef}
          type="datetime-local"
          value={value}
        />
        {showUnlimited && (
          <span
            aria-hidden="true"
            className="audit-datetime-unlimited"
            data-audit-ignore="Safari 原生空日期欄會覆蓋這個裝飾文字"
          >
            不限
          </span>
        )}
      </div>
      {error && (
        <span className="audit-filter-error" id={errorId} role="alert">
          {error}
        </span>
      )}
      <p className="audit-datetime-hint">
        <span id={hintId}>留空表示不限</span>
        {value && (
          <button
            onClick={() => {
              onChange('')
              // 焦點回到欄位：此時仍聚焦，顯示原生空欄位可直接再輸入，
              // 離開後才顯示「不限」。
              inputRef.current?.focus()
            }}
            type="button"
          >
            {clearLabel}
          </button>
        )}
      </p>
    </div>
  )
}
