import { useEffect, useRef } from 'react'
import { revealElement } from '../../../ui/reveal'
import { Button } from '../../../components/Button'
import { Notice } from '../../../ui/Notice'
import type { SheetPoint } from '../../../sheets'
import { resultLabel, severityLabel } from '../resultCopy'
import type { SheetFlow } from './useSheetFlow'
import type { SheetAnswer } from './answer'

/** 版本衝突後並列最新內容；使用者核對前保留自己的輸入。 */
export function SheetConflict({ flow }: { flow: SheetFlow }) {
  const {
    sheet,
    conflict,
    comparison,
    comparisonAttempt,
    edits,
    saving,
    draftConflictPointId,
    draftConflictSource,
  } = flow
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!draftConflictPointId && !conflict) return
    revealElement(panel.current, 'start')
    panel.current?.focus({ preventScroll: true })
  }, [draftConflictPointId, conflict, comparison, comparisonAttempt])
  if (!sheet) return null
  const draftConflict = sheet.points.find(
    (point) => point.point_id === draftConflictPointId,
  )
  const other =
    draftConflictSource === 'draft'
      ? draftConflict?.draft
      : draftConflict?.result
  const otherName =
    draftConflictSource === 'draft'
      ? draftConflict?.draft?.saved_by.name_zh
      : draftConflict?.result?.filled_by.name_zh
  return (
    <div ref={panel} tabIndex={-1}>
      {draftConflict &&
        (draftConflict.draft || edits[draftConflict.point_id]) && (
          <Notice variant="warning" autoReveal={false}>
            <h2 className="sheet-conflict-heading">
              {otherName ?? '其他人'}剛才改過『
              {draftConflict.title}』
            </h2>
            <p>
              {comparisonAttempt ? '請先選一份' : '兩份不一樣，請選一份。'}
            </p>
            <div
              aria-label="兩份填寫內容"
              className="sheet-conflict-comparison"
              role="group"
            >
              <section>
                <h3>
                  {otherName ?? '其他人'}
                  填的（{draftConflictSource === 'draft' ? '已暫存' : '已送出'}
                  ）
                </h3>
                <DraftSummaryPair
                  point={draftConflict}
                  side="left"
                  left={other ?? null}
                  right={
                    edits[draftConflict.point_id]?.value ??
                    draftConflict.draft ??
                    null
                  }
                />
              </section>
              <section>
                <h3>你剛才填的（還沒送出）</h3>
                <DraftSummaryPair
                  point={draftConflict}
                  side="right"
                  left={other ?? null}
                  right={
                    edits[draftConflict.point_id]?.value ??
                    draftConflict.draft ??
                    null
                  }
                />
              </section>
              <CommonSummary
                point={draftConflict}
                left={other ?? null}
                right={
                  edits[draftConflict.point_id]?.value ??
                  draftConflict.draft ??
                  null
                }
              />
            </div>
            <div className="sheet-fill-navigation sheet-conflict-actions">
              <Button
                disabled={saving || !other}
                onClick={() =>
                  void flow.run(() =>
                    flow.resolveDraftConflict(
                      draftConflict.point_id,
                      'result',
                    ),
                  )
                }
              >
                用對方的
              </Button>
              <Button
                disabled={saving}
                onClick={() =>
                  void flow.run(() =>
                    flow.resolveDraftConflict(draftConflict.point_id, 'draft'),
                  )
                }
              >
                用我填的
              </Button>
            </div>
          </Notice>
        )}
      {conflict && (
        <Notice variant="warning" autoReveal={false}>
          {sheet.points
            .filter((p) => edits[p.point_id])
            .map((p) => (
              <p key={p.point_id}>
                {p.title}
                ：這項內容剛被改過。重新讀取後，你填的內容還在；請看過後再送出。
              </p>
            ))}
          <Button
            disabled={saving}
            onClick={() => void flow.run(() => flow.reloadConflict())}
          >
            重新讀取內容，保留我的輸入
          </Button>
        </Notice>
      )}
      {comparison && !draftConflictPointId && (
        <section className="sheet-latest" aria-label="目前已送出的內容">
          <h2>目前已送出的內容（供核對）</h2>
          {comparison.points
            .filter((p) => edits[p.point_id])
            .map((p) => {
              const saved = p.draft ?? p.result
              return (
                <div key={p.point_id}>
                  <h3>{p.title}</h3>
                  <p>
                    {saved?.outcome ? resultLabel(saved.outcome) : '尚未判定'}
                    {saved?.severity
                      ? ` · ${severityLabel(saved.severity)}`
                      : ''}
                  </p>
                  {saved?.measurements.map((m) => (
                    <p key={m.field_id}>
                      {
                        p.measurement_fields.find(
                          (f) => f.field_id === m.field_id,
                        )?.name
                      }
                      ：{m.value}
                    </p>
                  ))}
                  <p>
                    {saved?.comment}
                    {saved?.na_reason}
                  </p>
                </div>
              )
            })}
        </section>
      )}
    </div>
  )
}

function DraftSummaryPair({
  point,
  side,
  left,
  right,
}: {
  point: SheetPoint
  side: 'left' | 'right'
  left: SheetPoint['draft'] | SheetPoint['result']
  right: SheetPoint['draft'] | SheetPoint['result'] | SheetAnswer
}) {
  const leftValues = summaryValues(point, left)
  const rightValues = summaryValues(point, right)
  const keys = [...new Set([...leftValues.keys(), ...rightValues.keys()])]
  const different = keys.filter(
    (key) => leftValues.get(key) !== rightValues.get(key),
  )
  const values = side === 'left' ? leftValues : rightValues
  return (
    <div className="sheet-conflict-values">
      {different.map((key) => (
        <p key={key}>
          <strong>{values.get(key) ?? '未填寫'}</strong>
        </p>
      ))}
    </div>
  )
}

function CommonSummary({
  point,
  left,
  right,
}: {
  point: SheetPoint
  left: SheetPoint['draft'] | SheetPoint['result']
  right: SheetPoint['draft'] | SheetPoint['result'] | SheetAnswer
}) {
  const leftValues = summaryValues(point, left)
  const rightValues = summaryValues(point, right)
  const common = [...leftValues.keys()].filter(
    (key) => leftValues.get(key) === rightValues.get(key),
  )
  if (common.length === 0) return null
  return (
    <p className="sheet-conflict-common">
      其他都一樣：{common.map((key) => leftValues.get(key)).join('、')}
    </p>
  )
}

function summaryValues(
  point: SheetPoint,
  value: SheetPoint['draft'] | SheetPoint['result'] | SheetAnswer,
) {
  const values = new Map<string, string>()
  if (!value) return values
  if (value.outcome) values.set('outcome', resultLabel(value.outcome))
  if (value.severity) values.set('severity', severityLabel(value.severity))
  const measurements = Array.isArray(value.measurements)
    ? value.measurements
    : Object.entries(value.measurements).map(([field_id, text]) => ({
        field_id,
        value: text,
      }))
  for (const measurement of measurements) {
    const field = point.measurement_fields.find(
      (field) => field.field_id === measurement.field_id,
    )
    const name = field?.name ?? '實測值'
    const unit = field?.unit ? ` ${field.unit}` : ''
    values.set(
      `measurement:${measurement.field_id}`,
      `${name} ${measurement.value}${unit}`,
    )
  }
  if (value.comment) values.set('comment', `備註：${value.comment}`)
  if (value.na_reason)
    values.set('na_reason', `不適用原因：${value.na_reason}`)
  return values
}
