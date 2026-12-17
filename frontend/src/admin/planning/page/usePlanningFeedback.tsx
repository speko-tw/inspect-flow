import { useEffect, useRef, useState, type RefObject } from 'react'
import { useLocation } from 'react-router'
import { Notice } from '../../../ui/Notice'
import { FIELD_ERROR } from './planningFields'
import type { FieldKey, NoticeArea, PlanningNotice } from './planningTypes'

/** {@link usePlanningFeedback} 回傳的錯誤、欄位錯誤與成功提示控制。 */
export type PlanningFeedback = ReturnType<typeof usePlanningFeedback>

/**
 * 集中規劃頁的回饋狀態：頁面或對話框的錯誤、欄位旁的錯誤、成功提示，
 * 以及錯誤出現時的捲動與聚焦。拆在這裡是因為每個表單元件都要讀同一
 * 組狀態（ADM-R28：錯誤列在欄位旁並聚焦），主頁不必逐一轉傳 setter。
 *
 * @param pageContent 頁面最外層區塊，用來找 `data-field` 欄位並聚焦。
 */
export function usePlanningFeedback(
  pageContent: RefObject<HTMLElement | null>,
) {
  const location = useLocation()
  const [error, setError] = useState('')
  const [errorContext, setErrorContext] = useState('page')
  const [fieldError, setFieldError] = useState<{ field: FieldKey } | null>(
    null,
  )
  const [serverFieldErrors, setServerFieldErrors] = useState<
    Partial<Record<FieldKey, string>>
  >({})
  const [serverFieldFocus, setServerFieldFocus] = useState<FieldKey | null>(
    null,
  )
  // 依 ADM-R28 將成功提示放在所屬區塊，避免與其他操作混淆。
  // 下一次操作先清除舊提示，避免使用者把舊結果套到新操作。
  const [notice, setNotice] = useState<PlanningNotice | null>(
    () =>
      (
        location.state as {
          planningNotice?: PlanningNotice
        } | null
      )?.planningNotice ?? null,
  )
  const [noticeSource, setNoticeSource] = useState<HTMLElement | null>(null)
  const errorMessage = useRef<HTMLParagraphElement | null>(null)

  useEffect(() => {
    if (!error || serverFieldFocus) return
    const message = errorMessage.current
    if (!message) return
    // #734 T7：先把就近錯誤帶入視野，再避免 focus 再次捲動頁面。
    const block =
      message.getBoundingClientRect().height > window.innerHeight * 0.8
        ? 'start'
        : 'nearest'
    message.scrollIntoView?.({ block })
    message.focus({ preventScroll: true })
  }, [error, errorContext, serverFieldFocus])

  useEffect(() => {
    const field = serverFieldFocus ?? fieldError?.field
    if (!field) return
    pageContent.current
      ?.querySelector<HTMLElement>(`[data-field="${field}"]`)
      ?.focus()
  }, [fieldError, serverFieldFocus, pageContent])

  const hasFieldError = (field: FieldKey) =>
    fieldError?.field === field || Boolean(serverFieldErrors[field])
  const fieldErrorId = (field: FieldKey) => `${field}-field-error`
  const fieldErrorText = (field: FieldKey) =>
    hasFieldError(field) ? (
      <p className="field-error" id={fieldErrorId(field)}>
        {fieldError?.field === field
          ? (FIELD_ERROR[field] ?? '欄位內容不符合規則，請檢查後再試。')
          : serverFieldErrors[field]}
      </p>
    ) : null

  function clearFieldError(field?: FieldKey): void {
    setError('')
    setFieldError((current) =>
      !field || current?.field === field ? null : current,
    )
    setServerFieldErrors((current) => {
      if (!field) return {}
      const next = { ...current }
      delete next[field]
      return next
    })
    setServerFieldFocus((current) =>
      !field || current === field ? null : current,
    )
  }

  // 依 PR-19 送出時攔截必填空值，避免把已知錯誤送交 API；
  // 依 ADM-R28 把錯誤列在欄位旁並聚焦，讓使用者能直接修正。
  function rejectBlank(field: FieldKey, blank: boolean): boolean {
    if (!blank) return false
    setError('')
    setNotice(null)
    clearFieldError(field)
    setFieldError({ field })
    return true
  }

  const noticeFor = (area: NoticeArea) =>
    notice?.area === area ? (
      <Notice
        key={notice.text}
        requestKey={notice}
        sourceElement={noticeSource}
        focusResult={notice.focusResult}
        preserveInputFocus
      >
        {notice.text}
      </Notice>
    ) : null

  return {
    error,
    setError,
    errorContext,
    setErrorContext,
    errorMessage,
    fieldError,
    setFieldError,
    serverFieldErrors,
    setServerFieldErrors,
    serverFieldFocus,
    setServerFieldFocus,
    notice,
    setNotice,
    setNoticeSource,
    hasFieldError,
    fieldErrorId,
    fieldErrorText,
    clearFieldError,
    rejectBlank,
    noticeFor,
  }
}
