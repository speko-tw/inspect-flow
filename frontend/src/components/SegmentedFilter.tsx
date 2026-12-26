import type { KeyboardEvent } from 'react'
import { Button } from './Button'
import './patterns.css'

/** UDS-R34：篩選不是頁籤；按鈕保留 pressed 語意與可見的勾選線索。 */
export function SegmentedFilter<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: readonly {
    value: T
    label: string
    count?: number
    disabled?: boolean
  }[]
  onChange: (value: T) => void
}) {
  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    // 保留瀏覽器與輔助科技的組合鍵（與 PageTabs 相同）。
    if (
      event.nativeEvent.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return
    const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End']
    if (!keys.includes(event.key)) return
    event.preventDefault()
    const enabled = options
      .map((option, i) => (option.disabled ? -1 : i))
      .filter((i) => i >= 0)
    const current = enabled.indexOf(index)
    const next =
      event.key === 'Home'
        ? enabled[0]
        : event.key === 'End'
          ? enabled.at(-1)
          : enabled[
              (current +
                (event.key === 'ArrowRight' ? 1 : -1) +
                enabled.length) %
                enabled.length
            ]
    if (next === undefined) return
    const buttons =
      event.currentTarget.parentElement?.querySelectorAll('button')
    buttons?.[next]?.focus()
    onChange(options[next]!.value)
  }
  return (
    <div role="group" aria-label={label} className="segmented-filter">
      {options.map((option, index) => (
        <Button
          key={option.value}
          type="button"
          variant="secondary"
          className="segmented-filter-option"
          disabled={option.disabled}
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          onKeyDown={(event) => move(event, index)}
        >
          {value === option.value && <span aria-hidden="true">✓ </span>}
          {option.label}
          {option.count !== undefined && ` ${option.count}`}
        </Button>
      ))}
    </div>
  )
}
