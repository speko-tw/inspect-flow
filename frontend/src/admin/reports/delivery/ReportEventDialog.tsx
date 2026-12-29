import { OptionalDateInput } from '../../../ui/OptionalDateInput'
import { keepTogether } from '../../../components/NoBreak'
import { formatReportDate } from '../format'
import { Notice } from '../../../ui/Notice'
import './delivery.css'
import { useDeliveryDirty } from './dirtyContext'
import { DeliveryModal } from './DeliveryModal'
import { useRef, useState } from 'react'
import { ChipFilter, Field, Input, NoBreak } from '../../../components'
import { ConfirmBox } from '../../../ui/ConfirmBox'
import {
  deliveryError,
  taipeiToday,
  type DeliveryReport,
  type EventInput,
  type EventKind,
} from './types'

/** RPT-R33：確認後才追加事件；失敗留在原框，讓人修正與重試。 */
export function ReportEventDialog({
  action,
  report,
  onSave,
  onCancel,
  today = taipeiToday(),
}: {
  action: 'sent' | 'response' | 'paper'
  report: DeliveryReport
  onSave: (input: EventInput) => Promise<void>
  onCancel: () => void
  today?: string
}) {
  const [date, setDate] = useState(today)
  const [response, setResponse] = useState<EventKind | ''>('')
  const [note, setNote] = useState('')
  const [responder, setResponder] = useState('')
  const [channel, setChannel] = useState('')
  const [blocked, setBlocked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [dateError, setDateError] = useState('')
  const [noteError, setNoteError] = useState('')
  const noteRef = useRef<HTMLTextAreaElement>(null)
  useDeliveryDirty(
    busy ||
      date !== today ||
      Boolean(response || note || responder || channel),
  )
  const minimum = action === 'sent' ? report.issued_on : report.sent_on
  const title =
    action === 'sent'
      ? '登記送出？'
      : action === 'response'
        ? '登記業主回覆'
        : '登記紙本退回'
  const dateLabel =
    action === 'sent'
      ? '送出日期'
      : action === 'response'
        ? '回覆日期'
        : '退回日期'
  async function save() {
    setError('')
    setDateError('')
    setNoteError('')
    if (!date || date > today || (minimum && date < minimum)) {
      setDateError(
        `請填 ${formatReportDate(minimum ?? today)} 至 ${formatReportDate(today)} 之間的日期`,
      )
      document.getElementById('event-date')?.focus()
      return
    }
    if (action === 'response' && !response) {
      setError('請選擇業主接受或不接受查驗')
      return
    }
    if (
      (response === 'OWNER_REJECTED' && !note.trim()) ||
      note.trim().length > 2000
    ) {
      setNoteError('請填寫原因，最多 2000 字')
      noteRef.current?.focus()
      return
    }
    setBusy(true)
    try {
      await onSave({
        kind:
          action === 'sent'
            ? 'SENT'
            : action === 'paper'
              ? 'PAPER_RETURNED'
              : (response as EventKind),
        occurred_on: date,
        ...(action === 'response' && responder.trim()
          ? { responder_name: responder.trim() }
          : {}),
        ...(action === 'response' && channel
          ? { reply_channel: channel as EventInput['reply_channel'] }
          : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      })
    } catch (failure) {
      if (
        failure instanceof Error &&
        /saved_read_failed|result_unknown/.test(failure.message)
      ) {
        setBlocked(true)
      }
      if (
        failure instanceof Error &&
        failure.message.includes('event_date_invalid')
      ) {
        setDateError(deliveryError(failure))
        document.getElementById('event-date')?.focus()
      } else {
        setError(deliveryError(failure))
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <DeliveryModal>
      <ConfirmBox
        title={title}
        role="dialog"
        modal
        asForm
        noValidate
        busy={busy}
        confirmDisabled={blocked}
        confirmLabel={busy ? '登記中…' : '確認登記'}
        onCancel={onCancel}
        onConfirm={save}
      >
        <p>
          <strong>{report.name}</strong>
          <br />
          <NoBreak>{report.document_number}</NoBreak>
        </p>
        {action === 'sent' && (
          <p className="notice">
            這是<NoBreak>版次 {report.letter}</NoBreak>{' '}
            <NoBreak>第 {report.send_no} 次送出</NoBreak>，頁尾和檔名都已印上。
            系統只記錄，不會寄出。登記後不能修改，誤登記請到
            「版次與更正紀錄」作廢這筆登記。
          </p>
        )}
        {action === 'paper' && (
          <div className="notice delivery-paper-hint">
            <p>只有業主高層退回紙本、要重新進件時才登記。</p>
            <p>
              登記後，更正出來的新版會變成
              <NoBreak>
                {report.next_letter
                  ? `版次 ${report.next_letter}`
                  : '下一個版次'}
              </NoBreak>
              。
            </p>
          </div>
        )}
        <fieldset disabled={busy}>
          {action === 'response' && (
            <fieldset className="delivery-response-options">
              <legend>
                業主回覆
                <span aria-hidden="true" className="required-mark" />
                <span className="visually-hidden">（必填）</span>
              </legend>
              {(['OWNER_ACCEPTED', 'OWNER_REJECTED'] as const).map((kind) => (
                <label key={kind}>
                  <input
                    type="radio"
                    name="owner-response"
                    value={kind}
                    required
                    aria-required="true"
                    checked={response === kind}
                    onChange={() => {
                      setResponse(kind)
                      setNote('')
                    }}
                  />
                  {response === kind ? (
                    <strong>
                      <span aria-hidden="true">✓ </span>
                      {kind === 'OWNER_ACCEPTED'
                        ? '業主接受查驗'
                        : '業主不接受查驗'}
                    </strong>
                  ) : kind === 'OWNER_ACCEPTED' ? (
                    '業主接受查驗'
                  ) : (
                    '業主不接受查驗'
                  )}
                </label>
              ))}
            </fieldset>
          )}
          <Field
            id="event-date"
            label={dateLabel}
            required
            error={keepTogether(dateError)}
          >
            <OptionalDateInput
              type="date"
              value={date}
              min={minimum ?? undefined}
              max={today}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          {action === 'response' && (
            <>
              <Field id="event-responder" label="誰回覆（選填）">
                <Input
                  value={responder}
                  maxLength={80}
                  onChange={(event) => setResponder(event.target.value)}
                />
              </Field>
              <Field id="event-channel" label="怎麼回覆（選填）">
                <select
                  value={channel}
                  onChange={(event) => setChannel(event.target.value)}
                >
                  <option value="">不填</option>
                  <option value="EMAIL">信件</option>
                  <option value="MESSAGE">訊息</option>
                  <option value="PHONE">電話</option>
                  <option value="IN_PERSON">當面</option>
                </select>
              </Field>
            </>
          )}
          {(action === 'paper' || response === 'OWNER_REJECTED') && (
            <div className="card-lines">
              {response === 'OWNER_REJECTED' && (
                <p>
                  還沒到場查，只是資料要補時用。補好重送還是
                  <NoBreak>版次 {report.letter}</NoBreak>。
                </p>
              )}
              <p>常用的（點一下帶入，可以再改）</p>
              <ChipFilter
                label="常用意見"
                wrap
                value={note}
                onChange={setNote}
                options={(action === 'paper'
                  ? ['少了出廠證明，請補上', '數量寫錯，請更正']
                  : ['少了位置圖，請補上', '照片看不清楚，請重拍']
                ).map((text) => ({ value: text, label: text }))}
              />
              <label htmlFor="event-note">
                {action === 'paper' ? '業主的意見（選填）' : '原因（必填）'}
              </label>
              <textarea
                id="event-note"
                ref={noteRef}
                value={note}
                rows={3}
                maxLength={2000}
                aria-describedby="event-note-count"
                aria-invalid={!!noteError}
                placeholder="例：少了位置圖，請補上"
                onChange={(e) => setNote(e.target.value)}
              />
              <p id="event-note-count">{note.length}／2000 字</p>
              {noteError && <Notice variant="error">{noteError}</Notice>}
            </div>
          )}
        </fieldset>
        {error && <Notice variant="error">{error}</Notice>}
        {error.includes('最新那份') && (
          <a href={report.latest_sent_href}>請到最新送出的那份登記</a>
        )}
      </ConfirmBox>
    </DeliveryModal>
  )
}
