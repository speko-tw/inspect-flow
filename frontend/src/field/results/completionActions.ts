import {
  FieldApiError,
  completeFieldTask,
  fetchFieldCompletionCheck,
  fetchFieldInspectorCandidates,
} from '../api'
import { findErrorField } from './errorFocus'
import {
  ACTUAL_INSPECTOR_MAX_CHARACTERS,
  EXTERNAL_CHOICE,
  resultCopy,
} from './resultCopy'
import type { FailureActions } from './failureActions'
import type { ResultsState } from './useResultsState'

/**
 * 完成流程：開啟完成前檢查、代登對象、送出前驗證與完成任務。
 * 每次 render 重新建立，閉包取到的是當次 render 的狀態。
 */
export function createCompletionActions(
  s: ResultsState,
  deps: {
    taskId: string
    onCompleted: () => void
    showFieldErrors: FailureActions['showFieldErrors']
  },
) {
  const {
    setCompletedLocally,
    setCompletionSource,
    setScreen,
    setCheck,
    proxy,
    setProxy,
    inspectorChoice,
    setInspectorChoice,
    actualInspector,
    setActualInspector,
    setCandidates,
    setCandidatesFailed,
    setConfirming,
    setNotice,
    setError,
    setFieldErrors,
    setSaving,
    savedCorrectionRevealRef,
  } = s
  const { taskId, onCompleted, showFieldErrors } = deps

  async function openCompletionCheck() {
    setError('')
    try {
      const result = await fetchFieldCompletionCheck(taskId)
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
      setCandidates(await fetchFieldInspectorCandidates(taskId))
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
        taskId,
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
      savedCorrectionRevealRef.current = true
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
          const latest = await fetchFieldCompletionCheck(taskId)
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

  return { openCompletionCheck, loadCandidates, requestFinish, finish }
}

/** `createCompletionActions` 的回傳型別。 */
export type CompletionActions = ReturnType<typeof createCompletionActions>
