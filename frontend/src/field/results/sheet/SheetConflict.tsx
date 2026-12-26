import { Button } from '../../../components/Button'
import { Notice } from '../../../ui/Notice'
import { resultLabel, severityLabel } from '../resultCopy'
import type { SheetFlow } from './useSheetFlow'

/** 版本衝突後並列最新內容；使用者核對前保留自己的輸入。 */
export function SheetConflict({ flow }: { flow: SheetFlow }) {
  const { sheet, conflict, comparison, edits, saving } = flow
  if (!sheet) return null
  return (
    <>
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
