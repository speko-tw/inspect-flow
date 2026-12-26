import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'

import {
  DangerZone,
  EmptyState,
  NoBreak,
  StatusSentences,
} from '../components'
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
import { ProjectReadonlyNotice } from '../projects/lifecycle'
import { SHEET_TYPES, SheetBadges } from './FieldPage.shared'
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
  const uploads = useUploadCounts(taskId)
  const unuploaded = uploads.pending + uploads.uploading + uploads.failed
  const back = ROUTES.fieldTasks.path + location.search
  const sheetType = task ? SHEET_TYPES[task.inspection_type] : ''
  const progress = task?.progress
  const filledLabel = progress
    ? `已填 ${progress.complete_count}/${progress.point_count} 項`
    : ''
  const failNote = progress?.fail_count
    ? `，${progress.fail_count} 項不符合`
    : ''
  useEffect(() => {
    let active = true
    // SHT-R96：沿用既有單頁讀取契約補足現場摘要未帶的基本資料。
    Promise.all([fieldApi.get(taskId), sheetsApi.get(taskId)]).then(
      ([detail, metadata]) => {
        if (active) {
          setTask(detail)
          setDetails(metadata)
        }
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
      <BackLink to={back} state={{ restoreList: true }}>
        返回我的查驗單
      </BackLink>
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
        <Notice variant="info" autoReveal={false}>
          正在載入查驗單…
        </Notice>
      ) : (
        <>
          <header>
            <h1
              data-long-title={
                task.name.replace(/\s/g, '').length > 24 || undefined
              }
            >
              {task.name}
            </h1>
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
              now={filledLabel + failNote}
              next={
                task.allowed_actions.some(
                  (action) => action === 'start' || action === 'fill',
                )
                  ? '按下方按鈕，從第一個沒填齊的項目接著填'
                  : '查看項目、照片或缺失與處置'
              }
            />
          )}
          {task.status === 'COMPLETED' && (
            <Notice variant="success">查驗已完成，可以在這裡查看結果。</Notice>
          )}
          {task.status === 'IN_PROGRESS' &&
            Boolean(task.progress.draft_count) && (
              <Notice>
                {unuploaded > 0
                  ? `還有 ${unuploaded} 張照片未上傳；`
                  : '已暫存，'}
                還要補{' '}
                <NoBreak>
                  {task.progress.point_count - task.progress.complete_count} 項
                </NoBreak>
              </Notice>
            )}
          {task.allowed_actions.some(
            (action) => action === 'start' || action === 'fill',
          ) && (
            <div className={styles.detailAction}>
              <StartAction task={task} fixed />
            </div>
          )}
          {details && (
            <details className={styles.metadata}>
              <summary>詳細資料</summary>
              <SheetContext task={task} details={details} />
            </details>
          )}
          <ProjectReadonlyNotice
            state={
              task.project_lifecycle_state === 'CLOSED' ||
              task.project_lifecycle_state === 'ARCHIVED'
                ? task.project_lifecycle_state
                : 'ACTIVE'
            }
          />
          <SheetDetailTabs
            sheet={task}
            metadata={details}
            onChanged={() => setRetry((value) => value + 1)}
          />
          {task.status !== 'CANCELLED' && (
            <DangerZone
              description={
                '有疑問請聯絡專案工程師。已完成的單，' +
                '備註、不適用原因、實測值或照片說明有誤時，請具更正權限的工程師' +
                '在項目旁按「更正這一項」，原因必填，舊值與更正人員會留在紀錄裡；判定與嚴重度錯了，' +
                '請專案經理作廢後重開。'
              }
            />
          )}
        </>
      )}
    </div>
  )
}
