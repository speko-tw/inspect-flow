import { Button } from '../components/Button'
import { Link } from 'react-router'

import {
  Card,
  EmptyState,
  InfoRow,
  NoBreak,
  keepTogether,
} from '../components'
import { ROUTES, routePath } from '../routes'
import type { FieldSheetDetail, SheetDetail, SheetPoint } from '../sheets'
import { Notice } from '../ui/Notice'
import { Badge, StatusBadge } from '../ui/Badge'
import { formatInspectionStandard } from '../ui/inspectionStandard'
import styles from './FieldPage.module.css'
import { SHEET_TYPES } from './FieldPage.shared'

const PHASES = { BEFORE: '施工前', DURING: '施工中', AFTER: '施工完成' }

/** SHT-R96：保留現場查看所需基本資料，數量依現場可見性規定排除。 */
export function SheetContext({
  task,
  details,
}: {
  task: FieldSheetDetail
  details: SheetDetail
}) {
  const inspector = task.actual_inspector || details.completed_by_user?.name_zh
  const metadataRows = [
    task.project_name && (
      <InfoRow key="project" label="專案" value={task.project_name} />
    ),
    task.location_text && (
      <InfoRow key="location" label="位置補充" value={task.location_text} />
    ),
    details.intake?.storage_location && (
      <InfoRow
        key="storage"
        label="存放位置"
        value={details.intake.storage_location}
      />
    ),
    details.intake?.arrival_date && (
      <InfoRow
        key="arrival"
        label="進場日"
        value={<NoBreak>{details.intake.arrival_date}</NoBreak>}
      />
    ),
    details.intake?.delivery_no && (
      <InfoRow
        key="delivery"
        label="送貨單號"
        value={details.intake.delivery_no}
      />
    ),
    details.phase && (
      <InfoRow key="phase" label="查驗時機" value={PHASES[details.phase]} />
    ),
    details.batch && (
      <InfoRow key="batch" label="批次" value={details.batch.name} />
    ),
    task.due_date && (
      <InfoRow
        key="due"
        label="預定完成日"
        value={<NoBreak>{task.due_date}</NoBreak>}
      />
    ),
    details.test?.medium && (
      <InfoRow key="medium" label="介質" value={details.test.medium} />
    ),
    details.test?.test_pressure && (
      <InfoRow
        key="pressure"
        label="測試壓力"
        value={keepTogether(details.test.test_pressure)}
      />
    ),
    task.status === 'COMPLETED' && inspector && (
      <InfoRow key="inspector" label="檢查人員" value={inspector} />
    ),
    task.inspection_date && (
      <InfoRow
        key="date"
        label="檢查日期"
        value={<NoBreak>{task.inspection_date}</NoBreak>}
      />
    ),
    task.proxy_entry && (
      <InfoRow key="proxy" label="代填資訊" value="由其他人員代填" />
    ),
  ].filter(Boolean)
  return (
    <>
      <Card className={styles.contextMain}>
        <InfoRow label="檢查表" value={details.checklist.title} />
        <InfoRow label="類型" value={SHEET_TYPES[task.inspection_type]} />
        <InfoRow label="系統" value={task.system.name} />
        <InfoRow
          label="位置"
          className={styles.contextLocation}
          value={<div data-audit-name>{task.zone?.name || '未指定位置'}</div>}
        />
        {task.assignee && (
          <InfoRow label="派給" value={task.assignee.name_zh} />
        )}
      </Card>
      {metadataRows.length > 0 && (
        <details className={styles.metadata}>
          <summary>更多資料</summary>
          <div className={styles.context}>{metadataRows}</div>
        </details>
      )}
    </>
  )
}

/** SHT-R96：保留標準、實測、照片張數與備註，填寫仍走逐項頁。 */
export function SheetPoints({
  task,
  search,
  hasUnuploadedPhotos = false,
  onCorrect,
}: {
  task: FieldSheetDetail
  search: string
  hasUnuploadedPhotos?: boolean
  onCorrect?: (pointId: string) => void
}) {
  if (!task.points.length)
    return (
      <EmptyState
        kind="empty"
        subject="檢查項目"
        description="請聯絡工程師確認這張單的檢查表。"
      />
    )
  return (
    <ul className={styles.points} aria-label="檢查項目">
      {task.points
        .toSorted((a, b) => a.sequence - b.sequence)
        .map((point) => (
          <li key={point.point_id}>
            <Link
              to={
                routePath(ROUTES.fieldSheetFill, {
                  id: task.id,
                  pointId: point.point_id,
                }) + search
              }
            >
              <div className={styles.pointHeading}>
                <strong className="card-name">
                  {point.sequence}. {point.title}
                </strong>
                <PointStatus point={point} />
              </div>
              {(point.numeric_standard || point.text_standard?.text) && (
                <p className={`${styles.pointMeta} meta-data`}>
                  標準：{keepTogether(pointStandard(point))}
                </p>
              )}
              {point.instruction && (
                <p className={`${styles.pointMeta} meta-data`}>
                  說明：{point.instruction}
                </p>
              )}
              {(point.draft ?? point.result)?.measurements.map((measure) => {
                const field = point.measurement_fields.find(
                  (item) => item.field_id === measure.field_id,
                )
                const value =
                  field?.field_type === 'datetime'
                    ? measure.value.replace('T', ' ')
                    : measure.value
                const unit =
                  ('unit' in measure ? measure.unit : null) ||
                  field?.unit ||
                  ''
                return (
                  <p
                    className={`${styles.pointMeta} meta-data`}
                    key={measure.field_id}
                  >
                    {field?.name || '實測值'}：
                    {keepTogether(`${value} ${unit}`.trim())}
                  </p>
                )
              })}
              <p className={`${styles.pointMeta} meta-data`}>
                照片 <NoBreak>{point.photo_count} 張</NoBreak>
              </p>
              {point.result?.severity && (
                <div className={styles.badges}>
                  嚴重度：
                  <StatusBadge status={point.result.severity} />
                </div>
              )}
              {(point.draft ?? point.result)?.na_reason && (
                <p className={`${styles.pointMeta} meta-data`}>
                  不適用原因：{(point.draft ?? point.result)?.na_reason}
                </p>
              )}
              {point.draft?.outcome && (
                <p className={`${styles.pointMeta} meta-data`}>
                  已選判定：
                  {
                    { PASS: '符合', FAIL: '不符合', NA: '不適用' }[
                      point.draft.outcome
                    ]
                  }
                </p>
              )}
              {point.draft &&
                !point.draft.severity &&
                point.draft.outcome === 'FAIL' && (
                  <Notice variant="warning" autoReveal={false}>
                    還要補嚴重度
                  </Notice>
                )}
              {!point.draft && point.result?.comment && (
                <p className={`${styles.pointMeta} meta-data`}>
                  備註：{point.result.comment}
                </p>
              )}
              {point.draft && (
                <p className={`${styles.pointMeta} meta-data`}>
                  {/* R72：草稿存在不代表照片已傳完。 */}
                  {hasUnuploadedPhotos
                    ? '草稿還沒填齊，照片尚未傳完'
                    : '已暫存，還沒填齊'}
                  {point.draft.comment ? `：${point.draft.comment}` : ''}
                </p>
              )}
            </Link>
            {onCorrect && point.result && (
              <Button onClick={() => onCorrect(point.point_id)}>
                更正這一項
              </Button>
            )}
          </li>
        ))}
    </ul>
  )
}

function PointStatus({ point }: { point: SheetPoint }) {
  const result = point.result
  const settled = result && !point.draft && !point.needs_refill
  return (
    <Badge
      variant={
        settled
          ? ({ PASS: 'success', FAIL: 'danger', NA: 'neutral' } as const)[
              result.outcome
            ]
          : 'neutral'
      }
    >
      {point.needs_refill
        ? '待重填'
        : point.draft
          ? '未完整'
          : result
            ? { PASS: '符合', FAIL: '不符合', NA: '不適用' }[result.outcome]
            : '未填'}
    </Badge>
  )
}

/** T1 的條件為寬字串，先縮窄再交給共用標準格式器。 */
function pointStandard(point: SheetPoint) {
  const numeric = point.numeric_standard
  const condition = (['<=', '>=', '<', '>', '=', 'range'] as const).find(
    (value) => value === numeric?.condition,
  )
  if (
    numeric &&
    (!condition ||
      (numeric.range_form !== null &&
        numeric.range_form !== 'interval' &&
        numeric.range_form !== 'tolerance'))
  )
    return '標準資料格式無法顯示'
  return formatInspectionStandard({
    text_standard: point.text_standard,
    numeric_standard:
      numeric && condition
        ? {
            ...numeric,
            condition,
            range_form:
              numeric.range_form === 'interval' ? 'interval' : 'tolerance',
          }
        : null,
    measurement_fields: point.measurement_fields.map((field) => ({
      id: field.field_id,
      unit: field.unit,
    })),
  })
}
