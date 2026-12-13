import { Button } from '../../../components'
import { Notice } from '../../../ui/Notice'

/**
 * 精靈底部的訊息區：操作錯誤、選項載入失敗（附重新載入）與
 * 部分完成的進度說明。第 4 步（確認）已在內文顯示進度，不重複。
 * UDS-R35：非欄位訊息放在按鈕列上方，所以主頁把本元件排在操作列之前。
 */
export function WizardMessages({
  step,
  error,
  optionsError,
  partial,
  onReloadOptions,
}: {
  step: number
  error: string
  optionsError: string
  partial: string
  onReloadOptions: () => void
}) {
  return (
    <>
      {error && <Notice variant="error">{error}</Notice>}
      {optionsError && (
        <div>
          <Notice variant="error">{optionsError}</Notice>
          <Button onClick={onReloadOptions} type="button">
            重新載入選項
          </Button>
        </div>
      )}
      {partial && step !== 3 && <Notice variant="info">{partial}</Notice>}
    </>
  )
}
