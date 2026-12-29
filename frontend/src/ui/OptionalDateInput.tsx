import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react'
import { Input, type InputProps } from '../components'
import styles from './optionalDate.module.css'

const INCOMPLETE = '日期還沒填完整，請補齊或清除。'

/** 原生日期分段尚未組成值時，阻擋送出而不把舊值誤寫成空值。 */
export function validateDateInputs(
  root: ParentNode | null = document,
  focus = true,
): boolean {
  const invalid = Array.from(
    root?.querySelectorAll<HTMLInputElement>(
      'input[type="date"], input[type="datetime-local"]',
    ) ?? [],
  ).find((input) => input.validity.badInput)
  if (focus) invalid?.focus()
  return !invalid
}

/** 空日期只改顯示，不補值或切 input 型態；Safari 不會把今天偽裝成已填。 */
export function OptionalDateInput({
  emptyLabel = '未設定',
  ...props
}: InputProps & { emptyLabel?: string }) {
  const [focused, setFocused] = useState(false)
  const [display, setDisplay] = useState(props.value ?? '')
  const [incomplete, setIncomplete] = useState(false)
  const host = useRef<HTMLSpanElement>(null)
  const lastValue = useRef(props.value)
  const forwardedEvent = useRef<Event | null>(null)
  const forwardedValue = useRef(String(props.value ?? ''))
  const errorId = useId()
  const openOnClick = useRef(false)
  const empty = !display && !focused && !incomplete
  function mark(input: HTMLInputElement, invalid: boolean) {
    setIncomplete(invalid)
    input.setCustomValidity(invalid ? INCOMPLETE : '')
    if (invalid) input.dataset.incompleteDate = 'true'
    else delete input.dataset.incompleteDate
  }
  function change(event: FormEvent<HTMLInputElement>) {
    const input = event.currentTarget
    setDisplay(input.value)
    const invalid = input.validity.badInput
    mark(input, invalid)
    if (
      !invalid &&
      forwardedEvent.current !== event.nativeEvent &&
      forwardedValue.current !== input.value
    ) {
      forwardedEvent.current = event.nativeEvent
      forwardedValue.current = input.value
      props.onChange?.(event as ChangeEvent<HTMLInputElement>)
    }
  }
  useEffect(() => {
    if (lastValue.current === props.value) return
    lastValue.current = props.value
    forwardedValue.current = String(props.value ?? '')
    setDisplay(props.value ?? '')
    const input = host.current?.querySelector('input')
    if (input) mark(input, false)
  }, [props.value])
  useEffect(() => {
    const form = host.current?.closest('form')
    if (!form) return
    const check = (event: Event) => {
      if (!event.defaultPrevented && !validateDateInputs(form)) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    form.addEventListener('submit', check, true)
    return () => form.removeEventListener('submit', check, true)
  }, [])
  return (
    <span ref={host} className={styles.host} data-empty={empty || undefined}>
      <Input
        {...props}
        value={display}
        aria-invalid={incomplete || props['aria-invalid']}
        aria-describedby={
          [props['aria-describedby'], incomplete ? errorId : '']
            .filter(Boolean)
            .join(' ') || undefined
        }
        onInput={(event) => {
          change(event)
          props.onInput?.(event)
        }}
        onChange={change}
        type={props.type === 'datetime-local' ? 'datetime-local' : 'date'}
        onFocus={(event) => {
          setFocused(true)
          props.onFocus?.(event)
        }}
        onBlur={(event) => {
          setFocused(false)
          change(event)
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
      {incomplete && (
        <span id={errorId} className="field-error">
          {INCOMPLETE}
        </span>
      )}
      {empty && (
        <span className={styles.empty} aria-hidden="true">
          {emptyLabel}
        </span>
      )}
    </span>
  )
}
