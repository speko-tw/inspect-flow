/** 報告五個有序步驟；依 RPT-R45 標示完成步驟及經理專屬操作。 */
export function ReportSteps({
  step,
  manager = false,
  complete = false,
}: {
  step: number
  manager?: boolean
  complete?: boolean
}) {
  const labels = ['選查驗單', '確認資料', '產生、預覽', '核發', '登記送出']
  const numerals = ['①', '②', '③', '④', '⑤']
  const index = Math.max(0, Math.min(4, step - 1))
  const mobileLabel =
    `步驟 ${step}／5\u3000${complete ? '✓' : numerals[index]} ` +
    labels[index] +
    (!complete && !manager && index >= 3 ? '（專案經理做）' : '')
  return (
    <nav className="report-progress" aria-label="報告流程">
      <p className="report-progress__mobile">{mobileLabel}</p>
      <ol className="report-progress__list" aria-label="報告的五個步驟">
        {labels.map((label, itemIndex) => {
          const done = complete || itemIndex + 1 < step
          const restricted = itemIndex > 2 && !manager
          return (
            <li
              key={label}
              aria-current={
                !complete && step === itemIndex + 1 ? 'step' : undefined
              }
              data-done={done || undefined}
              data-restricted={restricted || undefined}
            >
              <span className="report-progress__indicator" aria-hidden="true">
                {done ? '✓' : numerals[itemIndex]}
              </span>{' '}
              <span className="report-progress__copy">
                <span className="report-progress__label">{label}</span>
                {restricted && <small>專案經理做</small>}
                {done && <small className="sr-only">已完成</small>}
              </span>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
import './ReportSteps.css'
