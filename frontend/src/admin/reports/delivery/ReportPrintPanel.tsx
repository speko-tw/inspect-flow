import { formatReportDate } from '../format'
import { Notice } from '../../../ui/Notice'
import { useDeliveryDirty } from './dirtyContext'
import { useRef, useState, type ReactNode } from 'react'
import { BottomBar, Button, Field, Input, NoBreak } from '../../../components'
import { ConfirmBox } from '../../../ui/ConfirmBox'
import { DeliveryModal } from './DeliveryModal'
import { deliveryDeadline } from './ReportDeliverySection'
import {
  deliveryError,
  deliveryWriteFailure,
  taipeiToday,
  type DeliveryReport,
} from './types'

/** RPT-R46：契約尚未齊備時僅由開發範例提供回呼，不臆造正式 API。 */
export type PrintNotice = { markedOn: string; expiresOn: string }

/** 可列印通知與收回；紙本的列印及簽名仍由人員在系統外處理。 */
export function ReportPrintPanel({
  report,
  notice,
  canManage,
  onMark,
  onWithdraw,
  href,
  hasOwnerForm = true,
  secondaryActions,
  actionsHidden = false,
}: {
  report: DeliveryReport
  notice: PrintNotice | null
  canManage: boolean
  onMark: () => Promise<void>
  onWithdraw: (reason: string) => Promise<void>
  href: string
  hasOwnerForm?: boolean
  secondaryActions?: ReactNode
  actionsHidden?: boolean
}) {
  const [dialog, setDialog] = useState<'mark' | 'withdraw' | null>(null)
  const [reason, setReason] = useState('按錯了')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submitLock = useRef(false)
  const [blocked, setBlocked] = useState(false)
  const [copied, setCopied] = useState(false)
  const [fallback, setFallback] = useState(false)
  useDeliveryDirty(busy || (dialog === 'withdraw' && reason !== '按錯了'))
  const expired = Boolean(notice && notice.expiresOn < taipeiToday())
  const active = Boolean(
    notice &&
    !expired &&
    report.status === 'ISSUED' &&
    report.lifecycle === 'CURRENT' &&
    !report.paper_returned_on &&
    report.owner_response?.kind !== 'OWNER_REJECTED',
  )
  const primary = Boolean(
    report.sent_on && report.owner_response?.kind === 'OWNER_ACCEPTED',
  )
  // 待回覆已有兩個登記動作，列印保留在卡內，手機底列不增加第三顆。
  const separatePrint = Boolean(
    report.sent_on && !report.owner_response && secondaryActions,
  )
  const text =
    `請列印紙本送審：${report.name}（編號 ` +
    `${report.document_number} 版次 ${report.letter} 第 ` +
    `${report.send_no} 次送出）。報告連結：${href}`
  async function submit() {
    if (blocked || submitLock.current) return
    submitLock.current = true
    setError('')
    setBusy(true)
    try {
      await deliveryDeadline(dialog === 'mark' ? onMark() : onWithdraw(reason))
      setDialog(null)
    } catch (error) {
      const failure = deliveryWriteFailure(error)
      setError(deliveryError(failure))
      if (
        failure instanceof Error &&
        /result_unknown|saved_read_failed/.test(failure.message)
      ) {
        setBlocked(true)
      }
    } finally {
      submitLock.current = false
      setBusy(false)
    }
  }
  const markAction = (!notice || expired) &&
    !report.paper_returned_on &&
    report.owner_response?.kind !== 'OWNER_REJECTED' &&
    canManage &&
    report.status === 'ISSUED' &&
    report.lifecycle === 'CURRENT' && (
      <Button
        variant={primary && !blocked ? 'primary' : 'secondary'}
        disabled={blocked}
        onClick={() => {
          setError('')
          setDialog('mark')
        }}
      >
        可列印紙本送審
      </Button>
    )
  return (
    <section aria-label="列印通知" className="card-lines">
      <p>接受只代表同意來查，不代表合格；正式依據是紙本簽名</p>
      {active && notice && (
        <>
          <Notice variant="info" autoReveal={false}>
            已標示可列印，有效到{' '}
            <NoBreak>{formatReportDate(notice.expiresOn)}</NoBreak>。
          </Notice>
          {canManage && (
            <div className="data-table-actions">
              <Button
                disabled={blocked}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(text)
                    setCopied(true)
                  } catch {
                    setFallback(true)
                  }
                }}
              >
                複製通知文字
              </Button>
              {canManage && (
                <Button
                  disabled={blocked}
                  onClick={() => {
                    setReason('按錯了')
                    setError('')
                    setDialog('withdraw')
                  }}
                >
                  收回通知
                </Button>
              )}
              {copied && <Notice>已複製</Notice>}
            </div>
          )}
          {canManage && fallback && (
            <Field id="print-copy" label="通知文字（可全選複製）">
              <Input
                readOnly
                value={text}
                onFocus={(event) => event.target.select()}
              />
            </Field>
          )}
        </>
      )}
      {expired && notice && (
        <p>
          上一次的標示已過期（
          <NoBreak>{formatReportDate(notice.expiresOn)}</NoBreak>）。
        </p>
      )}
      {blocked && !dialog && (
        <Notice variant="error">{error}；請重新載入確認結果後再操作。</Notice>
      )}
      {separatePrint && (
        <div hidden={dialog !== null || actionsHidden}>{markAction}</div>
      )}
      <div className="card-action" hidden={dialog !== null || actionsHidden}>
        <BottomBar
          className="report-primary-actions"
          hidden={dialog !== null || actionsHidden}
        >
          {primary && secondaryActions}
          {!separatePrint && markAction}
          {!primary && secondaryActions}
        </BottomBar>
      </div>
      {dialog && (
        <DeliveryModal>
          <ConfirmBox
            modal
            role="dialog"
            asForm
            title={dialog === 'mark' ? '通知行政列印？' : '收回通知？'}
            busy={busy}
            confirmLabel={dialog === 'mark' ? '確認' : '確認收回'}
            confirmDisabled={
              blocked || (dialog === 'withdraw' && !reason.trim())
            }
            onCancel={() => setDialog(null)}
            onConfirm={submit}
          >
            {dialog === 'mark' ? (
              <>
                <p>
                  <strong>{report.name}</strong>
                </p>
                <p>
                  （{report.document_number} 版次 {report.letter} 第{' '}
                  {report.send_no} 次送出）
                </p>
                <p>
                  按下後，報告清單會標示「可列印」。系統不會寄信，也不追蹤紙本。
                </p>
                <p>標示在 14 天內有效，到期日會直接顯示日期。</p>
                {expired && (
                  <p>上一次的標示已過期，確認後會重新標示，並重新計 14 天。</p>
                )}
                {report.owner_response?.kind !== 'OWNER_ACCEPTED' && (
                  <p role="note">
                    還沒登記業主接受查驗，請先確認業主同意到場查驗。
                  </p>
                )}
                {!hasOwnerForm && (
                  <p role="note">這份報告沒有附空白業主查驗表</p>
                )}
              </>
            ) : (
              <>
                <p>清單不再標示可列印。已經印出的紙本請另外收回。</p>
                <Field id="withdraw-reason" label="原因" required>
                  <Input
                    maxLength={2000}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                  />
                </Field>
              </>
            )}
            {error && <Notice variant="error">{error}</Notice>}
          </ConfirmBox>
        </DeliveryModal>
      )}
    </section>
  )
}
