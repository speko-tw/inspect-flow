import { formatReportDate } from '../format'
import { Notice } from '../../../ui/Notice'
import type { PrintPanelRenderer } from './types'
import { useEffect, useState } from 'react'
import { BottomBar, Button, Card, NoBreak } from '../../../components'
import { ReportEventDialog } from './ReportEventDialog'
import type { DeliveryReport, EventInput } from './types'
import './delivery.css'

/** F3 將此卡放在檔案卡上方；由容器重讀後端結果更新狀態與徽章。 */
export function ReportDeliveryPanel({
  report,
  canManage,
  onRegister,
  historyHref,
  canReadHistory = false,
  printPanel,
  embedded = false,
}: {
  printPanel?: PrintPanelRenderer
  /** 詳情頁統一在頁尾預留固定列空間，不在卡片後重複預留。 */
  embedded?: boolean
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
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(''), 5000)
    return () => clearTimeout(timer)
  }, [message])
  const actions = canManage && (
    <>
      {!report.sent_on &&
        report.lifecycle === 'CURRENT' &&
        report.status === 'ISSUED' && (
          <Button variant="primary" onClick={() => setAction('sent')}>
            登記送出
          </Button>
        )}
      {report.sent_on && report.is_latest_sent && (
        <>
          {!report.paper_returned_on && (
            <Button onClick={() => setAction('paper')}>登記紙本退回</Button>
          )}
          {!report.owner_response && (
            <Button variant="primary" onClick={() => setAction('response')}>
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
            還沒登記送出。系統不會寄出檔案，請把檔案交給業主後，在這裡登記。
            送出前發現錯，更正後還是版次 {report.letter}。
          </div>
        ) : (
          <div>
            已在 <NoBreak>{formatReportDate(report.sent_on)}</NoBreak>{' '}
            登記送出（第 {report.send_no} 次送出），
            {report.owner_response
              ? '已登記業主回覆。'
              : '等業主回覆接不接受查驗。'}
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
                  ? `，${report.owner_response.actor_name}登記`
                  : ''}
                ）
              </strong>
            </div>
            {report.owner_response.note && (
              <p>原因：{report.owner_response.note}</p>
            )}
          </>
        )}
        {!printPanel && (
          <p>接受只代表同意來查，不代表合格；正式依據是紙本簽名</p>
        )}
        {report.paper_returned_on && (
          <div>
            業主高層已於{' '}
            <NoBreak>{formatReportDate(report.paper_returned_on)}</NoBreak>{' '}
            退回紙本， 更正出來的新版會是
            {report.next_letter ? `版次 ${report.next_letter}` : '下一個版次'}
            。
          </div>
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
        {!canManage && <p>只有專案經理可以登記。</p>}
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
