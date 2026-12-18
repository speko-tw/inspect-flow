import { useEffect, useRef, useState, type RefObject } from 'react'

/**
 * 起訖時間欄位（含標籤、提示、清除鈕與錯誤）。
 *
 * 空值時顯示成唯讀文字框「不限」：Safari 的空 datetime-local 仍會畫出
 * 淡色日期，看起來像已填值。聚焦（Tab 進入）或點擊時換成
 * datetime-local，Tab 進入即可直接輸入，點擊時再開啟選擇器；有值時
 * 就是一般的 datetime-local，清除後回到「不限」。表單送出的值（本地
 * 時間字串，空字串代表不限）不變。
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
  const [editing, setEditing] = useState(false)
  // 點擊才開選擇器；Tab 進入只換成可輸入的欄位，不彈出視窗打斷輸入。
  const openPickerRef = useRef(false)
  // 清除後把焦點留在欄位，但不能因此又換成選擇器。
  const skipFocusSwitchRef = useRef(false)
  const showPicker = value !== '' || editing

  useEffect(() => {
    if (!editing) return
    const input = inputRef.current
    input?.focus()
    if (openPickerRef.current) {
      openPickerRef.current = false
      try {
        input?.showPicker?.()
      } catch {
        // 沒有使用者啟用狀態或瀏覽器不支援時，維持可直接輸入。
      }
    }
  }, [editing, inputRef])

  function clear() {
    skipFocusSwitchRef.current = true
    setEditing(false)
    onChange('')
  }

  useEffect(() => {
    if (value !== '' || editing || !skipFocusSwitchRef.current) return
    inputRef.current?.focus()
    skipFocusSwitchRef.current = false
  }, [value, editing, inputRef])

  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const describedBy = error ? `${hintId} ${errorId}` : hintId
  return (
    <div className="audit-datetime">
      <label htmlFor={id}>{label}</label>
      {showPicker ? (
        <input
          aria-describedby={describedBy}
          aria-invalid={Boolean(error)}
          id={id}
          onBlur={() => {
            if (value === '') setEditing(false)
          }}
          onChange={(event) => onChange(event.target.value)}
          ref={inputRef}
          type="datetime-local"
          value={value}
        />
      ) : (
        <input
          aria-describedby={describedBy}
          aria-invalid={Boolean(error)}
          className="audit-datetime-empty"
          id={id}
          onFocus={() => {
            if (skipFocusSwitchRef.current) return
            setEditing(true)
          }}
          onPointerDown={() => {
            openPickerRef.current = true
          }}
          readOnly
          ref={inputRef}
          type="text"
          value="不限"
        />
      )}
      <p className="audit-datetime-hint" id={hintId}>
        留空表示不限
        {value && (
          <button onClick={clear} type="button">
            {clearLabel}
          </button>
        )}
      </p>
      {error && (
        <span className="audit-filter-error" id={errorId} role="alert">
          {error}
        </span>
      )}
    </div>
  )
}
