import { formatReportDate } from '../format'
import { Notice } from '../../../ui/Notice'
import type { PrintPanelRenderer } from './types'
import { useEffect, useState } from 'react'
import { BottomBar, Button, Card, NoBreak } from '../../../components'
import { ReportEventDialog } from './ReportEventDialog'
import type { DeliveryReport, EventInput } from './types'
import './delivery.css'

const REPLY_CHANNEL_LABELS = {
  EMAIL: '信件',
  MESSAGE: '訊息',
  PHONE: '電話',
  IN_PERSON: '當面',
}

/** 正式檔下載後顯示送出紀錄；由容器重讀後端結果更新狀態與徽章。 */
export function ReportDeliveryPanel({
  report,
  canManage,
  onRegister,
  historyHref,
  canReadHistory = false,
  printPanel,
  embedded = false,
  prioritizeWorkingDraft = false,
  paperReturnNoteError = false,
  allowPrintBeforeSend = false,
  showManagerGuidance = false,
  canRevise,
  managers,
  onRetryPaperReturnNote,
}: {
  printPanel?: PrintPanelRenderer
  /** 詳情頁統一在頁尾預留固定列空間，不在卡片後重複預留。 */
  embedded?: boolean
  prioritizeWorkingDraft?: boolean
  paperReturnNoteError?: boolean
  allowPrintBeforeSend?: boolean
  showManagerGuidance?: boolean
  canRevise?: boolean
  managers?: string[]
  onRetryPaperReturnNote?: () => void
  report: DeliveryReport
  canManage: boolean
  onRegister: (input: EventInput) => Promise<void>
  canReadHistory?: boolean
  historyHref: string
}) {
  const [action, setAction] = useState<'sent' | 'response' | 'paper' | null>(
    null,
  )
  const [message, setMessage] = useState('')
  const managerNames = managers
    ?.map((name) => name.trim())
    .filter(Boolean)
    .join('、')
  const canRegisterSend =
    !report.sent_on &&
    report.lifecycle === 'CURRENT' &&
    report.status === 'ISSUED'
  const canRegisterPaperReturn = Boolean(
    report.sent_on && report.is_latest_sent && !report.paper_returned_on,
  )
  const canRegisterOwnerResponse = Boolean(
    report.sent_on && report.is_latest_sent && !report.owner_response,
  )
  const managerActionLabels = [
    canRegisterSend ? '登記送出' : null,
    canRegisterPaperReturn ? '登記紙本退回' : null,
    canRegisterOwnerResponse ? '登記業主回覆' : null,
    canRevise === false &&
    report.status === 'ISSUED' &&
    report.lifecycle === 'CURRENT' &&
    !prioritizeWorkingDraft
      ? '更正'
      : null,
  ].filter((label): label is string => label !== null)
  const managerActionPhrase =
    managerActionLabels.length === 1
      ? managerActionLabels[0]
      : managerActionLabels.length > 1
        ? `${managerActionLabels.slice(0, -1).join('、')}與${managerActionLabels.at(-1)}`
        : null
  const managerGuidance = managerActionPhrase
    ? managerNames
      ? `${managerActionPhrase}，請找專案經理：${managerNames}。`
      : '請找專案經理。'
    : null
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(''), 5000)
    return () => clearTimeout(timer)
  }, [message])
  const actions = canManage && (
    <>
      {canRegisterSend && (
        <Button
          variant={prioritizeWorkingDraft ? 'secondary' : 'primary'}
          onClick={() => setAction('sent')}
        >
          登記送出
        </Button>
      )}
      {report.sent_on && report.is_latest_sent && (
        <>
          {canRegisterPaperReturn && (
            <Button onClick={() => setAction('paper')}>登記紙本退回</Button>
          )}
          {canRegisterOwnerResponse && (
            <Button
              variant={
                !report.paper_returned_on && !prioritizeWorkingDraft
                  ? 'primary'
                  : 'secondary'
              }
              onClick={() => setAction('response')}
            >
              登記業主回覆
            </Button>
          )}
        </>
      )}
      {report.sent_on && !report.is_latest_sent && (
        <a href={report.latest_sent_href}>請到最新送出的那份登記</a>
      )}
    </>
  )
  return (
    <section
      className={`report-delivery${embedded ? '' : ' report-version-panel'}`}
    >
      <Card className="card-lines">
        <h2>送出紀錄</h2>
        {!report.sent_on ? (
          <div>
            {report.lifecycle === 'SUPERSEDED_UNSENT'
              ? '未送出，已換掉。'
              : canManage
                ? '還沒登記送出。系統不會寄出檔案，請把檔案交給業主後，在這裡登記。'
                : '還沒登記送出。系統不會寄出檔案。'}
            {report.lifecycle !== 'SUPERSEDED_UNSENT' &&
              `送出前發現錯，更正後還是版次 ${report.letter}。`}
          </div>
        ) : (
          <div>
            已在 <NoBreak>{formatReportDate(report.sent_on)}</NoBreak>{' '}
            登記送出（第 {report.send_no} 次送出），
            {report.lifecycle === 'SUPERSEDED_SENT'
              ? '此版已被新版取代。'
              : report.paper_returned_on
                ? '業主高層於 '
                : report.owner_response
                  ? '已登記業主回覆。'
                  : '等業主回覆接不接受查驗。'}
            {report.paper_returned_on && (
              <>
                {report.lifecycle === 'SUPERSEDED_SENT' && '業主高層於 '}
                <NoBreak>{formatReportDate(report.paper_returned_on)}</NoBreak>
                {report.lifecycle === 'SUPERSEDED_SENT'
                  ? ' 退回紙本。'
                  : ` 退回紙本，請依退回意見更正；新版會是 ${
                      report.next_letter
                        ? `版次 ${report.next_letter}`
                        : '下一個版次'
                    }。`}
              </>
            )}
          </div>
        )}
        {report.owner_response && (
          <>
            <div>
              <strong>
                已登記：
                {report.owner_response.kind === 'OWNER_ACCEPTED'
                  ? '業主接受查驗'
                  : '業主不接受查驗'}
                （
                <NoBreak>
                  {formatReportDate(report.owner_response.occurred_on)}
                </NoBreak>
                {report.owner_response.actor_name
                  ? `，由 ${report.owner_response.actor_name} 登記`
                  : ''}
                ）
              </strong>
            </div>
            {report.owner_response.responder_name && (
              <p>回覆人：{report.owner_response.responder_name}</p>
            )}
            {report.owner_response.reply_channel && (
              <p>
                回覆方式：
                {REPLY_CHANNEL_LABELS[report.owner_response.reply_channel]}
              </p>
            )}
            {report.owner_response.note && (
              <p>原因：{report.owner_response.note}</p>
            )}
          </>
        )}
        {showManagerGuidance && managerGuidance && <p>{managerGuidance}</p>}
        {report.sent_on && report.owner_response && (
          <p>業主接受只代表同意到場查驗，不代表查驗合格。</p>
        )}
        {allowPrintBeforeSend && (
          <p>同版次業主已接受查驗，可先通知行政列印。</p>
        )}
        {report.paper_returned_on && report.paper_return_note && (
          <p>退回意見：{report.paper_return_note}</p>
        )}
        {report.paper_returned_on && paperReturnNoteError && (
          <Notice variant="error" autoReveal={false}>
            退回意見讀取失敗，請重新載入。{' '}
            <Button onClick={onRetryPaperReturnNote}>重新載入退回意見</Button>
          </Notice>
        )}
        {printPanel
          ? printPanel(actions, action !== null)
          : canManage && (
              <div className="card-action" hidden={action !== null}>
                <BottomBar
                  className="report-primary-actions"
                  hidden={action !== null}
                >
                  {actions}
                </BottomBar>
              </div>
            )}
        <>{canReadHistory && <a href={historyHref}>版次與更正紀錄</a>}</>
        {message && <Notice>{message}</Notice>}
      </Card>
      {action && (
        <ReportEventDialog
          key={action}
          action={action}
          report={report}
          onCancel={() => setAction(null)}
          onSave={async (input) => {
            await onRegister(input)
            setAction(null)
            setMessage('已登記，送出紀錄已更新')
          }}
        />
      )}
    </section>
  )
}
