import { validateDateInputs } from '../../../ui/OptionalDateInput'
import { useCallback, useEffect, useRef, useState } from 'react'

import {
  draftsApi,
  fieldApi,
  resultsApi,
  sheetsApi,
  SheetsTimeoutError,
  type CompletionCheck,
  type DraftOut,
  type FieldSheetDetail,
  type ResultGroup,
  type ResultOut,
  type SheetPoint,
} from '../../../sheets'
import { revalidateFieldErrors } from '../../../ui/fieldErrors'
import { fetchCurrentUser } from '../../../auth/api'
import {
  isDraftOut,
  isResultOut,
  isUnreadableWrite,
  readWritten,
} from '../../../sheets/writeGuard'
import { HttpError } from '../../../http'
import { withFieldDeadline } from '../../requestDeadline'
import {
  answerBody,
  answerErrors,
  answerFrom,
  readyAnswer,
  resultBody,
} from './answer'
import type { SheetAnswer } from './answer'

import {
  recoverAnswerInputs,
  rememberAnswerInputs,
  recoverDraftBaseRevisions,
  recoverEdits,
  rememberDraftBaseRevisions,
  rememberEdits,
  type DraftBaseRevisions,
  type SheetEdits,
} from './recovery'

type Confirmation = {
  body: string
  resultRevision: number | null
  draftVersion: number | null
}

type PendingPromotion = {
  pointId: string
  value: SheetAnswer
  resultRevision: number | null
  draftVersion: number | null
}

type UnreadableResultWrite = {
  value: SheetAnswer
  resultRevision: number | null
}

function answersMatch(left: SheetAnswer, right: SheetAnswer) {
  const canonical = (value: SheetAnswer) => {
    const body = answerBody(value)
    return JSON.stringify({
      ...body,
      measurements: [...(body.measurements ?? [])].sort((a, b) =>
        a.field_id.localeCompare(b.field_id),
      ),
    })
  }
  return canonical(left) === canonical(right)
}

/** SHT-R60～R72：輸入獨立於快照；慢回應只確認它提交的那個輸入版本。 */
export function useSheetFlow(id: string, ownerId: string) {
  const [sheet, setSheet] = useState<FieldSheetDetail | null>(null)
  const [groups, setGroups] = useState<ResultGroup[]>([])
  const [edits, setEdits] = useState<SheetEdits>(() =>
    recoverEdits(id, ownerId),
  )
  const draftBaseRevisions = useRef<DraftBaseRevisions>(
    recoverDraftBaseRevisions(id, ownerId),
  )
  const editsRef = useRef<SheetEdits>(edits)
  const retained = useRef(recoverAnswerInputs(id, ownerId))
  const confirmations = useRef<Record<string, Confirmation>>({})
  const pendingPromotion = useRef<PendingPromotion | null>(null)
  const activePointId = useRef<string | null>(null)
  const unreadableResultWrites = useRef(
    new Map<string, UnreadableResultWrite>(),
  )
  const backgroundConflictPointIds = useRef<string[]>([])
  const composing = useRef(new Set<string>())
  const composingTargets = useRef(new Map<string, Element>())
  const editedThisVisit = useRef(new Set<string>())
  const [activity, setActivity] = useState(0)
  const sheetRef = useRef<FieldSheetDetail | null>(null)
  const request = useRef(0)
  const alive = useRef(true)
  const busy = useRef(false)
  const backgroundRun = useRef(false)
  const queuedAction = useRef<(() => Promise<void>) | null>(null)
  const [foregroundSaving, setForegroundSaving] = useState(false)
  const backgroundPending = useRef(false)
  const photoReloadPending = useRef(false)
  const photoReloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [conflict, setConflict] = useState(false)
  const [draftConflictPointId, setDraftConflictPointIdState] = useState<
    string | null
  >(null)
  const draftConflictPointIdRef = useRef<string | null>(null)
  const setDraftConflictPointId = (pointId: string | null) => {
    draftConflictPointIdRef.current = pointId
    setDraftConflictPointIdState(pointId)
  }
  const [draftConflictSource, setDraftConflictSource] = useState<
    'result' | 'draft'
  >('result')
  const [comparisonAttempt, setComparisonAttempt] = useState(0)
  const [comparison, setComparison] = useState<FieldSheetDetail | null>(null)
  const [check, setCheck] = useState<CompletionCheck | null>(null)

  const replaceEdits = useCallback(
    (next: SheetEdits) => {
      editsRef.current = next
      const stored = rememberEdits(id, ownerId, next)
      setEdits(next)
      return stored
    },
    [id, ownerId],
  )

  const reload = useCallback(async () => {
    const token = request.current + 1
    request.current = token
    const [next, result] = await Promise.all([
      fieldApi.get(id),
      resultsApi.list(id),
    ])
    if (!alive.current || token !== request.current) return null
    const previous = sheetRef.current
    const replacedDrafts: Array<{
      pointId: string
      value: SheetAnswer
      baseline: SheetAnswer
      resultRevision: number | null
      draftVersion: number | null
    }> = []
    if (previous) {
      for (const oldPoint of previous.points) {
        const fresh = next.points.find(
          (point) => point.point_id === oldPoint.point_id,
        )
        if (
          !fresh?.result ||
          fresh.draft ||
          editsRef.current[oldPoint.point_id]
        )
          continue
        const unreadableWrite = unreadableResultWrites.current.get(
          oldPoint.point_id,
        )
        if (unreadableWrite) {
          if (answersMatch(unreadableWrite.value, answerFrom(fresh))) {
            unreadableResultWrites.current.delete(oldPoint.point_id)
            continue
          }
          if (fresh.result.revision === unreadableWrite.resultRevision)
            continue
          replacedDrafts.push({
            pointId: oldPoint.point_id,
            value: unreadableWrite.value,
            baseline: oldPoint.result
              ? answerFrom({ ...oldPoint, draft: null })
              : unreadableWrite.value,
            resultRevision: unreadableWrite.resultRevision,
            draftVersion: oldPoint.draft?.version ?? null,
          })
          unreadableResultWrites.current.delete(oldPoint.point_id)
          continue
        }
        if (
          !oldPoint.draft ||
          oldPoint.draft.saved_by.id !== ownerId ||
          (oldPoint.result?.revision ?? null) === fresh.result.revision ||
          answersMatch(answerFrom(oldPoint), answerFrom(fresh))
        )
          continue
        replacedDrafts.push({
          pointId: oldPoint.point_id,
          value: answerFrom(oldPoint),
          baseline: oldPoint.result
            ? answerFrom({ ...oldPoint, draft: null })
            : answerFrom(oldPoint),
          resultRevision: oldPoint.result?.revision ?? null,
          draftVersion: oldPoint.draft.version,
        })
      }
    }
    if (replacedDrafts.length > 0) {
      const nextEdits = { ...editsRef.current }
      const nextRetained = { ...retained.current }
      for (const conflict of replacedDrafts) {
        if (nextEdits[conflict.pointId]) continue
        nextEdits[conflict.pointId] = {
          value: conflict.value,
          baseline: conflict.baseline,
          generation: 1,
          resultRevision: conflict.resultRevision,
          draftVersion: conflict.draftVersion,
        }
        nextRetained[conflict.pointId] = conflict.value
        if (!backgroundConflictPointIds.current.includes(conflict.pointId))
          backgroundConflictPointIds.current.push(conflict.pointId)
      }
      replaceEdits(nextEdits)
      retained.current = nextRetained
      rememberAnswerInputs(id, ownerId, nextRetained)
      if (backgroundConflictPointIds.current.length > 0) {
        setComparison(next)
        setDraftConflictSource('result')
        setComparisonAttempt(0)
        setConflict(false)
        setError('')
        if (!draftConflictPointIdRef.current)
          setDraftConflictPointId(backgroundConflictPointIds.current[0]!)
      }
    }
    // 沒有伺服器草稿就不存在草稿基準；未送輸入仍保留自己的 resultRevision。
    const bases = { ...draftBaseRevisions.current }
    for (const point of next.points) {
      if (!point.draft) delete bases[point.point_id]
    }
    draftBaseRevisions.current = bases
    rememberDraftBaseRevisions(id, ownerId, bases)
    if (
      next.status !== 'IN_PROGRESS' &&
      Object.keys(editsRef.current).length === 0 &&
      backgroundConflictPointIds.current.length === 0
    ) {
      retained.current = {}
      rememberAnswerInputs(id, ownerId, {})
      confirmations.current = {}
      editedThisVisit.current.clear()
    }
    next.points = next.points.toSorted((a, b) => a.sequence - b.sequence)
    sheetRef.current = next
    setSheet(next)
    setGroups(result.items)
    return next
  }, [id, ownerId, replaceEdits])

  // 儲存／離開的 GET 不被連續照片通知搶走；操作結束後合併重讀一次。
  const reloadAfterPhoto = useCallback(() => {
    if (busy.current) {
      photoReloadPending.current = true
      return
    }
    if (photoReloadTimer.current) clearTimeout(photoReloadTimer.current)
    photoReloadTimer.current = setTimeout(() => {
      photoReloadTimer.current = null
      if (busy.current) {
        photoReloadPending.current = true
        return
      }
      void reload().catch(() => {
        // 照片已送達，保留快照；下一次操作仍會重讀伺服器。
      })
    }, 100)
  }, [reload])

  useEffect(() => {
    alive.current = true
    void reload().catch((cause: unknown) => {
      if (!alive.current) return
      setError(
        cause instanceof HttpError && cause.status === 404
          ? '找不到這張查驗單，或你已無法查看。'
          : cause instanceof HttpError && cause.status === 403
            ? '你目前無法查看這張查驗單，請返回清單。'
            : cause instanceof HttpError && cause.status === 401
              ? '登入已過期，請重新登入。'
              : '無法載入查驗單，請重新載入。',
      )
    })
    return () => {
      alive.current = false
      queuedAction.current = null
      // 換單時作廢進行中的預檢；只需遞增，不讀取舊值。
      // eslint-disable-next-line react-hooks/exhaustive-deps
      checkSeq.current++
      request.current++
      if (photoReloadTimer.current) clearTimeout(photoReloadTimer.current)
      photoReloadTimer.current = null
    }
  }, [reload])

  function rememberDraftBase(
    pointId: string,
    revision: number | null | 'unknown',
  ) {
    const next = { ...draftBaseRevisions.current, [pointId]: revision }
    draftBaseRevisions.current = next
    rememberDraftBaseRevisions(id, ownerId, next)
  }

  function clearDraftBase(pointId: string) {
    const next = { ...draftBaseRevisions.current }
    delete next[pointId]
    draftBaseRevisions.current = next
    rememberDraftBaseRevisions(id, ownerId, next)
  }

  function answerFor(point: SheetPoint): SheetAnswer {
    const value = answerFrom(point)
    const previous = retained.current[point.point_id]
    return {
      ...value,
      measurements:
        value.outcome === 'NA'
          ? { ...previous?.measurements, ...value.measurements }
          : value.measurements,
      severity:
        value.outcome === 'FAIL'
          ? value.severity
          : (previous?.severity ?? value.severity),
      na_kind:
        value.outcome === 'NA'
          ? value.na_kind
          : (previous?.na_kind ?? value.na_kind),
      na_reason:
        value.outcome === 'NA'
          ? value.na_reason
          : (previous?.na_reason ?? value.na_reason),
    }
  }

  const confirmPoint = useCallback(
    (pointId: string, allowUntouched = false) => {
      const row = sheetRef.current?.points.find(
        (point) => point.point_id === pointId,
      )
      if (!row || composing.current.has(pointId)) return
      const value = editsRef.current[pointId]?.value ?? answerFrom(row)
      if (
        !allowUntouched &&
        !editedThisVisit.current.has(pointId) &&
        !isConfirmed(row, value)
      )
        return
      confirmations.current[pointId] = {
        body: JSON.stringify(answerBody(value)),
        resultRevision: row.result?.revision ?? null,
        draftVersion: row.draft?.version ?? null,
      }
      setActivity((value) => value + 1)
    },
    [],
  )

  /** 確認只對本次看過的內容與伺服器版次有效，不沿用其他裝置的草稿。 */
  function isConfirmed(point: SheetPoint, value: SheetAnswer): boolean {
    const confirmed = confirmations.current[point.point_id]
    return Boolean(
      confirmed &&
      confirmed.body === JSON.stringify(answerBody(value)) &&
      confirmed.resultRevision === (point.result?.revision ?? null) &&
      confirmed.draftVersion === (point.draft?.version ?? null),
    )
  }

  /** 依目前內容與版次列出未確認項目，不將重建備份視為使用者已看過。 */
  function unconfirmedPointIds(): string[] {
    return (sheetRef.current?.points ?? [])
      .filter((point) => {
        const edit = editsRef.current[point.point_id]
        return (
          (point.draft || edit) &&
          !isConfirmed(point, edit?.value ?? answerFrom(point))
        )
      })
      .map((point) => point.point_id)
  }

  // 文字欄仍聚焦或組字中不能升格；離欄才確認當時輸入的那一版。
  useEffect(() => {
    const activeCompositions = composing.current
    const activeTargets = composingTargets.current
    const pointOf = (target: EventTarget | null) => {
      if (!(
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement
      ))
        return undefined
      if (
        target instanceof HTMLInputElement &&
        ['radio', 'checkbox', 'button', 'submit'].includes(target.type)
      )
        return undefined
      return target.closest<HTMLElement>('[data-sheet-answer-point]')?.dataset
        .sheetAnswerPoint
    }
    const focus = () => setActivity((value) => value + 1)
    const blur = (event: FocusEvent) => {
      const pointId = pointOf(event.target)
      if (pointId) {
        composing.current.delete(pointId)
        composingTargets.current.delete(pointId)
        confirmPoint(pointId)
      }
    }
    const start = (event: CompositionEvent) => {
      const pointId = pointOf(event.target)
      if (pointId) {
        composing.current.add(pointId)
        if (event.target instanceof Element)
          composingTargets.current.set(pointId, event.target)
        delete confirmations.current[pointId]
        focus()
      }
    }
    const end = (event: CompositionEvent) => {
      const pointId = pointOf(event.target)
      if (pointId) {
        composing.current.delete(pointId)
        composingTargets.current.delete(pointId)
        focus()
      }
    }
    const observer = new MutationObserver(() => {
      let removed = false
      for (const [pointId, target] of composingTargets.current) {
        if (target.isConnected) continue
        composing.current.delete(pointId)
        composingTargets.current.delete(pointId)
        removed = true
      }
      if (removed) focus()
    })
    observer.observe(document, { childList: true, subtree: true })
    document.addEventListener('focusin', focus)
    document.addEventListener('focusout', blur)
    document.addEventListener('compositionstart', start)
    document.addEventListener('compositionend', end)
    return () => {
      observer.disconnect()
      activeCompositions.clear()
      activeTargets.clear()
      document.removeEventListener('focusin', focus)
      document.removeEventListener('focusout', blur)
      document.removeEventListener('compositionstart', start)
      document.removeEventListener('compositionend', end)
    }
  }, [confirmPoint])

  function update(pointId: string, value: SheetAnswer, intent?: 'confirm') {
    const point = sheet?.points.find((p) => p.point_id === pointId)
    if (!point) return
    editedThisVisit.current.add(pointId)
    if (!Object.hasOwn(draftBaseRevisions.current, pointId)) {
      const baseIsUnknown = Boolean(point.draft && point.result)
      rememberDraftBase(
        pointId,
        baseIsUnknown ? 'unknown' : (point.result?.revision ?? null),
      )
    }
    const previous = editsRef.current[pointId]
    const next = {
      ...editsRef.current,
      [pointId]: {
        value,
        baseline: previous?.baseline ?? answerFrom(point),
        generation: (previous?.generation ?? 0) + 1,
        resultRevision: previous
          ? previous.resultRevision
          : (point.result?.revision ?? null),
        draftVersion: previous
          ? previous.draftVersion
          : (point.draft?.version ?? null),
      },
    }
    retained.current = {
      ...retained.current,
      [pointId]: { ...value, measurements: { ...value.measurements } },
    }
    rememberAnswerInputs(id, ownerId, retained.current)
    if (intent === 'confirm' && !composing.current.has(pointId))
      confirmations.current[pointId] = {
        body: JSON.stringify(answerBody(value)),
        resultRevision: point.result?.revision ?? null,
        draftVersion: point.draft?.version ?? null,
      }
    else delete confirmations.current[pointId]
    const stored = replaceEdits(next)
    // 只清除已通過重驗的已知欄位；其他欄位與未知伺服器規則繼續保留。
    const local = answerErrors(point, value, sheetRef.current!)
    const nextErrors = revalidateFieldErrors(errors, (path, code) => {
      if (
        ![
          'field.required',
          'field.invalid',
          'inspection_result.end_before_start',
        ].includes(code)
      )
        return false
      const known =
        [
          '/outcome',
          '/severity',
          '/comment',
          '/na_kind',
          '/na_reason',
        ].includes(path) || /^\/measurements\/\d+\/value$/.test(path)
      return known && !local[path]
    })
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length === 0) setError('')
    setNotice(
      stored ? '' : '裝置無法保留未存輸入，請確認暫存成功後再關閉分頁。',
    )
  }

  function failure(cause: unknown) {
    if (!alive.current) return
    if (cause instanceof SheetsTimeoutError) {
      setError('還不確定有沒有存成功，請重新載入確認')
      return
    }
    if (cause instanceof HttpError) {
      if (cause.status === 403 || cause.status === 404) {
        setError(
          cause.status === 403
            ? '你目前沒有權限修改這筆資料，輸入仍保留。'
            : '找不到這筆資料，可能已刪除或無法查看；輸入仍保留。',
        )
        return
      }
      if (cause.status === 401) {
        setError(
          '登入已過期。輸入仍保留，請用原帳號重新登入（以新分頁開啟），再回這頁儲存。',
        )
        return
      }
      if (cause.status === 409) {
        if (cause.code === 'inspection_task.items_incomplete') {
          setError('還有項目沒有填齊，請依完成前檢視補齊。')
          void precheck().catch(() => {
            // 完成端點已確認缺項，保留提示與原輸入，讓使用者明確重試預檢。
          })
          return
        }
        if (cause.code?.includes('conflict')) {
          setConflict(true)
          const conflictPointId =
            pendingPromotion.current?.pointId ?? activePointId.current
          const hasRetainedInput = Boolean(
            conflictPointId &&
            (pendingPromotion.current?.pointId === conflictPointId ||
              editsRef.current[conflictPointId]),
          )
          setError(
            hasRetainedInput
              ? '內容剛被其他人改過。你填的內容還在，請先看過目前內容。'
              : '內容剛被其他人改過，請重新讀取目前內容。',
          )
        } else {
          setError('查驗單或專案目前無法修改。輸入仍保留，請聯絡專案經理。')
        }
        return
      }
      if (cause.fields?.length) {
        setErrors(
          Object.fromEntries(
            cause.fields.map((f) => [
              f.path === '/actual_inspector_identity_type'
                ? '/actual_inspector_project_member_id'
                : f.path,
              f.code,
            ]),
          ),
        )
        setError('請檢查標示的欄位，輸入仍保留。')
        return
      }
    }
    setError(
      cause instanceof Error && cause.message === 'sheet.owner_changed'
        ? '登入帳號已變更。輸入仍保留，請用新分頁登入原帳號後再儲存。'
        : '無法儲存，輸入仍保留；請確認連線後再試。',
    )
  }

  /** 背景保存後接續一個明確操作；前景連點仍共用同步鎖，不重複送出。 */
  async function run(action: () => Promise<void>, background = false) {
    if (busy.current) {
      if (!background && backgroundRun.current && !queuedAction.current) {
        queuedAction.current = action
        setForegroundSaving(true)
      }
      return
    }
    busy.current = true
    backgroundRun.current = background
    setSaving(true)
    if (!background) setForegroundSaving(true)
    if (!background) {
      setError('')
      setErrors({})
    }
    try {
      await action()
    } catch (cause) {
      failure(cause)
      if (
        cause instanceof HttpError &&
        cause.status === 409 &&
        cause.code?.includes('conflict')
      ) {
        const conflictPointId =
          pendingPromotion.current?.pointId ??
          activePointId.current ??
          undefined
        await reloadConflict(
          cause.code?.startsWith('result_draft') ? 'draft' : 'result',
          conflictPointId,
        ).catch(() => {
          if (conflictPointId) setDraftConflictPointId(conflictPointId)
          const hasRetainedInput = Boolean(
            conflictPointId &&
            (pendingPromotion.current?.pointId === conflictPointId ||
              editsRef.current[conflictPointId]),
          )
          setError(
            hasRetainedInput
              ? '內容已變動，但目前讀不到。輸入仍保留，請重新讀取內容。'
              : '內容已變動，但目前讀不到。請重新讀取內容。',
          )
        })
      } else pendingPromotion.current = null
    } finally {
      activePointId.current = null
      busy.current = false
      backgroundRun.current = false
      const next = queuedAction.current
      queuedAction.current = null
      if (next && alive.current) {
        setSaving(false)
        queueMicrotask(() => void run(next))
      } else {
        if (backgroundPending.current && alive.current) {
          backgroundPending.current = false
          queueMicrotask(saveBeforeCapture)
        }
        if (alive.current) {
          setSaving(false)
          setForegroundSaving(false)
          if (photoReloadPending.current) {
            photoReloadPending.current = false
            reloadAfterPhoto()
          }
        }
      }
    }
  }

  /** 未選擇的對照不能被一般儲存入口默認採用。 */
  function blockPendingComparison(pointId?: string): boolean {
    if (!draftConflictPointId || (pointId && pointId !== draftConflictPointId))
      return false
    setError('')
    setNotice('')
    setComparisonAttempt((value) => value + 1)
    return true
  }

  /** 409 明確帶 current:null 代表草稿已不存在，刪除目的已達成。 */
  async function removeDraft(pointId: string, version: number | null) {
    try {
      await draftsApi.remove(id, pointId, { expected_version: version })
    } catch (cause) {
      if (
        cause instanceof HttpError &&
        cause.status === 409 &&
        'current' in cause &&
        cause.current === null
      )
        return true
      throw cause
    }
    return false
  }

  /**
   * 寫入成功但回應讀不懂：這一項的輸入已送達，丟掉對應的未存輸入並重讀整張單；
   * 重讀期間說「已儲存，正在重新讀取」。重讀失敗才提醒使用者重新載入。
   */
  async function settleUnreadableWrite(
    pointId: string,
    value: SheetAnswer,
    complete: boolean,
    generation: number,
  ): Promise<boolean> {
    // generation 是「送出當下」那一版：等回應時使用者改了內容，現在的版本會比它新。
    setNotice('已儲存，正在重新讀取。')
    const next = { ...editsRef.current }
    const latest = next[pointId]
    // 有人在途中又輸入了新內容就保留它，其餘視為已送達。
    if (latest && latest.generation === generation) delete next[pointId]
    replaceEdits(next)
    if (complete) {
      clearDraftBase(pointId)
      if (!editsRef.current[pointId]) {
        const previous = sheetRef.current?.points.find(
          (row) => row.point_id === pointId,
        )
        unreadableResultWrites.current.set(pointId, {
          value,
          resultRevision: previous?.result?.revision ?? null,
        })
      }
    }
    let fresh: FieldSheetDetail | null
    try {
      fresh = await reload()
    } catch {
      setNotice('已儲存，但清單尚未更新。請重新載入後再繼續。')
      return false
    }
    unreadableResultWrites.current.delete(pointId)
    const kept = editsRef.current[pointId]
    if (kept && fresh) {
      const point = fresh.points.find((row) => row.point_id === pointId)
      replaceEdits({
        ...editsRef.current,
        [pointId]: {
          ...kept,
          baseline: value,
          resultRevision: point?.result?.revision ?? null,
          draftVersion: point?.draft?.version ?? null,
        },
      })
      setNotice('剛才的內容已儲存；你後來的新輸入仍保留，請再儲存一次。')
      return false
    }
    setNotice('')
    return true
  }

  /** 寫入後讀回應；讀不懂回 null（已寫入，由呼叫端重讀），其他錯誤照常拋出。 */
  async function writeOrUnreadable<T>(
    valid: (value: unknown) => value is T,
    call: () => Promise<{ data: unknown }>,
  ): Promise<T | null> {
    try {
      const read = readWritten((await call()).data, valid)
      return read.kind === 'ok' ? read.value : null
    } catch (cause) {
      if (isUnreadableWrite(cause)) return null
      throw cause
    }
  }

  /** 已確認的同一版完整答案寫結果，其餘暫存；照片不足仍可前進。 */
  async function persist(
    pointId: string,
    draftOnly = false,
    confirmCurrent = true,
  ): Promise<boolean> {
    const host = Array.from(
      document.querySelectorAll<HTMLElement>('[data-sheet-answer-point]'),
    ).find((node) => node.dataset.sheetAnswerPoint === pointId)
    if (!validateDateInputs(host ?? null, !backgroundRun.current)) return false
    if (blockPendingComparison(pointId)) return false
    const current = sheetRef.current
    const point = current?.points.find((p) => p.point_id === pointId)
    if (!point || !current || conflict) return false
    activePointId.current = pointId
    const edit = editsRef.current[pointId]
    if (!draftOnly && confirmCurrent) confirmPoint(pointId)
    const confirmed = isConfirmed(point, edit?.value ?? answerFrom(point))
    const versionMismatch = Boolean(
      edit &&
      (edit.resultRevision !== (point.result?.revision ?? null) ||
        edit.draftVersion !== (point.draft?.version ?? null)),
    )
    if (
      edit &&
      versionMismatch &&
      JSON.stringify(answerBody(edit.value)) ===
        JSON.stringify(answerBody(answerFrom(point)))
    ) {
      const next = { ...editsRef.current }
      delete next[pointId]
      replaceEdits(next)
      if (!point.draft) clearDraftBase(pointId)
      setConflict(false)
      setError('')
      setNotice('')
      return true
    }
    if (edit && versionMismatch) {
      setDraftConflictSource(
        point.draft && edit.resultRevision === (point.result?.revision ?? null)
          ? 'draft'
          : 'result',
      )
      setDraftConflictPointId(pointId)
      setError('')
      return false
    }
    const promoteDraft =
      !edit &&
      !draftOnly &&
      confirmed &&
      point.draft &&
      Object.keys(answerErrors(point, answerFrom(point), current)).length === 0
    const hasDraftBase = Object.hasOwn(draftBaseRevisions.current, pointId)
    const draftBase = draftBaseRevisions.current[pointId]
    if (
      promoteDraft &&
      ((point.result &&
        (!hasDraftBase || draftBase !== point.result.revision)) ||
        (!point.result && hasDraftBase && draftBase !== null))
    ) {
      setDraftConflictPointId(pointId)
      return false
    }
    if (!edit && !promoteDraft) return true
    const value = edit?.value ?? answerFrom(point)
    const body = answerBody(value)
    const generation = edit?.generation ?? 0
    const canonicalBody = {
      ...body,
      measurements: value.outcome === 'NA' ? [] : body.measurements,
    }
    const restoredResult =
      !draftOnly &&
      point.result &&
      JSON.stringify(canonicalBody) ===
        JSON.stringify(answerBody(answerFrom({ ...point, draft: null })))
    const touched = Boolean(
      body.outcome || body.comment || body.measurements?.length,
    )
    // 清空已有草稿時也要刪伺服器副本，否則下次載入會帶回舊文字。
    if (
      restoredResult ||
      (!promoteDraft &&
        (!touched ||
          JSON.stringify(body) === JSON.stringify(answerBody(edit!.baseline))))
    ) {
      let removedDraft = false
      if ((!touched || restoredResult) && point.draft) {
        await verifyOwner()
        await removeDraft(pointId, point.draft.version)
        removedDraft = true
        const snapshot = sheetRef.current
        if (snapshot) {
          const next = {
            ...snapshot,
            points: snapshot.points.map((row) =>
              row.point_id === pointId ? { ...row, draft: null } : row,
            ),
          }
          sheetRef.current = next
          setSheet(next)
        }
      }
      const next = { ...editsRef.current }
      const latest = next[pointId]
      if (!latest || latest.generation === generation) delete next[pointId]
      else
        next[pointId] = {
          ...latest,
          baseline: value,
          resultRevision: point.result?.revision ?? null,
          draftVersion: null,
        }
      replaceEdits(next)
      if (
        !sheetRef.current?.points.find((row) => row.point_id === pointId)
          ?.draft
      )
        clearDraftBase(pointId)
      // 刪除後以新世代重讀，避免較早的照片重讀帶回已刪草稿。
      if (removedDraft) {
        try {
          await reload()
        } catch {
          setNotice('草稿已刪除，但目前內容讀不到。請重新載入。')
          return false
        }
      }
      const changed = Boolean(editsRef.current[pointId])
      setNotice(
        changed
          ? '剛才的內容已儲存；你後來的新輸入仍保留，請再確認一次。'
          : '',
      )
      return !changed
    }
    await verifyOwner()
    const complete =
      !draftOnly &&
      confirmed &&
      Object.keys(answerErrors(point, value, current)).length === 0
    if (complete && point.draft && hasDraftBase && draftBase === 'unknown') {
      setDraftConflictPointId(pointId)
      return false
    }
    const knownDraftBase = draftBase === 'unknown' ? null : draftBase
    if (!complete && edit && !point.draft && !hasDraftBase)
      rememberDraftBase(pointId, edit.resultRevision)
    // 伺服器已寫入但回應缺欄位（或嚴格契約檢查擋下）：不插入半殘資料，
    // 改重讀該單；不說失敗，也不再送一次。
    let unreadable = false
    let saved: ResultOut | DraftOut | null = null
    if (promoteDraft)
      pendingPromotion.current = {
        pointId,
        value,
        resultRevision: point.result?.revision ?? null,
        draftVersion: point.draft?.version ?? null,
      }
    try {
      const response = complete
        ? await resultsApi.put(id, pointId, {
            ...resultBody(point, value),
            expected_revision: edit
              ? hasDraftBase
                ? knownDraftBase
                : edit.resultRevision
              : (point.result?.revision ?? null),
          })
        : await draftsApi.put(id, pointId, {
            ...body,
            expected_version: edit
              ? edit.draftVersion
              : (point.draft?.version ?? null),
          })
      const read = complete
        ? readWritten(response.data, isResultOut)
        : readWritten(response.data, isDraftOut)
      if (read.kind === 'ok') saved = read.value
      else unreadable = true
    } catch (cause) {
      if (!isUnreadableWrite(cause)) throw cause
      unreadable = true
    }
    if (unreadable) {
      if (pendingPromotion.current?.pointId === pointId)
        pendingPromotion.current = null
      delete confirmations.current[pointId]
      return settleUnreadableWrite(pointId, value, complete, generation)
    }
    if (pendingPromotion.current?.pointId === pointId)
      pendingPromotion.current = null
    const updated = complete
      ? {
          ...point,
          result: saved as ResultOut,
          draft: null,
          needs_refill: false,
        }
      : { ...point, draft: saved as DraftOut }
    if (!alive.current) return false
    // 只接續本次已知寫入的版次；一般重讀不替其他裝置的新草稿延長確認。
    const confirmation = confirmations.current[pointId]
    if (
      confirmation &&
      confirmation.resultRevision === (point.result?.revision ?? null) &&
      confirmation.draftVersion === (point.draft?.version ?? null)
    )
      confirmations.current[pointId] = {
        ...confirmation,
        resultRevision: updated.result?.revision ?? null,
        draftVersion: updated.draft?.version ?? null,
      }
    // 先接收寫入後的版本，後續 GET 失敗仍能以正確版本重試。
    const snapshot = sheetRef.current
    if (snapshot) {
      const next = {
        ...snapshot,
        points: snapshot.points.map((p) =>
          p.point_id === pointId ? updated : p,
        ),
      }
      sheetRef.current = next
      setSheet(next)
    }
    const latest = editsRef.current[pointId]
    const next = { ...editsRef.current }
    if ((latest?.generation ?? 0) === generation) {
      delete next[pointId]
      setComparison(null)
    } else if (latest)
      next[pointId] = {
        ...latest,
        baseline: value,
        resultRevision: updated.result?.revision ?? null,
        draftVersion: updated.draft?.version ?? null,
      }
    replaceEdits(next)
    if (complete) clearDraftBase(pointId)
    try {
      await reload()
    } catch {
      setNotice('輸入已送達，清單尚未更新。請重新載入後再繼續。')
      return false
    }
    if ((editsRef.current[pointId]?.generation ?? 0) !== 0) {
      setNotice('剛才的內容已送達；你後來的新輸入仍保留，請再儲存一次。')
      return false
    }
    setNotice('')
    return true
  }

  /** 暫存離開前逐項保存；途中產生的新輸入會留在原頁，不能誤稱已暫存。 */
  async function persistAll(draftOnly = false): Promise<boolean> {
    if (blockPendingComparison()) return false
    const ids = new Set([
      ...Object.keys(editsRef.current),
      ...(!draftOnly
        ? (sheetRef.current?.points ?? [])
            .filter(
              (point) => point.draft && isConfirmed(point, answerFrom(point)),
            )
            .map((point) => point.point_id)
        : []),
    ])
    for (const pointId of ids) {
      const point = sheetRef.current?.points.find(
        (row) => row.point_id === pointId,
      )
      const value =
        editsRef.current[pointId]?.value ?? (point && answerFrom(point))
      const onlyDraft =
        draftOnly || !point || !value || !isConfirmed(point, value)
      if (!(await persist(pointId, onlyDraft, false))) return false
    }
    return Object.keys(editsRef.current).length === 0
  }

  /** 使用者比較兩份內容後，明確採用正式結果或草稿。 */
  async function resolveDraftConflict(
    pointId: string,
    choice: 'result' | 'draft',
  ) {
    activePointId.current = pointId
    const current = sheetRef.current
    const point = current?.points.find((row) => row.point_id === pointId)
    if (!current || !point) {
      setError('這個檢查項目讀不到，請重新載入後再試。')
      return
    }
    const chosenDraft = editsRef.current[pointId]?.value ?? answerFrom(point)
    await verifyOwner()
    try {
      const keepServerDraft =
        choice === 'result' && draftConflictSource === 'draft'
      if (choice === 'result' && point.draft && !keepServerDraft) {
        await removeDraft(pointId, point.draft.version)
      }
      // 我填的還沒選判定（或欄位不齊）：只能存回草稿，不能當結果送出（INTEG Q1）。
      const chosenIsComplete =
        Object.keys(answerErrors(point, chosenDraft, current)).length === 0
      if (choice === 'draft' && chosenIsComplete) {
        const saved = await writeOrUnreadable(isResultOut, () =>
          resultsApi.put(id, pointId, {
            ...resultBody(point, chosenDraft),
            expected_revision: point.result?.revision ?? null,
          }),
        )
        // 回應讀不懂就不插入，後面會整張重讀。
        if (saved) {
          const next = {
            ...current,
            points: current.points.map((row) =>
              row.point_id === pointId
                ? { ...row, result: saved, draft: null }
                : row,
            ),
          }
          sheetRef.current = next
          setSheet(next)
        }
      }
      if (choice === 'draft' && !chosenIsComplete) {
        const savedDraft = await writeOrUnreadable(isDraftOut, () =>
          draftsApi.put(id, pointId, {
            ...answerBody(chosenDraft),
            expected_version: point.draft?.version ?? null,
          }),
        )
        if (savedDraft) {
          const next = {
            ...current,
            points: current.points.map((row) =>
              row.point_id === pointId ? { ...row, draft: savedDraft } : row,
            ),
          }
          sheetRef.current = next
          setSheet(next)
        }
      }
      if (choice === 'result' && !keepServerDraft) {
        const next = {
          ...current,
          points: current.points.map((row) =>
            row.point_id === pointId ? { ...row, draft: null } : row,
          ),
        }
        sheetRef.current = next
        setSheet(next)
      }
      const edits = { ...editsRef.current }
      delete edits[pointId]
      replaceEdits(edits)
      if (pendingPromotion.current?.pointId === pointId)
        pendingPromotion.current = null
      if (keepServerDraft || (choice === 'draft' && !chosenIsComplete))
        rememberDraftBase(pointId, point.result?.revision ?? null)
      else clearDraftBase(pointId)
      setDraftConflictPointId(null)
      setComparisonAttempt(0)
      setDraftConflictSource('result')
      setConflict(false)
      setComparison(null)
      setNotice('')
      setError('')
      backgroundConflictPointIds.current =
        backgroundConflictPointIds.current.filter((id) => id !== pointId)
      await reload()
      const nextConflictPointId = backgroundConflictPointIds.current.find(
        (id) => editsRef.current[id],
      )
      if (nextConflictPointId) {
        setComparison(sheetRef.current)
        setDraftConflictSource('result')
        setDraftConflictPointId(nextConflictPointId)
      } else {
        setDraftConflictPointId(null)
      }
    } catch (cause) {
      if (cause instanceof HttpError && cause.status === 409) {
        const latest = await reload()
        setComparison(latest)
        setDraftConflictSource(
          cause.code?.startsWith('result_draft') ? 'draft' : 'result',
        )
        setDraftConflictPointId(pointId)
        setError('內容又變了，請再看一次並重新選擇。')
        return
      }
      throw cause
    }
  }

  /** 相機必須由點擊同步開啟；保存獨立執行，失敗也不能擋拍照。 */
  function saveBeforeCapture() {
    confirmations.current = {}
    if (Object.keys(editsRef.current).length === 0) return
    if (busy.current) {
      backgroundPending.current = true
      return
    }
    void run(async () => {
      try {
        if (!(await persistAll(true)))
          setNotice('這一項還沒存。請回來後再次暫存。')
      } catch (cause) {
        setNotice('這一項還沒存。請回來後再次暫存。')
        throw cause
      }
    }, true)
  }

  // 預檢的請求版本：較舊的回應不得蓋掉較新的結果，換單也一併作廢。
  const checkSeq = useRef(0)
  const checksInFlight = useRef(0)
  const currentCheck = useRef<Awaited<
    ReturnType<typeof resultsApi.completionCheck>
  > | null>(null)
  // 最新一次預檢失敗的次數；等預檢的呼叫端（非自己發的請求也要知道）用它
  // 判斷「進行中的那次失敗了」。
  const [precheckFailures, setPrecheckFailures] = useState(0)
  const precheck = useCallback(async () => {
    const seq = ++checkSeq.current
    checksInFlight.current += 1
    try {
      const latest = await withFieldDeadline(resultsApi.completionCheck(id))
      if (seq === checkSeq.current) {
        currentCheck.current = latest
        if (alive.current) setCheck(latest)
        return latest
      }
      // 過期的回應：呼叫端也要拿到目前有效的結果，不能依舊結果關掉確認框。
      return currentCheck.current ?? latest
    } catch (cause) {
      if (alive.current && seq === checkSeq.current)
        setPrecheckFailures((count) => count + 1)
      throw cause
    } finally {
      checksInFlight.current -= 1
    }
  }, [id])

  /** SHT-R72：每次寫入前核對原登入者，別的分頁換帳號不能送出舊輸入。 */
  async function verifyOwner() {
    const currentUser = await withFieldDeadline(fetchCurrentUser())
    if (!currentUser) throw new HttpError(401)
    if (currentUser.id !== ownerId) throw new Error('sheet.owner_changed')
  }

  async function bulkNa(pointIds: string[]) {
    await verifyOwner()
    await resultsApi.bulkNa(id, { point_ids: pointIds, na_reason: null })
    await reload()
  }

  async function reloadConflict(
    source: 'result' | 'draft' = 'result',
    requestedPointId?: string,
  ) {
    setDraftConflictSource(source)
    const promotion = pendingPromotion.current
    const pointId =
      requestedPointId ??
      promotion?.pointId ??
      activePointId.current ??
      draftConflictPointId ??
      Object.keys(editsRef.current)[0]
    if (
      promotion &&
      pointId === promotion.pointId &&
      !editsRef.current[pointId]
    ) {
      const previous = sheetRef.current?.points.find(
        (row) => row.point_id === pointId,
      )
      const value = promotion.value
      const next = {
        ...editsRef.current,
        [pointId]: {
          value,
          baseline: previous ? answerFrom(previous) : value,
          generation: 1,
          resultRevision: promotion.resultRevision,
          draftVersion: promotion.draftVersion,
        },
      }
      replaceEdits(next)
      retained.current = { ...retained.current, [pointId]: value }
      rememberAnswerInputs(id, ownerId, retained.current)
    }
    const latest = await reload()
    if (latest) {
      const freshPoint = latest.points.find((row) => row.point_id === pointId)
      const retainedValue =
        (pointId ? editsRef.current[pointId]?.value : undefined) ??
        (promotion?.pointId === pointId ? promotion.value : undefined)
      if (
        pointId &&
        retainedValue &&
        freshPoint?.result &&
        !freshPoint.draft &&
        answersMatch(retainedValue, answerFrom({ ...freshPoint, draft: null }))
      ) {
        const nextEdits = { ...editsRef.current }
        delete nextEdits[pointId]
        replaceEdits(nextEdits)
        const nextRetained = { ...retained.current }
        delete nextRetained[pointId]
        retained.current = nextRetained
        rememberAnswerInputs(id, ownerId, nextRetained)
        clearDraftBase(pointId)
        if (pendingPromotion.current?.pointId === pointId)
          pendingPromotion.current = null
        backgroundConflictPointIds.current =
          backgroundConflictPointIds.current.filter((id) => id !== pointId)
        const nextConflictPointId = backgroundConflictPointIds.current.find(
          (id) => editsRef.current[id],
        )
        if (nextConflictPointId) {
          setDraftConflictSource('result')
          setDraftConflictPointId(nextConflictPointId)
          setComparison(latest)
        } else {
          setDraftConflictPointId(null)
          setComparison(null)
        }
        setConflict(false)
        setError('')
        setNotice('')
        return
      }
      setComparison(latest)
      // 重讀不是採用：保留輸入時的兩個版本，重建後仍須明確選擇。
      setConflict(false)
      if (pointId) {
        const point = latest.points.find((row) => row.point_id === pointId)
        const promotedEdit = promotion && editsRef.current[pointId]
        if (point && promotedEdit && pointId === promotion.pointId) {
          replaceEdits({
            ...editsRef.current,
            [pointId]: {
              ...promotedEdit,
              baseline: answerFrom(point),
              resultRevision: point.result?.revision ?? null,
              draftVersion: point.draft?.version ?? null,
            },
          })
        }
        if (point?.draft)
          rememberDraftBase(pointId, point.result?.revision ?? null)
        else clearDraftBase(pointId)
        setDraftConflictPointId(pointId)
      }
      setError('')
      const hasRetainedInput = Boolean(
        pointId &&
        (promotion?.pointId === pointId || editsRef.current[pointId]),
      )
      setNotice(
        hasRetainedInput
          ? '已讀取目前內容。你填的內容還在，請選一份再繼續。'
          : '已讀取目前內容，請核對後再繼續。',
      )
    }
  }

  const autoAttempt = useRef<Record<string, string>>({})
  const autoSave = useRef<
    (pointId: string, key: string, draftOnly: boolean) => void
  >(() => {})
  useEffect(() => {
    autoSave.current = (pointId, key, draftOnly) => {
      if (busy.current || autoAttempt.current[pointId] === key) return
      autoAttempt.current[pointId] = key
      void run(async () => {
        await persist(pointId, draftOnly, false)
      }, true).finally(() => {
        // 快速失敗可能把 saving 的 true/false 合成一輪，仍須接續其他項目。
        if (alive.current) setActivity((value) => value + 1)
      })
    }
  })
  useEffect(() => {
    if (
      !sheet ||
      saving ||
      conflict ||
      sheet.status !== 'IN_PROGRESS' ||
      sheet.project_lifecycle_state !== 'ACTIVE' ||
      !sheet.allowed_actions.includes('fill')
    )
      return
    const active = document.activeElement
    const typing =
      active instanceof HTMLTextAreaElement ||
      (active instanceof HTMLInputElement &&
        !['radio', 'checkbox', 'button', 'submit'].includes(active.type))
    const focused = typing
      ? active.closest<HTMLElement>('[data-sheet-answer-point]')?.dataset
          .sheetAnswerPoint
      : undefined
    for (const point of sheet.points) {
      if (
        point.point_id === draftConflictPointId ||
        composing.current.has(point.point_id)
      )
        continue
      const edit = edits[point.point_id]
      const value = edit?.value ?? answerFrom(point)
      const body = answerBody(value)
      const confirmed = isConfirmed(point, value)
      // 覆寫既有正式判定為不適用，必須由下一項／暫存／完成等明確操作送出。
      const preserveResult =
        value.outcome === 'NA' && point.result && point.result.outcome !== 'NA'
      const draftOnly =
        focused === point.point_id ||
        !confirmed ||
        Boolean(preserveResult) ||
        !readyAnswer(point, value, sheet)
      if (!edit && (!point.draft || draftOnly)) continue
      const key = JSON.stringify([
        body,
        draftOnly,
        edit?.generation,
        edit?.resultRevision,
        edit?.draftVersion,
        point.result?.revision,
        point.draft?.version,
      ])
      if (autoAttempt.current[point.point_id] === key) continue
      const timer = setTimeout(
        () => autoSave.current(point.point_id, key, draftOnly),
        draftOnly ? 500 : 0,
      )
      return () => clearTimeout(timer)
    }
  }, [sheet, edits, saving, conflict, draftConflictPointId, activity])

  return {
    ownerId,
    sheet,
    groups,
    edits,
    saving,
    foregroundSaving,
    unconfirmedPointIds,
    error,
    notice,
    errors,
    conflict,
    draftConflictPointId,
    draftConflictSource,
    comparison,
    comparisonAttempt,
    blockPendingComparison,
    check,
    dirty: Object.values(edits).some(
      (e) => JSON.stringify(e.value) !== JSON.stringify(e.baseline),
    ),
    update,
    answerFor,
    confirmPoint,
    failure,
    run,
    persist,
    persistAll,
    resolveDraftConflict,
    saveBeforeCapture,
    discardEdits: () => replaceEdits({}),
    reload,
    reloadConflict,
    hasEdits: () => Object.keys(editsRef.current).length > 0,
    precheck,
    precheckPending: () => checksInFlight.current > 0,
    precheckFailures,
    reloadAfterPhoto,
    bulkNa,
    setError,
    setErrors,
    setNotice,
    complete: async (
      taskId: string,
      body: Parameters<typeof sheetsApi.complete>[1],
    ) => {
      await verifyOwner()
      try {
        await sheetsApi.complete(taskId, body)
      } catch (cause) {
        // 完成不是冪等動作；回應遺失時先查狀態，不能盲目重送。
        const latest = await fieldApi.get(taskId).catch(() => null)
        if (latest?.status !== 'COMPLETED') throw cause
      }
      retained.current = {}
      rememberAnswerInputs(id, ownerId, {})
    },
  }
}

/** 頁面與子畫面只取用需要的值，避免把整包 hook 放進 effect 相依。 */
export type SheetFlow = ReturnType<typeof useSheetFlow>
