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
  recoverDraftBaseRevisions,
  recoverEdits,
  rememberDraftBaseRevisions,
  rememberEdits,
  type DraftBaseRevisions,
  type SheetEdits,
} from './recovery'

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
  const sheetRef = useRef<FieldSheetDetail | null>(null)
  const request = useRef(0)
  const alive = useRef(true)
  const busy = useRef(false)
  const backgroundPending = useRef(false)
  const photoReloadPending = useRef(false)
  const photoReloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [conflict, setConflict] = useState(false)
  const [draftConflictPointId, setDraftConflictPointId] = useState<
    string | null
  >(null)
  const [draftConflictSource, setDraftConflictSource] = useState<
    'result' | 'draft'
  >('result')
  const [comparisonAttempt, setComparisonAttempt] = useState(0)
  const [comparison, setComparison] = useState<FieldSheetDetail | null>(null)
  const [check, setCheck] = useState<CompletionCheck | null>(null)

  const reload = useCallback(async () => {
    const token = request.current + 1
    request.current = token
    const [next, result] = await Promise.all([
      fieldApi.get(id),
      resultsApi.list(id),
    ])
    if (!alive.current || token !== request.current) return null
    // 沒有伺服器草稿就不存在草稿基準；未送輸入仍保留自己的 resultRevision。
    const bases = { ...draftBaseRevisions.current }
    for (const point of next.points) {
      if (!point.draft) delete bases[point.point_id]
    }
    draftBaseRevisions.current = bases
    rememberDraftBaseRevisions(id, ownerId, bases)
    next.points = next.points.toSorted((a, b) => a.sequence - b.sequence)
    sheetRef.current = next
    setSheet(next)
    setGroups(result.items)
    return next
  }, [id, ownerId])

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
      request.current++
      if (photoReloadTimer.current) clearTimeout(photoReloadTimer.current)
      photoReloadTimer.current = null
    }
  }, [reload])

  function replaceEdits(next: SheetEdits) {
    editsRef.current = next
    const stored = rememberEdits(id, ownerId, next)
    setEdits(next)
    return stored
  }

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

  function update(pointId: string, value: SheetAnswer) {
    const point = sheet?.points.find((p) => p.point_id === pointId)
    if (!point) return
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
          setError('內容剛被其他人改過。你填的內容還在，請先看過目前內容。')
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

  /** 每次操作共用同步鎖；React 尚未重繪前的連點也只會送一次。 */
  async function run(action: () => Promise<void>) {
    if (busy.current) return
    busy.current = true
    setSaving(true)
    setError('')
    setErrors({})
    try {
      await action()
    } catch (cause) {
      failure(cause)
      if (
        cause instanceof HttpError &&
        cause.status === 409 &&
        cause.code?.includes('conflict')
      ) {
        await reloadConflict(
          cause.code?.startsWith('result_draft') ? 'draft' : 'result',
        ).catch(() => {
          setError('內容已變動，但目前讀不到。輸入仍保留，請重新讀取內容。')
        })
      }
    } finally {
      busy.current = false
      if (backgroundPending.current && alive.current) {
        backgroundPending.current = false
        queueMicrotask(saveBeforeCapture)
      }
      if (alive.current) {
        setSaving(false)
        if (photoReloadPending.current) {
          photoReloadPending.current = false
          reloadAfterPhoto()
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
    if (complete) clearDraftBase(pointId)
    let fresh: FieldSheetDetail | null
    try {
      fresh = await reload()
    } catch {
      setNotice('已儲存，但清單尚未更新。請重新載入後再繼續。')
      return false
    }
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

  /** 完整答案寫結果，半填寫草稿；照片不足不強迫使用者留在這項。 */
  async function persist(
    pointId: string,
    draftOnly = false,
  ): Promise<boolean> {
    if (blockPendingComparison(pointId)) return false
    const current = sheetRef.current
    const point = current?.points.find((p) => p.point_id === pointId)
    if (!point || !current || conflict) return false
    const edit = editsRef.current[pointId]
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
    const touched = Boolean(
      body.outcome || body.comment || body.measurements?.length,
    )
    // 清空已有草稿時也要刪伺服器副本，否則下次載入會帶回舊文字。
    if (
      !promoteDraft &&
      (!touched ||
        JSON.stringify(body) === JSON.stringify(answerBody(edit!.baseline)))
    ) {
      let removedElsewhere = false
      if (!touched && point.draft) {
        await verifyOwner()
        removedElsewhere = await removeDraft(pointId, point.draft.version)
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
      delete next[pointId]
      replaceEdits(next)
      if (
        !sheetRef.current?.points.find((row) => row.point_id === pointId)
          ?.draft
      )
        clearDraftBase(pointId)
      if (removedElsewhere) {
        try {
          await reload()
        } catch {
          setNotice('草稿已刪除，但目前內容讀不到。請重新載入。')
          return false
        }
      }
      setNotice('')
      return true
    }
    await verifyOwner()
    const complete =
      !draftOnly &&
      Object.keys(answerErrors(point, value, current)).length === 0
    const generation = edit?.generation ?? 0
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
    if (unreadable)
      return settleUnreadableWrite(pointId, value, complete, generation)
    const updated = complete
      ? {
          ...point,
          result: saved as ResultOut,
          draft: null,
          needs_refill: false,
        }
      : { ...point, draft: saved as DraftOut }
    if (!alive.current) return false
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
            .filter((point) => point.draft)
            .map((point) => point.point_id)
        : []),
    ])
    for (const pointId of ids) {
      if (!(await persist(pointId, draftOnly))) return false
    }
    return Object.keys(editsRef.current).length === 0
  }

  /** 使用者比較兩份內容後，明確採用正式結果或草稿。 */
  async function resolveDraftConflict(
    pointId: string,
    choice: 'result' | 'draft',
  ) {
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
      await reload()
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
    })
  }

  const precheck = useCallback(async () => {
    const latest = await resultsApi.completionCheck(id)
    if (alive.current) setCheck(latest)
    return latest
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

  async function reloadConflict(source: 'result' | 'draft' = 'result') {
    setDraftConflictSource(source)
    const latest = await reload()
    if (latest) {
      setComparison(latest)
      // 重讀不是採用：保留輸入時的兩個版本，重建後仍須明確選擇。
      setConflict(false)
      const pointId = Object.keys(editsRef.current)[0] ?? draftConflictPointId
      if (pointId) {
        const point = latest.points.find((row) => row.point_id === pointId)
        if (point?.draft)
          rememberDraftBase(pointId, point.result?.revision ?? null)
        else clearDraftBase(pointId)
        setDraftConflictPointId(pointId)
      }
      setError('')
      setNotice('已讀取目前內容。你填的內容還在，請選一份再繼續。')
    }
  }

  const autoAttempt = useRef<Record<string, string>>({})
  const autoSave = useRef<(pointId: string, key: string) => void>(() => {})
  useEffect(() => {
    autoSave.current = (pointId, key) => {
      if (busy.current || autoAttempt.current[pointId] === key) return
      autoAttempt.current[pointId] = key
      void run(async () => {
        await persist(pointId)
      })
    }
  })
  useEffect(() => {
    if (
      !sheet ||
      saving ||
      error ||
      conflict ||
      draftConflictPointId ||
      sheet.status !== 'IN_PROGRESS' ||
      sheet.project_lifecycle_state !== 'ACTIVE' ||
      !sheet.allowed_actions.includes('fill')
    )
      return
    const candidate = sheet.points.find((point) => {
      const edit = edits[point.point_id]
      return (
        (edit || point.draft) &&
        readyAnswer(point, edit?.value ?? answerFrom(point), sheet)
      )
    })
    if (!candidate) return
    const edit = edits[candidate.point_id]
    const key = JSON.stringify([
      answerBody(edit?.value ?? answerFrom(candidate)),
      edit?.generation,
      edit?.resultRevision,
      edit?.draftVersion,
      candidate.result?.revision,
      candidate.draft?.version,
    ])
    if (autoAttempt.current[candidate.point_id] === key) return
    // 停筆後才送，沿用同步鎖與版本檢查；失敗保留輸入，不自動重送未知寫入。
    const timer = setTimeout(() => {
      autoSave.current(candidate.point_id, key)
    }, 500)
    return () => clearTimeout(timer)
  }, [sheet, edits, saving, error, conflict, draftConflictPointId])

  return {
    sheet,
    groups,
    edits,
    saving,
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
    },
  }
}

/** 頁面與子畫面只取用需要的值，避免把整包 hook 放進 effect 相依。 */
export type SheetFlow = ReturnType<typeof useSheetFlow>
