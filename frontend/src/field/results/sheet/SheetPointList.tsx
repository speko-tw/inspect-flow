import { useState } from 'react'
import { Button } from '../../../components/Button'
import type { FieldSheetDetail } from '../../../sheets'
import { SheetPointSummary } from './SheetPointSummary'

/** SHT-AC63、AC98：清單區分草稿與完整，批次無此項目只選未有結果者。 */
export function SheetPointList({
  sheet,
  disabled,
  open,
  bulkNa,
}: {
  sheet: FieldSheetDetail
  disabled: boolean
  open: (pointId: string) => void
  bulkNa: (pointIds: string[]) => void
}) {
  const [picked, setPicked] = useState<string[]>([])
  const [failOnly, setFailOnly] = useState(false)
  const points = sheet.points.filter(
    (point) => !failOnly || (point.draft ?? point.result)?.outcome === 'FAIL',
  )
  return (
    <section aria-label="項目清單">
      <div className="sheet-list-title">
        <h2>項目清單</h2>
        {sheet.points.length > 0 && (
          <Button
            aria-pressed={failOnly}
            onClick={() => setFailOnly(!failOnly)}
          >
            只看不符合
          </Button>
        )}
      </div>
      {sheet.points.length > 0 && <p>沒有的項目可以一次勾起來標。</p>}
      {sheet.points.length === 0 && <p>目前沒有檢查項目，請聯絡專案經理。</p>}
      {failOnly && sheet.points.length > 0 && points.length === 0 && (
        <p>沒有不符合的項目。</p>
      )}
      <ul className="sheet-point-list">
        {points.map((point) => (
          <li key={point.point_id}>
            <div className="sheet-point-row">
              <div className="sheet-point-description">
                {!point.result && !point.draft ? (
                  <label className="sheet-pick">
                    <input
                      type="checkbox"
                      aria-label={`勾選：${point.title}`}
                      disabled={disabled}
                      checked={picked.includes(point.point_id)}
                      onChange={(event) =>
                        setPicked((values) =>
                          event.target.checked
                            ? [...values, point.point_id]
                            : values.filter((id) => id !== point.point_id),
                        )
                      }
                    />
                  </label>
                ) : (
                  <span aria-hidden="true" />
                )}
                <div>
                  <h3>
                    {point.sequence}. {point.title}
                  </h3>
                  <SheetPointSummary point={point} />
                  {point.needs_refill && (
                    <small>檢查表已更新，請重新確認。</small>
                  )}
                </div>
              </div>
              <Button
                disabled={disabled}
                onClick={() => open(point.point_id)}
                aria-label={`${point.draft ? '前往確認' : '填寫'}：${point.title}`}
              >
                {point.draft ? '去確認' : point.result ? '看這項' : '去填'}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {picked.length > 0 && (
        <Button
          disabled={disabled}
          onClick={() => {
            bulkNa(picked)
            setPicked([])
          }}
        >
          將 {picked.length} 項標為無此項目
        </Button>
      )}
    </section>
  )
}
