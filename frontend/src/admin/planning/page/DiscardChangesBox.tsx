import { ConfirmBox } from '../../../ui/ConfirmBox'

/**
 * 「有尚未儲存的變更」確認框（ADM-R38）。
 * 新增任務與四種任務修改表單共用同一個樣式與按鈕文字，只有說明文字
 * 不同，所以抽成一個元件避免五處各寫一份。
 *
 * @param message 說明這個表單的內容尚未儲存。
 * @param onKeepEditing 保留編輯，不碰原本的輸入。
 * @param onDiscard 確認捨棄，由主頁收起對應的表單。
 */
export function DiscardChangesBox({
  message,
  onKeepEditing,
  onDiscard,
}: {
  message: string
  onKeepEditing: () => void
  onDiscard: () => void
}) {
  return (
    <ConfirmBox
      cancelLabel="保留編輯"
      confirmLabel="捨棄變更"
      onCancel={onKeepEditing}
      onConfirm={onDiscard}
      title="有尚未儲存的變更"
      variant="danger"
    >
      <p>{message}</p>
    </ConfirmBox>
  )
}
