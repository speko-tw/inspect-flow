import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ReportEventDialog } from './ReportEventDialog'
import { ReportPrintPanel } from './ReportPrintPanel'
import {
  ReportDeliverySection,
  saveDeliveryEvent,
} from './ReportDeliverySection'
import { exampleReport } from './testing/fixtures'
import * as api from '../api'
import contract from '../fixtures/report-v2-contract.json'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('伺服器允許可列印且快速連送只寫一次', async () => {
  let finish!: () => void
  const onMark = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      }),
  )
  render(
    <ReportPrintPanel
      canMark
      report={exampleReport}
      notice={null}
      canManage
      onMark={onMark}
      onWithdraw={vi.fn()}
      href="https://example.test/report"
      hasOwnerForm={false}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '通知行政列印' }))
  const dialog = screen.getByRole('dialog', { name: '通知行政列印？' })
  expect(
    screen.queryByText('標示在 14 天內有效，到期日會直接顯示日期。'),
  ).toBeNull()
  expect(screen.queryByText(/還沒登記業主接受查驗/)).toBeNull()
  expect(screen.getByText('這份報告沒有附空白業主查驗表')).toBeVisible()
  fireEvent.submit(dialog)
  fireEvent.submit(dialog)
  expect(onMark).toHaveBeenCalledOnce()
  await act(async () => finish())
})

it('過期可以直接重新標示，沒有日期輸入且不用先收回', async () => {
  const onMark = vi.fn().mockResolvedValue(undefined)
  render(
    <ReportPrintPanel
      canMark
      report={{
        ...exampleReport,
        sent_on: '2026-12-24',
        owner_response: { kind: 'OWNER_ACCEPTED', occurred_on: '2026-12-24' },
      }}
      notice={{ markedOn: '2020-01-01', expiresOn: '2020-01-15' }}
      canManage
      onMark={onMark}
      onWithdraw={vi.fn()}
      href="https://example.test/report"
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '通知行政列印' }))
  expect(screen.getByText(/重新計 14 天/)).toBeVisible()
  expect(document.querySelector('input[type="date"]')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '確認' }))
  await waitFor(() => expect(onMark).toHaveBeenCalledOnce())
})

it('通知顯示到期日期，剪貼簿不可用時可全選複製；不洩漏查驗內容', async () => {
  vi.stubGlobal(
    'navigator',
    Object.create(navigator, {
      clipboard: { value: undefined, configurable: true },
    }),
  )
  render(
    <ReportPrintPanel
      canMark
      report={exampleReport}
      notice={{ markedOn: '2026-12-27', expiresOn: '2099-01-10' }}
      canManage
      onMark={vi.fn()}
      onWithdraw={vi.fn()}
      href="https://example.test/report"
    />,
  )
  expect(screen.getByRole('button', { name: '複製通知文字' })).toHaveClass(
    'btn-primary',
  )
  expect(screen.getByText(/系統不會通知行政/)).toBeVisible()
  expect(screen.getByText(/請複製通知文字，傳給行政/)).toBeVisible()
  expect(screen.getByText('2099/01/10')).toBeVisible()
  expect(
    screen.getByRole('button', { name: '複製通知文字' }).parentElement,
  ).toHaveClass('report-print-actions')
  fireEvent.click(screen.getByRole('button', { name: '複製通知文字' }))
  const copy = await screen.findByRole('textbox', {
    name: '通知文字（可全選複製）',
  })
  expect((copy as HTMLInputElement).value).toContain(
    'https://example.test/report',
  )
  expect((copy as HTMLInputElement).value).toContain(
    exampleReport.document_number,
  )
  expect((copy as HTMLInputElement).value).not.toMatch(/嚴重|實測|不符合/)
})

it('查閱角色沒有標示或收回入口', () => {
  render(
    <ReportPrintPanel
      canMark
      report={exampleReport}
      notice={null}
      canManage={false}
      onMark={vi.fn()}
      onWithdraw={vi.fn()}
      href="https://example.test/report"
    />,
  )
  expect(screen.queryByRole('button')).toBeNull()
})

it('寫入成功重讀失敗必須明說，關閉對話框也不能再次登記', async () => {
  vi.spyOn(api, 'reportHistory').mockResolvedValue({
    items: [],
    next_cursor: null,
  })
  const write = vi.spyOn(api, 'registerReportEvent').mockResolvedValue({})
  vi.spyOn(api, 'getReport').mockRejectedValue(new TypeError('offline'))
  const detail = {
    ...contract.detail,
    sent_on: null,
    can_issue: true,
    can_revise: true,
  } as unknown as api.ReportDetail
  render(
    <ReportDeliverySection
      detail={detail}
      projectId="demo"
      archived={false}
      onChanged={vi.fn()}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '登記送出' }))
  fireEvent.click(screen.getByRole('button', { name: '確認登記' }))
  expect(await screen.findByText(/已登記，但最新內容讀不到/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  expect(screen.queryByRole('button', { name: '登記送出' })).toBeNull()
  expect(screen.getByRole('button', { name: '重新載入確認' })).toBeVisible()
  expect(write).toHaveBeenCalledOnce()
})

it('傳輸失敗不聲稱未寫入，不盲目重送', async () => {
  const write = vi
    .spyOn(api, 'registerReportEvent')
    .mockRejectedValue(new TypeError('offline'))
  await expect(
    saveDeliveryEvent('demo', 'report', {
      kind: 'SENT',
      occurred_on: '2026-12-27',
    }),
  ).rejects.toThrow('result_unknown')
  expect(write).toHaveBeenCalledOnce()
})

it('回覆人與方式選填，填入時沿用相同登記端點的正式欄位', async () => {
  const save = vi.fn().mockResolvedValue(undefined)
  render(
    <ReportEventDialog
      action="response"
      report={{
        ...exampleReport,
        sent_on: '2026-12-24',
        is_latest_sent: true,
      }}
      onSave={save}
      onCancel={vi.fn()}
    />,
  )
  fireEvent.click(screen.getByRole('radio', { name: '業主接受查驗' }))
  fireEvent.change(screen.getByRole('textbox', { name: '誰回覆（選填）' }), {
    target: { value: 'DEMO' },
  })
  fireEvent.change(
    screen.getByRole('combobox', { name: '怎麼回覆（選填）' }),
    {
      target: { value: 'PHONE' },
    },
  )
  fireEvent.click(screen.getByRole('button', { name: '確認登記' }))
  await waitFor(() => expect(save).toHaveBeenCalledOnce())
  expect(save.mock.calls[0]![0]).toMatchObject({
    kind: 'OWNER_ACCEPTED',
    responder_name: 'DEMO',
    reply_channel: 'PHONE',
  })
})

it('紙本退回先日期、常用意見、選填意見，選中後仍只有一顆主按鈕', () => {
  render(
    <ReportEventDialog
      action="paper"
      report={{
        ...exampleReport,
        sent_on: '2026-12-24',
        is_latest_sent: true,
      }}
      onSave={vi.fn()}
      onCancel={vi.fn()}
    />,
  )
  const date = screen.getByLabelText(/退回日期/)
  const presets = screen.getByRole('group', { name: '常用意見' })
  const note = screen.getByRole('textbox', { name: '業主的意見（選填）' })
  expect(
    date.compareDocumentPosition(presets) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
  expect(
    presets.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
  expect(note).not.toBeRequired()
  fireEvent.click(screen.getByRole('button', { name: '少了出廠證明，請補上' }))
  expect(
    screen.getByRole('dialog').querySelectorAll('.btn-primary'),
  ).toHaveLength(1)
})

it('可列印篩選數字與可見系列一致，不計已作廢及被取代版', async () => {
  const { ReportList } = await import('../ReportList')
  const { MemoryRouter } = await import('react-router')
  const base = contract.detail as unknown as api.ReportDetail
  render(
    <MemoryRouter>
      <ReportList
        projectId={contract.detail.project_id}
        printReadyCount={1}
        canReadHistory
        canReadWorking
        message=""
        records={[
          { ...base, id: 'current', series_id: 'one', print_ready: true },
          { ...base, id: 'old', series_id: 'one', status: 'SUPERSEDED' },
          {
            ...base,
            id: 'cancelled',
            series_id: 'two',
            status: 'CANCELLED',
            print_ready: true,
          },
          {
            ...base,
            id: 'other',
            series_id: 'three',
            name: '另一份報告',
            print_ready: false,
          },
        ]}
      />
    </MemoryRouter>,
  )
  expect(screen.getByRole('button', { name: '全部，2 份' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '可列印，1 份' }))
  expect(screen.queryByText('另一份報告')).not.toBeInTheDocument()
  expect(screen.getAllByRole('row')).toHaveLength(2)
})

it('預設值寫入逾時後保留內容並禁止盲目重送', async () => {
  const { ReportDefaultsPanel } = await import('./ReportDefaultsPanel')
  const { exampleDefaults, exampleTemplates, exampleHighestAssigned } =
    await import('./testing/fixtures')
  const save = vi.fn().mockRejectedValue(new Error('result_unknown'))
  render(
    <ReportDefaultsPanel
      value={exampleDefaults}
      templates={exampleTemplates}
      highestAssigned={exampleHighestAssigned}
      canManage
      onSave={save}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '儲存設定' }))
  await screen.findByRole('alert')
  expect(screen.getByRole('button', { name: '儲存設定' })).toBeDisabled()
  expect(save).toHaveBeenCalledOnce()
})

it('列印回呼斷線時不假設未寫入，關閉後仍禁止再次標示', async () => {
  const mark = vi.fn().mockRejectedValue(new TypeError('offline'))
  render(
    <ReportPrintPanel
      canMark
      report={exampleReport}
      notice={null}
      canManage
      onMark={mark}
      onWithdraw={vi.fn()}
      href="https://example.test/report"
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '通知行政列印' }))
  fireEvent.click(screen.getByRole('button', { name: /^確認$/ }))
  await screen.findAllByRole('alert')
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  expect(screen.getByRole('button', { name: '通知行政列印' })).toBeDisabled()
  expect(mark).toHaveBeenCalledOnce()
})

it.each(['cancel', 'confirm'] as const)(
  '完整詳情頁 %s 關閉列印框後會還原背景，兄弟區塊 key 不重複',
  async (action) => {
    const { useState } = await import('react')
    const { createMemoryRouter, RouterProvider } = await import('react-router')
    const { ReportDetailView } = await import('../ReportDetailView')
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {})
    const back = vi.fn()
    const detail = {
      ...contract.detail,
      working: null,
      has_working_revision: false,
      can_revise: true,
      can_issue: true,
      can_read_history: true,
      owner_response: { kind: 'OWNER_ACCEPTED', occurred_on: '2026-12-24' },
    } as unknown as api.ReportDetail
    vi.spyOn(api, 'reportHistory').mockResolvedValue({
      items: [],
      next_cursor: null,
    })
    function FullDetail() {
      const [notice, setNotice] = useState<
        import('./ReportPrintPanel').PrintNotice | null
      >(null)
      return (
        <ReportDetailView
          detail={detail}
          projectId={contract.detail.project_id}
          canGenerate
          busy={false}
          generating={false}
          failure={null}
          error=""
          message=""
          generatedTick={0}
          revisionMessage=""
          onGenerate={vi.fn()}
          onEditForm={vi.fn()}
          onReselect={vi.fn()}
          onBack={back}
          onChanged={vi.fn()}
          onOpen={vi.fn()}
          onBusyChange={vi.fn()}
          archived={false}
          onArchived={vi.fn()}
          onUncertainChange={vi.fn()}
          printPanel={(actions, hidden) => (
            <ReportPrintPanel
              canMark
              secondaryActions={actions}
              actionsHidden={hidden}
              report={{
                ...exampleReport,
                sent_on: '2026-12-22',
                owner_response: {
                  kind: 'OWNER_ACCEPTED',
                  occurred_on: '2026-12-24',
                },
              }}
              notice={notice}
              canManage
              onMark={async () =>
                setNotice({ markedOn: '2026-12-27', expiresOn: '2099-01-01' })
              }
              onWithdraw={vi.fn()}
              href="https://example.test/report"
            />
          )}
        />
      )
    }
    const { container } = render(
      <RouterProvider
        router={createMemoryRouter([{ path: '*', element: <FullDetail /> }])}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '通知行政列印' }))
    await screen.findByRole('dialog', { name: '通知行政列印？' })
    expect(container).toHaveAttribute('inert')
    fireEvent.click(
      screen.getByRole('button', {
        name: action === 'cancel' ? '取消' : '確認',
      }),
    )
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: '通知行政列印？' }),
      ).toBeNull(),
    )
    expect(container).not.toHaveAttribute('inert')
    fireEvent.click(screen.getByRole('button', { name: '← 返回報告清單' }))
    expect(back).toHaveBeenCalledOnce()
    expect(
      consoleError.mock.calls.some((args) =>
        String(args[0]).includes('same key'),
      ),
    ).toBe(false)
  },
)

it('清單只顯示可準確命名的照片數，不把內部項目數當查驗單張數', async () => {
  const { MemoryRouter } = await import('react-router')
  const { ReportList } = await import('../ReportList')
  const record = contract.list.items[0] as unknown as api.ReportRecord
  const { rerender } = render(
    <MemoryRouter>
      <ReportList
        projectId="demo"
        canReadHistory
        canReadWorking
        canCreate
        records={[{ ...record, content: { items: 18, photos: 42 } }]}
        message=""
      />
    </MemoryRouter>,
  )
  expect(screen.getByText(/共 1 份報告，1 份待核發/)).toBeVisible()
  expect(screen.getByText('42 張照片')).toBeVisible()
  expect(screen.queryByText(/18/)).toBeNull()
  rerender(
    <MemoryRouter>
      <ReportList
        projectId="demo"
        canReadHistory
        canReadWorking
        records={[{ ...record, content: { items: 18, photos: 42 } }]}
        message=""
      />
    </MemoryRouter>,
  )
  expect(screen.getByText('42 張照片')).toBeVisible()
})

it('已接受卡片僅顯示現況，版次規則移到紙本退回對話框', async () => {
  const { ReportDeliveryPanel } = await import('./ReportDeliveryPanel')
  render(
    <ReportDeliveryPanel
      report={{
        ...exampleReport,
        sent_on: '2026-12-22',
        is_latest_sent: true,
        owner_response: {
          kind: 'OWNER_ACCEPTED',
          occurred_on: '2026-12-24',
        },
      }}
      canManage
      onRegister={vi.fn()}
      historyHref="/history"
    />,
  )
  expect(screen.queryByText(/只登記業主不接受查驗/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '登記紙本退回' }))
  expect(screen.queryByText(/只登記業主不接受查驗/)).toBeNull()
  expect(screen.getByText(/只有業主高層退回紙本/)).toBeVisible()
})

it('未回覆時底列只保留退回與回覆，列印次要操作留在卡內', async () => {
  const { ReportDeliveryPanel } = await import('./ReportDeliveryPanel')
  const report = {
    ...exampleReport,
    sent_on: '2026-12-22',
    is_latest_sent: true,
  }
  render(
    <ReportDeliveryPanel
      report={report}
      canManage
      onRegister={vi.fn()}
      historyHref="/history"
      printPanel={(actions, hidden) => (
        <ReportPrintPanel
          canMark
          report={report}
          notice={null}
          canManage
          onMark={async () => {}}
          onWithdraw={async () => {}}
          href="https://example.test/report"
          secondaryActions={actions}
          actionsHidden={hidden}
        />
      )}
    />,
  )
  const reply = screen.getByRole('button', { name: '登記業主回覆' })
  const bar = reply.closest<HTMLElement>('[data-bottom-bar]')!
  expect(within(bar).getAllByRole('button')).toHaveLength(2)
  expect(bar).not.toContainElement(
    screen.getByRole('button', { name: '通知行政列印' }),
  )
})
