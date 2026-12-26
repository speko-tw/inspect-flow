import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'

import { BottomBar, Button } from '../components'
import { withFieldDeadline } from './requestDeadline'
import { HttpError } from '../http'
import { ROUTES, routePath } from '../routes'
import { fieldApi, resultsApi, sheetsApi, type FieldSheet } from '../sheets'
import { ConfirmBox } from '../ui/ConfirmBox'
import { Notice } from '../ui/Notice'
import { SHEET_STATUS_BADGES } from '../ui/statusBadge'
import { useCurrentUser } from '../auth/useCurrentUser'

/** SHT-AC97：開始前重讀權威資料，避免改派或狀態變動後誤進填寫。 */
export default function StartAction({
  task,
  onLeave,
  fixed = false,
}: {
  task: FieldSheet & { allowed_actions?: string[] }
  onLeave?: () => void
  fixed?: boolean
}) {
  const { user } = useCurrentUser()
  const location = useLocation()
  const navigate = useNavigate()
  const busy = useRef(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const mounted = useRef(true)
  const [submitting, setSubmitting] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const confirmedAssignee = useRef<string | null>(null)
  const [confirmAssignee, setConfirmAssignee] =
    useState<FieldSheet['assignee']>(null)
  const [failure, setFailure] = useState('')
  const [blocked, setBlocked] = useState(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // 清單摘要尚未帶 allowed_actions；以詳情確認後才顯示入口。
  const [loaded, setLoaded] = useState<{
    id: string
    actions: string[]
  } | null>(null)
  useEffect(() => {
    if (task.allowed_actions) return
    let active = true
    void withFieldDeadline(fieldApi.get(task.id))
      .then((latest) => {
        if (active) setLoaded({ id: task.id, actions: latest.allowed_actions })
      })
      .catch(() => {
        /* 卡片仍可開啟詳情並重讀，權限不明時不顯示填寫。 */
      })
    return () => {
      active = false
    }
  }, [task.id, task.allowed_actions])
  const canFill =
    (task.status === 'PENDING' || task.status === 'IN_PROGRESS') &&
    task.project_lifecycle_state === 'ACTIVE' &&
    (
      task.allowed_actions ?? (loaded?.id === task.id ? loaded.actions : [])
    ).some((action) => action === 'start' || action === 'fill')

  function stop(message: string, canRetry = false) {
    setFailure(message)
    setBlocked(!canRetry)
  }

  async function enter() {
    if (busy.current) return
    busy.current = true
    setSubmitting(true)
    setFailure('')
    setBlocked(false)
    try {
      let latest = await fieldApi.get(task.id)
      let metadata = await sheetsApi.get(task.id)
      if (!mounted.current) return
      if (latest.status === 'CANCELLED') {
        stop(
          `${SHEET_STATUS_BADGES.VOIDED.label}（原因：${latest.cancelled?.reason ?? '未提供'}）。`,
        )
        return
      }
      if (latest.status === 'COMPLETED') {
        stop('這張單已完成，可返回清單重新整理。')
        return
      }
      if (latest.project_lifecycle_state === 'CLOSED') {
        stop('專案已結案，這張單只能查看。')
        return
      }
      if (latest.project_lifecycle_state === 'ARCHIVED') {
        stop('專案已封存，這張單只能查看。')
        return
      }
      if (
        task.status === 'PENDING' &&
        latest.status === 'IN_PROGRESS' &&
        metadata.started_by_user?.id !== user.id
      ) {
        stop(
          metadata.started_by_user
            ? '這張單已由其他人開始，請返回清單重新整理。'
            : '目前無法由我來填者，請重新整理這張單。',
        )
        return
      }
      if (
        latest.assignee &&
        latest.assignee.id !== user.id &&
        confirmedAssignee.current !== latest.assignee.id
      ) {
        setConfirmAssignee(latest.assignee)
        setConfirming(true)
        return
      }
      if (
        !latest.allowed_actions.includes(
          latest.status === 'PENDING' ? 'start' : 'fill',
        )
      ) {
        stop('這張單目前只能查看，請返回清單重新整理。')
        return
      }
      if (latest.status === 'PENDING') {
        try {
          await sheetsApi.start(task.id)
        } catch (cause) {
          if (!(cause instanceof HttpError) || cause.status !== 409)
            throw cause
          latest = await fieldApi.get(task.id)
          metadata = await sheetsApi.get(task.id)
          if (latest.status === 'CANCELLED') {
            stop(
              `${SHEET_STATUS_BADGES.VOIDED.label}（原因：${latest.cancelled?.reason ?? '未提供'}）。`,
            )
            return
          }
          if (latest.status === 'COMPLETED') {
            stop('這張單已完成，可返回清單重新整理。')
            return
          }
          if (latest.project_lifecycle_state === 'CLOSED') {
            stop('專案已結案，這張單只能查看。')
            return
          }
          if (latest.project_lifecycle_state === 'ARCHIVED') {
            stop('專案已封存，這張單只能查看。')
            return
          }
          if (
            latest.status !== 'IN_PROGRESS' ||
            metadata.started_by_user?.id !== user.id
          ) {
            stop(
              latest.status === 'IN_PROGRESS' && !metadata.started_by_user
                ? '目前無法由我來填者，請重新整理這張單。'
                : latest.status === 'IN_PROGRESS'
                  ? '這張單已由其他人開始，請返回清單重新整理。'
                  : '這張單狀態已變動，請返回清單重新整理。',
            )
            return
          }
        }
      }
      const [detail, check] = await Promise.all([
        fieldApi.get(task.id),
        resultsApi.completionCheck(task.id),
      ])
      if (!mounted.current) return
      if (!detail.allowed_actions.includes('fill')) {
        stop('這張單目前只能查看，請返回清單重新整理。')
        return
      }
      const points = detail.points.toSorted((a, b) => a.sequence - b.sequence)
      const missing = new Set(check.problems.map((item) => item.point_id))
      const first = points.find((point) => missing.has(point.point_id))
      if (!check.ready && !first) {
        stop('目前無法確認要補哪一項，請重新載入這張單。')
        return
      }
      const path = first
        ? routePath(ROUTES.fieldSheetFill, {
            id: task.id,
            pointId: first.point_id,
          })
        : routePath(ROUTES.fieldSheetReview, { id: task.id })
      onLeave?.()
      navigate(path + location.search, {
        state: { back: ROUTES.fieldTasks.path + location.search },
      })
    } catch (cause) {
      if (!mounted.current) return
      if (cause instanceof HttpError && cause.status === 401) {
        navigate(ROUTES.login.path, {
          state: { from: location.pathname + location.search },
        })
      } else {
        const status = cause instanceof HttpError ? cause.status : null
        const recoverable = status === null || status >= 500
        stop(
          status === 403
            ? '目前無法填寫這張單，請確認權限或先變更密碼。'
            : status === 404
              ? '找不到這張單，或你已無法查看。'
              : status === 409
                ? '這張單的狀態已變動，請返回清單重新整理。'
                : '無法開啟填寫，請再試一次。',
          recoverable,
        )
      }
    } finally {
      busy.current = false
      if (mounted.current) setSubmitting(false)
    }
  }

  const remaining = Math.max(
    0,
    task.progress.point_count - task.progress.complete_count,
  )
  const actionLabel =
    task.status === 'PENDING' ? '開始填寫' : `繼續填寫（還剩 ${remaining} 項）`
  const action = (
    <Button
      ref={trigger}
      variant="primary"
      loading={submitting}
      loadingText="開啟中…"
      disabled={blocked}
      aria-label={
        fixed ? undefined : `${task.name || '未命名查驗單'}：${actionLabel}`
      }
      onClick={() => void enter()}
    >
      {actionLabel}
    </Button>
  )

  if (!canFill) return null
  return (
    <>
      {failure && (
        <div>
          <Notice variant="error">{failure}</Notice>
          {blocked ? (
            <Button
              onClick={() => {
                navigate(ROUTES.fieldTasks.path + location.search, {
                  state: { refresh: Date.now() },
                })
              }}
            >
              返回清單重新整理
            </Button>
          ) : (
            <Button onClick={() => void enter()}>重新載入</Button>
          )}
        </div>
      )}
      {confirming ? (
        <ConfirmBox
          title={`這張派給 ${confirmAssignee?.name_zh}，要由你來填嗎？`}
          cancelLabel="取消"
          confirmLabel="由我來填"
          initialFocus="cancel"
          busy={submitting}
          onCancel={() => {
            setConfirming(false)
            confirmedAssignee.current = null
            setConfirmAssignee(null)
            queueMicrotask(() => trigger.current?.focus())
          }}
          onConfirm={async () => {
            confirmedAssignee.current = confirmAssignee?.id ?? null
            setConfirming(false)
            await enter()
          }}
        />
      ) : fixed ? (
        <BottomBar>{action}</BottomBar>
      ) : (
        action
      )}
    </>
  )
}
