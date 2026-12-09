import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { Button } from '../../components/Button'
import { Card } from '../../components/Card'
import {
  FieldApiError,
  type FieldCompletionCheck,
  type FieldCorrection,
  type FieldInspectorCandidate,
  type FieldInspectionResult,
  type FieldResultTable,
  type FieldTaskDetail,
  type FieldTaskPoint,
  completeFieldTask,
  correctFieldResult,
  fetchFieldCompletionCheck,
  fetchFieldWorkflowPermissions,
  fetchFieldCorrections,
  fetchFieldInspectorCandidates,
  fetchFieldResults,
  saveFieldResult,
} from '../api'
import {
  UnsavedLeaveBox,
  useUnsavedNavigationGuard,
} from '../../ui/navigation'
import { ConfirmBox } from '../../ui/ConfirmBox'
import {
  fieldErrorMessage,
  revalidateFieldErrors,
  validFieldText,
} from '../../ui/fieldErrors'
import { RequiredMark } from '../../ui/Form'
import { Notice } from '../../ui/Notice'
import { StatusBadge } from '../../ui/Badge'
import { revealElement } from '../../ui/reveal'
import { formatRecordedTime } from '../evidence/labelText'

type Point = {
  itemTitle: string
  sequence: number
  title: string
  instruction: string | null
  pointId: string
  fields: FieldTaskPoint['measurement_fields']
  result: FieldInspectionResult | null
}

type CheckProblem = FieldCompletionCheck['problems'][number]

/**
 * CMV-R09：整理完成前檢查要顯示的缺項。
 *
 * 後端會替「待重查」的查核項目另列一筆沒有項次的缺項
 * （`needs_reinspection`）。該旗標在項目內每個項次都有新結果時
 * 才由伺服器清除，所以只要同一項目還有項次缺項，這一筆就與下方
 * 各項次的缺項重複，且沒有對應動作，合併掉不顯示。
 */
function visibleCompletionProblems(problems: CheckProblem[]): CheckProblem[] {
  const itemsWithPointProblems = new Set(
    problems.filter((p) => p.point_id).map((p) => p.item_id),
  )
  return problems.filter(
    (p) =>
      p.point_id ||
      p.kind !== 'needs_reinspection' ||
      !itemsWithPointProblems.has(p.item_id),
  )
}

/** 沒有項次的項目層級缺項，改用白話說明，不再借用項次欄位。 */
function itemProblemText(problem: CheckProblem, itemTitle: string): string {
  return problem.kind === 'needs_reinspection'
    ? `查核項目「${itemTitle}」因標準變更需要重新查核，請聯絡內業人員。`
    : `查核項目「${itemTitle}」的資料有誤，請聯絡內業人員處理。`
}

type Draft = {
  outcome: FieldInspectionResult['outcome'] | ''
  severity: 'MINOR' | 'MODERATE' | 'SEVERE' | ''
  comment: string
  naReason: string
  measurements: Record<string, string>
}

/** CMV-R22：完成端點依 Unicode 字元數驗證代登姓名長度。 */
const ACTUAL_INSPECTOR_MAX_CHARACTERS = 100
const EXTERNAL_CHOICE = '__external__'

const emptyDraft: Draft = {
  outcome: '',
  severity: '',
  comment: '',
  naReason: '',
  measurements: {},
}

function joinCopy(...parts: string[]) {
  return parts.join('')
}

const resultCopy = {
  loadError: joinCopy('無法載入查核結果，', '請重新整理後再試。'),
  conflictError: joinCopy('這個項次已被其他人修改，', '請重新載入後再作答。'),
  saveError: joinCopy(
    '無法儲存，請稍後再試；',
    '你填寫的內容仍保留在畫面上。',
  ),
  completionNotice: '任務已完成。',
  oldTask: joinCopy(
    '這筆舊任務在逐項結果功能上線前已完成，',
    '沒有逐項結果可供查看。',
  ),
  unsavedError: joinCopy(
    '本項有未儲存的修改。請先儲存，',
    '或重新載入後放棄。',
  ),
  confirmation: joinCopy(
    '完成後不能重開；有權限者只能更正註解、不適用原因、實測值、',
    '照片註記或現場版，且會留下紀錄。',
  ),
} as const

function resultLabel(outcome: FieldInspectionResult['outcome']) {
  return { PASS: '符合', FAIL: '不符合', NA: '不適用' }[outcome]
}

function severityLabel(severity: FieldInspectionResult['severity']) {
  if (!severity) return ''
  return { MINOR: '輕微', MODERATE: '一般', SEVERE: '嚴重' }[severity]
}

function draftFrom(result: FieldInspectionResult | null): Draft {
  if (!result) return { ...emptyDraft, measurements: {} }
  return {
    outcome: result.outcome,
    severity: result.severity ?? '',
    comment: result.comment ?? '',
    naReason: result.na_reason ?? '',
    measurements: Object.fromEntries(
      result.measurements.map((row) => [row.field_id, row.value]),
    ),
  }
}

function sameDraft(left: Draft, right: Draft) {
  return JSON.stringify(left) === JSON.stringify(right)
}

function findErrorField(path: string): HTMLElement | null {
  return (
    Array.from(
      document.querySelectorAll<HTMLElement>('[data-error-path]'),
    ).find((field) => field.dataset.errorPath === path) ?? null
  )
}

/**
 * CMV-AC27：多欄同時出錯時聚焦「畫面上第一個」錯誤欄位。
 * 伺服器回傳 fields 的順序不等於畫面順序，所以不能取陣列第一筆，
 * 要依 DOM 順序在出錯欄位中挑最前面的。
 */
function findFirstErrorField(paths: string[]): HTMLElement | null {
  const wanted = new Set(paths)
  return (
    Array.from(
      document.querySelectorAll<HTMLElement>('[data-error-path]'),
    ).find((field) => wanted.has(field.dataset.errorPath ?? '')) ?? null
  )
}

/** 單獨呈現結果區時，沿用共用導覽防護。 */
function ResultLeaveGuard({ active }: { active: boolean }) {
  const guard = useUnsavedNavigationGuard(active)
  return <UnsavedLeaveBox guard={guard} />
}

/**
 * CMV-R18：提供逐項作答、完成前檢查與完成後唯讀／更正
 * 入口。
 */
export default function FieldResults({
  task,
  onCompleted,
  onUnsavedChange,
}: {
  task: FieldTaskDetail
  onCompleted: () => void
  /** 任務頁統一結果與照片草稿，避免重複註冊 blocker。 */
  onUnsavedChange?: (dirty: boolean) => void
}) {
  const [table, setTable] = useState<FieldResultTable | null>(null)
  const [completedLocally, setCompletedLocally] = useState(
    task.status === 'COMPLETED',
  )
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [screen, setScreen] = useState<'list' | 'answer' | 'check' | 'detail'>(
    'list',
  )
  const [selected, setSelected] = useState(0)
  const focusAfterOpen = useRef<string | null>(null)
  const [draft, setDraft] = useState<Draft>(emptyDraft)
  const [savedDraft, setSavedDraft] = useState<Draft>(emptyDraft)
  const [check, setCheck] = useState<FieldCompletionCheck | null>(null)
  const [proxy, setProxy] = useState(false)
  // 代登對象：'' 未選、EXTERNAL_CHOICE 外部人員、其餘為 ProjectMember id。
  const [inspectorChoice, setInspectorChoice] = useState('')
  const [actualInspector, setActualInspector] = useState('')
  const [candidates, setCandidates] = useState<FieldInspectorCandidate[]>([])
  const [candidatesFailed, setCandidatesFailed] = useState(false)
  const [canReadCorrections, setCanReadCorrections] = useState(false)
  const [canCorrectResults, setCanCorrectResults] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [sort, setSort] = useState<'order' | 'issues'>(() => {
    try {
      return localStorage.getItem('field-result-sort') === 'issues'
        ? 'issues'
        : 'order'
    } catch {
      return 'order'
    }
  })
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [conflictResult, setConflictResult] =
    useState<FieldInspectionResult | null>(null)
  const [saving, setSaving] = useState(false)
  const [editing, setEditing] = useState(false)
  const [corrections, setCorrections] = useState<FieldCorrection[]>([])
  const [correctionsError, setCorrectionsError] = useState(false)
  const [correctionReason, setCorrectionReason] = useState('')
  const rootRef = useRef<HTMLElement>(null)
  const errorRef = useRef<HTMLDivElement>(null)
  const skipErrorFocus = useRef(false)

  const dirty =
    (screen === 'answer' && !sameDraft(draft, savedDraft)) ||
    (editing && (!sameDraft(draft, savedDraft) || correctionReason !== ''))
  useEffect(() => {
    onUnsavedChange?.(dirty)
    return () => onUnsavedChange?.(false)
  }, [dirty, onUnsavedChange])

  useEffect(() => {
    if (!completedLocally && task.status !== 'COMPLETED') {
      return
    }
    let active = true
    fetchFieldWorkflowPermissions(task.project_id)
      .then((summary) => {
        if (active) {
          const codes = summary.viewer_permission_codes ?? []
          setCanReadCorrections(codes.includes('inspection_result.read'))
          setCanCorrectResults(codes.includes('inspection_task.correct'))
        }
      })
      .catch(() => {
        if (active) {
          setCanReadCorrections(false)
          setCanCorrectResults(false)
        }
      })
    return () => {
      active = false
    }
  }, [completedLocally, task.project_id, task.status])

  async function refresh() {
    setLoading(true)
    setLoadError('')
    try {
      const result = await fetchFieldResults(task.id)
      setTable(result)
    } catch {
      setLoadError('無法載入查核結果，請重新整理後再試。')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let active = true
    fetchFieldResults(task.id)
      .then((result) => {
        if (active) setTable(result)
      })
      .catch(() => {
        if (active) {
          setLoadError(resultCopy.loadError)
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [task.id])

  const points = useMemo<Point[]>(() => {
    if (!table) return []
    return table.items.flatMap((item) => {
      const snapshot = task.items.find((row) => row.title === item.title)
      return item.points.map((point, index) => {
        const source =
          snapshot?.inspection_points.find(
            (row) => row.sequence === point.sequence,
          ) ?? snapshot?.inspection_points[index]
        return {
          itemTitle: item.title,
          sequence: point.sequence,
          title: point.title,
          instruction: source?.instruction ?? null,
          pointId: point.point_id,
          fields: point.measurement_fields,
          result: point.result,
        }
      })
    })
  }, [table, task.items])

  const current = points[selected]
  const shownProblems = visibleCompletionProblems(check?.problems ?? [])
  const changedFields =
    current?.fields.filter(
      (field) =>
        (draft.measurements[field.id] ?? '') !==
        (savedDraft.measurements[field.id] ?? ''),
    ) ?? []
  const numericCorrection = changedFields.some(
    (field) => field.field_type === 'number',
  )
  const correctionChanged =
    changedFields.length > 0 ||
    draft.comment !== savedDraft.comment ||
    draft.naReason !== savedDraft.naReason
  const correctionTextPath =
    current?.result?.outcome === 'NA' ? '/na_reason' : '/comment'
  const completed = completedLocally || task.status === 'COMPLETED'
  const answered = points.filter((point) => point.result).length
  const orderedPoints =
    sort === 'issues'
      ? [...points].sort((left, right) => {
          const leftFail = left.result?.outcome === 'FAIL' ? 0 : 1
          const rightFail = right.result?.outcome === 'FAIL' ? 0 : 1
          return leftFail - rightFail || left.sequence - right.sequence
        })
      : points

  useEffect(() => {
    if (screen !== 'check') return
    revealElement(rootRef.current, 'start')
  }, [screen])

  useEffect(() => {
    const path = focusAfterOpen.current
    if (screen !== 'answer' || !path) return
    const field = findErrorField(path)
    if (!field) return
    revealElement(field)
    field.focus({ preventScroll: true })
    focusAfterOpen.current = null
  }, [screen, selected])

  useEffect(() => {
    if (skipErrorFocus.current) {
      skipErrorFocus.current = false
      return
    }
    const field = findFirstErrorField(Object.keys(fieldErrors))
    if (field) {
      field.focus({ preventScroll: true })
      field.scrollIntoView?.({ block: 'nearest' })
    } else if (error) {
      errorRef.current?.focus({ preventScroll: true })
    }
  }, [error, fieldErrors])

  function beginAnswer(index: number, focusPath?: string) {
    setSelected(index)
    const next = draftFrom(points[index]?.result ?? null)
    setDraft(next)
    setSavedDraft(next)
    setFieldErrors({})
    setConflictResult(null)
    setError('')
    focusAfterOpen.current = focusPath ?? null
    setScreen('answer')
  }

  function updateDraft(change: (value: Draft) => Draft) {
    const next = change(draft)
    skipErrorFocus.current = true
    setDraft(next)
    const validMeasurement = (
      field: FieldTaskPoint['measurement_fields'][number],
    ) => {
      const value = next.measurements[field.id] ?? ''
      return (
        validFieldText(
          value,
          field.field_type === 'number' ? 32 : 500,
          next.outcome !== 'NA',
        ) &&
        (!value.trim() ||
          field.field_type !== 'number' ||
          /^-?[0-9]+(?:\.[0-9]+)?$/.test(value.trim()))
      )
    }
    setFieldErrors((errors) =>
      revalidateFieldErrors(errors, (path, code) => {
        if (
          !['field.required', 'field.invalid', 'field.too_long'].includes(code)
        )
          return false
        const outcomeChanged = next.outcome !== draft.outcome
        if (path === '/outcome') return outcomeChanged && Boolean(next.outcome)
        if (path === '/severity')
          return (
            (outcomeChanged || next.severity !== draft.severity) &&
            (next.outcome !== 'FAIL' || Boolean(next.severity))
          )
        if (path === '/comment')
          // 作答離開不符合後不送註解；更正仍會送出，須保留驗證。
          return (
            (screen === 'answer' &&
              outcomeChanged &&
              next.outcome !== 'FAIL') ||
            ((outcomeChanged || next.comment !== draft.comment) &&
              validFieldText(next.comment, 1000, next.outcome === 'FAIL'))
          )
        if (path === '/na_reason')
          return (
            (outcomeChanged || next.naReason !== draft.naReason) &&
            (next.outcome !== 'NA' || validFieldText(next.naReason, 500))
          )
        if (path === '/reason')
          return validFieldText(
            correctionReason,
            200,
            current?.fields.some(
              (field) =>
                field.field_type === 'number' &&
                (next.measurements[field.id] ?? '') !==
                  (savedDraft.measurements[field.id] ?? ''),
            ),
          )
        if (path === '/measurements')
          return Boolean(current?.fields.every(validMeasurement))
        const field = current?.fields.find(
          (row) => path === `/measurements/${row.id}/value`,
        )
        if (
          !field ||
          (!outcomeChanged &&
            next.measurements[field.id] === draft.measurements[field.id])
        )
          return false
        return validMeasurement(field)
      }),
    )
  }

  function showFieldErrors(cause: unknown) {
    if (
      cause instanceof FieldApiError &&
      cause.code === 'inspection_result.correction_unchanged'
    ) {
      setError('內容沒有變動，不需要儲存。')
      return
    }
    if (cause instanceof FieldApiError && cause.fields?.length) {
      const mapped: Record<string, string> = {}
      for (const item of cause.fields) {
        // 身分種類錯誤與選人是同一個欄位，畫面只有一個選單。
        const path =
          item.path === '/actual_inspector_identity_type'
            ? '/actual_inspector_project_member_id'
            : item.path
        // PATCH 的索引隨變更子集合移動；錯誤綁定欄位本身才不會跳欄。
        const match = /^\/measurements\/(\d+)\/value$/.exec(path)
        const field = match
          ? (editing ? changedFields : current?.fields)?.[Number(match[1])]
          : undefined
        mapped[field ? `/measurements/${field.id}/value` : path] = item.code
      }
      setFieldErrors(mapped)
      const target = findFirstErrorField(Object.keys(mapped))
      target?.focus({ preventScroll: true })
      target?.scrollIntoView?.({ block: 'nearest' })
      setError('請檢查標示的欄位。')
    } else {
      setError(
        cause instanceof FieldApiError && cause.status === 409
          ? resultCopy.conflictError
          : resultCopy.saveError,
      )
    }
  }

  async function showLatestConflict(pointId: string) {
    setConflictResult(null)
    try {
      const latest = await fetchFieldResults(task.id)
      const latestPoint = latest.items
        .flatMap((item) => item.points)
        .find((point) => point.point_id === pointId)
      setTable(latest)
      if (!latestPoint?.result) {
        setError('無法讀取最新內容；你的輸入仍保留。')
        return
      }
      setConflictResult(latestPoint.result)
      setError('這個項次已被其他人修改；你的輸入仍保留。')
    } catch {
      setError('無法讀取最新內容；你的輸入仍保留。')
    }
  }

  async function saveAnswer() {
    if (!current || !draft.outcome) {
      setFieldErrors({ '/outcome': 'field.required' })
      setError('請先選擇查核結果。')
      return
    }
    setSaving(true)
    setError('')
    setFieldErrors({})
    try {
      const body = {
        outcome: draft.outcome,
        ...(draft.outcome === 'FAIL'
          ? {
              severity: draft.severity || undefined,
              comment: draft.comment,
            }
          : {}),
        ...(draft.outcome === 'NA' ? { na_reason: draft.naReason } : {}),
        measurements: current.fields.map((field) => ({
          field_id: field.id,
          value: draft.measurements[field.id] ?? '',
        })),
        ...(current.result
          ? { expected_revision: current.result.revision }
          : {}),
      }
      await saveFieldResult(task.id, current.pointId, body)
      await refresh()
      setNotice('已儲存這個項次。')
      if (selected + 1 < points.length) {
        beginAnswer(selected + 1, '/outcome')
      } else {
        setScreen('list')
      }
    } catch (cause) {
      if (
        cause instanceof FieldApiError &&
        cause.status === 409 &&
        cause.code === 'inspection_result.revision_conflict'
      ) {
        await showLatestConflict(current.pointId)
      } else {
        showFieldErrors(cause)
      }
    } finally {
      setSaving(false)
    }
  }

  async function openCompletionCheck() {
    setError('')
    try {
      const result = await fetchFieldCompletionCheck(task.id)
      setCheck(result)
      setProxy(false)
      setInspectorChoice('')
      setActualInspector('')
      setScreen('check')
    } catch {
      setError('無法取得完成前檢查，請稍後再試。')
    }
  }

  /** 勾選代登時才讀成員清單；讀不到時仍可改選外部人員。 */
  async function loadCandidates() {
    setCandidatesFailed(false)
    try {
      setCandidates(await fetchFieldInspectorCandidates(task.id))
    } catch {
      setCandidates([])
      setCandidatesFailed(true)
    }
  }

  function failField(path: string, code: string) {
    setFieldErrors({ [path]: code })
    setError('')
    // 欄位在下一次渲染才帶上錯誤標示，已存在的欄位可直接聚焦。
    const field = findErrorField(path)
    field?.focus({ preventScroll: true })
    field?.scrollIntoView?.({ block: 'nearest' })
  }

  async function requestFinish() {
    const inspector = actualInspector.trim()
    if (proxy && !inspectorChoice) {
      failField('/actual_inspector_project_member_id', 'field.required')
      return
    }
    if (proxy && inspectorChoice === EXTERNAL_CHOICE) {
      if (!inspector) {
        failField('/actual_inspector', 'field.required')
        return
      }
      if (Array.from(inspector).length > ACTUAL_INSPECTOR_MAX_CHARACTERS) {
        failField('/actual_inspector', 'field.too_long')
        return
      }
    }
    setFieldErrors({})
    setError('')
    setConfirming(true)
  }

  async function finish() {
    setSaving(true)
    setError('')
    try {
      // 專案成員只送成員鍵，姓名由後端帶入，避免前後端姓名不一致。
      await completeFieldTask(
        task.id,
        !proxy
          ? { proxy_entry: false }
          : inspectorChoice === EXTERNAL_CHOICE
            ? {
                proxy_entry: true,
                actual_inspector_identity_type: 'EXTERNAL',
                actual_inspector: actualInspector.trim(),
              }
            : {
                proxy_entry: true,
                actual_inspector_identity_type: 'PROJECT_MEMBER',
                actual_inspector_project_member_id: inspectorChoice,
              },
      )
      // CMV-R09：成功回應是完成權威；詳情讀取失敗不能重開
      // 寫入入口。
      setCompletedLocally(true)
      onCompleted()
      setConfirming(false)
      setNotice(resultCopy.completionNotice)
      setScreen('list')
    } catch (cause) {
      setConfirming(false)
      showFieldErrors(cause)
      if (
        cause instanceof FieldApiError &&
        cause.code === 'inspection_task.items_incomplete'
      ) {
        try {
          const latest = await fetchFieldCompletionCheck(task.id)
          setCheck(latest)
          setScreen('check')
        } catch {
          /* 保留原錯誤並保留欄位內容。 */
        }
      }
    } finally {
      setSaving(false)
    }
  }

  async function openResult(index: number) {
    setSelected(index)
    setEditing(false)
    setCorrectionReason('')
    setError('')
    setConflictResult(null)
    setScreen('detail')
  }

  const loadCorrections = useCallback(async () => {
    if (!canReadCorrections) return
    try {
      const latest = await fetchFieldCorrections(task.id)
      setCorrections(latest)
      setCorrectionsError(false)
    } catch {
      setCorrections([])
      setCorrectionsError(true)
    }
  }, [canReadCorrections, task.id])

  useEffect(() => {
    if (screen !== 'detail' || !canReadCorrections) return
    void Promise.resolve().then(loadCorrections)
  }, [screen, selected, canReadCorrections, loadCorrections])

  async function saveCorrection() {
    if (!canCorrectResults || !current?.result) return
    if (!correctionChanged) {
      setError('內容沒有變動，不需要儲存。')
      return
    }
    setSaving(true)
    setError('')
    setFieldErrors({})
    try {
      const corrected = await correctFieldResult(task.id, current.pointId, {
        expected_revision: current.result.revision,
        ...(current.result.outcome === 'NA'
          ? { na_reason: draft.naReason }
          : { comment: draft.comment }),
        measurements: changedFields.map((field) => ({
          field_id: field.id,
          value: draft.measurements[field.id] ?? '',
        })),
        ...(correctionReason.trim()
          ? { reason: correctionReason.trim() }
          : {}),
      })
      setTable((value) =>
        value
          ? {
              ...value,
              items: value.items.map((item) => ({
                ...item,
                points: item.points.map((point) =>
                  point.point_id === current.pointId
                    ? { ...point, result: corrected }
                    : point,
                ),
              })),
            }
          : value,
      )
      setEditing(false)
      setNotice('已儲存更正。')
      setConflictResult(null)
      if (canReadCorrections) await loadCorrections()
    } catch (cause) {
      if (
        cause instanceof FieldApiError &&
        cause.status === 409 &&
        cause.code === 'inspection_result.revision_conflict'
      ) {
        await showLatestConflict(current.pointId)
      } else {
        showFieldErrors(cause)
      }
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <p role="status">正在載入查核結果…</p>
  if (loadError)
    return (
      <div className="field-result-area">
        <Notice variant="error">{loadError}</Notice>
        <Button variant="secondary" onClick={() => void refresh()}>
          重新載入
        </Button>
      </div>
    )
  if (completed && !points.some((point) => point.result)) {
    return <p>{resultCopy.oldTask}</p>
  }
  if (!table || !points.length) return <p>目前沒有查核項次。</p>

  const fieldError = (key: string) => {
    if (key === '/actual_inspector_project_member_id') {
      if (fieldErrors[key] === 'field.required') {
        return '請選擇實際檢查人。'
      }
      if (fieldErrors[key] === 'field.invalid') {
        return '這位成員目前無法代登，請重新選擇。'
      }
    }
    if (key === '/actual_inspector') {
      if (fieldErrors[key] === 'field.required') {
        return '請填寫實際檢查人姓名。'
      }
      if (fieldErrors[key] === 'field.too_long') {
        return '實際檢查人姓名最多 100 個字元。'
      }
    }
    return fieldErrors[key] ? fieldErrorMessage(fieldErrors[key]) : ''
  }
  const fieldAttributes = (path: string) => ({
    'data-error-path': path,
    'aria-invalid': Boolean(fieldError(path)),
    'aria-describedby': fieldError(path) ? `${path}-error` : undefined,
  })
  const resultAction = (pointIndex: number) =>
    !completed && task.status === 'IN_PROGRESS' ? (
      <Button onClick={() => beginAnswer(pointIndex)}>
        {points[pointIndex]?.result ? '修改作答' : '開始作答'}
      </Button>
    ) : (
      <Button
        variant="secondary"
        className="field-result-view"
        onClick={() => void openResult(pointIndex)}
      >
        查看結果
      </Button>
    )

  return (
    <section className="field-result-area" ref={rootRef}>
      {!onUnsavedChange && <ResultLeaveGuard active={dirty} />}
      {notice && <Notice>{notice}</Notice>}
      {error &&
        (!['請檢查標示的欄位。', '請先選擇查核結果。'].includes(error) ||
          Object.keys(fieldErrors).length > 0) && (
          <div
            className="field-result-error"
            role="alert"
            tabIndex={-1}
            ref={errorRef}
          >
            {error}
          </div>
        )}
      {conflictResult &&
        current &&
        (screen === 'answer' || screen === 'detail') && (
          <Notice variant="info" autoReveal={false}>
            <strong>目前已儲存的內容</strong>
            <p>判定：{resultLabel(conflictResult.outcome)}</p>
            {conflictResult.severity && (
              <p>嚴重度：{severityLabel(conflictResult.severity)}</p>
            )}
            {conflictResult.comment && <p>註解：{conflictResult.comment}</p>}
            {conflictResult.na_reason && (
              <p>不適用原因：{conflictResult.na_reason}</p>
            )}
            {conflictResult.measurements.map((measurement) => {
              const field = current.fields.find(
                (row) => row.id === measurement.field_id,
              )
              return (
                <p key={measurement.field_id}>
                  {field?.name ?? '實測值'}：{measurement.value}
                  {measurement.unit ? ` ${measurement.unit}` : ''}
                </p>
              )
            })}
          </Notice>
        )}
      {screen === 'list' && (
        <>
          <div className="field-result-heading">
            <div>
              <h2>查核結果</h2>
              <p>
                {answered}／{points.length} 項已填
              </p>
            </div>
            {completed && table.has_defects && (
              <StatusBadge status="HAS_DEFECTS" />
            )}
          </div>
          {completed && (
            <label className="field-result-sort">
              排序
              <select
                value={sort}
                onChange={(event) => {
                  const value = event.target.value as 'order' | 'issues'
                  setSort(value)
                  try {
                    localStorage.setItem('field-result-sort', value)
                  } catch {
                    // 私密瀏覽器可能停用儲存；排序仍在目前
                    // 畫面生效。
                  }
                }}
              >
                <option value="order">依項次</option>
                <option value="issues">不符合優先</option>
              </select>
            </label>
          )}
          <ol className="field-result-list">
            {orderedPoints.map((point) => {
              const index = points.indexOf(point)
              return (
                <li key={point.pointId}>
                  <Card className="field-result-card">
                    <div>
                      <span>項次 {point.sequence}</span>
                      <h3>{point.title}</h3>
                      {point.result && (
                        <p>
                          <span
                            className={[
                              'field-result-outcome',
                              `is-${point.result.outcome.toLowerCase()}`,
                            ].join(' ')}
                          >
                            {resultLabel(point.result.outcome)}
                          </span>
                          {point.result.outcome === 'FAIL' &&
                            point.result.severity && (
                              <span className="field-result-severity">
                                {severityLabel(point.result.severity)}
                              </span>
                            )}
                        </p>
                      )}
                    </div>
                    {resultAction(index)}
                  </Card>
                </li>
              )
            })}
          </ol>
          {!completed && task.status === 'IN_PROGRESS' && (
            <Button
              variant="primary"
              onClick={() => void openCompletionCheck()}
            >
              檢查並完成任務
            </Button>
          )}
        </>
      )}

      {screen === 'answer' && current && (
        <>
          <div className="field-result-heading">
            <div>
              <p>
                項次 {current.sequence}／{points.length}
              </p>
              <h2>{current.title}</h2>
              <p>{current.itemTitle}</p>
            </div>
          </div>
          {current.instruction && <p>{current.instruction}</p>}
          {current.fields.length > 0 && (
            <fieldset className="field-result-fieldset">
              <legend>實測值</legend>
              {current.fields.map((field) => {
                const path = `/measurements/${field.id}/value`
                return (
                  <label className="field-result-input" key={field.id}>
                    <span>
                      {field.name}
                      {field.unit ? `（${field.unit}）` : ''}
                      {draft.outcome === 'NA' ? (
                        '（選填）'
                      ) : (
                        <RequiredMark announce />
                      )}
                    </span>
                    <input
                      {...fieldAttributes(path)}
                      value={draft.measurements[field.id] ?? ''}
                      onChange={(event) =>
                        updateDraft((value) => ({
                          ...value,
                          measurements: {
                            ...value.measurements,
                            [field.id]: event.target.value,
                          },
                        }))
                      }
                    />
                    {field.field_type === 'number' && field.unit && (
                      <small>請換算成此單位：{field.unit}</small>
                    )}
                    {fieldError(path) && (
                      <small id={`${path}-error`}>{fieldError(path)}</small>
                    )}
                  </label>
                )
              })}
            </fieldset>
          )}
          <fieldset className="field-result-fieldset">
            <legend>
              <span>
                查核結果 <RequiredMark announce />
              </span>
            </legend>
            <div className="field-result-options">
              {(['PASS', 'FAIL', 'NA'] as const).map((outcome) => (
                <button
                  key={outcome}
                  type="button"
                  aria-pressed={draft.outcome === outcome}
                  {...fieldAttributes('/outcome')}
                  onClick={() =>
                    updateDraft((value) => ({ ...value, outcome }))
                  }
                >
                  {resultLabel(outcome)}
                </button>
              ))}
            </div>
            {fieldError('/outcome') && (
              <small id="/outcome-error">{fieldError('/outcome')}</small>
            )}
          </fieldset>
          {draft.outcome === 'FAIL' && (
            <>
              <label className="field-result-input">
                <span>
                  嚴重度 <RequiredMark announce />
                </span>
                <select
                  {...fieldAttributes('/severity')}
                  value={draft.severity}
                  onChange={(event) =>
                    updateDraft((value) => ({
                      ...value,
                      severity: event.target.value as Draft['severity'],
                    }))
                  }
                >
                  <option value="">請選擇</option>
                  <option value="MINOR">輕微</option>
                  <option value="MODERATE">一般</option>
                  <option value="SEVERE">嚴重</option>
                </select>
                {fieldError('/severity') && (
                  <small id="/severity-error">{fieldError('/severity')}</small>
                )}
              </label>
              <label className="field-result-input">
                <span>
                  註解 <RequiredMark announce />
                </span>
                <textarea
                  {...fieldAttributes('/comment')}
                  value={draft.comment}
                  onChange={(event) =>
                    updateDraft((value) => ({
                      ...value,
                      comment: event.target.value,
                    }))
                  }
                />
                {fieldError('/comment') && (
                  <small id="/comment-error">{fieldError('/comment')}</small>
                )}
              </label>
            </>
          )}
          {draft.outcome === 'NA' && (
            <label className="field-result-input">
              <span>
                不適用原因 <RequiredMark announce />
              </span>
              <textarea
                {...fieldAttributes('/na_reason')}
                value={draft.naReason}
                onChange={(event) =>
                  updateDraft((value) => ({
                    ...value,
                    naReason: event.target.value,
                  }))
                }
              />
              {fieldError('/na_reason') && (
                <small id="/na_reason-error">{fieldError('/na_reason')}</small>
              )}
            </label>
          )}
          <div className="field-result-actions">
            <Button
              variant="secondary"
              onClick={() => {
                if (sameDraft(draft, savedDraft)) setScreen('list')
                else setError(resultCopy.unsavedError)
              }}
            >
              返回項次清單
            </Button>
            <Button
              variant="primary"
              disabled={saving}
              onClick={() => void saveAnswer()}
            >
              儲存並到下一項
            </Button>
          </div>
        </>
      )}

      {screen === 'check' && (
        <>
          <h2>完成前檢查</h2>
          {check?.ready ? (
            <Notice>
              資料齊全，按下方「確認完成」送出。
              <br />
              {check.summary.answered_count} 項已填，其中不符合{' '}
              {check.summary.fail_count} 項，不適用 {check.summary.na_count}{' '}
              項。
            </Notice>
          ) : (
            <div className="field-result-problems">
              <h3>還有 {shownProblems.length} 個問題未完成</h3>
              <ul>
                {shownProblems.map((problem, index) => {
                  const key = `${problem.item_id}-${problem.point_id}-${index}`
                  if (!problem.point_id) {
                    // 項目層級缺項沒有項次可前往，只說明原因。
                    const itemTitle =
                      table?.items.find(
                        (item) => item.item_id === problem.item_id,
                      )?.title ?? '未命名項目'
                    return (
                      <li key={key}>{itemProblemText(problem, itemTitle)}</li>
                    )
                  }
                  const pointIndex = points.findIndex(
                    (point) => point.pointId === problem.point_id,
                  )
                  const point = points[pointIndex]
                  return (
                    <li key={key}>
                      項次 {point?.sequence ?? '—'}：
                      {point?.title ?? '查核項目'}
                      {problem.kind === 'photos_insufficient'
                        ? `還差 ${Math.max(
                            0,
                            (problem.required ?? 0) - (problem.covered ?? 0),
                          )} 張照片`
                        : problem.field
                          ? `，${problem.field} 尚未完成`
                          : '尚未填寫'}
                      {pointIndex >= 0 && (
                        <Button
                          variant="secondary"
                          onClick={() =>
                            beginAnswer(
                              pointIndex,
                              problem.field || '/outcome',
                            )
                          }
                        >
                          前往填寫
                        </Button>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
          <div className="field-result-proxy">
            <label>
              <input
                type="checkbox"
                checked={proxy}
                onChange={(event) => {
                  setProxy(event.target.checked)
                  setInspectorChoice('')
                  setActualInspector('')
                  setFieldErrors({})
                  setError('')
                  if (event.target.checked) void loadCandidates()
                }}
              />{' '}
              我替別人登錄（代登）
            </label>
            <small>勾選後選擇實際檢查人，不在名單內請選「外部人員」</small>
          </div>
          {proxy && (
            <div className="field-result-input">
              <label htmlFor="actual-inspector">
                <span>
                  實際檢查人 <RequiredMark announce />
                </span>
              </label>
              <select
                id="actual-inspector"
                {...fieldAttributes('/actual_inspector_project_member_id')}
                value={inspectorChoice}
                onChange={(event) => {
                  setInspectorChoice(event.target.value)
                  setFieldErrors({})
                  setError('')
                }}
              >
                <option value="">請選擇</option>
                {candidates.map((candidate) => (
                  <option
                    key={candidate.project_member_id}
                    value={candidate.project_member_id}
                  >
                    {candidate.name}
                  </option>
                ))}
                <option value={EXTERNAL_CHOICE}>外部人員</option>
              </select>
              {candidatesFailed && (
                <small role="status">
                  無法取得成員名單，可改選「外部人員」。
                </small>
              )}
            </div>
          )}
          {fieldError('/actual_inspector_project_member_id') && (
            <small id="/actual_inspector_project_member_id-error" role="alert">
              {fieldError('/actual_inspector_project_member_id')}
            </small>
          )}
          {proxy && inspectorChoice === EXTERNAL_CHOICE && (
            <div className="field-result-input">
              <label htmlFor="actual-inspector-name">
                <span>
                  外部人員姓名 <RequiredMark announce />
                </span>
              </label>
              <input
                id="actual-inspector-name"
                {...fieldAttributes('/actual_inspector')}
                value={actualInspector}
                onChange={(event) => {
                  setActualInspector(event.target.value)
                  setFieldErrors({})
                  setError('')
                }}
                placeholder="請輸入姓名"
              />
            </div>
          )}
          {fieldError('/actual_inspector') && (
            <small id="/actual_inspector-error" role="alert">
              {fieldError('/actual_inspector')}
            </small>
          )}
          {!confirming && (
            <div className="field-result-actions">
              <Button variant="secondary" onClick={() => setScreen('list')}>
                返回項次清單
              </Button>
              {check?.ready && (
                <Button variant="primary" onClick={() => void requestFinish()}>
                  確認完成
                </Button>
              )}
            </div>
          )}
          {confirming && (
            <ConfirmBox
              title="確認完成查核？"
              confirmLabel="確認完成"
              cancelLabel="返回檢查"
              onCancel={() => setConfirming(false)}
              onConfirm={finish}
              busy={saving}
            >
              <p>{resultCopy.confirmation}</p>
              {check?.summary.fail_count ? (
                <p>
                  本任務有 {check.summary.fail_count} 項不符合，完成後會標示
                  「有缺失」。
                </p>
              ) : null}
            </ConfirmBox>
          )}
        </>
      )}

      {screen === 'detail' && current?.result && (
        <>
          <Button
            variant="secondary"
            onClick={() => {
              if (
                editing &&
                (!sameDraft(draft, savedDraft) || correctionReason !== '') &&
                !window.confirm('有尚未儲存的變更。確定要離開嗎？')
              )
                return
              setEditing(false)
              setScreen('list')
            }}
          >
            返回查核結果
          </Button>
          <Card className="field-result-detail">
            <h2>
              項次 {current.sequence}：{current.title}
            </h2>
            <p>
              判定：{resultLabel(current.result.outcome)}
              {current.result.outcome === 'FAIL' && current.result.severity
                ? `｜嚴重度：${severityLabel(current.result.severity)}`
                : ''}
            </p>
            {current.result.comment && <p>註解：{current.result.comment}</p>}
            {current.result.na_reason && (
              <p>不適用原因：{current.result.na_reason}</p>
            )}
            {current.result.measurements.map((measurement) => {
              const field = current.fields.find(
                (row) => row.id === measurement.field_id,
              )
              return (
                <p key={measurement.field_id}>
                  {field?.name ?? '實測值'}：{measurement.value}
                  {measurement.unit ? ` ${measurement.unit}` : ''}
                </p>
              )
            })}
            {canCorrectResults && <p>更正會留下紀錄，且不會重新查核。</p>}
            {canCorrectResults &&
              (editing ? (
                <>
                  {current.fields.map((field) => {
                    // 更正驗證先合併 PATCH 子集合，再接上未更動值。
                    const path = `/measurements/${field.id}/value`
                    return (
                      <label className="field-result-input" key={field.id}>
                        <span>
                          {field.name}
                          {field.unit ? `（${field.unit}）` : ''}
                          {current.result?.outcome === 'NA' ? (
                            '（選填）'
                          ) : (
                            <RequiredMark announce />
                          )}
                        </span>
                        <input
                          {...fieldAttributes(path)}
                          value={draft.measurements[field.id] ?? ''}
                          onChange={(event) =>
                            updateDraft((value) => ({
                              ...value,
                              measurements: {
                                ...value.measurements,
                                [field.id]: event.target.value,
                              },
                            }))
                          }
                        />
                        {field.field_type === 'number' && field.unit && (
                          <small>請換算成此單位：{field.unit}</small>
                        )}
                        {fieldError(path) && (
                          <small id={`${path}-error`}>
                            {fieldError(path)}
                          </small>
                        )}
                      </label>
                    )
                  })}
                  <label className="field-result-input">
                    <span>
                      {current.result.outcome === 'NA' ? '不適用原因' : '註解'}
                      {current.result.outcome === 'PASS' ? (
                        '（選填）'
                      ) : (
                        <RequiredMark announce />
                      )}
                    </span>
                    <textarea
                      {...fieldAttributes(correctionTextPath)}
                      value={
                        current.result.outcome === 'NA'
                          ? draft.naReason
                          : draft.comment
                      }
                      onChange={(event) =>
                        updateDraft((value) =>
                          current.result?.outcome === 'NA'
                            ? { ...value, naReason: event.target.value }
                            : { ...value, comment: event.target.value },
                        )
                      }
                    />
                    {fieldError(correctionTextPath) && (
                      <small id={`${correctionTextPath}-error`}>
                        {fieldError(correctionTextPath)}
                      </small>
                    )}
                  </label>
                  <label className="field-result-input">
                    <span>
                      更正原因
                      {numericCorrection ? (
                        <RequiredMark announce />
                      ) : (
                        '（選填）'
                      )}
                    </span>
                    <textarea
                      {...fieldAttributes('/reason')}
                      value={correctionReason}
                      onChange={(event) => {
                        const reason = event.target.value
                        setCorrectionReason(reason)
                        if (validFieldText(reason, 200, numericCorrection)) {
                          skipErrorFocus.current = true
                          setFieldErrors((errors) =>
                            revalidateFieldErrors(
                              errors,
                              (key) => key === '/reason',
                            ),
                          )
                        }
                      }}
                    />
                    {fieldError('/reason') && (
                      <small id="/reason-error">{fieldError('/reason')}</small>
                    )}
                  </label>
                  <div className="field-result-actions">
                    <Button
                      variant="secondary"
                      onClick={() => setEditing(false)}
                    >
                      取消更正
                    </Button>
                    <div>
                      <Button
                        variant="primary"
                        disabled={saving || !correctionChanged}
                        aria-describedby={
                          !correctionChanged
                            ? 'field-correction-unchanged'
                            : undefined
                        }
                        onClick={() => void saveCorrection()}
                      >
                        儲存更正
                      </Button>
                      {!correctionChanged && (
                        <p id="field-correction-unchanged">
                          內容沒有變動，不需要儲存。
                        </p>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <Button
                  variant="primary"
                  onClick={() => {
                    const next = draftFrom(current.result)
                    setDraft(next)
                    setSavedDraft(next)
                    setFieldErrors({})
                    setCorrectionReason('')
                    setEditing(true)
                  }}
                >
                  更正這一項
                </Button>
              ))}
          </Card>
          {canReadCorrections && (
            <section className="field-result-history">
              <h3>更正紀錄</h3>
              {correctionsError ? (
                <>
                  <Notice variant="error">目前無法讀取更正紀錄。</Notice>
                  <Button
                    variant="secondary"
                    onClick={() => void loadCorrections()}
                  >
                    重新載入更正紀錄
                  </Button>
                </>
              ) : corrections.filter(
                  (row) => row.target_id === current.pointId,
                ).length ? (
                corrections
                  .filter((row) => row.target_id === current.pointId)
                  .map((row) => (
                    <Card key={row.id}>
                      {Object.keys(row.after).map((key) => {
                        const field = current.fields.find(
                          (entry) => `measurement:${entry.id}` === key,
                        )
                        const label =
                          field?.name ??
                          { comment: '註解', na_reason: '不適用原因' }[key] ??
                          '實測值'
                        const display = (value: unknown) =>
                          value == null || value === ''
                            ? '未填'
                            : String(value)
                        return (
                          <p key={key}>
                            {label}：{display(row.before[key])} →{' '}
                            {display(row.after[key])}
                          </p>
                        )
                      })}
                      {row.reason && <p>原因：{row.reason}</p>}
                      <p>
                        更正者：
                        {row.corrected_by.name_zh ?? '未提供姓名'}
                      </p>
                      <p>
                        是否為原檢查人：
                        {row.is_original_inspector ? '是' : '否'}
                      </p>
                      <p>時間：{formatRecordedTime(row.corrected_at)}</p>
                    </Card>
                  ))
              ) : (
                <p>目前沒有更正紀錄。</p>
              )}
            </section>
          )}
        </>
      )}
    </section>
  )
}
