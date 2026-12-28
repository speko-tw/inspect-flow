import type { RefObject } from 'react'

import { Link } from 'react-router'

import { BottomBar } from '../../components/BottomBar'
import { Button } from '../../components/Button'
import { Card } from '../../components/Card'
import { SegmentedFilter } from '../../components/SegmentedFilter'
import { Badge, StatusBadge } from '../../ui/Badge'
import { formatInspectionStandard } from '../../ui/inspectionStandard'
import type { BadgeVariant } from '../../ui/statusBadge'
import type { FieldResultTable, FieldTaskDetail } from '../api'
import type { Coverage } from '../evidence/types'
import { photoCountText } from '../fieldTime'
import { pointActionLabel, resultBadgeText, severityLabel } from './resultCopy'
import type { Point, ResultScreen } from './resultTypes'

/**
 * 項目清單：每個檢查項目一張卡，進行中的任務給「開始／修改作答」，
 * 其餘給「查看結果」；底部是照片總覽入口與「檢查並完成」。
 */
export function ResultList({
  task,
  table,
  points,
  orderedPoints,
  answered,
  completed,
  canGenerateReport,
  projectReadonly,
  sort,
  setSort,
  coverage,
  overviewOpen,
  setOverviewOpen,
  setOverviewItemId,
  setScreen,
  missingAnswers,
  missingPhotos,
  photoFlowActive,
  screenHeadingRef,
  beginAnswer,
  openResult,
  openCompletionCheck,
}: {
  task: FieldTaskDetail
  table: FieldResultTable
  points: Point[]
  orderedPoints: Point[]
  answered: number
  completed: boolean
  canGenerateReport: boolean
  projectReadonly: boolean
  sort: 'order' | 'issues'
  setSort: (value: 'order' | 'issues') => void
  coverage: Coverage | null | undefined
  overviewOpen: boolean
  setOverviewOpen: (update: (value: boolean) => boolean) => void
  setOverviewItemId: (itemId: string) => void
  setScreen: (screen: ResultScreen) => void
  missingAnswers: number
  missingPhotos: number | undefined
  photoFlowActive: boolean
  screenHeadingRef: RefObject<HTMLHeadingElement | null>
  beginAnswer: (index: number) => void
  openResult: (index: number) => Promise<void>
  openCompletionCheck: () => Promise<void>
}) {
  const resultAction = (pointIndex: number) =>
    !projectReadonly && !completed && task.status === 'IN_PROGRESS' ? (
      <Button
        aria-label={pointActionLabel(
          points[pointIndex]?.result ? '修改作答' : '開始作答',
          points[pointIndex],
        )}
        onClick={() => beginAnswer(pointIndex)}
      >
        {points[pointIndex]?.result ? '修改作答' : '開始作答'}
      </Button>
    ) : (
      <Button
        aria-label={pointActionLabel('查看結果', points[pointIndex])}
        variant="secondary"
        className="field-result-view"
        onClick={() => void openResult(pointIndex)}
      >
        查看結果
      </Button>
    )

  return (
    <>
      {completed && canGenerateReport && !projectReadonly && (
        <Link className="btn" to={`/projects/${task.project_id}/reports`}>
          前往報告
        </Link>
      )}
      <div className="field-result-heading">
        <div>
          <h2 ref={screenHeadingRef} tabIndex={-1}>
            查核結果
          </h2>
          <p>
            {answered}／{points.length} 項已填
          </p>
        </div>
        {completed && table.has_defects && (
          <StatusBadge status="HAS_DEFECTS" />
        )}
      </div>
      {completed && (
        // UDS-R34：切換檢視用分段篩選，不用下拉。
        <SegmentedFilter
          label="排序"
          value={sort}
          options={[
            { value: 'order', label: '依檢查項目' },
            { value: 'issues', label: '不符合優先' },
          ]}
          onChange={(value) => {
            setSort(value)
            try {
              localStorage.setItem('field-result-sort', value)
            } catch {
              // 私密瀏覽器可能停用儲存；排序仍在目前畫面生效。
            }
          }}
        />
      )}
      <ol className="field-result-list">
        {orderedPoints.map((point) => {
          const index = points.indexOf(point)
          const photoStatus = coverage?.items
            .find((item) => item.item_id === point.itemId)
            ?.points.find((row) => row.id === point.pointId)
          return (
            <li key={point.pointId}>
              <Card className="field-result-card">
                <div className="field-result-card-body">
                  <span className="field-point-number">
                    檢查項目 {point.sequence}
                  </span>
                  <h3>{point.title}</h3>
                  {/* UDS-R31、T29-1：判定標籤在標題下方同一列。 */}
                  {point.result && (
                    <p className="field-result-badges">
                      <Badge
                        variant={
                          {
                            PASS: 'success',
                            FAIL: 'danger',
                            NA: 'neutral',
                          }[point.result.outcome] as BadgeVariant
                        }
                      >
                        {resultBadgeText(point.result.outcome)}
                      </Badge>
                      {point.result.outcome === 'FAIL' &&
                        point.result.severity && (
                          <Badge variant="neutral">
                            嚴重度：{severityLabel(point.result.severity)}
                          </Badge>
                        )}
                    </p>
                  )}
                  {point.standard && (
                    <p>{formatInspectionStandard(point.standard)}</p>
                  )}
                  {coverage && (
                    <p>
                      {point.result?.outcome === 'NA'
                        ? `照片選填（已拍 ${photoStatus?.photo_count ?? 0} 張）`
                        : photoCountText(
                            photoStatus?.photo_count ?? 0,
                            photoStatus?.min_count ?? 0,
                            photoStatus?.missing_count,
                          )}
                    </p>
                  )}
                </div>
                {resultAction(index)}
              </Card>
            </li>
          )
        })}
      </ol>
      {coverage && (
        <section aria-label="照片總覽" className="field-result-overviews">
          <h3>
            <Button
              aria-controls="field-result-overview-list"
              aria-expanded={overviewOpen}
              onClick={() => setOverviewOpen((value) => !value)}
              type="button"
              variant="text"
            >
              <span aria-hidden="true">{overviewOpen ? '▾' : '▸'}</span>{' '}
              照片總覽（選拍）
            </Button>
          </h3>
          {overviewOpen && (
            <div id="field-result-overview-list">
              {coverage.items.map((item) => (
                <div className="field-result-overview" key={item.item_id}>
                  <span>{item.title}</span>
                  <Button
                    aria-label={`查看整體照片，${item.title}`}
                    onClick={() => {
                      setOverviewItemId(item.item_id)
                      setScreen('overview')
                    }}
                    type="button"
                    variant="secondary"
                  >
                    查看整體照片
                  </Button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
      {!projectReadonly && !completed && task.status === 'IN_PROGRESS' && (
        <BottomBar
          aria-label="作答操作"
          className="field-result-actions"
          hidden={photoFlowActive}
          desktopSticky
        >
          <Button variant="primary" onClick={() => void openCompletionCheck()}>
            {missingAnswers || missingPhotos
              ? `檢查並完成（還差 ${missingAnswers} 項、${missingPhotos ?? 0} 張）`
              : '檢查並完成'}
          </Button>
        </BottomBar>
      )}
    </>
  )
}
