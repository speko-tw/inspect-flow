import { Card } from '../../../components/Card'
import { Button } from '../../../components/Button'
import { Notice } from '../../../ui/Notice'
import type {
  CompleteBody,
  CompletionCheck,
  FieldSheetDetail,
} from '../../../sheets'
import { answerFrom, outsideStandard, remaining } from './answer'
import { SheetPointSummary } from './SheetPointSummary'
import { CompletionFields } from './CompletionFields'

const PROBLEMS: Record<string, string> = {
  draft_pending: '草稿還沒填齊',
  result_missing: '尚未判定',
  result_invalid: '實測值或判定資料不完整',
  photos_insufficient: '照片不足',
  result_incomplete: '實測值或判定資料不完整',
  needs_refill: '檢查標準已更新，請重填',
  end_before_start: '結束早於開始，請核對日期與時間',
}

/** 預檢缺少項目識別時仍指出實際問題種類，讓現場知道要查什麼。 */
export function sheetPrecheckGuidance(check: CompletionCheck): string {
  const kinds = [
    ...new Set(
      check.problems.map(
        (problem) => PROBLEMS[problem.kind] ?? '檢查項目資料有誤',
      ),
    ),
  ]
  return (
    `整張單仍有缺漏：${kinds.join('、') || '填寫內容未齊'}。` +
    '請從項目清單檢查；無法處理時請聯絡專案經理。'
  )
}

/** SHT-R68、R70：完成前檢視與實際檢查日；預檢不取代最後送出的後端覆核。 */
export function SheetReview({
  sheet,
  check,
  errors,
  disabled,
  value,
  onChange,
  open,
  retry,
  hideCompletionFields = false,
  inspectorName,
}: {
  sheet: FieldSheetDetail
  check: CompletionCheck | null
  errors: Record<string, string>
  disabled: boolean
  value: CompleteBody
  onChange: (value: CompleteBody) => void
  open: (pointId: string, path?: string) => void
  retry: () => void
  hideCompletionFields?: boolean
  inspectorName?: string
}) {
  const outside = sheet.points.filter((point) =>
    outsideStandard(point, answerFrom(point)),
  )
  const selected = sheet.points.reduce(
    (counts, point) => {
      const outcome = (point.draft ?? point.result)?.outcome
      if (outcome) counts[outcome] += 1
      return counts
    },
    { PASS: 0, FAIL: 0, NA: 0 },
  )
  if (sheet.points.length === 0)
    return (
      <section aria-label="完成前檢視">
        <h2>完成前，先看一眼</h2>
        <p>照片 {sheet.photo_count} 張</p>
        <p>目前沒有檢查項目，請聯絡專案經理。</p>
      </section>
    )
  return (
    <section aria-label="完成前檢視" className="sheet-review">
      <h2>完成前，先看一眼</h2>
      <p>照片 {sheet.photo_count} 張</p>
      {!hideCompletionFields && (
        <CompletionFields
          sheetId={sheet.id}
          value={value}
          onChange={onChange}
          errors={errors}
          disabled={disabled}
          inspectorName={inspectorName}
        />
      )}
      {check && (
        <p className="sheet-review-counts">
          <span>符合 {selected.PASS}</span>
          <span>不符合 {selected.FAIL}</span>
          <span>不適用 {selected.NA}</span>
          <span>還沒填齊 {remaining(sheet)}</span>
        </p>
      )}
      <p className="sheet-review-copy">核對後完成；判定錯誤請聯絡經理。</p>
      {outside.length > 0 && (
        <Notice variant="warning" autoReveal={false}>
          <p>以下項目實測超出標準，但選了符合；請再確認，仍可完成。</p>
          <ul>
            {outside.map((point) => (
              <li key={point.point_id}>{point.title}</li>
            ))}
          </ul>
        </Notice>
      )}
      {!check ? (
        <Button onClick={retry} disabled={disabled}>
          重新載入完成前檢視
        </Button>
      ) : (
        <>
          <Card className="sheet-review-card">
            <ul className="sheet-review-list">
              {sheet.points.map((point) => {
                const problems = check.problems.filter(
                  (p) => p.point_id === point.point_id,
                )
                // 未判定已由摘要說明；缺項列只補其他可處理的原因。
                const messages = problems
                  .filter(
                    (problem) =>
                      problem.kind !== 'result_missing' &&
                      (problem.kind !== 'draft_pending' || !point.draft),
                  )
                  .map((problem) => PROBLEMS[problem.kind] ?? '請核對這個項目')
                const incomplete = problems.length > 0 || Boolean(point.draft)
                const summary = (
                  <>
                    <h3 className="card-name">
                      {point.sequence}. {point.title}
                    </h3>
                    <SheetPointSummary point={point} />
                  </>
                )
                return (
                  <li key={point.point_id}>
                    {!incomplete ? (
                      <Button
                        variant="secondary"
                        className="sheet-review-open"
                        disabled={disabled}
                        onClick={() => open(point.point_id)}
                        aria-label={`檢視：${point.title}`}
                      >
                        <div className="sheet-review-content">
                          <div className="sheet-review-text">{summary}</div>
                          <span
                            className="sheet-review-chevron"
                            aria-hidden="true"
                          >
                            ›
                          </span>
                        </div>
                      </Button>
                    ) : (
                      <div className="sheet-review-content">
                        <h3 className="card-name">
                          {point.sequence}. {point.title}
                        </h3>
                        <SheetPointSummary point={point} />
                        {messages.length > 0 && (
                          <p className="sheet-point-problems">
                            {messages.join('、')}
                          </p>
                        )}
                      </div>
                    )}
                    {problems.length > 0 || point.draft ? (
                      <Button
                        disabled={disabled}
                        onClick={() => {
                          const problem = problems[0]
                          const index = point.measurement_fields.findIndex(
                            (f) =>
                              f.field_id === problem?.measurement_field_id,
                          )
                          open(
                            point.point_id,
                            index >= 0
                              ? `/measurements/${index}/value`
                              : undefined,
                          )
                        }}
                        aria-label={`${point.draft ? '前往確認' : '前往填寫'}：${point.title}`}
                      >
                        {point.draft ? '去確認' : '去填'}
                      </Button>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          </Card>
          {check.problems.some((problem) => !problem.point_id) && (
            <Notice variant="warning">
              整張單仍有缺漏，請重新檢查照片與填寫內容。
            </Notice>
          )}
        </>
      )}
    </section>
  )
}
