import { Card } from '../../components/Card'
import type { Coverage } from '../evidence/types'
import { photoCountText } from '../fieldTime'
import { resultLabel } from './resultCopy'
import type { Point } from './resultTypes'

/** 預檢通過時，逐項列出判定、作答與照片張數供最後確認。 */
export function CompletionReadyList({
  points,
  coverage,
}: {
  points: Point[]
  coverage: Coverage | null | undefined
}) {
  return (
    <ol className="field-result-check-list">
      {points.map((point) => {
        const pointCoverage = coverage?.items
          .find((item) => item.item_id === point.itemId)
          ?.points.find((row) => row.id === point.pointId)
        const photoCount = pointCoverage?.photo_count ?? 0
        const minimum = pointCoverage?.min_count ?? 0
        const na = point.result?.outcome === 'NA'
        return (
          <li key={point.pointId}>
            <Card className="field-result-check-card">
              <div>
                <h3>
                  檢查項目 {point.sequence}：{point.title}
                </h3>
                <p>
                  判定：
                  {point.result
                    ? resultLabel(point.result.outcome)
                    : '尚未填寫'}
                </p>
                <p>作答：{point.result ? '✓ 已完成' : '尚未填寫'}</p>
                <p>
                  照片：
                  {na
                    ? `選填（不適用，已拍 ${photoCount} 張）`
                    : photoCountText(
                        photoCount,
                        minimum,
                        pointCoverage?.missing_count,
                      )}
                </p>
              </div>
            </Card>
          </li>
        )
      })}
    </ol>
  )
}
