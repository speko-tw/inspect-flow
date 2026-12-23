import { Notice } from '../../ui/Notice'
import type { GenerationFailure } from './generation'

/**
 * 產生失敗的說明：先講結果，再逐項列出原因（條列，不用分號串起來）。
 * 需要回到「挑選」才能解決時，按鈕就放在訊息旁邊（UDS-R18、RG-M25）。
 */
export function GenerationFailureNotice({
  failure,
  onReselect,
}: {
  failure: GenerationFailure
  onReselect?: () => void
}) {
  return (
    <Notice variant="error" className="report-failure">
      <p>{failure.message}</p>
      {failure.lines.length > 0 && (
        <ul>
          {failure.lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {failure.reselect && onReselect && (
        <button type="button" onClick={onReselect}>
          回到「挑選」
        </button>
      )}
    </Notice>
  )
}
