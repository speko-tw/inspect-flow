import { useState, type ReactNode } from 'react'
import { Notice } from '../../../ui/Notice'

/** 單一操作範圍（scope）的錯誤與成功訊息。 */
type FeedbackMap = Record<string, { error?: string; notice?: string }>

/**
 * 權限頁各操作的就近回饋：訊息以「帳號＋操作範圍」為 key 保存，
 * 診斷範圍另外帶入專案與操作類型，換選項後舊訊息不會殘留。
 * 拆成 hook 是因為多個卡片共用同一套讀寫與換帳號清空規則。
 */
export function useOperationFeedback(
  selectedUser: string,
  diagnosticProject: string,
  diagnosticAction: string,
) {
  const [feedback, setFeedback] = useState<FeedbackMap>({})

  function feedbackKey(scope: string) {
    return scope === 'diagnostic'
      ? `${selectedUser}:${scope}:${diagnosticProject}:${diagnosticAction}`
      : `${selectedUser}:${scope}`
  }

  /** 寫入某範圍的錯誤訊息，並清掉同範圍的成功訊息。 */
  function setOperationError(scope: string, value: string) {
    setFeedback((current) => ({
      ...current,
      [feedbackKey(scope)]: { error: value, notice: '' },
    }))
  }

  /** 寫入某範圍的成功訊息，並清掉同範圍的錯誤訊息。 */
  function setOperationNotice(scope: string, value: string) {
    setFeedback((current) => ({
      ...current,
      [feedbackKey(scope)]: { error: '', notice: value },
    }))
  }

  /** 渲染某範圍目前的回饋訊息；沒有訊息時不輸出節點。 */
  function operationFeedback(scope: string): ReactNode {
    const result = feedback[feedbackKey(scope)]
    return (
      <>
        {result?.error && <Notice variant="error">{result.error}</Notice>}
        {result?.notice && <Notice>{result.notice}</Notice>}
      </>
    )
  }

  /** 診斷選項改變時，清掉目前診斷範圍的訊息。 */
  function clearDiagnosticFeedback() {
    setFeedback((current) => ({
      ...current,
      [feedbackKey('diagnostic')]: {},
    }))
  }

  const [feedbackUser, setFeedbackUser] = useState(selectedUser)
  if (feedbackUser !== selectedUser) {
    // 回饋屬於帳號；以 render key 調整狀態，避免 effect 再觸發重繪。
    setFeedbackUser(selectedUser)
    setFeedback({})
  }

  return {
    setOperationError,
    setOperationNotice,
    operationFeedback,
    clearDiagnosticFeedback,
  }
}
