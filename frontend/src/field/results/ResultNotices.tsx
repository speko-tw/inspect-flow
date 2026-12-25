import type { RefObject } from 'react'

import { Button } from '../../components/Button'
import { Notice } from '../../ui/Notice'
import { resultCopy } from './resultCopy'

/**
 * 結果區頂端的訊息：清單載入失敗、操作成功提示與錯誤警示。
 * 錯誤警示的 `errorRef` 由持有狀態的元件傳入，供錯誤對焦使用。
 */
export function ResultNotices({
  loadError,
  loading,
  refresh,
  notice,
  completionSource,
  error,
  fieldErrors,
  errorRef,
}: {
  loadError: string
  loading: boolean
  refresh: () => Promise<void>
  notice: string
  completionSource: HTMLElement | null
  error: string
  fieldErrors: Record<string, string>
  errorRef: RefObject<HTMLDivElement | null>
}) {
  return (
    <>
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
    </>
  )
}
