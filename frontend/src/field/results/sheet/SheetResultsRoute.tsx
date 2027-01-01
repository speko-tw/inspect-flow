import { validateDateInputs } from '../../../ui/OptionalDateInput'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { matchPath, useLocation, useNavigate } from 'react-router'

import { useCurrentUser } from '../../../auth/useCurrentUser'
import { Button } from '../../../components/Button'
import { Card } from '../../../components/Card'
import { BackLink } from '../../../layout/BackLink'
import { SESSION_EXPIRED_EVENT } from '../../../http'
import { ROUTES, routePath } from '../../../routes'
import { SHEETS_REQUEST_TIMEOUT_MS, type CompleteBody } from '../../../sheets'
import { PortalConfirm } from '../../../ui/PortalConfirm'
import { Notice } from '../../../ui/Notice'
import {
  UnsavedLeaveBox,
  useUnsavedNavigationGuard,
} from '../../../ui/navigation'
import { CompletedSheetResults } from './CompletedSheetResults'
import EvidenceSection from '../../evidence/EvidenceSection'
import {
  clearCameraIntent,
  cameraWasRebuilt,
} from '../../evidence/cameraIntent'
import type { CaptureTarget } from '../../evidence/CoverageList'
import type { CaptureSource, FieldPhoto } from '../../evidence/types'
import { useUploadCounts } from '../../uploadQueue/UploadQueueProvider'
import { findFirstErrorField } from '../errorFocus'
import {
  answerErrors,
  answerFrom,
  completionBody,
  remaining,
  readyAnswer,
  standardText,
  taiwanToday,
} from './answer'
import { fetchFieldWorkflowPermissions } from '../../api'
import { withFieldDeadline } from '../../requestDeadline'
import { SheetAnswerForm } from './SheetAnswerForm'
import { SheetPointList } from './SheetPointList'
import { SheetReview, sheetPrecheckGuidance } from './SheetReview'
import { useSheetFlow, type SheetFlow } from './useSheetFlow'
import { SheetFlowActions } from './SheetFlowActions'
import { CompletionFields } from './CompletionFields'
import { SheetConflict } from './SheetConflict'
import { SheetPhotoSection } from './SheetPhotoSection'
import './sheet-flow.css'

const FINISH_WAIT_NOTICE = '正在確認可否完成…'
const FINISH_WAIT_FAILED = '無法確認可否完成，請再按一次「完成」。'

type Capture = (target: CaptureTarget, source: CaptureSource) => void

/** T32：用查驗單契約提供項目清單、逐項填寫與完成前檢視。 */
export default function SheetResultsRoute({ taskId }: { taskId: string }) {
  const { user } = useCurrentUser()
  return (
    <OwnedSheetResults
      key={`${user.id}:${taskId}`}
      taskId={taskId}
      ownerId={user.id}
      ownerName={user.name_zh ?? user.username ?? '目前登入者'}
    />
  )
}

/** 切換登入帳號時重建輸入生命週期，不能把舊帳號備份帶給新帳號。 */
function OwnedSheetResults({
  taskId,
  ownerId,
  ownerName,
}: {
  taskId: string
  ownerId: string
  ownerName: string
}) {
  const flow = useSheetFlow(taskId, ownerId)
  const [cameraWasInterrupted] = useState(() => cameraWasRebuilt(taskId))
  useEffect(() => {
    if (cameraWasInterrupted) clearCameraIntent(taskId)
  }, [cameraWasInterrupted, taskId])
  if (!flow.sheet)
    return (
      <section className="sheet-flow">
        <BackLink to={ROUTES.fieldTasks.path}>返回我的查驗單</BackLink>
        {flow.error ? (
          <Notice variant="error">
            {flow.error}
            <Button
              disabled={flow.saving}
              onClick={() =>
                void flow.run(async () => {
                  await flow.reload()
                })
              }
            >
              重新載入
            </Button>
          </Notice>
        ) : (
          <p role="status">正在載入查驗單…</p>
        )}
      </section>
    )
  // 完成後只掛載既有更正流程，避免同時註冊兩個導覽阻擋器。
  // 背景狀態更新不能卸載尚有新輸入的表單；原頁會停用寫入。
  if (flow.sheet.status === 'COMPLETED' && !flow.hasEdits())
    return <CompletedSheetResults sheet={flow.sheet} />
  return (
    <SheetWork
      taskId={taskId}
      flow={{ ...flow, sheet: flow.sheet }}
      cameraWasInterrupted={cameraWasInterrupted}
      ownerName={ownerName}
    />
  )
}

/** 同一張單換項目不卸載；不同單由外層 key 隔離輸入與過期回應。 */
function SheetWork({
  taskId,
  flow,
  cameraWasInterrupted,
  ownerName,
}: {
  taskId: string
  flow: SheetFlow & { sheet: NonNullable<SheetFlow['sheet']> }
  cameraWasInterrupted: boolean
  ownerName: string
}) {
  const {
    sheet,
    groups,
    edits,
    saving,
    error,
    notice,
    errors,
    conflict,
    reload,
    check,
    precheck,
    reloadAfterPhoto,
    confirmPoint,
  } = flow
  const location = useLocation()
  const navigate = useNavigate()
  const fill = matchPath(ROUTES.fieldSheetFill.path, location.pathname)
  const review = Boolean(
    matchPath(ROUTES.fieldSheetReview.path, location.pathname),
  )
  const listOpen =
    !review && new URLSearchParams(location.search).get('items') === '1'
  const list = listOpen || (!fill && !review)
  const pointId = listOpen ? undefined : fill?.params.pointId
  const point = sheet?.points.find((p) => p.point_id === pointId)
  const value = point
    ? (edits[point.point_id]?.value ?? flow.answerFor(point))
    : null
  const pointEdit = point ? edits[point.point_id] : undefined
  const pointHasUnsavedChanges = Boolean(
    pointEdit &&
    JSON.stringify(pointEdit.value) !== JSON.stringify(pointEdit.baseline),
  )
  // R60 允許半填草稿；回到該項時提示必填，不改變暫存條件。
  const localDraftErrors =
    point?.draft && value ? answerErrors(point, value, sheet) : {}
  const pointErrors = { ...localDraftErrors, ...errors }
  const groupId = groups.find((g) =>
    g.points.some((p) => p.point_id === pointId),
  )?.item_id
  const overviewGroupId =
    list && sheet.points.length > 0 ? groups[0]?.item_id : undefined
  const [canManagePhotos, setCanManagePhotos] = useState(false)
  useEffect(() => {
    let active = true
    void withFieldDeadline(fetchFieldWorkflowPermissions(sheet.project_id))
      .then((value) => {
        if (active)
          setCanManagePhotos(
            value.viewer_permission_codes?.includes('evidence.manage') ??
              false,
          )
      })
      .catch(() => {
        /* 權限不明時只開放自己的照片。 */
      })
    return () => {
      active = false
    }
  }, [sheet.project_id])
  const saveBackground = useRef(flow.saveBeforeCapture)
  useEffect(() => {
    saveBackground.current = flow.saveBeforeCapture
  })
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === 'hidden') saveBackground.current()
    }
    document.addEventListener('visibilitychange', hidden)
    const closing = () => saveBackground.current()
    window.addEventListener('pagehide', closing)
    return () => {
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('pagehide', closing)
    }
  }, [])
  const [photos, setPhotos] = useState<FieldPhoto[]>([])
  const [photoHost, setPhotoHost] = useState<HTMLElement | null>(null)
  const [photoFlow, setPhotoFlow] = useState(false)
  const [photoDirty, setPhotoDirty] = useState<'upload' | 'edit' | null>(null)
  const [capture, setCapture] = useState<Capture | null>(null)
  const [photoRefresh, setPhotoRefresh] = useState(0)
  const [undoPhoto, setUndoPhoto] = useState<{
    photoId: string
    pointId: string
  } | null>(null)
  const dateTouched = useRef(false)
  const [completionBaseline, setCompletionBaseline] = useState<CompleteBody>(
    () => ({
      inspection_date: taiwanToday(),
      proxy_entry: new URLSearchParams(location.search).get('proxy') === '1',
    }),
  )
  const [completion, setCompletion] =
    useState<CompleteBody>(completionBaseline)
  useEffect(() => {
    const updateDate = () => {
      if (dateTouched.current) return
      const today = taiwanToday()
      setCompletion((value) =>
        value.inspection_date === today
          ? value
          : { ...value, inspection_date: today },
      )
      setCompletionBaseline((value) =>
        value.inspection_date === today
          ? value
          : { ...value, inspection_date: today },
      )
    }
    const timer = setInterval(updateDate, 1000)
    window.addEventListener('focus', updateDate)
    document.addEventListener('visibilitychange', updateDate)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', updateDate)
      document.removeEventListener('visibilitychange', updateDate)
    }
  }, [])
  const completionDirty =
    JSON.stringify(completion) !== JSON.stringify(completionBaseline)

  const [sessionPaused, setSessionPaused] = useState(false)
  const [confirming, setConfirming] = useState(false)
  // 預檢還沒回來就按「完成」：只記下「想完成」的意圖，不另外發請求
  // （沒有進行中的預檢才補發一次）。預檢結果進到 state 後，由最新一次
  // render 的狀態重新走 requestFinish，處理後立即清除，只觸發一次。
  const [finishIntent, setFinishIntent] = useState(false)
  const intentLive = useRef(false)
  const failuresAtStart = useRef(0)
  const noticeRef = useRef(notice)
  useEffect(() => {
    noticeRef.current = notice
  })
  // 清提示只清自己設的那一句，不蓋掉其他提示。
  function clearOwnNotice() {
    if (noticeRef.current === FINISH_WAIT_NOTICE) flow.setNotice('')
  }
  function endFinishIntent() {
    intentLive.current = false
    setFinishIntent(false)
  }
  // 換單或離開檢視頁都清除意圖。
  useEffect(() => {
    return () => {
      intentLive.current = false
      setFinishIntent(false)
      if (noticeRef.current === FINISH_WAIT_NOTICE) flow.setNotice('')
    }
    // flow.setNotice 為穩定的 state setter。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId, review])
  // 預檢要有期限：逾時就清除意圖、恢復按鈕並說明，不得永久停用。
  useEffect(() => {
    if (!finishIntent) return
    const timer = window.setTimeout(() => {
      if (!intentLive.current) return
      endFinishIntent()
      flow.setNotice(FINISH_WAIT_FAILED)
    }, SHEETS_REQUEST_TIMEOUT_MS)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finishIntent])
  const heading = useRef<HTMLHeadingElement>(null)
  const errorBox = useRef<HTMLDivElement>(null)
  const focusPath = useRef<string | undefined>(undefined)
  const skipErrorFocus = useRef(false)
  const counts = useUploadCounts(taskId)
  const pending = counts.pending + counts.uploading + counts.failed
  const readyCapture = useCallback((next: Capture | null) => {
    setCapture(() => next)
  }, [])
  const photoScope = useMemo(
    () =>
      groupId && pointId
        ? { itemId: groupId, pointId }
        : overviewGroupId
          ? { itemId: overviewGroupId, pointId: null }
          : null,
    [groupId, pointId, overviewGroupId],
  )
  const guard = useUnsavedNavigationGuard(
    flow.dirty ||
      Boolean(flow.draftConflictPointId) ||
      saving ||
      photoDirty !== null ||
      completionDirty,
    photoDirty
      ? '照片仍在編輯，離開後尚未上傳的內容會消失。確定離開？'
      : undefined,
  )
  const returnParams = new URLSearchParams(location.search)
  returnParams.delete('items')
  const returnSearch = returnParams.size ? `?${returnParams}` : ''
  const back = `${ROUTES.fieldTasks.path}${returnSearch}`

  useEffect(() => {
    const expired = () => setSessionPaused(true)
    window.addEventListener(SESSION_EXPIRED_EVENT, expired)
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, expired)
  }, [])
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    heading.current?.scrollIntoView?.({ block: 'start' })
    const path = focusPath.current
    if (path) {
      const field = findFirstErrorField([path])
      field?.focus({ preventScroll: true })
      field?.scrollIntoView?.({ block: 'center' })
      focusPath.current = undefined
    }
  }, [pointId, review])
  useEffect(() => {
    if (skipErrorFocus.current) {
      skipErrorFocus.current = false
      return
    }
    if (!error || flow.draftConflictPointId) return
    const target = findFirstErrorField(Object.keys(errors)) ?? errorBox.current
    target?.focus({ preventScroll: true })
    target?.scrollIntoView?.({ block: 'center' })
  }, [error, errors, flow.draftConflictPointId])
  useEffect(() => {
    if (!review) return
    let active = true
    void precheck()
      .then((result) => {
        if (active && !result.ready) setConfirming(false)
      })
      .catch(() => {
        /* 明確的重讀按鈕保留為重試入口。 */
      })
    return () => {
      active = false
    }
  }, [precheck, review, taskId])

  function goPoint(nextId: string, path?: string) {
    setUndoPhoto(null)
    focusPath.current = path
    navigate(
      routePath(ROUTES.fieldSheetFill, { id: taskId, pointId: nextId }) +
        (() => {
          const params = new URLSearchParams(location.search)
          params.delete('items')
          return params.size ? `?${params}` : ''
        })(),
    )
  }
  function safelyGoPoint(
    nextId: string,
    path?: string,
    confirmCurrent = false,
  ) {
    if (pointId) flow.confirmPoint(pointId, confirmCurrent)
    void flow.run(async () => {
      if (await flow.persistAll())
        guard.allowNavigation(() => goPoint(nextId, path))
    })
  }
  function openPointList() {
    if (pointId) flow.confirmPoint(pointId)
    void flow.run(async () => {
      if (await flow.persistAll()) {
        const params = new URLSearchParams(location.search)
        params.set('items', '1')
        guard.allowNavigation(() => navigate(`${location.pathname}?${params}`))
      }
    })
  }
  async function refreshPhotos() {
    setPhotoRefresh((n) => n + 1)
    await reload()
  }
  const uploaded = useCallback(() => {
    setSessionPaused(false)
    if (pointId) confirmPoint(pointId)
    reloadAfterPhoto()
  }, [reloadAfterPhoto, confirmPoint, pointId])

  const editable =
    sheet.status === 'IN_PROGRESS' &&
    sheet.project_lifecycle_state === 'ACTIVE' &&
    sheet.allowed_actions.includes('fill') &&
    sheet.points.length > 0
  // 正式統計仍由後端決定；填寫預覽包含已暫存但尚未確認的完整輸入。
  const liveComplete = sheet.points.filter((row) => {
    const preview =
      edits[row.point_id]?.value ?? (row.draft ? answerFrom(row) : null)
    if (preview) return readyAnswer(row, preview, sheet)
    return (
      row.result &&
      !row.needs_refill &&
      readyAnswer(row, answerFrom(row), sheet)
    )
  }).length
  const unconfirmed = new Set(flow.unconfirmedPointIds())
  const actionSaving = flow.foregroundSaving
  const unconfirmedReady = sheet.points.filter(
    (row) =>
      unconfirmed.has(row.point_id) &&
      readyAnswer(row, edits[row.point_id]?.value ?? answerFrom(row), sheet),
  ).length
  // 填寫頁即時反映剛填齊的最後一項；清單頁與完成前檢視和正式統計一致，
  // 填齊但尚未確認的項目不算完成，避免清單先顯示剩 0 項、下一頁才變 1 項。
  const displayComplete = review
    ? sheet.progress.complete_count
    : list
      ? liveComplete - unconfirmedReady
      : liveComplete
  const left = Math.max(0, sheet.progress.point_count - displayComplete)
  const currentReady = Boolean(
    point && value && readyAnswer(point, value, sheet),
  )
  const nextPoint = point
    ? sheet.points[sheet.points.indexOf(point) + 1]
    : undefined
  const lastPhoto = photos.find(
    (photo) =>
      photo.id === sheet.last_photo?.id &&
      !photo.is_overview &&
      (canManagePhotos || photo.uploaded_by.is_me) &&
      photo.item_id === groupId &&
      photo.point_ids.length > 0,
  )

  function saveLeave() {
    if (pointId) flow.confirmPoint(pointId)
    void flow.run(async () => {
      if (!(await flow.persistAll())) return
      const latest = await reload()
      if (!latest || flow.hasEdits()) {
        flow.setNotice('你後來的新輸入仍保留，請再儲存一次。')
        return
      }
      const leave = () =>
        navigate(back, {
          state: {
            restoreList: true,
            sheetSaved: {
              id: latest.id,
              name: latest.name,
              remaining: remaining(latest),
            },
          },
        })
      if (completionDirty) leave()
      else guard.allowNavigation(leave)
    })
  }
  function finishPath() {
    if (pointId) flow.confirmPoint(pointId, true)
    void flow.run(async () => {
      if (!(await flow.persistAll())) return
      const latest = await reload()
      if (!latest || flow.hasEdits()) {
        flow.setNotice('你後來的新輸入仍保留，請再儲存一次。')
        return
      }
      if (flow.unconfirmedPointIds().length) {
        flow.setNotice('請先逐項確認草稿，再完成這張單。')
        guard.allowNavigation(() =>
          navigate(
            routePath(ROUTES.fieldSheetReview, { id: taskId }) + returnSearch,
          ),
        )
        return
      }
      const checked = await flow.precheck()
      if (flow.hasEdits()) {
        flow.setNotice('你後來的新輸入仍保留，請再儲存一次。')
        return
      }
      if (remaining(latest) > 0 || !checked.ready) {
        const first =
          latest.points.find((point) =>
            checked.problems.some(
              (problem) => problem.point_id === point.point_id,
            ),
          )?.point_id ??
          latest.points.find(
            (p) =>
              p.draft ||
              p.needs_refill ||
              !p.result ||
              (p.result.outcome !== 'NA' &&
                p.photo_count < Math.max(1, p.min_photos)),
          )?.point_id
        flow.setNotice(
          first
            ? `還有 ${Math.max(1, remaining(latest))} 項要補，已帶你到第一項`
            : sheetPrecheckGuidance(checked),
        )
        if (first) guard.allowNavigation(() => goPoint(first))
      } else
        guard.allowNavigation(() =>
          navigate(
            routePath(ROUTES.fieldSheetReview, { id: taskId }) + returnSearch,
          ),
        )
    })
  }
  function changeCompletion(next: CompleteBody) {
    if (next.inspection_date !== completion.inspection_date)
      dateTouched.current = true
    setCompletion(next)
  }
  function requestFinish() {
    if (
      !validateDateInputs(document.querySelector('.sheet-completion-inputs'))
    )
      return
    if (flow.blockPendingComparison()) return
    if (!check) {
      startFinishIntent()
      return
    }
    if (
      !check?.ready ||
      remaining(sheet) > 0 ||
      flow.unconfirmedPointIds().length
    ) {
      finishPath()
      return
    }
    if (validCompletion()) {
      // 確認框顯示的日期就是送出的日期；跨午夜也不能悄悄換成另一天。
      dateTouched.current = true
      setConfirming(true)
    }
  }
  function startFinishIntent() {
    intentLive.current = true
    failuresAtStart.current = flow.precheckFailures
    setFinishIntent(true)
    flow.setNotice(FINISH_WAIT_NOTICE)
    if (flow.precheckPending()) return
    // 失敗由 precheckFailures 統一處理（進行中的可能不是自己發的）。
    void flow.precheck().catch(() => {})
  }
  function pressFinish() {
    if (finishIntent) return
    requestFinish()
  }
  // 預檢結果進到 state 後處理意圖：用最新一次 render 的狀態重新走
  // requestFinish；已失去填寫權限、衝突或登入逾時就不開框。
  function settleFinishIntent() {
    endFinishIntent()
    clearOwnNotice()
    if (!review || !editable || conflict || sessionPaused) return
    requestFinish()
  }
  // 處理函式每次 render 都換成最新狀態版本，再由下一個 effect 呼叫。
  const settleRef = useRef<() => void>(() => {})
  useEffect(() => {
    settleRef.current = settleFinishIntent
  })
  useEffect(() => {
    if (finishIntent && check) settleRef.current()
  }, [finishIntent, check])
  // 進行中的預檢失敗（含頁面載入時發的那次）：立刻恢復並請使用者再按，
  // 不等逾時計時器。
  const failRef = useRef<() => void>(() => {})
  useEffect(() => {
    failRef.current = () => {
      endFinishIntent()
      flow.setNotice(FINISH_WAIT_FAILED)
    }
  })
  useEffect(() => {
    if (
      finishIntent &&
      intentLive.current &&
      flow.precheckFailures > failuresAtStart.current
    )
      failRef.current()
  }, [finishIntent, flow.precheckFailures])
  function validCompletion() {
    if (
      !validateDateInputs(document.querySelector('.sheet-completion-inputs'))
    )
      return false
    const invalid: Record<string, string> = {}
    if (
      !completion.inspection_date ||
      completion.inspection_date > taiwanToday()
    )
      invalid['/inspection_date'] = 'field.invalid'
    if (completion.proxy_entry) {
      if (
        !completion.actual_inspector_identity_type ||
        (completion.actual_inspector_identity_type === 'PROJECT_MEMBER' &&
          !completion.actual_inspector_project_member_id)
      )
        invalid['/actual_inspector_project_member_id'] = 'field.required'
      if (completion.actual_inspector_identity_type === 'EXTERNAL') {
        const name = completion.actual_inspector?.trim() ?? ''
        if (!name) invalid['/actual_inspector'] = 'field.required'
        else if (Array.from(name).length > 100)
          invalid['/actual_inspector'] = 'field.too_long'
      }
    }
    flow.setErrors(invalid)
    if (Object.keys(invalid).length) flow.setError('請檢查標示的欄位。')
    return Object.keys(invalid).length === 0
  }
  function finish() {
    if (!validCompletion()) return
    void flow.run(async () => {
      if (flow.blockPendingComparison()) {
        setConfirming(false)
        return
      }
      if (pending > 0) {
        flow.setError(`還有 ${pending} 張照片未上傳，請傳完後再完成。`)
        setConfirming(false)
        return
      }
      if (flow.hasEdits()) {
        flow.setError('還有新輸入尚未保存，請回到該項儲存後再完成。')
        setConfirming(false)
        return
      }
      await reload()
      if (flow.unconfirmedPointIds().length) {
        setConfirming(false)
        flow.setNotice('請先逐項確認草稿，再完成這張單。')
        return
      }
      const latest = await flow.precheck()
      if (!latest.ready) {
        setConfirming(false)
        const first = sheet.points.find((point) =>
          latest.problems.some(
            (problem) => problem.point_id === point.point_id,
          ),
        )
        flow.setNotice(
          first
            ? '還有項目要補，已帶你到第一個缺項。'
            : sheetPrecheckGuidance(latest),
        )
        if (first) guard.allowNavigation(() => goPoint(first.point_id))
        return
      }
      if (check && latest.summary.fail_count !== check.summary.fail_count) {
        flow.setNotice('不符合項目數已更新，請再確認一次完成資訊。')
        return
      }
      try {
        await flow.complete(taskId, completionBody(completion))
      } catch (cause) {
        setConfirming(false)
        throw cause
      }
      setConfirming(false)
      // 完成成功是權威，GET 失敗也不能再次開放填寫。
      guard.allowNavigation(() =>
        navigate(
          (() => {
            const params = new URLSearchParams(returnSearch)
            for (const key of ['q', 'floor', 'view']) params.delete(key)
            return `${ROUTES.fieldTasks.path}${params.size ? `?${params}` : ''}`
          })(),
          {
            state: {
              restoreList: false,
              sheetCompleted: { id: sheet.id, name: sheet.name },
              notice:
                `已完成查驗：${sheet.name}` +
                (latest.summary.fail_count > 0
                  ? `。有 ${latest.summary.fail_count} 項不符合，` +
                    '已登記為缺失，請工程師處理。'
                  : ''),
            },
          },
        ),
      )
    })
  }

  return (
    <section className="sheet-flow">
      <UnsavedLeaveBox
        guard={{
          ...guard,
          leave: () => {
            flow.discardEdits()
            guard.leave()
          },
        }}
      />
      {photoFlow && notice.startsWith('這一項還沒存') && (
        <Notice variant="warning" autoReveal={false}>
          {notice}
        </Notice>
      )}
      <div hidden={photoFlow} className="sheet-work-content">
        <BackLink
          to={`/sheets/${encodeURIComponent(taskId)}${location.search}`}
        >
          返回這張單
        </BackLink>
        <header className="sheet-flow-heading">
          <h1
            data-audit-name
            ref={heading}
            tabIndex={-1}
            data-long-title={
              sheet.name.replace(/\s/g, '').length > 24 || undefined
            }
          >
            {sheet.name}
          </h1>
          <p className="sheet-context meta-data">
            {sheet.project_name}
            {' · '}
            {groups.find((group) => group.item_id === groupId)?.title ??
              groups[0]?.title}
            {'｜'}
            {sheet.zone?.name ?? '未指定位置'}
            {sheet.location_text ? ` · ${sheet.location_text}` : ''}
          </p>
          {!point && (
            <p className="sheet-progress">
              已填齊 {displayComplete}／{sheet.progress.point_count} 項，還要補{' '}
              {left} 項
            </p>
          )}
        </header>
        {pending > 0 && (
          <Notice autoReveal={false} variant="warning">
            還有 {pending} 張照片未上傳，還要補 {left} 項。
            {counts.failed > 0
              ? '有照片傳不上去，請到照片區重送。'
              : '離開填寫頁後會繼續上傳；請勿重新整理或關閉分頁。'}
          </Notice>
        )}
        {cameraWasInterrupted && (
          <Notice autoReveal={false} variant="warning">
            剛才的照片沒有存到，請再拍一次。
          </Notice>
        )}
        {error && (
          <div
            role="alert"
            tabIndex={-1}
            ref={errorBox}
            className="field-result-error"
          >
            {error}
          </div>
        )}
        <SheetConflict flow={flow} />
        {editable && (list || review) && unconfirmed.size > 0 && (
          <Notice variant="warning" autoReveal={false}>
            <p>這 {unconfirmed.size} 項還沒確認</p>
            <p>
              草稿已保留，請按該項的「去確認」看過內容；不會自動當成正式結果。
            </p>
          </Notice>
        )}
        {!editable && sheet.points.length > 0 && (
          <Notice variant="warning">
            目前不能填寫這張查驗單。
            {sheet.status === 'PENDING' &&
              '請返回這張單，從統一的開始填寫入口進入。'}
          </Notice>
        )}
        {fill && !listOpen && !point && (
          <Notice variant="error">
            找不到這個檢查項目。
            <Button onClick={openPointList}>返回項目清單</Button>
          </Notice>
        )}
        {point && value && (
          <>
            <Card className="sheet-answer-card">
              <div className="sheet-point-topline">
                <p>
                  第 {point.sequence}／{sheet.progress.point_count} 項 · 已填齊{' '}
                  {displayComplete} 項
                  {unconfirmedReady > 0 &&
                    `（其中 ${unconfirmedReady} 項還沒確認）`}
                </p>
                <Button disabled={actionSaving} onClick={openPointList}>
                  項目清單
                </Button>
              </div>
              <h2 className="card-name">{point.title}</h2>
              {(point.numeric_standard || point.text_standard?.text) && (
                <p className="sheet-standard meta-data">
                  標準：{standardText(point)}
                </p>
              )}
              {point.instruction && <p>{point.instruction}</p>}
              {pointHasUnsavedChanges ? (
                <Notice variant="info" autoReveal={false}>
                  <span>這一項還沒存</span>
                  <span>
                    輸入會先暫存；離開欄位或按下一項、完成查驗時才確認。
                  </span>
                </Notice>
              ) : point.draft ? (
                <Notice autoReveal={false}>
                  <span>已暫存</span>，這一項還沒確認。
                </Notice>
              ) : null}
              <SheetPhotoSection
                photos={photos}
                point={point}
                value={value}
                capture={capture}
                groupId={groupId}
                editable={editable}
                saving={actionSaving}
                lastPhoto={lastPhoto}
                undoPhoto={undoPhoto}
                setUndoPhoto={setUndoPhoto}
                flow={flow}
                taskId={taskId}
                refreshPhotos={refreshPhotos}
                sessionPaused={sessionPaused}
                setPhotoHost={setPhotoHost}
              />
              <fieldset className="sheet-inputs" disabled={!editable}>
                <legend className="visually-hidden">填寫檢查結果</legend>
                <SheetAnswerForm
                  point={point}
                  navigation={
                    <nav
                      className="sheet-fill-navigation"
                      aria-label="逐項切換"
                    >
                      <Button
                        disabled={
                          actionSaving || sheet.points[0]?.point_id === pointId
                        }
                        onClick={() => {
                          const previous =
                            sheet.points[sheet.points.indexOf(point) - 1]
                          if (previous)
                            safelyGoPoint(previous.point_id, undefined, false)
                        }}
                      >
                        上一項
                      </Button>
                      {sheet.points.indexOf(point) + 1 < sheet.points.length &&
                        !currentReady && (
                          <Button
                            disabled={actionSaving || !editable || conflict}
                            onClick={() =>
                              safelyGoPoint(
                                sheet.points[sheet.points.indexOf(point) + 1]!
                                  .point_id,
                                undefined,
                                true,
                              )
                            }
                          >
                            下一項
                          </Button>
                        )}
                    </nav>
                  }
                  value={value}
                  errors={pointErrors}
                  onChange={(next, intent) => {
                    skipErrorFocus.current = true
                    flow.update(point.point_id, next, intent)
                  }}
                />
              </fieldset>
            </Card>
          </>
        )}
        {list && (
          <>
            <SheetPointList
              sheet={sheet}
              disabled={actionSaving || !editable}
              open={safelyGoPoint}
              bulkNa={(ids) =>
                void flow.run(async () => {
                  if (await flow.persistAll()) await flow.bulkNa(ids)
                })
              }
            />
            {overviewGroupId && sheet.points.length > 0 && (
              <section className="sheet-overview" aria-label="整體照片">
                <h2>整體照片</h2>
                <p>補充現場全貌；每個檢查項目仍要有照片涵蓋。</p>
                <Button
                  disabled={!capture || !editable || saving}
                  onClick={() =>
                    capture?.(
                      {
                        itemId: overviewGroupId,
                        pointIds: [],
                        overview: true,
                      },
                      'camera',
                    )
                  }
                >
                  加整體照片
                </Button>
                <div ref={setPhotoHost} />
              </section>
            )}
          </>
        )}
        {review && (
          <SheetReview
            sheet={sheet}
            check={check}
            errors={errors}
            disabled={actionSaving || confirming || !editable}
            value={completion}
            onChange={changeCompletion}
            hideCompletionFields={confirming}
            inspectorName={ownerName}
            open={safelyGoPoint}
            retry={() =>
              void flow.run(async () => {
                await flow.precheck()
              })
            }
          />
        )}
        {confirming && (
          <PortalConfirm
            portalClassName="sheet-completion-dialog"
            title="確認完成這張查驗單？"
            confirmLabel="確認完成查驗"
            cancelLabel="取消"
            busy={saving}
            onCancel={() => setConfirming(false)}
            onConfirm={finish}
          >
            <CompletionFields
              sheetId={sheet.id}
              value={completion}
              onChange={changeCompletion}
              errors={errors}
              disabled={saving}
              inspectorName={ownerName}
            />
            <p>照片 {sheet.photo_count} 張</p>
            <p>不符合 {check?.summary.fail_count ?? 0} 項</p>
            {notice === '不符合項目數已更新，請再確認一次完成資訊。' && (
              <Notice variant="warning" autoReveal={false}>
                {notice}
              </Notice>
            )}
            <p>完成後判定與嚴重度不能直接改；其他修改會留下更正紀錄。</p>
            <p>
              {check?.summary.fail_count
                ? `這張單有 ${check.summary.fail_count} 項不符合，完成後會標示「有缺失」。`
                : '這張單沒有不符合項目。'}
            </p>
          </PortalConfirm>
        )}
        {editable && (
          <SheetFlowActions
            left={left}
            currentReady={currentReady}
            next={
              nextPoint
                ? () => safelyGoPoint(nextPoint.point_id, undefined, true)
                : undefined
            }
            review={review}
            saving={actionSaving}
            finishWaiting={finishIntent}
            conflict={conflict}
            confirming={confirming}
            pending={pending}
            notice={notice}
            saveLeave={saveLeave}
            finish={review ? pressFinish : finishPath}
          />
        )}
      </div>
      <EvidenceSection
        compact
        taskId={taskId}
        status={sheet.status === 'DRAFT' ? 'CANCELLED' : sheet.status}
        projectName={sheet.project_name}
        sheetName={sheet.name}
        projectReadonly={sheet.project_lifecycle_state !== 'ACTIVE'}
        location={{
          zone_name: sheet.zone?.name ?? null,
          location_text: sheet.location_text,
        }}
        onUnsavedChange={setPhotoDirty}
        onCaptureReady={readyCapture}
        onFlowActiveChange={setPhotoFlow}
        onPhotosChange={setPhotos}
        onUploadSuccess={uploaded}
        photoRefreshKey={photoRefresh}
        photoScope={photoScope}
        photoHost={photoHost}
        presentation={
          photoFlow ? 'workflow' : photoScope ? 'scoped' : 'feedback'
        }
      />
    </section>
  )
}
