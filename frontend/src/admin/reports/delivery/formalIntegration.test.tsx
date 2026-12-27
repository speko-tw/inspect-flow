import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import * as api from '../api'
import * as catalog from '../ReportTemplateApi'
import {
  ReportDeliverySection,
  saveDeliveryEvent,
  reportPrintNotice,
} from './ReportDeliverySection'
import { ReportDefaultsSection } from './ReportDefaultsSection'
import { ReportDetailView } from '../ReportDetailView'
import contract from '../fixtures/report-v2-contract.json'
import { HttpError } from '../../../http'

const detail = {
  ...contract.detail,
  preview_form: null,
  viewer_project_role: 'manager',
  lifecycle: 'CURRENT',
  print_ready: false,
  print_action: {
    can_mark: true,
    reason: null,
    accepted_on: '2026-12-24',
    accepted_by_name: '示範經理',
    event_id: null,
    expires_on: null,
  },
} as api.ReportDetail
function route(element: React.ReactNode) {
  return render(
    <RouterProvider router={createMemoryRouter([{ path: '/', element }])} />,
  )
}
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})
it('正式容器送PRINT_READY不附日期，重讀後採伺服器資格與到期日', async () => {
  const marked = {
    ...detail,
    print_ready: true,
    print_ready_on: '2026-12-24',
    print_action: {
      ...detail.print_action!,
      can_mark: false,
      event_id: 'print1',
      expires_on: '2099-01-07',
    },
  }
  const register = vi.spyOn(api, 'registerReportEvent').mockResolvedValue({})
  vi.spyOn(api, 'getReport').mockResolvedValue(marked)
  vi.spyOn(api, 'reportHistory').mockResolvedValue({
    items: [],
    next_cursor: null,
  })
  const changed = vi.fn()
  route(
    <ReportDeliverySection
      detail={detail}
      projectId="p1"
      archived={false}
      onChanged={changed}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '可列印紙本送審' }))
  fireEvent.click(screen.getByRole('button', { name: '確認' }))
  await waitFor(() =>
    expect(register).toHaveBeenCalledWith('p1', detail.id, {
      kind: 'PRINT_READY',
    }),
  )
  await waitFor(() => expect(changed).toHaveBeenCalledWith(marked))
})
it('正式設定讀取與PATCH只送已改樣板，起始號null不擋儲存', async () => {
  vi.spyOn(api, 'getReportDefaults').mockResolvedValue({
    default_template_id: null,
    report_number_start: null,
  })
  vi.spyOn(catalog, 'listTemplates').mockResolvedValue({
    items: [
      {
        id: 'demo',
        name: '示範樣板',
        description: '',
        is_builtin: false,
        active_version_id: 'v1',
      },
    ],
  })
  const save = vi.spyOn(api, 'patchReportDefaults').mockResolvedValue({
    default_template_id: 'demo',
    report_number_start: null,
  })
  route(<ReportDefaultsSection projectId="p1" canManage />)
  fireEvent.change(await screen.findByLabelText('預設報告樣板（選填）'), {
    target: { value: 'demo' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存設定' }))
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith('p1', { default_template_id: 'demo' }),
  )
})
it('別人先登記409重讀顯示最新登記者，錯誤不當逾時', async () => {
  vi.spyOn(api, 'reportHistory').mockResolvedValue({
    items: [],
    next_cursor: null,
  })
  vi.spyOn(api, 'registerReportEvent').mockRejectedValue(
    new HttpError(409, 'report.print_ready_already_registered'),
  )
  vi.spyOn(api, 'fetchReportEvents').mockResolvedValue({
    items: [
      {
        id: 'other-print',
        kind: 'PRINT_READY',
        created_at: '2026-12-24T02:00:00Z',
        occurred_on: '2026-12-24',
        actor_name: '示範登記者',
        note: null,
        audience: 'INTERNAL',
        file: { downloadable: false, name: null },
      },
    ],
    next_cursor: null,
  })
  const latest = {
    ...detail,
    owner_response: {
      kind: 'OWNER_ACCEPTED' as const,
      occurred_on: '2026-12-24',
      actor_name: '示範登記者',
    },
  }
  const read = vi.spyOn(api, 'getReport').mockResolvedValue(latest)
  const changed = vi.fn()
  route(
    <ReportDeliverySection
      detail={detail}
      projectId="p1"
      archived={false}
      onChanged={changed}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '可列印紙本送審' }))
  fireEvent.click(screen.getByRole('button', { name: '確認' }))
  await waitFor(() => expect(read).toHaveBeenCalledOnce())
  expect(changed).toHaveBeenCalledWith(latest)
  expect(
    await screen.findByText('示範登記者已登記，已重新讀取最新資料。'),
  ).toBeVisible()
  expect(
    screen
      .getAllByRole('alert')
      .every((node) => !node.textContent?.includes('連線逾時')),
  ).toBe(true)
})
it('登記API真實等待15秒後結果未知，不執行後續重讀', async () => {
  vi.useFakeTimers()
  vi.spyOn(api, 'registerReportEvent').mockImplementation(
    () => new Promise(() => {}),
  )
  const read = vi.spyOn(api, 'getReport')
  const task = saveDeliveryEvent('p1', detail.id, { kind: 'PRINT_READY' })
  const assertion = expect(task).rejects.toThrow('result_unknown')
  await vi.advanceTimersByTimeAsync(15000)
  await assertion
  expect(read).not.toHaveBeenCalled()
})
it.each([undefined, 'viewer', 'unknown'])(
  '角色%s即使歷程權限true也只給正式下載，不露登記人狀態',
  (role) => {
    const viewer = {
      ...detail,
      viewer_project_role: role,
      can_read_history: true,
      print_ready: true,
      print_ready_on: '2026-12-24',
      issued_by_name: '不應顯示的登記者',
      issued_downloads: { pdf: '/demo.pdf', docx: '/demo.docx' },
    }
    route(
      <ReportDetailView
        detail={viewer}
        projectId="p1"
        canGenerate={false}
        busy={false}
        generating={false}
        failure={null}
        error=""
        message=""
        revisionMessage=""
        generatedTick={0}
        onBusyChange={vi.fn()}
        onArchived={vi.fn()}
        onUncertainChange={vi.fn()}
        onGenerate={vi.fn()}
        onEditForm={vi.fn()}
        onReselect={vi.fn()}
        onBack={vi.fn()}
        archived={false}
        onChanged={vi.fn()}
        onOpen={vi.fn()}
      />,
    )
    expect(screen.getByRole('link', { name: '下載 PDF' })).toBeVisible()
    expect(screen.getByText(/專案經理已在/)).toHaveTextContent('2026/12/24')
    expect(
      screen.queryByText(/不應顯示的登記者|等業主|已登記|核發人/),
    ).toBeNull()
    expect(screen.queryByRole('button', { name: '更正這份報告' })).toBeNull()
    expect(screen.queryByRole('link', { name: '版次與更正紀錄' })).toBeNull()
  },
)

it('唯讀角色沒有print_action仍顯示規格14天到期日，不新增API欄位', () => {
  expect(
    reportPrintNotice({
      ...detail,
      print_action: undefined,
      print_ready: true,
      print_ready_on: '2026-12-23',
    }),
  ).toEqual({ markedOn: '2026-12-23', expiresOn: '2027-01-06' })
})

it('已有工作版不以can_revise=false誤擋經理登記送出', () => {
  vi.spyOn(api, 'reportHistory').mockResolvedValue({
    items: [],
    next_cursor: null,
  })
  route(
    <ReportDeliverySection
      detail={{
        ...detail,
        can_revise: false,
        can_issue: true,
        sent_on: null,
        owner_response: null,
        print_action: { ...detail.print_action!, can_mark: false },
      }}
      projectId="p1"
      archived={false}
      onChanged={vi.fn()}
    />,
  )
  expect(screen.getByRole('button', { name: '登記送出' })).toBeVisible()
  expect(screen.queryByRole('button', { name: '可列印紙本送審' })).toBeNull()
})

it('收回已被別人收回的通知時，不把送出者誤認成這次操作者', async () => {
  const view: api.ReportDetail = {
    ...detail,
    print_ready: true,
    print_ready_on: '2026-12-24',
    sent_by_name: '示範送出者',
    owner_response: { kind: 'OWNER_ACCEPTED', occurred_on: '2026-12-24' },
    print_action: {
      ...detail.print_action!,
      can_mark: false,
      event_id: 'print1',
      expires_on: '2099-01-07',
    },
  }
  vi.spyOn(api, 'reportHistory').mockResolvedValue({
    items: [],
    next_cursor: null,
  })
  vi.spyOn(api, 'voidReportEvent').mockRejectedValue(
    new HttpError(409, 'report.event_already_voided'),
  )
  const read = vi.spyOn(api, 'getReport').mockResolvedValue({
    ...view,
    print_ready: false,
    print_ready_on: null,
    print_action: null,
  })
  const events = vi.spyOn(api, 'fetchReportEvents').mockResolvedValue({
    items: [
      {
        id: 'sent',
        kind: 'SENT',
        occurred_on: '2026-12-22',
        created_at: '2026-12-22T01:00:00Z',
        actor_name: '示範送出者',
        note: null,
        audience: 'EXTERNAL',
        file: { downloadable: false, name: null },
      },
    ],
    next_cursor: null,
  })
  route(
    <ReportDeliverySection
      detail={view}
      projectId="p1"
      archived={false}
      onChanged={vi.fn()}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '收回通知' }))
  fireEvent.click(screen.getByRole('button', { name: '確認收回' }))
  expect(await screen.findByText('這筆已經收回了')).toBeVisible()
  expect(read).toHaveBeenCalledOnce()
  expect(events).not.toHaveBeenCalled()
  expect(
    screen.queryByText('示範送出者已登記，已重新讀取最新資料。'),
  ).toBeNull()
})

it('設定起始號遭422欄位錯誤時聚焦數字欄並保留輸入', async () => {
  vi.spyOn(api, 'getReportDefaults').mockResolvedValue({
    default_template_id: null,
    report_number_start: 100,
    highest_assigned_number: 100,
  })
  vi.spyOn(catalog, 'listTemplates').mockResolvedValue({ items: [] })
  const error = new HttpError(422, 'request.validation_failed')
  error.fields = [{ path: '/report_number_start', code: 'field.invalid' }]
  vi.spyOn(api, 'patchReportDefaults').mockRejectedValue(error)
  route(<ReportDefaultsSection projectId="p1" canManage />)
  const start = await screen.findByLabelText('編號起始號（選填）')
  fireEvent.change(start, { target: { value: '101' } })
  fireEvent.click(screen.getByRole('button', { name: '儲存設定' }))
  expect(await screen.findByText('起始號只能往上調，請重新確認')).toBeVisible()
  await waitFor(() => expect(start).toHaveFocus())
  expect(start).toHaveValue(101)
  expect(start).toHaveAttribute('aria-invalid', 'true')
})
