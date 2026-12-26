import { Button } from '../../components/Button'
import type { FieldResultTable } from '../api'
import type { CaptureTarget } from '../evidence/CoverageList'
import type { CaptureSource } from '../evidence/types'
import {
  completionProblemFieldName,
  completionProblemFocusPath,
  itemProblemText,
} from './completionProblemText'
import type { CheckProblem, Point } from './resultTypes'

/** 預檢未通過時的缺項清單，每一筆附上「補拍」或「填寫」的捷徑。 */
export function CompletionProblems({
  shownProblems,
  table,
  points,
  onCapture,
  beginAnswer,
}: {
  shownProblems: CheckProblem[]
  table: FieldResultTable | null
  points: Point[]
  onCapture?: (target: CaptureTarget, source: CaptureSource) => void
  beginAnswer: (index: number, focusPath?: string, fromCheck?: boolean) => void
}) {
  return (
    <div className="field-result-problems" role="group">
      <h3>還有 {shownProblems.length} 個問題未完成</h3>
      <ul>
        {shownProblems.map((problem, index) => {
          const key = `${problem.item_id}-${problem.point_id}-${index}`
          if (!problem.point_id) {
            // 項目層級缺項沒有檢查項目可前往，只說明原因。
            const itemTitle =
              table?.items.find((item) => item.item_id === problem.item_id)
                ?.title ?? '未命名項目'
            return <li key={key}>{itemProblemText(problem, itemTitle)}</li>
          }
          const pointIndex = points.findIndex(
            (point) => point.pointId === problem.point_id,
          )
          const point = points[pointIndex]
          return (
            <li key={key}>
              <span>
                檢查項目 {point?.sequence ?? '—'}：{point?.title ?? '查核項目'}
                {problem.kind === 'photos_insufficient'
                  ? `，還差 ${Math.max(
                      0,
                      (problem.required ?? 0) - (problem.covered ?? 0),
                    )} 張照片`
                  : problem.field
                    ? `，${completionProblemFieldName(
                        problem,
                        point?.fields ?? [],
                      )}需要修正`
                    : '，尚未填寫'}
              </span>
              {pointIndex >= 0 && problem.kind === 'photos_insufficient' && (
                <Button
                  variant="secondary"
                  disabled={!onCapture}
                  onClick={() => {
                    if (pointIndex < 0 || !onCapture) return
                    beginAnswer(pointIndex, undefined, true)
                    onCapture(
                      {
                        itemId: problem.item_id,
                        pointIds: [problem.point_id!],
                        overview: false,
                      },
                      'camera',
                    )
                  }}
                >
                  補拍這個檢查項目的照片
                </Button>
              )}
              {pointIndex >= 0 && problem.kind !== 'photos_insufficient' && (
                <Button
                  variant="secondary"
                  onClick={() =>
                    beginAnswer(
                      pointIndex,
                      completionProblemFocusPath(problem, point?.fields ?? []),
                      true,
                    )
                  }
                >
                  填寫這個檢查項目
                </Button>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
