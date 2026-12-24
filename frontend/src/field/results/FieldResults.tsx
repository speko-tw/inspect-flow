import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'

import { Button } from '../../components/Button'
import { BottomBar } from '../../components/BottomBar'
import { Card } from '../../components/Card'
import { SegmentedFilter } from '../../components/SegmentedFilter'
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
import { HttpError } from '../../http'
import { projectLockLabel } from '../../projects/lifecycle'
import { PhotoReportReferences } from '../evidence/PhotoReportReferences'
import { Notice } from '../../ui/Notice'
import { Badge, StatusBadge } from '../../ui/Badge'
import type { BadgeVariant } from '../../ui/statusBadge'
import { RequiredMark } from '../../ui/Form'
import { formatInspectionStandard } from '../../ui/inspectionStandard'
import { revealElement } from '../../ui/reveal'
import { formatRecordedTime } from '../evidence/labelText'
import { photoCountText } from '../fieldTime'
import type {
  Coverage,
  CaptureSource,
  FieldPhoto,
  PhotoManagementScope,
} from '../evidence/types'
import type { CaptureTarget } from '../evidence/CoverageList'
import { PhotoThumb } from '../evidence/PhotoThumb'
import { photoImageUrl } from '../evidence/evidenceApi'
import { newIdempotencyKey } from '../evidence/imageEdit'
import {
  PhotoCorrectionApiError,
  PhotoCorrectionResponseError,
  correctPhotoCaption,
  replaceFieldPhoto,
  type PreparedFieldPhotoReplacement,
} from './photoCorrectionsApi'
import {
  PhotoReplacementEditor,
  type FieldPhotoReplacementDraft,
} from './PhotoReplacementEditor'

type Point = {
  itemId: string
  itemTitle: string
  sequence: number
  title: string
  instruction: string | null
  pointId: string
  standard: FieldTaskPoint | null
  fields: FieldTaskPoint['measurement_fields']
  result: FieldInspectionResult | null
}

type CheckProblem = FieldCompletionCheck['problems'][number]

function pointActionLabel(action: string, point: Point | undefined): string {
  return `${action}，項次 ${point?.sequence}：${point?.title}`
}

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

/** CMV-R18：完成前檢查不把後端 JSON Pointer 當畫面文案。 */
function completionProblemFieldName(
  problem: CheckProblem,
  fields: Point['fields'],
): string {
  const path = problem.field ?? ''
  if (/^\/measurements(?:\/|$)/.test(path)) {
    return (
      fields.find((field) => field.id === problem.measurement_field_id)
        ?.name ?? '實測值'
    )
  }
  if (path === '/comment') return '註解'
  if (path === '/severity') return '嚴重度'
  if (path === '/na_reason') return '不適用原因'
  if (path === '/outcome') return '查核結果'
  return '資料'
}

/** 預檢靠穩定 id 對應輸入框；舊回應或已消失的欄位才退回群組。 */
function completionProblemFocusPath(
  problem: CheckProblem,
  fields: Point['fields'],
): string {
  if (!problem.field?.startsWith('/measurements'))
    return problem.field || '/outcome'
  const index = fields.findIndex(
    (field) => field.id === problem.measurement_field_id,
  )
  return index >= 0 ? `/measurements/${index}/value` : '/measurements'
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

/** 頁面開著時專案被結案或封存：內容沒存，說明原因與下一步（DOM-R94）。 */
function lockedMessage(cause: unknown): string | null {
  const label = projectLockLabel(cause instanceof HttpError && cause.code)
  return label
    ? `${label}，這次沒有儲存，你填寫的內容仍保留在畫面上。請聯絡專案經理恢復專案後再送出。`
    : null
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
    '或重新載入後捨棄。',
  ),
  // T25-1：一句講完，細節留給更正頁。
  confirmation: '完成後不能重開，之後只能逐項更正，並會留下紀錄。',
} as const

function resultLabel(outcome: FieldInspectionResult['outcome']) {
  return { PASS: '符合', FAIL: '不符合', NA: '不適用' }[outcome]
}

/** UDS-R31：判定徽章必有 ✓／✗／– 前綴，不單靠顏色。 */
function resultBadgeText(outcome: FieldInspectionResult['outcome']) {
  return `${{ PASS: '✓', FAIL: '✗', NA: '–' }[outcome]} ${resultLabel(outcome)}`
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
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>('[data-error-path]'),
  ).filter((field) => wanted.has(field.dataset.errorPath ?? ''))
  // 群組與子欄位同時出錯時，聚焦具體欄位；群組只當無法定位的退路。
  return (
    candidates.find(
      (field) =>
        !candidates.some((other) => other !== field && field.contains(other)),
    ) ?? null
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
  coverage,
  photos = [],
  taskId,
  photoFlowActive = false,
  onCapture,
  onScreenChange,
  onPhotoScopeChange,
  onPhotoHostChange,
  onPhotoCorrected,
  photoNotice,
}: {
  task: FieldTaskDetail
  onCompleted: () => void
  /** 任務頁統一結果與照片草稿，避免重複註冊 blocker。 */
  onUnsavedChange?: (dirty: boolean) => void
  coverage?: Coverage | null
  photos?: FieldPhoto[]
  taskId?: string
  photoFlowActive?: boolean
  onCapture?: (target: CaptureTarget, source: CaptureSource) => void
  onScreenChange?: (screen: 'list' | 'work') => void
  onPhotoScopeChange?: (scope: PhotoManagementScope | null) => void
  onPhotoHostChange?: (host: HTMLElement | null) => void
  onPhotoCorrected?: (photo: FieldPhoto) => void
  photoNotice?: {
    target: CaptureTarget
    originTarget?: CaptureTarget
    text: string
  } | null
}) {
  const [table, setTable] = useState<FieldResultTable | null>(null)
  const [completedLocally, setCompletedLocally] = useState(
    task.status === 'COMPLETED',
  )
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [completionSource, setCompletionSource] = useState<HTMLElement | null>(
    null,
  )
  const [screen, setScreen] = useState<
    'list' | 'answer' | 'check' | 'detail' | 'overview'
  >('list')
  const [overviewItemId, setOverviewItemId] = useState<string | null>(null)
  const [selected, setSelected] = useState(0)
  const [answerFromCheck, setAnswerFromCheck] = useState(false)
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
  const [canGenerateReport, setCanGenerateReport] = useState(false)
  const projectReadonly = Boolean(
    task.project_lifecycle_state && task.project_lifecycle_state !== 'ACTIVE',
  )
  const [correctionPermission, setCanCorrectResults] = useState(false)
  const canCorrectResults = correctionPermission && !projectReadonly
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
  // T23-1：選拍的照片總覽預設收合，不佔手機第一屏。
  const [overviewOpen, setOverviewOpen] = useState(false)
  // 尚未儲存的更正要離開時，先以頁內確認取代瀏覽器對話框（UDS-R26）。
  const [discardAction, setDiscardAction] = useState<'cancel' | 'back' | null>(
    null,
  )
  const [notice, setNotice] = useState('')
  const [error, setErrorValue] = useState('')
  const [errorRequest, setErrorRequest] = useState(0)
  // #1006：同文錯誤也代表新的操作結果，必須再次揭露與聚焦。
  const setError = useCallback((message: string) => {
    setErrorValue(message)
    if (message) setErrorRequest((value) => value + 1)
  }, [])
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [conflictResult, setConflictResult] =
    useState<FieldInspectionResult | null>(null)
  const [saving, setSaving] = useState(false)
  const [editing, setEditing] = useState(false)
  const [corrections, setCorrections] = useState<FieldCorrection[]>([])
  const [correctionsError, setCorrectionsError] = useState(false)
  const [correctionReason, setCorrectionReason] = useState('')
  const [captionDrafts, setCaptionDrafts] = useState<Record<string, string>>(
    {},
  )
  const [captionBaselines, setCaptionBaselines] = useState<
    Record<string, string | null>
  >({})
  const confirmedPhotoCorrections = useRef<Record<string, FieldPhoto>>({})
  const [photoCorrectionDirty, setPhotoCorrectionDirty] = useState(false)
  const [replacementPhoto, setReplacementPhoto] = useState<FieldPhoto | null>(
    null,
  )
  const [replacementDraft, setReplacementDraft] =
    useState<FieldPhotoReplacementDraft | null>(null)
  const replacementPhotoId = replacementPhoto?.id ?? null
  const replacementReady = replacementDraft !== null
  const [pendingReplacement, setPendingReplacement] =
    useState<PreparedFieldPhotoReplacement | null>(null)
  const rootRef = useRef<HTMLElement>(null)
  const errorRef = useRef<HTMLDivElement>(null)
  const skipErrorFocus = useRef(false)
  const screenHeadingRef = useRef<HTMLHeadingElement>(null)
  const photoContainerRef = useRef<HTMLElement | null>(null)
  const replacementEditorRef = useRef<HTMLDivElement | null>(null)
  const photoHostRef = useCallback(
    (host: HTMLElement | null) => {
      photoContainerRef.current = host
      onPhotoHostChange?.(host)
    },
    [onPhotoHostChange],
  )
  const viewKey = `${screen}:${selected}:${screen === 'detail' && editing}`
  const previousViewKey = useRef(viewKey)
  const savedCorrectionReveal = useRef(false)

  useEffect(() => {
    onScreenChange?.(screen === 'list' ? 'list' : 'work')
  }, [onScreenChange, screen])

  const dirty =
    (screen === 'answer' && !sameDraft(draft, savedDraft)) ||
    (editing &&
      (!sameDraft(draft, savedDraft) ||
        correctionReason !== '' ||
        photoCorrectionDirty ||
        Boolean(replacementPhoto)))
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
          setCanGenerateReport(codes.includes('report.generate'))
          setCanReadCorrections(codes.includes('inspection_result.read'))
          setCanCorrectResults(codes.includes('inspection_task.correct'))
        }
      })
      .catch(() => {
        if (active) {
          setCanReadCorrections(false)
          setCanGenerateReport(false)
          setCanCorrectResults(false)
        }
      })
    return () => {
      active = false
    }
  }, [completedLocally, task.project_id, task.status])

  async function refresh() {
    setLoading(true)
    try {
      const result = await fetchFieldResults(task.id)
      setTable(result)
      setLoadError('')
    } catch {
      setLoadError(
        table
          ? '無法更新結果清單，請重新載入；已儲存的答案不受影響。'
          : resultCopy.loadError,
      )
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
    return table.items.flatMap((item, itemIndex) => {
      const snapshot = task.items[itemIndex]
      return item.points.map((point, index) => {
        const source =
          snapshot?.inspection_points.find(
            (row) => row.sequence === point.sequence,
          ) ?? snapshot?.inspection_points[index]
        return {
          itemId: item.item_id,
          itemTitle: item.title,
          sequence: point.sequence,
          title: point.title,
          instruction: source?.instruction ?? null,
          pointId: point.point_id,
          standard: source ?? null,
          fields: point.measurement_fields,
          result: point.result,
        }
      })
    })
  }, [table, task.items])

  const current = points[selected]
  const correctionPhotos = current
    ? Array.from(
        new Map(
          photos
            .filter(
              (photo) =>
                !photo.is_overview &&
                photo.item_id === current.itemId &&
                photo.point_ids.includes(current.pointId),
            )
            .map((photo) => [photo.id, photo]),
        ).values(),
      )
    : []
  const changedCaptionPhotos = correctionPhotos.filter((photo) => {
    const caption = captionDrafts[photo.id] ?? photo.caption ?? ''
    const baseline = Object.prototype.hasOwnProperty.call(
      captionBaselines,
      photo.id,
    )
      ? captionBaselines[photo.id]
      : photo.caption
    return (caption.trim() || null) !== baseline
  })
  useEffect(() => {
    if (
      (screen === 'answer' || screen === 'detail') &&
      current &&
      !(screen === 'detail' && editing)
    ) {
      onPhotoScopeChange?.({
        itemId: current.itemId,
        pointId: current.pointId,
      })
    } else if (screen === 'overview' && overviewItemId) {
      onPhotoScopeChange?.({ itemId: overviewItemId, pointId: null })
    } else {
      onPhotoScopeChange?.(null)
    }
    return () => onPhotoScopeChange?.(null)
  }, [current, editing, onPhotoScopeChange, overviewItemId, screen])

  const currentCoverage = coverage?.items
    .find((item) => item.item_id === current?.itemId)
    ?.points.find((point) => point.id === current?.pointId)
  const currentPhotoCount = currentCoverage?.photo_count ?? 0
  const currentPhotoMinimum = currentCoverage?.min_count ?? 0
  const photoOrigin = photoNotice?.originTarget ?? photoNotice?.target
  const photoOriginPoint = photoOrigin?.pointIds.length
    ? points.find(
        (point) =>
          point.itemId === photoOrigin.itemId &&
          photoOrigin.pointIds.includes(point.pointId),
      )
    : undefined
  // #1267：訊息寫照片實際歸屬的項次，不是使用者當時所在的項次；
  // 「本項照片還差幾張」仍對應目前頁面（來源項次），歸屬不含來源時
  // 只有單一項次才改用該項次的張數。
  const photoTargetPoints = (photoNotice?.target.pointIds ?? []).flatMap(
    (pointId) =>
      points.filter(
        (point) =>
          point.itemId === photoNotice?.target.itemId &&
          point.pointId === pointId,
      ),
  )
  const photoStatusPoint =
    photoOriginPoint &&
    photoTargetPoints.some(
      (point) => point.pointId === photoOriginPoint.pointId,
    )
      ? photoOriginPoint
      : photoTargetPoints.length === 1
        ? photoTargetPoints[0]
        : undefined
  // 張數狀態：選填、還差幾張、已齊；「本項」只在照片歸屬就是目前項次時
  // 才能這樣稱呼，歸到別的項次時要寫出項次號，不能讓兩個張數互相矛盾。
  const photoStateFor = (point: typeof photoOriginPoint) => {
    if (!point) return null
    const coveragePoint = coverage?.items
      .find((item) => item.item_id === point.itemId)
      ?.points.find((entry) => entry.id === point.pointId)
    const notApplicable =
      screen === 'answer' &&
      current?.pointId === point.pointId &&
      draft.outcome === 'NA'
        ? true
        : point.result?.outcome === 'NA'
    if (notApplicable) return { kind: 'optional' as const, missing: 0 }
    return coveragePoint?.missing_count
      ? { kind: 'missing' as const, missing: coveragePoint.missing_count }
      : { kind: 'complete' as const, missing: 0 }
  }
  type PhotoState = NonNullable<ReturnType<typeof photoStateFor>>
  const thisPointPhrase = (state: PhotoState | null) =>
    !state
      ? ''
      : state.kind === 'optional'
        ? '本項照片選填'
        : state.kind === 'missing'
          ? `本項照片還差 ${state.missing} 張`
          : '本項照片已齊'
  const otherPointPhrase = (state: PhotoState | null) =>
    !state
      ? ''
      : state.kind === 'optional'
        ? '照片選填'
        : state.kind === 'missing'
          ? `還差 ${state.missing} 張`
          : '照片已齊'
  const photoOriginState = photoStateFor(photoOriginPoint)
  const photoTargetState = photoStateFor(photoStatusPoint)
  const photoOriginStatus = thisPointPhrase(photoOriginState)
  const photoTargetStatus = thisPointPhrase(photoTargetState)
  // 歸屬不含目前項次：兩邊各寫各的，例如「項次 1（照片已齊）；
  // 目前的項次 2 還差 1 張」。
  const filedElsewhere =
    photoOriginPoint !== undefined &&
    photoTargetPoints.length > 0 &&
    !photoTargetPoints.some(
      (point) => point.pointId === photoOriginPoint.pointId,
    )
  const filedElsewhereText = filedElsewhere
    ? `照片已上傳：項次 ${photoTargetPoints
        .map((point) => point.sequence)
        .join('、')}${
        photoTargetState ? `（${otherPointPhrase(photoTargetState)}）` : ''
      }；目前的項次 ${photoOriginPoint.sequence} ${otherPointPhrase(
        photoOriginState,
      )}`
    : ''
  const photoNoticeText = !photoNotice
    ? ''
    : photoNotice.target.overview && photoOriginPoint
      ? `總覽照片已上傳；${photoOriginStatus}`
      : filedElsewhere
        ? filedElsewhereText
        : photoTargetPoints.length > 0
          ? `照片已上傳：項次 ${photoTargetPoints
              .map((point) => point.sequence)
              .join('、')}${photoTargetStatus ? `，${photoTargetStatus}` : ''}`
          : photoNotice.target.overview
            ? '總覽照片已上傳。'
            : photoNotice.text
  const shownProblems = visibleCompletionProblems(check?.problems ?? [])
  const changedFields =
    current?.fields.filter(
      (field) =>
        (draft.measurements[field.id] ?? '') !==
        (savedDraft.measurements[field.id] ?? ''),
    ) ?? []
  const originalCorrectionText =
    current?.result?.outcome === 'NA'
      ? (current.result.na_reason ?? '')
      : (current?.result?.comment ?? '')
  const draftCorrectionText =
    current?.result?.outcome === 'NA' ? draft.naReason : draft.comment
  const resultCorrectionChanged =
    changedFields.length > 0 || draftCorrectionText !== originalCorrectionText
  const correctionContentChanged =
    resultCorrectionChanged ||
    changedCaptionPhotos.length > 0 ||
    Boolean(replacementPhoto)
  const correctionReasonRequired = true
  const correctionChanged = correctionContentChanged
  const correctionTextPath =
    current?.result?.outcome === 'NA' ? '/na_reason' : '/comment'
  const completed = completedLocally || task.status === 'COMPLETED'
  const answered = points.filter((point) => point.result).length
  const missingAnswers = points.filter((point) => !point.result).length
  const missingPhotos = coverage?.items.reduce(
    (total, item) =>
      total +
      item.points.reduce((count, point) => {
        const result = points.find((row) => row.pointId === point.id)?.result
        return count + (result?.outcome === 'NA' ? 0 : point.missing_count)
      }, 0),
    0,
  )
  const orderedPoints =
    sort === 'issues'
      ? [...points].sort((left, right) => {
          const leftFail = left.result?.outcome === 'FAIL' ? 0 : 1
          const rightFail = right.result?.outcome === 'FAIL' ? 0 : 1
          return leftFail - rightFail || left.sequence - right.sequence
        })
      : points

  useEffect(() => {
    if (previousViewKey.current === viewKey) return
    previousViewKey.current = viewKey
    // 成功提示已由 Notice 就地揭露，不再讓標題捲動把它移出視窗。
    if (savedCorrectionReveal.current) {
      savedCorrectionReveal.current = false
      return
    }
    const heading = screenHeadingRef.current
    revealElement(heading, 'start')
    heading?.focus({ preventScroll: true })
  }, [viewKey])

  useEffect(() => {
    const origin = photoNotice?.originTarget ?? photoNotice?.target
    if (!origin || (screen !== 'answer' && screen !== 'overview')) return
    const matchesAnswer =
      screen === 'answer' &&
      current?.itemId === origin.itemId &&
      origin.pointIds.includes(current.pointId)
    const matchesOverview =
      screen === 'overview' &&
      origin.overview &&
      overviewItemId === origin.itemId
    if (matchesAnswer || matchesOverview) {
      photoContainerRef.current?.scrollIntoView?.({ block: 'center' })
    }
  }, [current, overviewItemId, photoNotice, screen])

  useEffect(() => {
    if (screen !== 'check' || !coverage) return
    let active = true
    fetchFieldCompletionCheck(task.id)
      .then((latest) => {
        if (active) setCheck(latest)
      })
      .catch(() => {
        // 維持既有預檢內容；再次進入預檢會重新查詢。
      })
    return () => {
      active = false
    }
  }, [coverage, screen, task.id])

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
      revealElement(field)
      field.focus({ preventScroll: true })
    } else if (error) {
      revealElement(errorRef.current)
      errorRef.current?.focus({ preventScroll: true })
    }
  }, [error, errorRequest, fieldErrors])

  useEffect(() => {
    if (!replacementPhotoId) return
    const section = replacementEditorRef.current
    if (!section) return
    revealElement(section)
    section.focus({ preventScroll: true })
  }, [replacementPhotoId, replacementReady])

  function beginAnswer(index: number, focusPath?: string, fromCheck = false) {
    setAnswerFromCheck(fromCheck)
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

  function updateDraft(update: (value: Draft) => Draft) {
    const next = update(draft)
    skipErrorFocus.current = true
    setDraft(next)
    const nextErrors = revalidateFieldErrors(fieldErrors, (path, code) => {
      if (
        !['field.required', 'field.invalid', 'field.too_long'].includes(code)
      ) {
        return false
      }
      if (path === '/outcome') return Boolean(next.outcome)
      if (path === '/severity') {
        return next.outcome !== 'FAIL' || Boolean(next.severity)
      }
      if (path === '/comment') {
        return (
          next.outcome !== 'FAIL' || validFieldText(next.comment, 1000, true)
        )
      }
      if (path === '/na_reason') {
        return (
          next.outcome !== 'NA' || validFieldText(next.naReason, 500, true)
        )
      }
      if (path === '/reason') {
        return validFieldText(correctionReason, 200, correctionReasonRequired)
      }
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
          (field.field_type !== 'number' ||
            !value.trim() ||
            /^-?[0-9]+(?:\.[0-9]+)?$/.test(value.trim()))
        )
      }
      if (path === '/measurements') {
        return Boolean(current?.fields.every(validMeasurement))
      }
      const measurement = /^\/measurements\/(\d+)\/value$/.exec(path)
      if (!measurement) return false
      const field = current?.fields[Number(measurement[1])]
      if (!field) return false
      return validMeasurement(field)
    })
    setFieldErrors(nextErrors)
    if (
      Object.keys(nextErrors).length === 0 &&
      (error === '請檢查標示的欄位。' ||
        error === '請先選擇查核結果。' ||
        error.startsWith('部分更正已儲存（'))
    ) {
      setError('')
    }
  }

  function updateCaptionDraft(photoId: string, value: string) {
    skipErrorFocus.current = true
    const nextDrafts = { ...captionDrafts, [photoId]: value }
    setCaptionDrafts(nextDrafts)
    setPhotoCorrectionDirty(
      correctionPhotos.some((photo) => {
        const caption = nextDrafts[photo.id] ?? photo.caption ?? ''
        return (caption.trim() || null) !== photo.caption
      }),
    )
    const path = `/photos/${photoId}/caption`
    const nextErrors = revalidateFieldErrors(
      fieldErrors,
      (errorPath, code) =>
        errorPath === path && code === 'field.too_long' && value.length <= 500,
    )
    setFieldErrors(nextErrors)
    if (
      Object.keys(nextErrors).length === 0 &&
      (error === '請檢查標示的欄位。' || error.startsWith('部分更正已儲存（'))
    ) {
      setError('')
    }
  }

  function showFieldErrors(
    cause: unknown,
    failureContext: 'result' | { captionPhotoId: string } | null = null,
  ) {
    const locked = lockedMessage(cause)
    if (locked) {
      setError(locked)
      return
    }
    if (
      cause instanceof FieldApiError &&
      cause.code === 'inspection_result.correction_unchanged'
    ) {
      setError('內容沒有變動，不需要儲存。')
      return
    }
    if (cause instanceof HttpError && cause.fields?.length) {
      const mapped: Record<string, string> = {}
      for (const item of cause.fields) {
        // 身分種類錯誤與選人是同一個欄位，畫面只有一個選單。
        let path =
          item.path === '/actual_inspector_identity_type'
            ? '/actual_inspector_project_member_id'
            : item.path
        if (failureContext === 'result') {
          const measurement = path.match(/^\/measurements\/(\d+)\/value$/)
          if (measurement) {
            const submittedField = changedFields[Number(measurement[1])]
            const uiIndex = submittedField
              ? current?.fields.findIndex(
                  (field) => field.id === submittedField.id,
                )
              : -1
            if (uiIndex != null && uiIndex >= 0) {
              path = `/measurements/${uiIndex}/value`
            }
          }
        } else if (failureContext && path.startsWith('/caption')) {
          path = `/photos/${failureContext.captionPhotoId}/caption`
        }
        mapped[path] = item.code
      }
      setFieldErrors(mapped)
      const target = findFirstErrorField(Object.keys(mapped))
      revealElement(target)
      target?.focus({ preventScroll: true })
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
    if (!current) return
    if (!draft.outcome) {
      // CMV-R02：缺少判定時不能送 API，也要同時標出所有必填實測值。
      const missing: Record<string, string> = {
        '/outcome': 'field.required',
      }
      current.fields.forEach((field, index) => {
        if (!(draft.measurements[field.id] ?? '').trim()) {
          missing[`/measurements/${index}/value`] = 'field.required'
        }
      })
      setFieldErrors(missing)
      setError('請檢查標示的欄位。')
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
      if (answerFromCheck || selected + 1 === points.length) {
        await openCompletionCheck()
      } else {
        beginAnswer(selected + 1, '/outcome')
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
      // 答案可能已儲存，讀取失敗不能迫使用者再送一次答案。
      setCheck(null)
      setScreen('check')
      setError('無法取得完成前檢查，請重新載入。')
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
    setCompletionSource(document.activeElement as HTMLElement | null)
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
      savedCorrectionReveal.current = true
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
    if (!correctionContentChanged) {
      setError('內容沒有變動，不需要儲存。')
      return
    }
    const validationErrors: Record<string, string> = {}
    if (correctionReasonRequired && !correctionReason.trim()) {
      validationErrors['/reason'] = 'field.required'
    }
    const invalidNumber = changedFields.find(
      (field) =>
        field.field_type === 'number' &&
        !/^-?\d+(\.\d+)?$/.test((draft.measurements[field.id] ?? '').trim()),
    )
    if (invalidNumber) {
      const fieldIndex = current.fields.indexOf(invalidNumber)
      validationErrors[`/measurements/${fieldIndex}/value`] = 'field.invalid'
    }
    if (replacementPhoto && !replacementDraft) {
      setError('請先完成替換現場版的編修。')
      return
    }
    if (Object.keys(validationErrors).length) {
      setFieldErrors(validationErrors)
      setError('請檢查標示的欄位。')
      return
    }
    setSaving(true)
    setError('')
    setFieldErrors({})
    let savedMutations = 0
    const savedCaptionIds = new Set<string>()
    let failureContext:
      'result' | 'replacement' | { captionPhotoId: string } | null = null
    try {
      if (resultCorrectionChanged) {
        failureContext = 'result'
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
        const canonicalDraft = draftFrom(corrected)
        setDraft(canonicalDraft)
        setSavedDraft(canonicalDraft)
        savedMutations += 1
        failureContext = null
      }

      for (const photo of changedCaptionPhotos) {
        const caption = captionDrafts[photo.id]?.trim() || null
        failureContext = { captionPhotoId: photo.id }
        const corrected = await correctPhotoCaption(task.id, photo.id, {
          expected_caption: Object.prototype.hasOwnProperty.call(
            captionBaselines,
            photo.id,
          )
            ? captionBaselines[photo.id]
            : photo.caption,
          caption,
          ...(correctionReason.trim()
            ? { reason: correctionReason.trim() }
            : {}),
        })
        savedCaptionIds.add(photo.id)
        const correctedPhoto = { ...photo, caption: corrected.caption }
        confirmedPhotoCorrections.current[photo.id] = correctedPhoto
        setCaptionBaselines((baseline) => ({
          ...baseline,
          [photo.id]: corrected.caption,
        }))
        setCaptionDrafts((currentDrafts) => ({
          ...currentDrafts,
          [photo.id]: corrected.caption ?? '',
        }))
        savedMutations += 1
        failureContext = null
      }
      if (changedCaptionPhotos.length > 0) setPhotoCorrectionDirty(false)

      if (replacementPhoto && replacementDraft) {
        failureContext = 'replacement'
        const prepared =
          pendingReplacement?.reason === correctionReason.trim()
            ? pendingReplacement
            : {
                ...replacementDraft,
                key: newIdempotencyKey(),
                reason: correctionReason.trim(),
              }
        setPendingReplacement(prepared)
        const receipt = await replaceFieldPhoto(
          task.id,
          replacementPhoto.id,
          prepared,
        )
        const field = receipt.variants.field
        confirmedPhotoCorrections.current[replacementPhoto.id] = {
          ...replacementPhoto,
          caption: receipt.caption,
          image_version: receipt.image_version,
          captured_at: receipt.captured_at,
          uploaded_at: receipt.uploaded_at,
          capture_source: receipt.capture_source,
          width: field.width,
          height: field.height,
          byte_size: field.byte_size,
          layer: receipt.layer,
          layer_render: receipt.layer_render,
          labels: receipt.labels,
          label_timezone: receipt.label_timezone,
        }
        setReplacementPhoto(null)
        setReplacementDraft(null)
        setPendingReplacement(null)
        savedMutations += 1
        failureContext = null
      }

      savedCorrectionReveal.current = true
      flushConfirmedPhotoCorrections()
      setEditing(false)
      setPhotoCorrectionDirty(false)
      setCaptionDrafts({})
      setCaptionBaselines({})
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
      } else if (cause instanceof PhotoCorrectionResponseError) {
        setError(
          `${
            savedMutations > 0
              ? `部分更正已儲存（${savedMutations} 項）；`
              : ''
          }伺服器回應格式異常，照片更正狀態無法確認；請重新整理後確認。`,
        )
      } else {
        const remainingCaptions = changedCaptionPhotos.filter(
          (photo) => !savedCaptionIds.has(photo.id),
        )
        setPhotoCorrectionDirty(remainingCaptions.length > 0)
        const locked = lockedMessage(cause)
        if (locked) {
          setError(locked)
        } else if (savedMutations > 0) {
          if (
            failureContext === 'result' ||
            (typeof failureContext === 'object' && failureContext)
          ) {
            showFieldErrors(cause, failureContext)
          }
          const detail =
            cause instanceof PhotoCorrectionApiError && cause.status === 409
              ? '照片已被其他人更正，未覆蓋對方內容。'
              : '其他未儲存內容仍保留在畫面上。'
          setError(
            `部分更正已儲存（${savedMutations} 項）；${detail}請確認後重試。`,
          )
        } else if (
          cause instanceof PhotoCorrectionApiError &&
          cause.status === 409
        ) {
          setError('照片已被其他人更正，草稿仍保留；請重新載入後確認。')
        } else if (
          cause instanceof PhotoCorrectionApiError &&
          cause.status === 403
        ) {
          setError('目前沒有照片更正權限，草稿仍保留。')
        } else if (failureContext === 'replacement') {
          setError('替換現場版未儲存，草稿仍保留；請確認後重試。')
        } else {
          showFieldErrors(cause, failureContext)
        }
      }
    } finally {
      setSaving(false)
    }
  }

  function flushConfirmedPhotoCorrections(): number {
    const confirmed = Object.values(confirmedPhotoCorrections.current)
    confirmed.forEach((correctedPhoto) => onPhotoCorrected?.(correctedPhoto))
    confirmedPhotoCorrections.current = {}
    return confirmed.length
  }

  function cancelCorrection(confirmed = false) {
    if (dirty && !confirmed) {
      setDiscardAction('cancel')
      return
    }
    setDiscardAction(null)
    const savedPhotoCount = flushConfirmedPhotoCorrections()
    setEditing(false)
    setCaptionDrafts({})
    setCaptionBaselines({})
    setPhotoCorrectionDirty(false)
    setReplacementPhoto(null)
    setReplacementDraft(null)
    setPendingReplacement(null)
    setCorrectionReason('')
    if (savedPhotoCount > 0) {
      setNotice(`已儲存 ${savedPhotoCount} 項照片更正；其餘草稿已捨棄。`)
    }
  }

  // 重讀失敗仍保留畫面，避免已儲存答案後的預檢被整頁錯誤蓋住。
  if (loading && !table) return <p role="status">正在載入查核結果…</p>
  if (loadError && !table)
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
    if (key === '/outcome' && fieldErrors[key] === 'field.required') {
      return '請選擇查核結果。'
    }
    if (key === '/severity' && fieldErrors[key] === 'field.required') {
      return '請選擇嚴重度。'
    }
    if (key === '/comment' && fieldErrors[key] === 'field.required') {
      return '請填寫不符合說明。'
    }
    if (key === '/na_reason' && fieldErrors[key] === 'field.required') {
      return '請填寫不適用原因。'
    }
    if (
      /^\/measurements\/\d+\/value$/.test(key) &&
      fieldErrors[key] === 'field.required'
    ) {
      return '請填寫實測值。'
    }
    if (
      /^\/measurements\/\d+\/value$/.test(key) &&
      fieldErrors[key] === 'field.invalid'
    ) {
      return '請輸入有效的實測數字。'
    }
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
    !projectReadonly && !completed && task.status === 'IN_PROGRESS' ? (
      <Button
        aria-label={pointActionLabel(
          points[pointIndex]?.result ? '修改作答' : '開始作答',
          points[pointIndex],
        )}
        onClick={() => beginAnswer(pointIndex)}
      >
        {points[pointIndex]?.result ? '修改作答' : '開始作答'}
      </Button>
    ) : (
      <Button
        aria-label={pointActionLabel('查看結果', points[pointIndex])}
        variant="secondary"
        className="field-result-view"
        onClick={() => void openResult(pointIndex)}
      >
        查看結果
      </Button>
    )

  // 有尚未儲存的更正時，離開或取消都要先經過頁內確認。
  const correctionDirty =
    editing &&
    (!sameDraft(draft, savedDraft) ||
      correctionReason !== '' ||
      photoCorrectionDirty ||
      Boolean(replacementPhoto))
  // 照片替換編修中，更正底列與停用原因一起收起。
  const correctionBarHidden =
    photoFlowActive || (Boolean(replacementPhoto) && !replacementDraft)
  function leaveDetail() {
    setDiscardAction(null)
    flushConfirmedPhotoCorrections()
    setEditing(false)
    setScreen('list')
  }
  const discardBox = discardAction && (
    <ConfirmBox
      title="捨棄這些更正？"
      variant="danger"
      cancelLabel="繼續編輯"
      confirmLabel="捨棄變更"
      onCancel={() => setDiscardAction(null)}
      onConfirm={() =>
        discardAction === 'cancel' ? cancelCorrection(true) : leaveDetail()
      }
    >
      <p>尚未儲存的更正會消失；已儲存的照片更正不受影響。</p>
    </ConfirmBox>
  )

  return (
    <section className="field-result-area" ref={rootRef}>
      {!onUnsavedChange && <ResultLeaveGuard active={dirty} />}
      {loadError && (
        <Notice variant="error" autoReveal={false}>
          <p>{loadError}</p>
          <Button
            variant="secondary"
            disabled={loading}
            onClick={() => void refresh()}
          >
            重新載入結果清單
          </Button>
        </Notice>
      )}
      {notice && notice !== '已儲存更正。' && (
        <Notice
          sourceElement={
            notice === resultCopy.completionNotice
              ? completionSource
              : undefined
          }
        >
          {notice}
        </Notice>
      )}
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
          {completed && canGenerateReport && !projectReadonly && (
            <Link className="btn" to={`/projects/${task.project_id}/reports`}>
              前往報告
            </Link>
          )}
          <div className="field-result-heading">
            <div>
              <h2 ref={screenHeadingRef} tabIndex={-1}>
                查核結果
              </h2>
              <p>
                {answered}／{points.length} 項已填
              </p>
            </div>
            {completed && table.has_defects && (
              <StatusBadge status="HAS_DEFECTS" />
            )}
          </div>
          {completed && (
            // UDS-R34：切換檢視用分段篩選，不用下拉。
            <SegmentedFilter
              label="排序"
              value={sort}
              options={[
                { value: 'order', label: '依項次' },
                { value: 'issues', label: '不符合優先' },
              ]}
              onChange={(value) => {
                setSort(value)
                try {
                  localStorage.setItem('field-result-sort', value)
                } catch {
                  // 私密瀏覽器可能停用儲存；排序仍在目前畫面生效。
                }
              }}
            />
          )}
          <ol className="field-result-list">
            {orderedPoints.map((point) => {
              const index = points.indexOf(point)
              const photoStatus = coverage?.items
                .find((item) => item.item_id === point.itemId)
                ?.points.find((row) => row.id === point.pointId)
              return (
                <li key={point.pointId}>
                  <Card className="field-result-card">
                    <div className="field-result-card-body">
                      <span className="field-point-number">
                        項次 {point.sequence}
                      </span>
                      <h3>{point.title}</h3>
                      {/* UDS-R31、T29-1：判定標籤在標題下方同一列。 */}
                      {point.result && (
                        <p className="field-result-badges">
                          <Badge
                            variant={
                              {
                                PASS: 'success',
                                FAIL: 'danger',
                                NA: 'neutral',
                              }[point.result.outcome] as BadgeVariant
                            }
                          >
                            {resultBadgeText(point.result.outcome)}
                          </Badge>
                          {point.result.outcome === 'FAIL' &&
                            point.result.severity && (
                              <Badge variant="neutral">
                                嚴重度：{severityLabel(point.result.severity)}
                              </Badge>
                            )}
                        </p>
                      )}
                      {point.standard && (
                        <p>{formatInspectionStandard(point.standard)}</p>
                      )}
                      {coverage && (
                        <p>
                          {point.result?.outcome === 'NA'
                            ? `照片選填（已拍 ${photoStatus?.photo_count ?? 0} 張）`
                            : photoCountText(
                                photoStatus?.photo_count ?? 0,
                                photoStatus?.min_count ?? 0,
                                photoStatus?.missing_count,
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
          {coverage && (
            <section aria-label="照片總覽" className="field-result-overviews">
              <h3>
                <Button
                  aria-controls="field-result-overview-list"
                  aria-expanded={overviewOpen}
                  onClick={() => setOverviewOpen((value) => !value)}
                  type="button"
                  variant="text"
                >
                  <span aria-hidden="true">{overviewOpen ? '▾' : '▸'}</span>{' '}
                  照片總覽（選拍）
                </Button>
              </h3>
              {overviewOpen && (
                <div id="field-result-overview-list">
                  {coverage.items.map((item) => (
                    <div className="field-result-overview" key={item.item_id}>
                      <span>{item.title}</span>
                      <Button
                        aria-label={`查看總覽照片，${item.title}`}
                        onClick={() => {
                          setOverviewItemId(item.item_id)
                          setScreen('overview')
                        }}
                        type="button"
                        variant="secondary"
                      >
                        查看總覽照片
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
          {!projectReadonly && !completed && task.status === 'IN_PROGRESS' && (
            <BottomBar
              aria-label="作答操作"
              className="field-result-actions"
              hidden={photoFlowActive}
            >
              <Button
                variant="primary"
                onClick={() => void openCompletionCheck()}
              >
                {missingAnswers || missingPhotos
                  ? `檢查並完成（還差 ${missingAnswers} 項、${missingPhotos ?? 0} 張）`
                  : '檢查並完成'}
              </Button>
            </BottomBar>
          )}
        </>
      )}

      {screen === 'overview' && overviewItemId && (
        <>
          <Button
            onClick={() => setScreen('list')}
            type="button"
            variant="text"
          >
            返回查核結果
          </Button>
          <section
            aria-label="總覽照片"
            className="field-result-photos"
            ref={photoHostRef}
            tabIndex={-1}
          >
            <h2 ref={screenHeadingRef} tabIndex={-1}>
              {coverage?.items.find((item) => item.item_id === overviewItemId)
                ?.title ?? '查核項目'}
              總覽照片
            </h2>
            {photoNotice?.originTarget?.overview && (
              <Notice preserveInputFocus>
                <p>{photoNoticeText}</p>
              </Notice>
            )}
            {!projectReadonly &&
              !completed &&
              task.status === 'IN_PROGRESS' && (
                <div className="evidence-actions evidence-capture-pair">
                  <Button
                    disabled={!onCapture}
                    onClick={() =>
                      onCapture?.(
                        {
                          itemId: overviewItemId,
                          pointIds: [],
                          overview: true,
                        },
                        'camera',
                      )
                    }
                    type="button"
                  >
                    拍照
                  </Button>
                  <Button
                    disabled={!onCapture}
                    onClick={() =>
                      onCapture?.(
                        {
                          itemId: overviewItemId,
                          pointIds: [],
                          overview: true,
                        },
                        'library',
                      )
                    }
                    type="button"
                  >
                    從相簿選擇
                  </Button>
                </div>
              )}
          </section>
        </>
      )}

      {screen === 'answer' && current && (
        <>
          <div className="field-result-heading">
            <div>
              <p>
                項次 {current.sequence}／{points.length}
              </p>
              <h2 ref={screenHeadingRef} tabIndex={-1}>
                {current.title}
              </h2>
              <p>{current.itemTitle}</p>
            </div>
          </div>
          {current.standard && (
            <section className="field-result-standard" aria-label="查核標準">
              <h3>查核標準</h3>
              <p>{formatInspectionStandard(current.standard)}</p>
            </section>
          )}
          {current.instruction && <p>{current.instruction}</p>}
          {current.fields.length > 0 && (
            <fieldset
              className="field-result-fieldset"
              data-error-path="/measurements"
              tabIndex={-1}
            >
              <legend>實測值</legend>
              {current.fields.map((field, index) => {
                const path = `/measurements/${index}/value`
                return (
                  <label className="field-result-input" key={field.id}>
                    <span className="field-result-input-caption">
                      {field.name}
                      {field.unit ? `（${field.unit}）` : ''}
                      {draft.outcome === 'NA' ? (
                        <span>（選填）</span>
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
                <Button
                  key={outcome}
                  type="button"
                  aria-pressed={draft.outcome === outcome}
                  {...fieldAttributes('/outcome')}
                  onClick={() =>
                    updateDraft((value) => ({ ...value, outcome }))
                  }
                >
                  {resultLabel(outcome)}
                </Button>
              ))}
            </div>
            {fieldError('/outcome') && (
              <small id="/outcome-error">{fieldError('/outcome')}</small>
            )}
          </fieldset>
          {draft.outcome === 'FAIL' && (
            <>
              <fieldset className="field-result-fieldset">
                <legend>
                  <span>
                    嚴重度 <RequiredMark announce />
                  </span>
                </legend>
                <div className="field-result-options">
                  {(
                    [
                      ['MINOR', '輕微'],
                      ['MODERATE', '一般'],
                      ['SEVERE', '嚴重'],
                    ] as const
                  ).map(([severity, text]) => (
                    <Button
                      key={severity}
                      type="button"
                      aria-pressed={draft.severity === severity}
                      {...fieldAttributes('/severity')}
                      onClick={() =>
                        updateDraft((value) => ({ ...value, severity }))
                      }
                    >
                      {text}
                    </Button>
                  ))}
                </div>
                {fieldError('/severity') && (
                  <small id="/severity-error">{fieldError('/severity')}</small>
                )}
              </fieldset>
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
          <section
            className="field-result-photos"
            aria-label="項次照片"
            ref={photoHostRef}
            tabIndex={-1}
          >
            <h3>項次照片</h3>
            <p>
              {draft.outcome === 'NA'
                ? `已拍 ${currentPhotoCount} 張（選填）`
                : photoCountText(
                    currentPhotoCount,
                    currentPhotoMinimum,
                    currentCoverage?.missing_count,
                  )}
            </p>
            {photoNotice &&
              photoOrigin &&
              !photoOrigin.overview &&
              photoOrigin.itemId === current.itemId &&
              photoOrigin.pointIds.includes(current.pointId) && (
                <Notice preserveInputFocus>
                  <p>{photoNoticeText}</p>
                </Notice>
              )}
            {!onPhotoHostChange && (
              <div className="field-result-photo-thumbs">
                {photos
                  .filter(
                    (photo) =>
                      !photo.is_overview &&
                      photo.item_id === current.itemId &&
                      photo.point_ids.includes(current.pointId),
                  )
                  .map((photo) => (
                    <PhotoThumb
                      key={photo.id}
                      alt={`項次 ${current.sequence} 照片標示預覽`}
                      height={photo.height}
                      labels={photo.labels}
                      layer={photo.layer}
                      render={photo.layer_render}
                      src={photoImageUrl(taskId ?? '', photo.id, photo, 640)}
                      timezone={photo.label_timezone}
                      width={photo.width}
                    />
                  ))}
              </div>
            )}
            {photos.some(
              (photo) =>
                !photo.is_overview &&
                photo.item_id === current.itemId &&
                photo.point_ids.includes(current.pointId),
            ) && (
              <small>縮圖的工程標示僅供預覽，現場版照片本身不含標示。</small>
            )}
            {!projectReadonly &&
              !completed &&
              task.status === 'IN_PROGRESS' && (
                <div
                  className={[
                    'field-result-photo-actions',
                    'evidence-capture-pair',
                  ].join(' ')}
                >
                  <Button
                    variant="secondary"
                    disabled={!onCapture}
                    onClick={() =>
                      onCapture?.(
                        {
                          itemId: current.itemId,
                          pointIds: [current.pointId],
                          overview: false,
                        },
                        'camera',
                      )
                    }
                  >
                    拍照
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={!onCapture}
                    onClick={() =>
                      onCapture?.(
                        {
                          itemId: current.itemId,
                          pointIds: [current.pointId],
                          overview: false,
                        },
                        'library',
                      )
                    }
                  >
                    從相簿選擇
                  </Button>
                </div>
              )}
          </section>
          <BottomBar
            aria-label="作答操作"
            className="field-result-actions"
            hidden={photoFlowActive}
          >
            <Button
              aria-label="返回項次清單"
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
              {answerFromCheck
                ? '儲存並回完成前檢查'
                : selected + 1 < points.length
                  ? '儲存並到下一項'
                  : '儲存並檢查完成'}
            </Button>
          </BottomBar>
        </>
      )}

      {screen === 'check' && (
        <>
          <h2 ref={screenHeadingRef} tabIndex={-1}>
            完成前檢查
          </h2>
          {!check ? (
            <Button
              variant="secondary"
              onClick={() => void openCompletionCheck()}
            >
              重新載入完成前檢查
            </Button>
          ) : check.ready ? (
            <>
              <Notice>
                都齊了，按下方「檢查並完成」，再確認完成任務。
                <br />
                {check.summary.answered_count} 項已填，其中不符合{' '}
                {check.summary.fail_count} 項，不適用 {check.summary.na_count}{' '}
                項。
              </Notice>
              <ol className="field-result-check-list">
                {points.map((point) => {
                  const pointCoverage = coverage?.items
                    .find((item) => item.item_id === point.itemId)
                    ?.points.find((row) => row.id === point.pointId)
                  const photoCount = pointCoverage?.photo_count ?? 0
                  const minimum = pointCoverage?.min_count ?? 0
                  const na = point.result?.outcome === 'NA'
                  return (
                    <li key={point.pointId}>
                      <Card className="field-result-check-card">
                        <div>
                          <h3>
                            項次 {point.sequence}：{point.title}
                          </h3>
                          <p>
                            判定：
                            {point.result
                              ? resultLabel(point.result.outcome)
                              : '尚未填寫'}
                          </p>
                          <p>作答：{point.result ? '✓ 已完成' : '尚未填寫'}</p>
                          <p>
                            照片：
                            {na
                              ? `選填（不適用，已拍 ${photoCount} 張）`
                              : photoCountText(
                                  photoCount,
                                  minimum,
                                  pointCoverage?.missing_count,
                                )}
                          </p>
                        </div>
                      </Card>
                    </li>
                  )
                })}
              </ol>
            </>
          ) : (
            <div className="field-result-problems" role="group">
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
                      <span>
                        項次 {point?.sequence ?? '—'}：
                        {point?.title ?? '查核項目'}
                        {problem.kind === 'photos_insufficient'
                          ? `，還差 ${Math.max(
                              0,
                              (problem.required ?? 0) - (problem.covered ?? 0),
                            )} 張照片`
                          : problem.field
                            ? `，${completionProblemFieldName(
                                problem,
                                point?.fields ?? [],
                              )}需要修正`
                            : '，尚未填寫'}
                      </span>
                      {pointIndex >= 0 &&
                        problem.kind === 'photos_insufficient' && (
                          <Button
                            variant="secondary"
                            disabled={!onCapture}
                            onClick={() => {
                              if (pointIndex < 0 || !onCapture) return
                              beginAnswer(pointIndex, undefined, true)
                              onCapture(
                                {
                                  itemId: problem.item_id,
                                  pointIds: [problem.point_id!],
                                  overview: false,
                                },
                                'camera',
                              )
                            }}
                          >
                            補拍這個項次的照片
                          </Button>
                        )}
                      {pointIndex >= 0 &&
                        problem.kind !== 'photos_insufficient' && (
                          <Button
                            variant="secondary"
                            onClick={() =>
                              beginAnswer(
                                pointIndex,
                                completionProblemFocusPath(
                                  problem,
                                  point?.fields ?? [],
                                ),
                                true,
                              )
                            }
                          >
                            填寫這個項次
                          </Button>
                        )}
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
          {check?.ready && (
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
          )}
          {check?.ready && proxy && (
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
          {check?.ready && proxy && inspectorChoice === EXTERNAL_CHOICE && (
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
          {confirming && (
            <ConfirmBox
              title="確認完成這個任務？"
              confirmLabel="確認完成任務"
              cancelLabel="取消"
              onCancel={() => setConfirming(false)}
              onConfirm={finish}
              busy={saving}
            >
              <p>{resultCopy.confirmation}</p>
              {check?.summary.fail_count ? (
                <p>
                  本任務有 {check.summary.fail_count}{' '}
                  項不符合，完成後會標示「有缺失」。
                </p>
              ) : null}
            </ConfirmBox>
          )}
          {/* UDS-R27：停用原因放在底部列上方，以 aria-describedby 關聯。 */}
          {confirming ? (
            <p className="field-result-reason" id="field-finish-reason">
              請先回答上方的確認
            </p>
          ) : (
            check &&
            !check.ready && (
              <p className="field-result-reason" id="field-finish-reason">
                還有項目沒完成，請先處理上方的缺項。
              </p>
            )
          )}
          <BottomBar
            aria-label="完成操作"
            className="field-result-actions"
            hidden={photoFlowActive}
          >
            <Button
              variant="secondary"
              disabled={confirming}
              onClick={() => setScreen('list')}
            >
              返回項次清單
            </Button>
            <Button
              variant="primary"
              aria-describedby={
                confirming || (check && !check.ready)
                  ? 'field-finish-reason'
                  : undefined
              }
              disabled={!check?.ready || saving || confirming}
              onClick={() => void requestFinish()}
            >
              檢查並完成
            </Button>
          </BottomBar>
        </>
      )}

      {screen === 'detail' && current?.result && (
        <>
          <Button
            variant="text"
            disabled={saving}
            onClick={() => {
              if (saving) return
              if (correctionDirty) {
                setDiscardAction('back')
                return
              }
              leaveDetail()
            }}
          >
            返回查核結果
          </Button>
          {discardAction === 'back' && discardBox}
          <Card className="field-result-detail">
            <h2 ref={screenHeadingRef} tabIndex={-1}>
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
            <section
              aria-label="項次照片"
              className="field-result-photos"
              ref={photoHostRef}
              tabIndex={-1}
            >
              {editing && correctionPhotos.length > 0 && (
                <div className="field-correction-photos">
                  {correctionPhotos.map((photo) => (
                    <article className="field-correction-photo" key={photo.id}>
                      <PhotoThumb
                        alt={photo.caption || '現場照片'}
                        height={photo.height}
                        labels={photo.labels}
                        layer={photo.layer}
                        render={photo.layer_render}
                        src={photoImageUrl(task.id, photo.id, photo, 640)}
                        timezone={photo.label_timezone}
                        width={photo.width}
                      />
                      <p>{photo.caption || '未填註記'}</p>
                      <small>
                        {photo.is_overview
                          ? '總覽照片（不計入項次覆蓋）'
                          : `佐證項次：${photo.point_ids
                              .map(
                                (id) =>
                                  points.find((point) => point.pointId === id)
                                    ?.sequence,
                              )
                              .filter(
                                (sequence): sequence is number =>
                                  sequence != null,
                              )
                              .map((sequence) => `項次 ${sequence}`)
                              .join('、')}`}
                      </small>
                      <label className="field-result-input">
                        照片註記
                        <input
                          {...fieldAttributes(`/photos/${photo.id}/caption`)}
                          disabled={saving}
                          maxLength={500}
                          value={
                            captionDrafts[photo.id] ?? photo.caption ?? ''
                          }
                          onChange={(event) =>
                            updateCaptionDraft(photo.id, event.target.value)
                          }
                        />
                        {fieldError(`/photos/${photo.id}/caption`) && (
                          <small id={`/photos/${photo.id}/caption-error`}>
                            {fieldError(`/photos/${photo.id}/caption`)}
                          </small>
                        )}
                      </label>
                      <PhotoReportReferences photo={photo} />
                      {!replacementPhoto &&
                        !photo.report_references?.length && (
                          <Button
                            disabled={saving}
                            type="button"
                            variant="secondary"
                            onClick={() => {
                              setReplacementPhoto(photo)
                              setReplacementDraft(null)
                              setPendingReplacement(null)
                            }}
                          >
                            替換現場版
                          </Button>
                        )}
                    </article>
                  ))}
                  {replacementPhoto && (
                    <div ref={replacementEditorRef} tabIndex={-1}>
                      <PhotoReplacementEditor
                        key={replacementPhoto.id}
                        taskId={task.id}
                        photo={replacementPhoto}
                        saving={saving}
                        onPrepared={(next) => {
                          setReplacementDraft(next)
                          setPendingReplacement(null)
                        }}
                        onCancel={() => {
                          setReplacementPhoto(null)
                          setReplacementDraft(null)
                          setPendingReplacement(null)
                        }}
                      />
                    </div>
                  )}
                </div>
              )}
            </section>
            {canCorrectResults && <p>更正會留下紀錄，且不會重新查核。</p>}
            {!editing && notice === '已儲存更正。' && (
              <Notice>{notice}</Notice>
            )}
            {canCorrectResults &&
              (editing ? (
                <>
                  {current.fields.map((field) => {
                    // 更正驗證先合併 PATCH 子集合，再接上未更動值。
                    const index = current.fields.indexOf(field)
                    const path = `/measurements/${index}/value`
                    return (
                      <label className="field-result-input" key={field.id}>
                        <span className="field-result-input-caption">
                          {field.name}
                          {field.unit ? `（${field.unit}）` : ''}
                          {current.result?.outcome === 'NA' ? (
                            <span>（選填）</span>
                          ) : (
                            <RequiredMark announce />
                          )}
                        </span>
                        <input
                          {...fieldAttributes(path)}
                          disabled={saving}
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
                      disabled={saving}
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
                      {correctionReasonRequired ? (
                        <RequiredMark announce />
                      ) : (
                        '（選填）'
                      )}
                    </span>
                    <textarea
                      {...fieldAttributes('/reason')}
                      disabled={saving}
                      value={correctionReason}
                      onChange={(event) => {
                        const reason = event.target.value
                        skipErrorFocus.current = true
                        setCorrectionReason(reason)
                        if (
                          validFieldText(reason, 200, correctionReasonRequired)
                        ) {
                          const nextErrors = revalidateFieldErrors(
                            fieldErrors,
                            (key) => key === '/reason',
                          )
                          setFieldErrors(nextErrors)
                          if (
                            Object.keys(nextErrors).length === 0 &&
                            (error === '請檢查標示的欄位。' ||
                              error.startsWith('部分更正已儲存（'))
                          ) {
                            setError('')
                          }
                        }
                      }}
                    />
                    {fieldError('/reason') && (
                      <small id="/reason-error">{fieldError('/reason')}</small>
                    )}
                  </label>
                  {discardAction === 'cancel' && discardBox}
                  {discardAction && (
                    <p
                      className="field-correction-unchanged"
                      id="field-correction-discard-reason"
                      hidden={correctionBarHidden}
                    >
                      請先回答上方的確認
                    </p>
                  )}
                  {!discardAction && !correctionChanged && (
                    <p
                      className="field-correction-unchanged"
                      id="field-correction-unchanged"
                      role="status"
                      hidden={correctionBarHidden}
                    >
                      內容沒有變動，不需要儲存。
                    </p>
                  )}
                  <BottomBar
                    aria-label="更正操作"
                    className="field-result-actions field-correction-actions"
                    hidden={correctionBarHidden}
                  >
                    <Button
                      className="field-correction-cancel"
                      aria-describedby={
                        discardAction
                          ? 'field-correction-discard-reason'
                          : undefined
                      }
                      disabled={saving || Boolean(discardAction)}
                      variant="secondary"
                      onClick={() => cancelCorrection()}
                    >
                      取消
                    </Button>
                    <Button
                      className="field-correction-save"
                      loading={saving}
                      loadingText="儲存中…"
                      variant="primary"
                      disabled={
                        saving || !correctionChanged || Boolean(discardAction)
                      }
                      aria-describedby={
                        discardAction
                          ? 'field-correction-discard-reason'
                          : !correctionChanged
                            ? 'field-correction-unchanged'
                            : undefined
                      }
                      onClick={() => void saveCorrection()}
                    >
                      儲存更正
                    </Button>
                  </BottomBar>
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
                    setCaptionDrafts(
                      Object.fromEntries(
                        correctionPhotos.map((photo) => [
                          photo.id,
                          photo.caption ?? '',
                        ]),
                      ),
                    )
                    setCaptionBaselines(
                      Object.fromEntries(
                        correctionPhotos.map((photo) => [
                          photo.id,
                          photo.caption,
                        ]),
                      ),
                    )
                    confirmedPhotoCorrections.current = {}
                    setPhotoCorrectionDirty(false)
                    setReplacementPhoto(null)
                    setReplacementDraft(null)
                    setPendingReplacement(null)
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
                      <p>
                        原因：{row.reason?.trim() || '（舊紀錄，未記錄原因）'}
                      </p>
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
