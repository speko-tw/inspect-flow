/** 報告三個有序步驟；已完成的步驟打勾，手機仍保留完整文字。 */
export function ReportSteps({ step }: { step: number }) {
  return (
    <ol className="report-steps" aria-label="新增報告的步驟">
      {['挑選項目', '填寫資料', '產生與下載'].map((label, index) => {
        const done = index + 1 < step
        return (
          <li
            key={label}
            aria-current={step === index + 1 ? 'step' : undefined}
            data-done={done || undefined}
          >
            <span aria-hidden="true">{done ? '✓' : index + 1}</span>
            {label}
            {done && <small>已完成</small>}
          </li>
        )
      })}
    </ol>
  )
}
