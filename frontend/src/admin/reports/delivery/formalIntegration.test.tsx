import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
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
    items: [
      {
        report_id: detail.id,
        revision: 1,
        letter: 'A',
        status: 'ISSUED',
        lifecycle: 'CURRENT',
        issued_by_name: '示範經理',
        issued_at: '2026-12-19T02:00:00Z',
        sent_on: '2026-12-20',
        revision_note: null,
      },
    ],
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
  fireEvent.click(screen.getByRole('button', { name: '通知行政列印' }))
  fireEvent.click(screen.getByRole('button', { name: '確認' }))
  await waitFor(() =>
    expect(register).toHaveBeenCalledWith('p1', detail.id, {
      kind: 'PRINT_READY',
    }),
  )
  await waitFor(() => expect(changed).toHaveBeenCalledWith(marked))
})
function mockLatestSentReport() {
  vi.spyOn(api, 'reportHistory').mockResolvedValue({
    items: [
      {
        report_id: detail.id,
        revision: detail.revision,
        letter: 'A',
        status: 'ISSUED',
        lifecycle: 'CURRENT',
        issued_by_name: 'DEMO 經理',
        issued_at: '2026-12-19T02:00:00Z',
        sent_on: detail.sent_on ?? '2026-12-20',
        revision_note: null,
      },
    ],
    next_cursor: null,
  })
}

it('尚未登記業主回覆時不顯示接受查驗提醒', async () => {
  mockLatestSentReport()
  const notAccepted = {
    ...detail,
    owner_response: null,
    print_action: {
      ...detail.print_action!,
      can_mark: false,
      accepted_on: null,
      accepted_by_name: null,
    },
  }
  route(
    <ReportDeliverySection
      detail={notAccepted}
      projectId="p1"
      archived={false}
      onChanged={vi.fn()}
    />,
  )
  await screen.findByRole('button', { name: '登記業主回覆' })
  expect(screen.queryByText(/接受只代表/)).toBeNull()
})

it('未送出的新版本只顯示先通知行政列印的原因', () => {
  const unsent: api.ReportDetail = {
    ...detail,
    status: 'ISSUED',
    lifecycle: 'CURRENT',
    sent_on: null,
    owner_response: null,
    print_action: {
      ...detail.print_action!,
      can_mark: true,
      accepted_on: '2026-12-24',
      accepted_by_name: 'DEMO 經理',
    },
  }
  route(
    <ReportDeliverySection
      detail={unsent}
      projectId="p1"
      archived={false}
      onChanged={vi.fn()}
    />,
  )
  expect(
    screen.getByText('同版次業主已接受查驗，可先通知行政列印。'),
  ).toBeVisible()
  expect(screen.queryByText(/業主接受只代表/)).toBeNull()
})

it('封存時不顯示可先通知行政列印的引導', async () => {
  route(
    <ReportDeliverySection
      detail={{
        ...detail,
        sent_on: null,
        owner_response: null,
        print_action: { ...detail.print_action!, can_mark: true },
      }}
      projectId="p1"
      archived
      onChanged={vi.fn()}
    />,
  )
  expect(
    screen.queryByText('同版次業主已接受查驗，可先通知行政列印。'),
  ).toBeNull()
  expect(screen.queryByRole('button', { name: '通知行政列印' })).toBeNull()
})

it('結果不明時移除可先通知行政列印的引導', async () => {
  vi.spyOn(api, 'reportHistory').mockResolvedValue({
    items: [],
    next_cursor: null,
  })
  vi.spyOn(api, 'registerReportEvent').mockRejectedValue(
    new Error('DEMO network failure'),
  )
  route(
    <ReportDeliverySection
      detail={{
        ...detail,
        sent_on: null,
        owner_response: null,
        print_action: { ...detail.print_action!, can_mark: true },
      }}
      projectId="p1"
      archived={false}
      onChanged={vi.fn()}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '通知行政列印' }))
  fireEvent.click(screen.getByRole('button', { name: '確認' }))
  expect(
    await screen.findByText('登記結果需要重新確認，暫時不要再登記。'),
  ).toBeVisible()
  expect(
    screen.queryByText('同版次業主已接受查驗，可先通知行政列印。'),
  ).toBeNull()
  expect(screen.queryByRole('button', { name: '通知行政列印' })).toBeNull()
})

const accepted = { kind: 'OWNER_ACCEPTED', occurred_on: '2026-12-20' } as const
const managerGuidanceCases: {
  state: string
  sentOn: string | null
  response: typeof accepted | null
  returnedOn: string | null
  canRevise: boolean
  working: boolean
  managers?: string[]
  expected: string | null
  managerButtons: string[]
}[] = [
  {
    state: '未送出、可更正',
    sentOn: null,
    response: null,
    returnedOn: null,
    canRevise: true,
    working: false,
    expected: '登記送出，請找專案經理：DEMO 經理。',
    managerButtons: ['登記送出'],
  },
  {
    state: '未送出、多位經理',
    sentOn: null,
    response: null,
    returnedOn: null,
    canRevise: true,
    working: false,
    managers: ['DEMO 經理一', 'DEMO 經理二'],
    expected: '登記送出，請找專案經理：DEMO 經理一、DEMO 經理二。',
    managerButtons: ['登記送出'],
  },
  {
    state: '未送出、不可更正',
    sentOn: null,
    response: null,
    returnedOn: null,
    canRevise: false,
    working: false,
    expected: '登記送出與更正，請找專案經理：DEMO 經理。',
    managerButtons: ['登記送出'],
  },
  {
    state: '已送出未回覆、可更正',
    sentOn: '2026-12-20',
    response: null,
    returnedOn: null,
    canRevise: true,
    working: false,
    expected: '登記紙本退回與登記業主回覆，請找專案經理：DEMO 經理。',
    managerButtons: ['登記紙本退回', '登記業主回覆'],
  },
  {
    state: '已送出未回覆、不可更正',
    sentOn: '2026-12-20',
    response: null,
    returnedOn: null,
    canRevise: false,
    working: false,
    expected: '登記紙本退回、登記業主回覆與更正，請找專案經理：DEMO 經理。',
    managerButtons: ['登記紙本退回', '登記業主回覆'],
  },
  {
    state: '已接受、可更正',
    sentOn: '2026-12-20',
    response: accepted,
    returnedOn: null,
    canRevise: true,
    working: false,
    expected: '登記紙本退回，請找專案經理：DEMO 經理。',
    managerButtons: ['登記紙本退回'],
  },
  {
    state: '已接受、不可更正',
    sentOn: '2026-12-20',
    response: accepted,
    returnedOn: null,
    canRevise: false,
    working: false,
    expected: '登記紙本退回與更正，請找專案經理：DEMO 經理。',
    managerButtons: ['登記紙本退回'],
  },
  {
    state: '紙本退回、不可更正',
    sentOn: '2026-12-20',
    response: accepted,
    returnedOn: '2026-12-21',
    canRevise: false,
    working: false,
    managers: ['DEMO 經理'],
    expected: '更正，請找專案經理：DEMO 經理。',
    managerButtons: [],
  },
  {
    state: '紙本退回、不可更正且無姓名',
    sentOn: '2026-12-20',
    response: accepted,
    returnedOn: '2026-12-21',
    canRevise: false,
    working: false,
    managers: [],
    expected: '請找專案經理。',
    managerButtons: [],
  },
  {
    state: '紙本退回、可更正且無姓名',
    sentOn: '2026-12-20',
    response: accepted,
    returnedOn: '2026-12-21',
    canRevise: true,
    working: false,
    managers: undefined,
    expected: null,
    managerButtons: [],
  },
  {
    state: '已有工作版時不可再提示更正',
    sentOn: '2026-12-20',
    response: null,
    returnedOn: null,
    canRevise: false,
    working: true,
    expected: '登記紙本退回與登記業主回覆，請找專案經理：DEMO 經理。',
    managerButtons: ['登記紙本退回', '登記業主回覆'],
  },
] as const

it.each(managerGuidanceCases)(
  '經理聯絡說明只列目前動作：$state',
  async ({
    sentOn,
    response,
    returnedOn,
    canRevise,
    working,
    managers,
    expected,
    managerButtons,
  }) => {
    if (sentOn) mockLatestSentReport()
    const reportDetail = {
      ...detail,
      viewer_project_role: 'inspector',
      status: 'ISSUED',
      lifecycle: 'CURRENT',
      can_revise: canRevise,
      managers: managers ? [...managers] : ['DEMO 經理'],
      sent_on: sentOn,
      owner_response: response,
      paper_returned_on: returnedOn,
      working: null,
      has_working_revision: working,
    } as api.ReportDetail
    const guidanceView = route(
      <ReportDeliverySection
        detail={reportDetail}
        projectId="p1"
        archived={false}
        prioritizeWorkingDraft={working}
        onChanged={vi.fn()}
      />,
    )
    if (expected) {
      expect(await screen.findByText(expected)).toBeVisible()
    } else {
      await waitFor(() =>
        expect(screen.queryByText(/請找專案經理/)).toBeNull(),
      )
    }
    guidanceView.unmount()

    const managerView = route(
      <ReportDeliverySection
        detail={{
          ...reportDetail,
          viewer_project_role: 'manager',
          can_revise: true,
          can_issue: true,
        }}
        projectId="p1"
        archived={false}
        prioritizeWorkingDraft={working}
        onChanged={vi.fn()}
      />,
    )
    for (const button of managerButtons) {
      expect(await screen.findByRole('button', { name: button })).toBeVisible()
    }
    const deliveryButtons = screen
      .queryAllByRole('button')
      .map((button) => button.textContent?.trim())
      .filter((label) =>
        ['登記送出', '登記紙本退回', '登記業主回覆'].includes(label ?? ''),
      )
    expect(deliveryButtons).toEqual(managerButtons)
    managerView.unmount()
  },
)

it('非經理可更正時不把更正責任也交給專案經理', () => {
  route(
    <ReportDeliverySection
      detail={{
        ...detail,
        viewer_project_role: 'engineer',
        status: 'ISSUED',
        lifecycle: 'CURRENT',
        can_revise: true,
        sent_on: null,
        owner_response: null,
      }}
      projectId="p1"
      archived={false}
      onChanged={vi.fn()}
    />,
  )
  expect(screen.getByText('請找專案經理。')).toBeVisible()
  expect(screen.queryByText(/更正.*請聯絡專案經理/)).toBeNull()
})

it('整頁只由送出區說明非經理的送出與回覆責任', () => {
  const current = {
    ...detail,
    viewer_project_role: 'engineer',
    status: 'ISSUED',
    lifecycle: 'CURRENT',
    can_issue: false,
    can_revise: true,
    can_read_history: false,
    managers: ['DEMO 經理'],
    sent_on: null,
    owner_response: null,
  } as api.ReportDetail
  vi.spyOn(api, 'reportHistory').mockResolvedValue({
    items: [],
    next_cursor: null,
  })
  route(
    <ReportDetailView
      detail={current}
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
  expect(screen.getByText('登記送出，請找專案經理：DEMO 經理。')).toBeVisible()
  expect(screen.getAllByText(/登記送出，請找專案經理/)).toHaveLength(1)
  expect(screen.queryByText(/核發後內容不能修改/)).toBeNull()
})

it('正在登記業主回覆時顯示查驗合格提醒', async () => {
  mockLatestSentReport()
  route(
    <ReportDeliverySection
      detail={{ ...detail, owner_response: null }}
      projectId="p1"
      archived={false}
      onChanged={vi.fn()}
    />,
  )
  const responseButton = await screen.findByRole('button', {
    name: '登記業主回覆',
  })
  fireEvent.click(responseButton)
  const dialog = await screen.findByRole('dialog', { name: '登記業主回覆' })
  expect(
    await within(dialog).findByText(
      '業主接受只代表同意到場查驗，不代表查驗合格。',
    ),
  ).toBeVisible()
})

it('業主已回覆接受時顯示規格中的查驗合格提醒', async () => {
  mockLatestSentReport()
  const accepted = {
    ...detail,
    owner_response: {
      kind: 'OWNER_ACCEPTED',
      occurred_on: '2026-12-24',
      actor_name: 'DEMO 經理',
      responder_name: 'DEMO 回覆人',
      reply_channel: 'PHONE',
      note: null,
    },
  } as api.ReportDetail
  route(
    <ReportDeliverySection
      detail={accepted}
      projectId="p1"
      archived={false}
      onChanged={vi.fn()}
    />,
  )
  expect(
    await screen.findByText('業主接受只代表同意到場查驗，不代表查驗合格。'),
  ).toBeVisible()
})

it('紙本退回顯示登記意見，優先提供更正操作', async () => {
  const returned = {
    ...detail,
    sent_on: '2026-12-20',
    paper_returned_on: '2026-12-23',
    owner_response: null,
  }
  vi.spyOn(api, 'reportHistory').mockResolvedValue({
    items: [
      {
        report_id: detail.id,
        revision: 1,
        letter: 'A',
        status: 'ISSUED',
        lifecycle: 'CURRENT',
        issued_by_name: '示範經理',
        issued_at: '2026-12-19T02:00:00Z',
        sent_on: '2026-12-20',
        revision_note: null,
      },
    ],
    next_cursor: null,
  })
  vi.spyOn(api, 'fetchReportEvents').mockResolvedValue({
    items: [
      {
        id: 'return-1',
        kind: 'PAPER_RETURNED',
        created_at: '2026-12-23T04:05:00Z',
        occurred_on: '2026-12-23',
        actor_name: '示範經理',
        note: '請補上簽章頁',
        audience: 'EXTERNAL',
        file: { downloadable: false, name: null },
      },
    ],
    next_cursor: null,
  })
  route(
    <ReportDeliverySection
      detail={returned}
      projectId="p1"
      archived={false}
      onChanged={vi.fn()}
    />,
  )
  const deliveryText =
    document.querySelector('.report-delivery')?.textContent ?? ''
  expect(deliveryText.match(/業主高層/g)).toHaveLength(1)
  expect(deliveryText).toContain('2026/12/23')
  expect(await screen.findByText('退回意見：請補上簽章頁')).toBeVisible()
  const response = screen.getByRole('button', { name: '登記業主回覆' })
  expect(response).toHaveClass('btn-secondary')
})
it('已被新版取代仍可登記後端允許的回覆，但列為次要操作', async () => {
  const superseded = {
    ...detail,
    status: 'SUPERSEDED',
    lifecycle: 'SUPERSEDED_SENT',
    sent_on: '2026-12-20',
    paper_returned_on: '2026-12-23',
    owner_response: null,
  } as api.ReportDetail
  vi.spyOn(api, 'reportHistory').mockResolvedValue({
    items: [
      {
        report_id: superseded.id,
        revision: 1,
        letter: 'A',
        status: 'SUPERSEDED',
        lifecycle: 'SUPERSEDED_SENT',
        issued_by_name: '示範經理',
        issued_at: '2026-12-19T02:00:00Z',
        sent_on: '2026-12-20',
        revision_note: null,
      },
    ],
    next_cursor: null,
  })
  route(
    <ReportDeliverySection
      detail={superseded}
      projectId="p1"
      archived={false}
      onChanged={vi.fn()}
      prioritizeWorkingDraft
    />,
  )
  const response = await screen.findByRole('button', {
    name: '登記業主回覆',
  })
  expect(response).toHaveClass('btn-secondary')
})
it('舊版仍有列印通知時，現行版是唯一主要操作', async () => {
  const superseded = {
    ...detail,
    status: 'SUPERSEDED',
    lifecycle: 'SUPERSEDED_SENT',
    sent_on: '2026-12-20',
    owner_response: null,
    print_action: {
      can_mark: false,
      reason: 'NOT_CURRENT',
      accepted_on: null,
      accepted_by_name: null,
      event_id: 'old-print',
      expires_on: '2099-01-20',
    },
  } as api.ReportDetail
  vi.spyOn(api, 'reportHistory').mockResolvedValue({
    items: [
      {
        report_id: 'r2',
        revision: 2,
        letter: 'B',
        status: 'ISSUED',
        lifecycle: 'CURRENT',
        issued_by_name: 'DEMO 經理',
        issued_at: '2026-12-25T02:00:00Z',
        sent_on: null,
        revision_note: 'DEMO 更正',
      },
      {
        report_id: superseded.id,
        revision: 1,
        letter: 'A',
        status: 'SUPERSEDED',
        lifecycle: 'SUPERSEDED_SENT',
        issued_by_name: 'DEMO 經理',
        issued_at: '2026-12-19T02:00:00Z',
        sent_on: '2026-12-20',
        revision_note: null,
      },
    ],
    next_cursor: null,
  })
  route(
    <ReportDetailView
      detail={superseded}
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
  const current = await screen.findByRole('button', { name: '看現行版' })
  expect(current).toHaveClass('btn-primary')
  expect(
    await screen.findByRole('button', { name: '登記業主回覆' }),
  ).toHaveClass('btn-secondary')
  expect(screen.getByText(/已被新版取代的舊版，請查看現行版/)).toBeVisible()
  expect(screen.queryByText(/請由專案經理按「更正這份報告」/)).toBeNull()
})
it('退回意見沿最新事件分頁讀取，切換報告不沿用舊意見', async () => {
  const returned = {
    ...detail,
    id: 'r1',
    sent_on: '2026-12-20',
    paper_returned_on: '2026-12-23',
    owner_response: null,
  }
  vi.spyOn(api, 'reportHistory').mockResolvedValue({
    items: [
      {
        report_id: returned.id,
        revision: 1,
        letter: 'A',
        status: 'ISSUED',
        lifecycle: 'CURRENT',
        issued_by_name: '示範經理',
        issued_at: '2026-12-19T02:00:00Z',
        sent_on: returned.sent_on,
        revision_note: null,
      },
    ],
    next_cursor: null,
  })
  let finishNextPage:
    | ((value: {
        items: api.ReportEvent[]
        next_cursor: string | null
      }) => void)
    | undefined
  vi.spyOn(api, 'fetchReportEvents').mockImplementation(
    async (_project, id, options) => {
      if (id === 'r2') {
        return new Promise((resolve) => {
          finishNextPage = resolve
        })
      }
      if (!options?.cursor) return { items: [], next_cursor: 'older' }
      return {
        items: [
          {
            id: 'return-1',
            kind: 'PAPER_RETURNED',
            created_at: '2026-12-23T04:05:00Z',
            occurred_on: '2026-12-23',
            actor_name: '示範經理',
            note: '請補上簽章頁',
            audience: 'EXTERNAL',
            file: { downloadable: false, name: null },
          },
        ],
        next_cursor: null,
      }
    },
  )
  const view = render(
    <ReportDeliverySection
      detail={returned}
      projectId="p1"
      archived={false}
      onChanged={vi.fn()}
    />,
  )
  expect(await screen.findByText('退回意見：請補上簽章頁')).toBeVisible()
  expect(api.fetchReportEvents).toHaveBeenCalledWith('p1', 'r1', {
    audience: 'EXTERNAL',
    cursor: 'older',
  })
  view.rerender(
    <ReportDeliverySection
      detail={{ ...returned, id: 'r2' }}
      projectId="p1"
      archived={false}
      onChanged={vi.fn()}
    />,
  )
  expect(screen.queryByText('退回意見：請補上簽章頁')).toBeNull()
  finishNextPage?.({ items: [], next_cursor: null })
})
it('退回意見事件讀取失敗可在送出卡重試', async () => {
  const returned = {
    ...detail,
    sent_on: '2026-12-20',
    paper_returned_on: '2026-12-23',
    is_latest_sent: true,
    owner_response: null,
  }
  vi.spyOn(api, 'reportHistory').mockResolvedValue({
    items: [
      {
        report_id: returned.id,
        revision: 1,
        letter: 'A',
        status: 'ISSUED',
        lifecycle: 'CURRENT',
        issued_by_name: '示範經理',
        issued_at: '2026-12-19T02:00:00Z',
        sent_on: '2026-12-20',
        revision_note: null,
      },
    ],
    next_cursor: null,
  })
  const events = vi
    .spyOn(api, 'fetchReportEvents')
    .mockRejectedValueOnce(new Error('events unavailable'))
    .mockResolvedValue({
      items: [
        {
          id: 'return-1',
          kind: 'PAPER_RETURNED',
          created_at: '2026-12-23T04:05:00Z',
          occurred_on: '2026-12-23',
          actor_name: '示範經理',
          note: '請補上簽章頁',
          audience: 'EXTERNAL',
          file: { downloadable: false, name: null },
        },
      ],
      next_cursor: null,
    })
  route(
    <ReportDeliverySection
      detail={returned}
      projectId="p1"
      archived={false}
      onChanged={vi.fn()}
    />,
  )
  expect(
    await screen.findByText('退回意見讀取失敗，請重新載入。'),
  ).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '重新載入退回意見' }))
  expect(await screen.findByText('退回意見：請補上簽章頁')).toBeVisible()
  expect(events).toHaveBeenCalledTimes(2)
})
it('背景讀取退回意見失敗時保留對話框輸入焦點', async () => {
  const returned = {
    ...detail,
    sent_on: '2026-12-20',
    paper_returned_on: '2026-12-23',
    is_latest_sent: true,
    owner_response: null,
  }
  vi.spyOn(api, 'reportHistory').mockResolvedValue({
    items: [
      {
        report_id: returned.id,
        revision: 1,
        letter: 'A',
        status: 'ISSUED',
        lifecycle: 'CURRENT',
        issued_by_name: '示範經理',
        issued_at: '2026-12-19T02:00:00Z',
        sent_on: returned.sent_on,
        revision_note: null,
      },
    ],
    next_cursor: null,
  })
  let rejectEvents: ((reason: Error) => void) | undefined
  vi.spyOn(api, 'fetchReportEvents').mockImplementation(
    () =>
      new Promise((_, reject) => {
        rejectEvents = reject
      }),
  )
  route(
    <ReportDeliverySection
      detail={returned}
      projectId="p1"
      archived={false}
      onChanged={vi.fn()}
    />,
  )
  fireEvent.click(await screen.findByRole('button', { name: '登記業主回覆' }))
  const responder = screen.getByRole('textbox', { name: '誰回覆（選填）' })
  responder.focus()
  await waitFor(() => expect(responder).toHaveFocus())
  rejectEvents?.(new Error('events unavailable'))
  await screen.findByText('退回意見讀取失敗，請重新載入。')
  expect(responder).toHaveFocus()
})
it('切換報告時不顯示前一份報告的退回意見讀取錯誤', async () => {
  const returned = {
    ...detail,
    id: 'r1',
    sent_on: '2026-12-20',
    paper_returned_on: '2026-12-23',
  }
  vi.spyOn(api, 'reportHistory').mockResolvedValue({
    items: [],
    next_cursor: null,
  })
  let finishNext:
    | ((value: {
        items: api.ReportEvent[]
        next_cursor: string | null
      }) => void)
    | undefined
  const events = vi
    .spyOn(api, 'fetchReportEvents')
    .mockImplementation(async (_project, id) => {
      if (id === 'r1') throw new Error('events unavailable')
      return new Promise((resolve) => {
        finishNext = resolve
      })
    })
  const view = route(
    <ReportDeliverySection
      detail={returned}
      projectId="p1"
      archived={false}
      onChanged={vi.fn()}
    />,
  )
  expect(
    await screen.findByText('退回意見讀取失敗，請重新載入。'),
  ).toBeVisible()
  view.rerender(
    <ReportDeliverySection
      detail={{ ...returned, id: 'r2' }}
      projectId="p1"
      archived={false}
      onChanged={vi.fn()}
    />,
  )
  await waitFor(() =>
    expect(events).toHaveBeenCalledWith('p1', 'r2', {
      audience: 'EXTERNAL',
      cursor: undefined,
    }),
  )
  expect(screen.queryByText('退回意見讀取失敗，請重新載入。')).toBeNull()
  finishNext?.({ items: [], next_cursor: null })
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
  fireEvent.click(screen.getByRole('button', { name: '通知行政列印' }))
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
  expect(screen.queryByRole('button', { name: '通知行政列印' })).toBeNull()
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
