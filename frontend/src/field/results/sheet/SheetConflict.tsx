import { Button } from '../../../components/Button'
import { Notice } from '../../../ui/Notice'
import type { SheetPoint } from '../../../sheets'
import { resultLabel, severityLabel } from '../resultCopy'
import type { SheetFlow } from './useSheetFlow'
import type { SheetAnswer } from './answer'

/** 版本衝突後並列最新內容；使用者核對前保留自己的輸入。 */
export function SheetConflict({ flow }: { flow: SheetFlow }) {
  const { sheet, conflict, comparison, edits, saving, draftConflictPointId } =
    flow
  if (!sheet) return null
  const draftConflict = sheet.points.find(
    (point) => point.point_id === draftConflictPointId,
  )
  return (
    <>
      {draftConflict?.draft && (
        <Notice variant="warning" autoReveal={false}>
          <p>
            {draftConflict.result?.filled_by.name_zh ?? '其他人'}
            {' 剛才改過這一項。'}請比對後選擇要採用的內容。
          </p>
          <div
            aria-label="內容比對"
            className="sheet-conflict-comparison"
            role="group"
          >
            <section>
              <h3>目前已存結果</h3>
              <DraftSummary
                point={draftConflict}
                value={draftConflict.result}
              />
            </section>
            <section>
              <h3>尚未升格的草稿</h3>
              <DraftSummary
                point={draftConflict}
                value={
                  edits[draftConflict.point_id]?.value ?? draftConflict.draft
                }
              />
            </section>
          </div>
          <div className="sheet-fill-navigation">
            <Button
              disabled={saving || !draftConflict.result}
              onClick={() =>
                void flow.run(() =>
                  flow.resolveDraftConflict(draftConflict.point_id, 'result'),
                )
              }
            >
              採用目前已存結果
            </Button>
            <Button
              disabled={saving}
              onClick={() =>
                void flow.run(() =>
                  flow.resolveDraftConflict(draftConflict.point_id, 'draft'),
                )
              }
            >
              採用草稿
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
                {p.title}：這項內容已更新。
                重新載入後保留你的輸入，請比對後再儲存。
              </p>
            ))}
          <Button
            disabled={saving}
            onClick={() => void flow.run(flow.reloadConflict)}
          >
            載入最新版本，保留我的輸入
          </Button>
        </Notice>
      )}
      {comparison && (
        <section className="sheet-latest" aria-label="最新已保存內容">
          <h2>最新已保存內容（供核對）</h2>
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
    </>
  )
}

function DraftSummary({
  point,
  value,
}: {
  point: SheetPoint
  value: SheetPoint['draft'] | SheetPoint['result'] | SheetAnswer
}) {
  if (!value) return <p>目前沒有已存結果。</p>
  const measurements = Array.isArray(value.measurements)
    ? value.measurements
    : Object.entries(value.measurements).map(([field_id, text]) => ({
        field_id,
        value: text,
      }))
  return (
    <>
      <p>
        {value.outcome ? resultLabel(value.outcome) : '尚未判定'}
        {value.severity ? ` · ${severityLabel(value.severity)}` : ''}
      </p>
      {measurements.map((measurement) => (
        <p key={measurement.field_id}>
          {point.measurement_fields.find(
            (field) => field.field_id === measurement.field_id,
          )?.name ?? '實測值'}
          ：{measurement.value}
        </p>
      ))}
      {value.comment && <p>備註：{value.comment}</p>}
      {value.na_reason && <p>不適用原因：{value.na_reason}</p>}
    </>
  )
}
