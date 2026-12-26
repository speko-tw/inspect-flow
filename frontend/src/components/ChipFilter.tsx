import { useEffect, useRef, type KeyboardEvent } from 'react'

import styles from './shell.module.css'

export interface ChipOption {
  value: string
  label: string
  /** 這個條件下的張數；不給就不顯示。 */
  count?: number
  disabled?: boolean
}

type ChipFilterProps = {
  /** 群組的可及名稱，例如「樓層」「狀態」。 */
  label: string
  options: readonly ChipOption[]
  /** 張數的單位，只用在螢幕閱讀器的名稱。 */
  unit?: string
  /**
   * 放不下就換行、不橫向捲動（位置多選這類選項多、要一眼看完的晶片）。
   * 晶片本身與單列版相同：高 44、999 圓角、選中填色＋粗體＋✓。
   */
  wrap?: boolean
} & (
  | { mode?: 'single'; value: string; onChange: (value: string) => void }
  | {
      mode: 'multi'
      values: readonly string[]
      onChange: (values: string[]) => void
    }
)

/**
 * 篩選晶片列（UDS-R34）：單選或多選、附張數、可橫向捲動（`wrap` 則換行）。
 *
 * 一排晶片只占一行，放不下就在這一行內橫向捲動（整頁不捲）；
 * 選中的那顆會捲進視野。樓層鈕與狀態晶片是兩組各自獨立的 `ChipFilter`，
 * 所以可以並用。每顆晶片高 44，選中有 ✓、2px 主色框與粗體；
 * 方向鍵在晶片間移動焦點，Space／Enter 切換。
 */
export function ChipFilter(props: ChipFilterProps) {
  const { label, options, unit = '張', wrap = false } = props
  const row = useRef<HTMLDivElement>(null)
  const selected = (value: string) =>
    props.mode === 'multi'
      ? props.values.includes(value)
      : props.value === value

  // 單選時，選中的晶片若在視野外就捲進來（例：從網址帶入 8F）。
  const current = props.mode === 'multi' ? undefined : props.value
  useEffect(() => {
    const target = row.current?.querySelector<HTMLElement>(
      '[aria-pressed="true"]',
    )
    const scroller = row.current
    if (!target || !scroller || current === undefined) return
    const left = target.offsetLeft - scroller.offsetLeft
    const right = left + target.offsetWidth
    if (
      left < scroller.scrollLeft ||
      right > scroller.scrollLeft + scroller.clientWidth
    ) {
      scroller.scrollTo({
        left: Math.max(
          0,
          left - scroller.clientWidth / 2 + target.offsetWidth / 2,
        ),
      })
    }
  }, [current])

  function toggle(value: string) {
    if (props.mode === 'multi') {
      props.onChange(
        props.values.includes(value)
          ? props.values.filter((item) => item !== value)
          : [...props.values, value],
      )
    } else {
      props.onChange(value)
    }
  }

  function move(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.nativeEvent.isComposing) return
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End']
    if (!keys.includes(event.key)) return
    const buttons = [
      ...(row.current?.querySelectorAll<HTMLButtonElement>(
        'button:not(:disabled)',
      ) ?? []),
    ]
    const index = buttons.indexOf(event.currentTarget)
    if (index < 0) return
    event.preventDefault()
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? buttons.length - 1
          : (index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) %
            buttons.length
    buttons[next]?.focus()
  }

  return (
    <div role="group" aria-label={label} className={styles.chipFilter}>
      <div
        className={[styles.chipScroll, wrap ? styles.chipWrap : '']
          .filter(Boolean)
          .join(' ')}
        ref={row}
      >
        {options.map((option) => {
          const on = selected(option.value)
          return (
            <button
              key={option.value}
              type="button"
              className={styles.chip}
              aria-pressed={on}
              aria-label={
                option.count === undefined
                  ? undefined
                  : `${option.label}，${option.count} ${unit}`
              }
              disabled={option.disabled}
              onClick={() => toggle(option.value)}
              onKeyDown={move}
            >
              {on ? (
                <span className={styles.chipCheck} aria-hidden="true">
                  ✓
                </span>
              ) : null}
              <span className={styles.chipLabel} data-audit-name>
                {option.label}
              </span>
              {option.count === undefined ? null : (
                <span className={styles.chipCount} aria-hidden="true">
                  {option.count}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** 樓層排序鍵：地下（B2、B1）→ 地上（1F…10F，依數字）→ 屋頂 → 其他。 */
function floorKey(floor: string): [number, number] {
  const text = floor.trim().toUpperCase()
  const basement = /^B(\d+)F?$/.exec(text)
  if (basement) return [0, -Number(basement[1])]
  const above = /^(\d+)F?$/.exec(text)
  if (above) return [1, Number(above[1])]
  if (/^(R|RF|屋頂|頂樓)$/.test(text)) return [2, 0]
  return [3, 0]
}

/** 樓層由下往上排；沒有樓層的「其他」排最後（SHT-R88）。 */
export function compareFloors(a: string, b: string): number {
  const [groupA, orderA] = floorKey(a)
  const [groupB, orderB] = floorKey(b)
  return groupA - groupB || orderA - orderB || a.localeCompare(b, 'zh-Hant')
}

/**
 * 樓層鈕列：「全部樓層」加各樓層，附張數，點一下就切、不需確認。
 *
 * 值的約定跟 API 的 `floor` 參數一致：空字串是全部樓層，`NONE` 是位置
 * 沒有樓層的「其他」。呼叫端傳入的順序不拘，元件依 `compareFloors` 排序，
 * 「其他」固定排最後。
 */
export function FloorFilter({
  floors,
  value,
  onChange,
  total,
  allLabel = '全部樓層',
}: {
  /** `floor` 為 `NONE` 代表沒有樓層的位置。 */
  floors: readonly { floor: string; count: number }[]
  value: string
  onChange: (floor: string) => void
  total: number
  allLabel?: string
}) {
  const named = floors
    .filter((item) => item.floor !== 'NONE')
    .toSorted((a, b) => compareFloors(a.floor, b.floor))
  const other = floors.find((item) => item.floor === 'NONE')
  const options: ChipOption[] = [
    { value: '', label: allLabel, count: total },
    ...named.map((item) => ({
      value: item.floor,
      label: item.floor,
      count: item.count,
    })),
    ...(other ? [{ value: 'NONE', label: '其他', count: other.count }] : []),
  ]
  return (
    <ChipFilter
      label="樓層"
      options={options}
      value={value}
      onChange={onChange}
    />
  )
}
