import { useCallback, useRef, useState } from 'react'

import type {
  FieldCompletionCheck,
  FieldCorrection,
  FieldInspectorCandidate,
  FieldInspectionResult,
  FieldResultTable,
  FieldTaskDetail,
} from '../api'
import type { FieldPhoto } from '../evidence/types'
import { emptyDraft } from './resultDraft'
import type { PreparedFieldPhotoReplacement } from './photoCorrectionsApi'
import type { FieldPhotoReplacementDraft } from './PhotoReplacementEditor'
import type { Draft, ResultScreen } from './resultTypes'

/**
 * 結果區的全部畫面狀態與 ref，集中在這裡宣告；
 * 只有 `useState`／`useRef`，不含 effect，所以不影響 effect 執行順序。
 * 讀寫邏輯在各 action 模組與畫面元件，透過明確參數取用。
 */
export function useResultsState(
  task: FieldTaskDetail,
  onPhotoHostChange: ((host: HTMLElement | null) => void) | undefined,
) {
  const [table, setTable] = useState<FieldResultTable | null>(null)
  const [completedLocally, setCompletedLocally] = useState(
    task.status === 'COMPLETED',
  )
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [completionSource, setCompletionSource] = useState<HTMLElement | null>(
    null,
  )
  const [screen, setScreen] = useState<ResultScreen>('list')
  const [overviewItemId, setOverviewItemId] = useState<string | null>(null)
  const [selected, setSelected] = useState(0)
  const [answerFromCheck, setAnswerFromCheck] = useState(false)
  const focusAfterOpenRef = useRef<string | null>(null)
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
  const [correctionPermission, setCanCorrectResults] = useState(false)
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
  const confirmedPhotoCorrectionsRef = useRef<Record<string, FieldPhoto>>({})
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
  const skipErrorFocusRef = useRef(false)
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
  const previousViewKeyRef = useRef(viewKey)
  const savedCorrectionRevealRef = useRef(false)

  return {
    table,
    setTable,
    completedLocally,
    setCompletedLocally,
    loading,
    setLoading,
    loadError,
    setLoadError,
    completionSource,
    setCompletionSource,
    screen,
    setScreen,
    overviewItemId,
    setOverviewItemId,
    selected,
    setSelected,
    answerFromCheck,
    setAnswerFromCheck,
    focusAfterOpenRef,
    draft,
    setDraft,
    savedDraft,
    setSavedDraft,
    check,
    setCheck,
    proxy,
    setProxy,
    inspectorChoice,
    setInspectorChoice,
    actualInspector,
    setActualInspector,
    candidates,
    setCandidates,
    candidatesFailed,
    setCandidatesFailed,
    canReadCorrections,
    setCanReadCorrections,
    canGenerateReport,
    setCanGenerateReport,
    correctionPermission,
    setCanCorrectResults,
    confirming,
    setConfirming,
    sort,
    setSort,
    overviewOpen,
    setOverviewOpen,
    discardAction,
    setDiscardAction,
    notice,
    setNotice,
    error,
    setError,
    errorRequest,
    fieldErrors,
    setFieldErrors,
    conflictResult,
    setConflictResult,
    saving,
    setSaving,
    editing,
    setEditing,
    corrections,
    setCorrections,
    correctionsError,
    setCorrectionsError,
    correctionReason,
    setCorrectionReason,
    captionDrafts,
    setCaptionDrafts,
    captionBaselines,
    setCaptionBaselines,
    confirmedPhotoCorrectionsRef,
    photoCorrectionDirty,
    setPhotoCorrectionDirty,
    replacementPhoto,
    setReplacementPhoto,
    replacementDraft,
    setReplacementDraft,
    replacementPhotoId,
    replacementReady,
    pendingReplacement,
    setPendingReplacement,
    rootRef,
    errorRef,
    skipErrorFocusRef,
    screenHeadingRef,
    photoContainerRef,
    replacementEditorRef,
    photoHostRef,
    viewKey,
    previousViewKeyRef,
    savedCorrectionRevealRef,
  }
}

/** `useResultsState` 的回傳型別，供各 action 與 hook 當參數型別。 */
export type ResultsState = ReturnType<typeof useResultsState>
