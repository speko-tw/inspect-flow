import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'

import { Button, EmptyState, StatusLine } from '../components'
import AccessDeniedPage from '../components/layout/AccessDeniedPage'
import { HttpError } from '../http'
import { BackLink } from '../layout/BackLink'
import { ROUTES } from '../routes'
import {
  fieldApi,
  sheetsApi,
  type FieldSheetDetail,
  type SheetDetail,
} from '../sheets'
import { Notice } from '../ui/Notice'
import { SHEET_STATUS_BADGES } from '../ui/statusBadge'
import { ProjectReadonlyNotice } from '../projects/lifecycle'
import RouteNotFound from '../RouteNotFound'
import { SheetBadges } from './FieldPage.shared'
import StartAction from './StartAction'
import { SheetContext } from './TaskDetail.context'
import { SheetDetailTabs } from './evidence/SheetDetailTabs'
import { useUploadCounts } from './uploadQueue/UploadQueueProvider'
import styles from './FieldPage.module.css'

/**
 * SHT 現場單頁：集中標頭、狀態與主操作，四種內容使用共用分頁。
 * 寫入從逐項填寫入口進入，避免重複外框與狀態判斷。
 */
export default function TaskDetail({ taskId }: { taskId: string }) {
  const location = useLocation()
  const navigate = useNavigate()
  const [task, setTask] = useState<FieldSheetDetail | null>(null)
  const [details, setDetails] = useState<SheetDetail | null>(null)
  const [failure, setFailure] = useState<number | 'network' | null>(null)
  const [retry, setRetry] = useState(0)
  const [refreshVersion, setRefreshVersion] = useState(0)
  const loadedTaskId = useRef('')
  const [refreshProblem, setRefreshProblem] = useState('')
  const refreshWaiters = useRef<
    {
      resolve: () => void
      reject: () => void
    }[]
  >([])
  useEffect(
    () => () => {
      refreshWaiters.current.splice(0).forEach((w) => w.reject())
    },
    [taskId],
  )
  function refreshAfterChange(): Promise<void> {
    const result = new Promise<void>((resolve, reject) => {
      refreshWaiters.current.push({ resolve, reject })
      setRetry((n) => n + 1)
    })
    void result.catch(() => {})
    return result
  }
  const uploads = useUploadCounts(taskId)
  const unuploaded = uploads.pending + uploads.uploading + uploads.failed
  const back = ROUTES.fieldTasks.path + location.search
  const progress = task?.progress
  const failCount = task
    ? task.points.reduce(
        (count, point) =>
          count + ((point.draft ?? point.result)?.outcome === 'FAIL' ? 1 : 0),
        0,
      )
    : (progress?.fail_count ?? 0)
  const filledLabel = progress
    ? `已填 ${progress.complete_count}/${progress.point_count} 項`
    : ''
  const failNote = failCount ? `，${failCount} 項不符合` : ''
  useEffect(() => {
    let active = true
    function failed(cause: unknown) {
      if (!active) return
      active = false
      clearTimeout(timer)
      refreshWaiters.current.splice(0).forEach((w) => w.reject())
      if (cause instanceof HttpError && cause.status === 401) {
        navigate(ROUTES.login.path, {
          state: { from: location.pathname + location.search },
        })
      } else if (loadedTaskId.current === taskId) {
        // #1305：寫入已完成，回讀失敗不能卸載處置結果讓人重送。
        setRefreshProblem(taskId)
      } else {
        setFailure(cause instanceof HttpError ? cause.status : 'network')
      }
    }
    // 介面有獨立期限；即使底層請求沒結束，也要提供重新載入出口。
    const timer = setTimeout(() => failed(new Error('read_timeout')), 15000)
    // SHT-R96：沿用既有單頁讀取契約補足現場摘要未帶的基本資料。
    Promise.all([fieldApi.get(taskId), sheetsApi.get(taskId)]).then(
      ([detail, metadata]) => {
        if (!active) return
        active = false
        clearTimeout(timer)
        loadedTaskId.current = taskId
        setTask(detail)
        setRefreshVersion((version) => version + 1)
        setDetails(metadata)
        setFailure(null)
        setRefreshProblem('')
        refreshWaiters.current.splice(0).forEach((w) => w.resolve())
      },
      failed,
    )
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [taskId, retry, navigate, location.pathname, location.search])

  return (
    <div className={styles.detail}>
      <BackLink to={back} state={{ restoreList: true }}>
        返回我的查驗單
      </BackLink>
      {refreshProblem === taskId && (
        <Notice variant="warning">
          <p>最新查驗單狀態尚未讀到，已保留目前內容。</p>
          <Button onClick={() => setRetry((value) => value + 1)}>
            重新載入
          </Button>
        </Notice>
      )}
      {failure === 403 ? (
        <AccessDeniedPage />
      ) : failure === 404 || failure === 422 ? (
        <RouteNotFound
          title="找不到這張單"
          message="網址可能輸入錯誤，或這張查驗單已不存在。"
        />
      ) : failure ? (
        <EmptyState
          kind="error"
          subject="查驗單"
          description="可以返回清單查看其他查驗單。"
          action={{
            label: '重新載入',
            onClick: () => {
              setFailure(null)
              setRetry((value) => value + 1)
            },
          }}
        />
      ) : !task ? (
        <Notice variant="info" autoReveal={false}>
          正在載入查驗單…
        </Notice>
      ) : (
        <>
          <header>
            <h1
              data-audit-name
              data-long-title={
                task.name.replace(/\s/g, '').length > 24 || undefined
              }
            >
              {task.name}
            </h1>
            <div className={styles.badges}>
              <SheetBadges sheet={task} />
            </div>
            {details && <SheetContext task={task} details={details} />}
          </header>
          <ProjectReadonlyNotice
            state={
              task.project_lifecycle_state === 'CLOSED' ||
              task.project_lifecycle_state === 'ARCHIVED'
                ? task.project_lifecycle_state
                : 'ACTIVE'
            }
          />
          {task.status === 'CANCELLED' ? (
            <Notice>
              {SHEET_STATUS_BADGES.VOIDED.label}，不用填了（原因：
              {task.cancelled?.reason ?? '未提供'}）。
            </Notice>
          ) : (
            <>
              {task.status === 'IN_PROGRESS' && unuploaded > 0 && (
                <Notice>
                  {`還有 ${unuploaded} 張照片未上傳；請等照片傳完再完成查驗。`}
                </Notice>
              )}
              <StatusLine
                now={filledLabel + failNote}
                next={
                  task.allowed_actions.some(
                    (action) => action === 'start' || action === 'fill',
                  )
                    ? '從第一個沒填齊的項目接著填'
                    : task.status === 'COMPLETED' &&
                        task.project_lifecycle_state === 'ACTIVE' &&
                        task.deficiency.open > 0
                      ? `有 ${task.deficiency.open} 項缺失，先登記處理`
                      : task.status === 'DRAFT'
                        ? '在專案中派出這張單'
                        : '查看檢查項目'
                }
              />
            </>
          )}
          <SheetDetailTabs
            refreshVersion={refreshVersion}
            sheet={task}
            metadata={details}
            onChanged={refreshAfterChange}
          />
          {task.allowed_actions.some(
            (action) => action === 'start' || action === 'fill',
          ) && <StartAction task={task} fixed />}
          {task.status === 'COMPLETED' &&
            (!new URLSearchParams(location.search).get('tab') ||
              new URLSearchParams(location.search).get('tab') === 'items') && (
              <Notice variant="info" autoReveal={false}>
                <details className={styles.metadata}>
                  <summary>弄錯了？</summary>
                  填寫有誤可更正；判定錯誤請聯絡專案經理。
                </details>
              </Notice>
            )}
        </>
      )}
    </div>
  )
}
