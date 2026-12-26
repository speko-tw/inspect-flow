import { useEffect, useState, type ReactNode } from 'react'
import { BottomBar, Button, Card, Tag, NoBreak } from '../../../components'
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
}: {
  printPanel?: ReactNode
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
  return (
    <section className="report-delivery">
      <Card>
        <h2>送出紀錄</h2>
        {!report.sent_on ? (
          <p>
            還沒登記送出。系統不會寄出檔案，請把檔案交給業主後，在這裡登記。
            送出前發現錯，更正後還是版次 {report.letter}。
          </p>
        ) : (
          <p>
            已在 {report.sent_on} 登記送出（第 {report.send_no} 次送出），
            {report.owner_response
              ? '已登記業主回覆。'
              : '等業主回覆接不接受查驗。'}
          </p>
        )}
        {report.owner_response && (
          <Tag>
            已登記：
            {report.owner_response.kind === 'OWNER_ACCEPTED'
              ? '業主接受查驗'
              : '業主不接受查驗'}
          </Tag>
        )}
        {report.owner_response && (
          <p>
            （{report.owner_response.occurred_on}，
            {report.owner_response.actor_name ?? '專案經理'}登記）
            {report.owner_response.note &&
              `；原因：${report.owner_response.note}`}
          </p>
        )}
        {report.paper_returned_on && (
          <p>
            業主高層已於 {report.paper_returned_on} 退回紙本，
            更正出來的新版會是
            {report.next_letter ? `版次 ${report.next_letter}` : '下一個版次'}
            。
          </p>
        )}
        {report.sent_on &&
          report.is_latest_sent &&
          canManage &&
          (!report.paper_returned_on || !report.owner_response) && (
            <div>
              <p>
                只登記業主不接受查驗：更正仍是
                <NoBreak>版次 {report.letter}</NoBreak>。
              </p>
              <p>
                只有業主高層紙本退回，更正後才換成
                <NoBreak>
                  {report.next_letter
                    ? `版次 ${report.next_letter}`
                    : '下一個版次'}
                </NoBreak>
                。
              </p>
            </div>
          )}
        {printPanel}
        {canManage && (
          <BottomBar hidden={action !== null}>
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
                  <Button onClick={() => setAction('paper')}>
                    登記紙本退回
                  </Button>
                )}
                {!report.owner_response && (
                  <Button
                    variant="primary"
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
          </BottomBar>
        )}
        {!canManage && <p>只有專案經理可以登記。</p>}
        <>{canReadHistory && <a href={historyHref}>版次與更正紀錄</a>}</>
        {message && <p role="status">{message}</p>}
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
