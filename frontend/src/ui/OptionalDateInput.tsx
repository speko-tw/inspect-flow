import { useRef, useState } from 'react'
import { Input, type InputProps } from '../components'
import styles from './optionalDate.module.css'

/** 空日期只改顯示，不補值或切 input 型態；Safari 不會把今天偽裝成已填。 */
export function OptionalDateInput({
  emptyLabel = '未設定',
  ...props
}: InputProps & { emptyLabel?: string }) {
  const [focused, setFocused] = useState(false)
  const openOnClick = useRef(false)
  const empty = !props.value && !focused
  return (
    <span className={styles.host} data-empty={empty || undefined}>
      <Input
        {...props}
        type={props.type === 'datetime-local' ? 'datetime-local' : 'date'}
        onFocus={(event) => {
          setFocused(true)
          props.onFocus?.(event)
        }}
        onBlur={(event) => {
          setFocused(false)
          props.onBlur?.(event)
        }}
        onPointerDown={(event) => {
          openOnClick.current = empty
          props.onPointerDown?.(event)
        }}
        onClick={(event) => {
          props.onClick?.(event)
          if (!openOnClick.current || event.defaultPrevented) return
          openOnClick.current = false
          try {
            event.currentTarget.showPicker?.()
          } catch {
            // 沒有選擇器的瀏覽器仍可直接編輯原生日期欄。
          }
        }}
      />
      {empty && (
        <span className={styles.empty} aria-hidden="true">
          {emptyLabel}
        </span>
      )}
    </span>
  )
}
