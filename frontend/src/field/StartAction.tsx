import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'

import { BottomBar, Button } from '../components'
import { HttpError } from '../http'
import { PLANNED_ROUTES, ROUTES, routePath } from '../routes'
import { fieldApi, resultsApi, sheetsApi, type FieldSheet } from '../sheets'
import { ConfirmBox } from '../ui/ConfirmBox'
import { Notice } from '../ui/Notice'
import { useCurrentUser } from '../auth/useCurrentUser'

/**
 * SHT-AC97：自己的單一按即填，別人的單只問一次；完成預檢為完整性的
 * 權威來源，不能只看有沒有判定而漏掉缺照片、草稿與待重填的項目。
 */
export default function StartAction({
  task,
  onLeave,
  fixed = false,
}: {
  task: FieldSheet
  onLeave?: () => void
  fixed?: boolean
}) {
  const { user } = useCurrentUser()
  const location = useLocation()
  const navigate = useNavigate()
  const busy = useRef(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const [submitting, setSubmitting] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [failure, setFailure] = useState('')
  const [blocked, setBlocked] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const canFill =
    (task.status === 'PENDING' || task.status === 'IN_PROGRESS') &&
    task.project_lifecycle_state === 'ACTIVE'

  async function enter() {
    if (busy.current) return
    busy.current = true
    setSubmitting(true)
    setFailure('')
    try {
      if (task.status === 'PENDING') {
        try {
          await sheetsApi.start(task.id)
        } catch (cause) {
          // 回應遺失或另一人剛開始：只接受實際已進行中的權威狀態。
          if (!(cause instanceof HttpError) || cause.status !== 409) {
            throw cause
          }
          const latest = await fieldApi.get(task.id)
          if (
            latest.status !== 'IN_PROGRESS' ||
            !latest.allowed_actions.includes('fill')
          ) {
            throw cause
          }
        }
      }
      const [detail, check] = await Promise.all([
        fieldApi.get(task.id),
        resultsApi.completionCheck(task.id),
      ])
      if (!mounted.current) return
      if (!detail.allowed_actions.includes('fill')) {
        setFailure('這張單目前只能查看，請返回清單重新整理。')
        setBlocked(true)
        return
      }
      const points = detail.points.toSorted((a, b) => a.sequence - b.sequence)
      const missing = new Set(check.problems.map((item) => item.point_id))
      const first = points.find((point) => missing.has(point.point_id))
      if (!check.ready && !first) {
        setFailure('目前無法確認要補哪一項，請重新載入這張單。')
        return
      }
      const path = first
        ? routePath(PLANNED_ROUTES.fieldSheetFill, {
            id: task.id,
            pointId: first.point_id,
          })
        : routePath(PLANNED_ROUTES.fieldSheetReview, { id: task.id })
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
        setBlocked(status === 403 || status === 404 || status === 409)
        setFailure(
          status === 403
            ? '目前無法填寫這張單，請確認權限或先變更密碼。'
            : status === 404
              ? '找不到這張單，或你已無法查看。'
              : status === 409
                ? '這張單的狀態已變動，請返回清單重新整理。'
                : '無法開啟填寫，請再試一次。',
        )
      }
    } finally {
      busy.current = false
      if (mounted.current) setSubmitting(false)
    }
  }

  const action = (
    <Button
      ref={trigger}
      variant="primary"
      loading={submitting}
      loadingText="開啟中…"
      disabled={blocked}
      onClick={() => {
        if (task.assignee && task.assignee.id !== user.id && !confirmed) {
          setConfirming(true)
        } else {
          void enter()
        }
      }}
    >
      {task.status === 'PENDING' ? '開始填寫' : '繼續填寫'}
    </Button>
  )

  if (!canFill) return null
  return (
    <>
      {failure && <Notice variant="error">{failure}</Notice>}
      {confirming ? (
        <ConfirmBox
          title={`這張派給 ${task.assignee?.name_zh}，要由你來填嗎？`}
          cancelLabel="取消"
          confirmLabel="確認開始"
          initialFocus="cancel"
          busy={submitting}
          onCancel={() => {
            setConfirming(false)
            queueMicrotask(() => trigger.current?.focus())
          }}
          onConfirm={async () => {
            setConfirmed(true)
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
