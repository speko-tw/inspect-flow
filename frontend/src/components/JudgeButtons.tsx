import { useId } from 'react'

import styles from './shell.module.css'

export type Judgement = 'PASS' | 'FAIL' | 'NA'

const OPTIONS: readonly { value: Judgement; symbol: string; label: string }[] =
  [
    { value: 'PASS', symbol: '✓', label: '符合' },
    { value: 'FAIL', symbol: '✕', label: '不符合' },
    { value: 'NA', symbol: '–', label: '不適用' },
  ]

/**
 * 現場判定大鈕：符合、不符合、不適用（UDS-R41、UDS-AC40）。
 *
 * - 高度 ≥ 56px，符號加文字，不只靠顏色；初始不預選（CMV-R01）。
 * - 選中沿用分段規則：✓ 角標、2px 主色框、字重 700。
 * - 用原生單選（`fieldset` + `legend`）：方向鍵切換、Tab 進出整組，
 *   讀屏器唸出「3 選 1」。
 */
export function JudgeButtons({
  value,
  onChange,
  legend = '判定結果',
  disabled = false,
  error,
  name,
}: {
  /** `undefined` 表示還沒選。 */
  value?: Judgement
  onChange: (value: Judgement) => void
  /** 群組名稱；畫面上不顯示，讀屏器會唸。 */
  legend?: string
  disabled?: boolean
  /** 欄位錯誤（例：「請選一個判定」），顯示在按鈕下方。 */
  error?: string
  name?: string
}) {
  const generated = useId()
  const group = name ?? generated
  const errorId = `${generated}-error`
  return (
    <fieldset
      className={styles.judge}
      disabled={disabled}
      aria-describedby={error ? errorId : undefined}
      aria-invalid={error ? true : undefined}
    >
      <legend className="visually-hidden">{legend}</legend>
      <div className={styles.judgeRow}>
        {OPTIONS.map((option) => (
          <label
            key={option.value}
            className={styles.judgeOption}
            data-judge={option.value}
          >
            <input
              type="radio"
              name={group}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              className={styles.judgeInput}
            />
            <span className={styles.judgeFace}>
              <span className={styles.judgeSymbol} aria-hidden="true">
                {option.symbol}
              </span>
              <span>{option.label}</span>
            </span>
            <span className={styles.judgeCheck} aria-hidden="true">
              ✓
            </span>
          </label>
        ))}
      </div>
      {error ? (
        <p id={errorId} className={styles.judgeError}>
          <span aria-hidden="true">⚠ </span>
          {error}
        </p>
      ) : null}
    </fieldset>
  )
}
