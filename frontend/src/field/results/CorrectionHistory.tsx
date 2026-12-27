import { Button } from '../../components/Button'
import { Card } from '../../components/Card'
import { Notice } from '../../ui/Notice'
import type { FieldCorrection } from '../api'
import { formatRecordedTime } from '../evidence/labelText'
import type { Point } from './resultTypes'

/** 這個檢查項目的更正紀錄：改了什麼、原因、更正者與時間。 */
export function CorrectionHistory({
  corrections,
  correctionsError,
  current,
  loadCorrections,
}: {
  corrections: FieldCorrection[]
  correctionsError: boolean
  current: Point
  loadCorrections: () => Promise<void>
}) {
  return (
    <section className="field-result-history">
      <h3>更正紀錄</h3>
      {correctionsError ? (
        <>
          <Notice variant="error">目前無法讀取更正紀錄。</Notice>
          <Button variant="secondary" onClick={() => void loadCorrections()}>
            重新載入更正紀錄
          </Button>
        </>
      ) : corrections.filter((row) => row.target_id === current.pointId)
          .length ? (
        corrections
          .filter((row) => row.target_id === current.pointId)
          .map((row) => (
            <Card key={row.id}>
              {Object.keys(row.after).map((key) => {
                const field = current.fields.find(
                  (entry) => `measurement:${entry.id}` === key,
                )
                const label =
                  field?.name ??
                  { comment: '註解', na_reason: '不適用原因' }[key] ??
                  '實測值'
                const display = (value: unknown) =>
                  value == null || value === '' ? '未填' : String(value)
                return (
                  <p key={key}>
                    {label}：{display(row.before[key])} →{' '}
                    {display(row.after[key])}
                  </p>
                )
              })}
              <p>原因：{row.reason?.trim() || '（舊紀錄，未記錄原因）'}</p>
              <p>
                更正者：
                {row.corrected_by.name_zh ?? '未提供姓名'}
              </p>
              <p>
                是否為原檢查人：
                {row.is_original_inspector ? '是' : '否'}
              </p>
              <p>時間：{formatRecordedTime(row.corrected_at)}</p>
            </Card>
          ))
      ) : (
        <p>目前沒有更正紀錄。</p>
      )}
    </section>
  )
}
