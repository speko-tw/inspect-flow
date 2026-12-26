import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'

import { EmptyState, InfoRow, StatusSentences } from '../components'
import AccessDeniedPage from '../components/layout/AccessDeniedPage'
import { HttpError } from '../http'
import { PLANNED_ROUTES, ROUTES, routePath } from '../routes'
import { fieldApi, type FieldSheetDetail } from '../sheets'
import { Badge } from '../ui/Badge'
import { Notice } from '../ui/Notice'
import { SHEET_TYPES, SheetBadges } from './FieldPage.shared'
import StartAction from './StartAction'
import styles from './FieldPage.module.css'

/**
 * SHT 現場單頁：查看單的內容與項目，寫入從獨立的逐項填寫入口進入。
 * 照片與缺失分頁的內容分別由 T33、T34 負責，這裡只保留契約入口。
 */
export default function TaskDetail({ taskId }: { taskId: string }) {
  const location = useLocation()
  const navigate = useNavigate()
  const [task, setTask] = useState<FieldSheetDetail | null>(null)
  const [failure, setFailure] = useState<number | 'network' | null>(null)
  const [retry, setRetry] = useState(0)
  const back = ROUTES.fieldTasks.path + location.search
  const sheetType = task ? SHEET_TYPES[task.inspection_type] : ''
  const progress = task?.progress
  useEffect(() => {
    let active = true
    fieldApi.get(taskId).then(
      (detail) => {
        if (active) setTask(detail)
      },
      (cause: unknown) => {
        if (!active) return
        if (cause instanceof HttpError && cause.status === 401) {
          navigate(ROUTES.login.path, {
            state: { from: location.pathname + location.search },
          })
        } else {
          setFailure(cause instanceof HttpError ? cause.status : 'network')
        }
      },
    )
    return () => {
      active = false
    }
  }, [taskId, retry, navigate, location.pathname, location.search])

  return (
    <div className={styles.detail}>
      <Link to={back}>返回我的查驗單</Link>
      {failure === 403 ? (
        <AccessDeniedPage />
      ) : failure ? (
        <EmptyState
          kind={failure === 404 ? 'filtered' : 'error'}
          subject="查驗單"
          title={
            failure === 404 ? '找不到這張單，或你已無法查看。' : undefined
          }
          description="可以返回清單查看其他查驗單。"
          action={
            failure === 404
              ? undefined
              : {
                  label: '重新載入',
                  onClick: () => {
                    setFailure(null)
                    setRetry((value) => value + 1)
                  },
                }
          }
        />
      ) : !task ? (
        <p role="status">正在載入查驗單…</p>
      ) : (
        <>
          <header>
            <h1>{task.name}</h1>
            <div className={styles.badges}>
              <SheetBadges sheet={task} />
            </div>
          </header>
          {task.status === 'CANCELLED' ? (
            <Notice>
              這張單已作廢，不用填了（原因：
              {task.cancelled?.reason ?? '未提供'}）。
            </Notice>
          ) : (
            <StatusSentences
              is={`${task.project_name}的${sheetType}查驗單`}
              now={`已填 ${progress!.complete_count}/${progress!.point_count} 項`}
              next={
                task.allowed_actions.some(
                  (action) => action === 'start' || action === 'fill',
                )
                  ? '按下方按鈕，從第一個沒填齊的項目接著填'
                  : '查看項目、照片或缺失與處置'
              }
            />
          )}
          <div>
            <InfoRow
              label="位置"
              value={
                [task.zone?.name, task.location_text]
                  .filter(Boolean)
                  .join('｜') || '未指定位置'
              }
            />
            <InfoRow label="系統" value={task.system.name} />
            {task.assignee && (
              <InfoRow label="派給" value={task.assignee.name_zh} />
            )}
          </div>
          {task.allowed_actions.some(
            (action) => action === 'start' || action === 'fill',
          ) && (
            <div className={styles.detailAction}>
              <StartAction task={task} fixed />
            </div>
          )}
          <nav aria-label="查驗單分頁" className={styles.uploadActions}>
            <span aria-current="page">項目</span>
            <Link
              to={
                routePath(PLANNED_ROUTES.fieldSheetPhotos, {
                  id: task.id,
                }) + location.search
              }
            >
              照片
            </Link>
            <Link
              to={
                routePath(PLANNED_ROUTES.fieldSheetDeficiencies, {
                  id: task.id,
                }) + location.search
              }
            >
              缺失與處置
            </Link>
          </nav>
          <ul className={styles.points} aria-label="檢查項目">
            {task.points
              .toSorted((a, b) => a.sequence - b.sequence)
              .map((point) => (
                <li key={point.point_id}>
                  <Link
                    to={
                      routePath(PLANNED_ROUTES.fieldSheetFill, {
                        id: task.id,
                        pointId: point.point_id,
                      }) + location.search
                    }
                  >
                    <span>
                      {point.sequence}. {point.title}
                    </span>
                    <Badge
                      variant={
                        point.result && !point.draft && !point.needs_refill
                          ? (
                              {
                                PASS: 'success',
                                FAIL: 'danger',
                                NA: 'neutral',
                              } as const
                            )[point.result.outcome]
                          : 'neutral'
                      }
                    >
                      {point.needs_refill
                        ? '待重填'
                        : point.draft
                          ? '未完整'
                          : point.result
                            ? { PASS: '符合', FAIL: '不符合', NA: '不適用' }[
                                point.result.outcome
                              ]
                            : '未填'}
                    </Badge>
                  </Link>
                </li>
              ))}
          </ul>
        </>
      )}
    </div>
  )
}
