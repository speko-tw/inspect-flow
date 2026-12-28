import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ReportDefaultsPanel } from './ReportDefaultsPanel'
import { ReportEventDialog } from './ReportEventDialog'
import { ReportPrintPanel } from './ReportPrintPanel'
import { formatReportDate } from '../format'
import { deliveryDeadline } from './ReportDeliverySection'
import { taipeiToday, deliveryError, deliveryWriteFailure } from './types'
import { HttpError } from '../../../http'
import { exampleReport } from './testing/fixtures'

it('只換樣板不檢查或傳送未改的起始號', () => {
  const save = vi.fn().mockResolvedValue(undefined)
  render(
    <ReportDefaultsPanel
      value={{ default_template_id: null, report_number_start: null }}
      templates={[{ id: 'demo', name: '示範', available: true }]}
      highestAssigned={5}
      canManage
      onSave={save}
    />,
  )
  fireEvent.change(screen.getByLabelText('預設報告樣板（選填）'), {
    target: { value: 'demo' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存設定' }))
  expect(save).toHaveBeenCalledWith({ default_template_id: 'demo' })
})
it('紙本退回說明只有規格的版次規則', () => {
  render(
    <ReportEventDialog
      action="paper"
      report={exampleReport}
      onSave={vi.fn()}
      onCancel={vi.fn()}
    />,
  )
  expect(screen.queryByText(/只登記業主不接受查驗/)).toBeNull()
  expect(
    screen.getByText(/只有業主高層退回紙本/).closest('.notice'),
  ).toHaveTextContent(
    '只有業主高層退回紙本、要重新進件時才登記。登記後，更正出來的新版會變成版次 B。',
  )
})
it('伺服器未允許標示不顯示列印按鈕', () => {
  render(
    <ReportPrintPanel
      report={exampleReport}
      canMark={false}
      notice={null}
      canManage
      onMark={vi.fn()}
      onWithdraw={vi.fn()}
      href="#report"
    />,
  )
  expect(screen.queryByRole('button', { name: '可列印紙本送審' })).toBeNull()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})
it('登記15秒逾時且晚成功也不誤報成功', async () => {
  vi.useFakeTimers()
  let resolve!: () => void
  const work = deliveryDeadline(
    new Promise<void>((r) => {
      resolve = r
    }),
  )
  const assertion = expect(work).rejects.toThrow('result_unknown')
  await vi.advanceTimersByTimeAsync(15000)
  await assertion
  resolve()
})
it.each(['UTC', 'America/Los_Angeles'])(
  'UTC16:30轉台北日期不受%s影響',
  (zone) => {
    vi.stubEnv('TZ', zone)
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-25T16:30:00Z'))
    expect(taipeiToday()).toBe('2026-12-26')
    expect(formatReportDate('2026-12-25T16:30:00Z')).toBe('2026/12/26')
  },
)
it.each([
  'report.NOT_LATEST_SENT',
  'report.event_already_voided',
  'report.event_date_invalid',
  'report.void_blocked_by_later_issue',
  'field.invalid',
])('4xx %s不是連線逾時', (code) => {
  const error = new HttpError(409, code)
  expect(deliveryError(deliveryWriteFailure(error))).not.toMatch(
    /逾時|尚未確認/,
  )
})

it('查閱清單正式徽章不透過顏色透露內部不接受狀態', async () => {
  const { MemoryRouter } = await import('react-router')
  const { ReportList } = await import('../ReportList')
  render(
    <MemoryRouter>
      <ReportList
        projectId="p1"
        canReadHistory={false}
        canReadWorking={false}
        message=""
        records={[
          {
            ...exampleReport,
            viewer_project_role: 'viewer',
            revision: 1,
            preview_stale: false,
            last_attempt: null,
            owner_response: {
              kind: 'OWNER_REJECTED',
              occurred_on: '2026-12-24',
            },
          },
        ]}
      />
    </MemoryRouter>,
  )
  expect(screen.getByText('正式')).toHaveClass('badge-success')
  expect(screen.queryByText(/最近回覆：|業主不接受查驗/)).toBeNull()
})

it.each([
  ['report.event_date_invalid', '日期不在可登記範圍內'],
  ['report.template_unavailable', '這份報告樣板已無法使用，請重新選擇'],
  ['field.invalid', '起始號只能往上調，請重新確認'],
])('4xx %s優先顯示具體原因', (code, message) => {
  const error = new HttpError(422, code)
  expect(deliveryError(deliveryWriteFailure(error))).toBe(message)
})
it('未知4xx保留一般拒絕訊息', () => {
  expect(
    deliveryError(deliveryWriteFailure(new HttpError(422, 'unknown'))),
  ).toBe('這次操作已被拒絕，請重新確認資料')
})
