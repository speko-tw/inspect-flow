import { formatReportDate } from '../format'
import { Notice } from '../../../ui/Notice'
import './delivery.css'
import { DeliveryModal } from './DeliveryModal'
import { useState } from 'react'
import { Button, NoBreak } from '../../../components'
import { ConfirmBox } from '../../../ui/ConfirmBox'
import { deliveryError, type DeliveryEvent } from './types'

/** F1 的歷程列掛入此操作；成功後容器重讀原事件與追加的作廢事件。 */
export function ReportEventVoid({
  event,
  canManage,
  onVoid,
}: {
  event: DeliveryEvent
  canManage: boolean
  onVoid: (eventId: string, input: { note: string }) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!canManage || event.voided) return null
  const labels = {
    SENT: '登記送出',
    OWNER_ACCEPTED: '業主接受查驗',
    OWNER_REJECTED: '業主不接受查驗',
    PAPER_RETURNED: '紙本退回',
  }
  return (
    <div className="report-delivery" data-void-open={open || undefined}>
      <Button variant="text" onClick={() => setOpen(true)}>
        作廢這筆登記
      </Button>
      {open && (
        <DeliveryModal>
          <ConfirmBox
            title="作廢這筆登記？"
            role="dialog"
            modal
            asForm
            noValidate
            busy={busy}
            confirmLabel={busy ? '作廢中…' : '確認作廢'}
            onCancel={() => {
              setOpen(false)
              setError('')
              setNote('')
            }}
            onConfirm={async () => {
              if (!note.trim() || note.trim().length > 2000) {
                setError('請填寫作廢原因，最多 2000 字')
                document.getElementById(`void-note-${event.id}`)?.focus()
                return
              }
              setBusy(true)
              setError('')
              try {
                await onVoid(event.id, { note: note.trim() })
                setOpen(false)
                setNote('')
              } catch (failure) {
                setError(deliveryError(failure))
              } finally {
                setBusy(false)
              }
            }}
          >
            <p>
              {labels[event.kind]} ·{' '}
              <NoBreak>{formatReportDate(event.occurred_on)}</NoBreak>
            </p>
            <p>
              原事件會保留並標「已作廢」；送出次數與版次字母會重新計算，
              進行中的新版預覽需要重新產生。
            </p>
            <label htmlFor={`void-note-${event.id}`}>原因（必填）</label>
            <textarea
              id={`void-note-${event.id}`}
              value={note}
              rows={3}
              disabled={busy}
              maxLength={2000}
              onChange={(e) => setNote(e.target.value)}
            />
            <p>{note.length}／2000 字</p>
            {error && <Notice variant="error">{error}</Notice>}
          </ConfirmBox>
        </DeliveryModal>
      )}
    </div>
  )
}
