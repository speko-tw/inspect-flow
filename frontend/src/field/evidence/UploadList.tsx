import { useState } from 'react'

import { Button } from '../../components/Button'
import { ConfirmBox } from '../../ui/ConfirmBox'
import type { QueuedUpload } from './useUploadQueue'
import { MAX_AUTO_RETRIES } from './uploadRetry'

/** 一張待上傳照片的進度說明；失敗訊息已由 `messages.ts` 轉成白話。 */
function statusText(entry: QueuedUpload): string {
  if (entry.status === 'waiting') return '等待上傳…'
  if (entry.status === 'sending') return '上傳中…'
  if (entry.status === 'paused') {
    return '系統維護中，照片已暫存在這個畫面，恢復後會自動繼續上傳。'
  }
  if (entry.status === 'retrying') {
    return `網路不穩，正在重新上傳 ${entry.retry}／${MAX_AUTO_RETRIES}…`
  }
  return entry.message
}

/**
 * 上傳狀態清單（FEV-R08、FEV-AC10）。失敗時照片仍留在畫面上；可重試的
 * 失敗提供「手動重送」（沿用同一冪等鍵與同一份內容），後端拒絕的 4xx
 * 只說明原因。捨棄照片要先在頁內說明對象與後果再確認（FEV-R15）。
 */
export function UploadList({
  uploads,
  canResend = true,
  onResend,
  onAbandon,
}: {
  uploads: QueuedUpload[]
  /** 任務鎖定或計畫封存後不再提供寫入入口（FEV-R09）。 */
  canResend?: boolean
  onResend: (localId: string) => void
  onAbandon: (localId: string) => void
}) {
  const [confirming, setConfirming] = useState<string | null>(null)
  if (uploads.length === 0) return null
  return (
    <section className="evidence-uploads" aria-labelledby="evidence-uploads">
      <h3 id="evidence-uploads">上傳狀態</h3>
      <p className="evidence-hint">
        離開填寫頁後照片會繼續上傳；請勿重新整理或關閉分頁。
      </p>
      {uploads.some((entry) => entry.status === 'failed') && (
        <Button
          type="button"
          disabled={!canResend || confirming !== null}
          onClick={() =>
            uploads
              .filter((entry) => entry.status === 'failed')
              .forEach((entry) => onResend(entry.localId))
          }
        >
          全部重送
        </Button>
      )}
      <ul className="evidence-upload-list">
        {uploads.map((entry) => (
          <li
            className="evidence-upload"
            data-upload-id={entry.localId}
            key={entry.localId}
          >
            <figure className="thumb">
              <div className="thumb-image">
                <img
                  alt="待上傳的現場照片"
                  className="evidence-thumb"
                  src={entry.previewUrl}
                />
              </div>
            </figure>
            <div className="evidence-upload-text">
              <p className="evidence-upload-title">
                {entry.caption || '未填註記的照片'}
              </p>
              <p className="evidence-hint evidence-upload-target">
                <strong>{entry.targetText}</strong>・屬於{entry.itemTitle}
              </p>
              <p
                className={
                  entry.status === 'failed' || entry.status === 'rejected'
                    ? 'evidence-upload-status evidence-upload-failed'
                    : 'evidence-upload-status'
                }
                role="status"
              >
                {entry.status === 'failed' || entry.status === 'rejected'
                  ? `上傳失敗：${statusText(entry)}`
                  : statusText(entry)}
              </p>
            </div>
            <div className="evidence-actions">
              {entry.status === 'failed' && (
                <Button
                  disabled={!canResend}
                  onClick={() => onResend(entry.localId)}
                  type="button"
                  variant="primary"
                >
                  手動重送
                </Button>
              )}
              <Button
                onClick={() => setConfirming(entry.localId)}
                type="button"
                variant="danger"
              >
                捨棄這張照片
              </Button>
            </div>
            {confirming === entry.localId && (
              <ConfirmBox
                cancelLabel="取消"
                confirmLabel="捨棄變更"
                headingLevel={3}
                onCancel={() => setConfirming(null)}
                onConfirm={() => {
                  setConfirming(null)
                  onAbandon(entry.localId)
                }}
                title="捨棄這張照片？"
                variant="danger"
              >
                <p>
                  這張照片還沒有上傳（{entry.targetText}・屬於
                  {entry.itemTitle}）。捨棄後無法找回，需要時請重新拍攝。
                </p>
              </ConfirmBox>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
