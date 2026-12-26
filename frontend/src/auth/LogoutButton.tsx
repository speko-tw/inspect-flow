import { Notice } from '../ui/Notice'
// 共用的登出按鈕（AUT-R30）：Admin Web、Field Web 都用同一個。
// 只在登出 API 回應成功（2xx）時才清掉前端記住的使用者，讓外層
// 的 `RequireAuth` 導向 `/login`（見 `api.ts` 的 `logout` 與
// `RequireAuth` 的 `clear`）。失敗（非 2xx 或網路例外）時留在原
// 畫面並顯示錯誤訊息，因為伺服器端的登入狀態與 Cookie 可能仍然
// 有效，貿然清狀態會讓使用者誤以為已經登出。

import { useState } from 'react'

import { useUploadCounts } from '../field/uploadQueue/UploadQueueProvider'
import { outageErrorMessage } from '../http'
import { clearAllPendingOpen } from '../shared/pendingOpenStorage'
import { clearProjectItemDrafts } from '../shared/projectItemDraftStorage'
import { logout } from './api'
import { useCurrentUser } from './useCurrentUser'
import { NAV_LABELS } from '../layout/navigationLabels'
import { ConfirmBox } from '../ui/ConfirmBox'
import './logoutConfirm.css'

const ERROR_MESSAGE = '登出失敗，請再試一次。'

export default function LogoutButton({
  onErrorChange,
}: {
  /**
   * 給了就由呼叫端顯示錯誤（例如頁首把錯誤放在整列下方）；沒給就
   * 顯示在按鈕旁。
   */
  onErrorChange?: (message: string | null) => void
} = {}) {
  const { clear } = useCurrentUser()
  const [loggingOut, setLoggingOut] = useState(false)
  const [error, setError] = useState('')
  // 還有照片沒傳完（含失敗待重送）時，登出會讓它們消失，先說明再問。
  const counts = useUploadCounts()
  const unsent = counts.pending + counts.uploading + counts.failed
  const [confirming, setConfirming] = useState(false)

  function handleClick() {
    if (unsent > 0) {
      setConfirming(true)
      return
    }
    void signOut()
  }

  async function signOut() {
    setConfirming(false)
    setLoggingOut(true)
    setError('')
    onErrorChange?.(null)
    try {
      await logout()
      try {
        clearAllPendingOpen()
        clearProjectItemDrafts()
      } catch {
        // AUT-R30：本機清理受瀏覽器限制時，不得推翻已成功的登出。
      }
      clear()
    } catch (caught) {
      // UDS-R40：代理維護或上游中斷時說明原因（登出沒有完成）。
      const message = outageErrorMessage(caught) ?? ERROR_MESSAGE
      setError(message)
      onErrorChange?.(message)
      setLoggingOut(false)
    }
  }

  return (
    <>
      <button type="button" onClick={handleClick} disabled={loggingOut}>
        {NAV_LABELS.logout}
      </button>
      {confirming && (
        <ConfirmBox
          cancelLabel="留下繼續傳"
          confirmLabel="仍要登出"
          headingLevel={3}
          onCancel={() => setConfirming(false)}
          onConfirm={() => void signOut()}
          title={`還有 ${unsent} 張照片沒傳完`}
          variant="danger"
        >
          <p>登出後，這些照片會消失，無法找回。</p>
        </ConfirmBox>
      )}
      {error && !onErrorChange && <Notice variant="error">{error}</Notice>}
    </>
  )
}
