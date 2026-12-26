import { Button } from '../../components/Button'
import { Card } from '../../components/Card'
import { Notice } from '../../ui/Notice'
import { photoCountText } from '../fieldTime'
import type { Coverage, CoverageItem, CoveragePoint } from './types'

/** 按下拍照或相簿時要拍哪個目標；`pointIds` 是預先勾選的檢查項目。 */
export interface CaptureTarget {
  itemId: string
  pointIds: string[]
  overview: boolean
}

/** 檢查項目一行字，例如「檢查項目 1：鋼筋間距」（T26-1）。 */
export function pointLabel(point: CoveragePoint): string {
  return `檢查項目 ${point.sequence}：${point.title}`
}

function PointRow({
  item,
  point,
  canCapture,
  onCapture,
}: {
  item: CoverageItem
  point: CoveragePoint
  canCapture: boolean
  onCapture: (target: CaptureTarget, source: 'camera' | 'library') => void
}) {
  const target: CaptureTarget = {
    itemId: item.item_id,
    pointIds: [point.id],
    overview: false,
  }
  const label = pointLabel(point)
  return (
    <div
      aria-label={label}
      className="evidence-point"
      data-satisfied={point.satisfied}
      role="group"
    >
      <div>
        <h4>{label}</h4>
        <p>
          {photoCountText(
            point.photo_count,
            point.min_count,
            point.satisfied ? 0 : point.missing_count,
          )}
        </p>
      </div>
      {canCapture && (
        <div className="evidence-actions">
          <Button
            aria-label={`拍照，${label}`}
            onClick={() => onCapture(target, 'camera')}
            type="button"
          >
            拍照
          </Button>
          <Button
            aria-label={`從相簿選擇，${label}`}
            onClick={() => onCapture(target, 'library')}
            type="button"
          >
            從相簿選擇
          </Button>
        </div>
      )}
    </div>
  )
}

/**
 * 每個查核項目的照片覆蓋狀態與拍照入口（FEV-R04）：檢查項目顯示
 * 「已有 x／需要 y 張」，整體照片選拍、不計入需求。畫面只用項目標題與
 * 檢查項目序號，不顯示任何識別碼（FEV-R15）。
 */
export function CoverageList({
  coverage,
  canCapture,
  onCapture,
}: {
  coverage: Coverage
  canCapture: boolean
  onCapture: (target: CaptureTarget, source: 'camera' | 'library') => void
}) {
  return (
    <>
      {coverage.all_points_satisfied && coverage.items.length > 0 && (
        <Notice autoReveal={false}>每個檢查項目都已有足夠的照片。</Notice>
      )}
      {coverage.items.map((item) => {
        const overview: CaptureTarget = {
          itemId: item.item_id,
          pointIds: [],
          overview: true,
        }
        return (
          <Card className="evidence-item" key={item.item_id}>
            <h3>{item.title}</h3>
            {item.points.map((point) => (
              <PointRow
                canCapture={canCapture}
                item={item}
                key={point.id}
                onCapture={onCapture}
                point={point}
              />
            ))}
            <p className="evidence-hint">
              整體照片選拍，已有 {item.overview_count} 張，不計入檢查項目需求。
            </p>
            {canCapture && (
              <div className="evidence-actions">
                <Button
                  aria-label={`拍整體照片（選拍），${item.title}`}
                  onClick={() => onCapture(overview, 'camera')}
                  type="button"
                >
                  拍照
                </Button>
                <Button
                  aria-label={`從相簿選擇整體照片（選拍），${item.title}`}
                  onClick={() => onCapture(overview, 'library')}
                  type="button"
                >
                  從相簿選擇
                </Button>
              </div>
            )}
          </Card>
        )
      })}
    </>
  )
}
