import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, useLocation, useNavigate } from 'react-router'

import {
  auditLogEntryFixture,
  auditLogOperatorFixture,
  auditLogOperatorPageFixture,
  auditLogPageFixture,
} from '../../testing/contractFixtures'
import AuditLogPage from './AuditLogPage'
import auditContract from './fixtures/audit-log-contract.json'
import { waitForFocus } from '../../testing/focus'

const projectId = auditContract.query.project_id
const actorId = auditContract.query.actor_id

function operatorEntry(eventType: string): string {
  const query = new URLSearchParams({
    view: 'operators',
    project_id: projectId,
    event_type: eventType,
  })
  return `/admin/audit-logs?${query.toString()}`
}

function renderAuditLogPage(initialEntries = ['/admin/audit-logs']) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <AuditLogPage />
    </MemoryRouter>,
  )
}

function mockFetch(
  auditResponse: (url: URL) => Response = (url) =>
    Response.json(
      url.searchParams.get('cursor')
        ? auditLogPageFixture({
            items: [auditLogEntryFixture({ id: 'third' })],
          })
        : auditLogPageFixture({ next_cursor: 'second-page' }),
    ),
  usersResponse = (url: URL) =>
    Response.json(
      url.searchParams.get('cursor')
        ? {
            items: [{ id: 'user-2', username: 'ben', name_zh: '班' }],
            next_cursor: null,
          }
        : {
            items: [
              {
                id: actorId,
                username: 'anna',
                name_zh: '安娜新名',
                company_name: '乙公司',
              },
            ],
            next_cursor: 'users-page-2',
          },
    ),
  operatorsResponse: (url: URL) => Response = () =>
    Response.json({ items: [], next_cursor: null }),
) {
  const fetcher = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname.endsWith('/projects')) {
        return Response.json({
          items: [{ id: projectId, name: '甲專案', project_code: 'P-1' }],
          next_cursor: null,
        })
      }
      if (url.pathname.endsWith('/users')) return usersResponse(url)
      if (url.pathname.endsWith('/audit-logs/operators')) {
        return operatorsResponse(url)
      }
      if (url.pathname.endsWith('/audit-logs')) {
        if (init?.method && init.method !== 'GET') {
          return Response.json({}, { status: 405 })
        }
        return auditResponse(url)
      }
      return Response.json({}, { status: 404 })
    },
  )
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}

function setDateTime(label: string, value: string): HTMLInputElement {
  const input = screen.getByLabelText(label) as HTMLInputElement
  fireEvent.change(input, { target: { value } })
  return input
}

function searchOfFetch(fetcher: ReturnType<typeof mockFetch>) {
  const urls = fetcher.mock.calls
    .map(([input]) => new URL(String(input), 'http://localhost'))
    .filter((url) => url.pathname.endsWith('/audit-logs'))
  return urls[urls.length - 1].searchParams
}

function RouterProbe() {
  const location = useLocation()
  const navigate = useNavigate()
  return (
    <>
      <output data-testid="location-search">{location.search}</output>
      <button onClick={() => navigate(-1)} type="button">
        測試返回
      </button>
    </>
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  // jsdom 沒有 showPicker；測試裝上的替身用完拿掉，避免影響其他案例。
  delete (HTMLInputElement.prototype as { showPicker?: () => void }).showPicker
})

/** 在 jsdom 的 input 上裝 showPicker 替身（jsdom 本身不提供）。 */
function installShowPicker(impl: () => void = () => {}) {
  const spy = vi.fn(impl)
  Object.defineProperty(HTMLInputElement.prototype, 'showPicker', {
    configurable: true,
    value: spy,
  })
  return spy
}

describe('稽核查詢頁', () => {
  it('全部紀錄同篩選重新查詢時重試失敗的請求', async () => {
    let auditCalls = 0
    const fetcher = mockFetch(() => {
      auditCalls += 1
      if (auditCalls === 1) return Response.json({}, { status: 500 })
      return Response.json(auditLogPageFixture())
    })
    renderAuditLogPage()

    expect(await screen.findByRole('alert')).toBeVisible()
    expect(auditCalls).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: '查詢' }))

    expect(
      await screen.findByText('新增位置', { selector: 'h2' }),
    ).toBeVisible()
    expect(auditCalls).toBe(2)
    expect(fetcher.mock.calls.every(([, init]) => !init?.method)).toBe(true)
  })

  it('依操作者同篩選重新查詢時重新請求摘要', async () => {
    let operatorCalls = 0
    const fetcher = mockFetch(undefined, undefined, () => {
      operatorCalls += 1
      if (operatorCalls === 1) {
        return Response.json({}, { status: 500 })
      }
      return Response.json({
        items: [
          {
            actor_id: actorId,
            actor_snapshot: '安娜．甲公司',
            username: 'anna',
            is_deleted: false,
            count: 1,
            last_at: '2026-10-10T08:30:00Z',
          },
        ],
        next_cursor: null,
      })
    })
    renderAuditLogPage([operatorEntry('project.created')])

    expect(await screen.findByRole('alert')).toBeVisible()
    expect(operatorCalls).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: '查詢' }))

    expect(await screen.findByText('安娜．甲公司')).toBeVisible()
    expect(operatorCalls).toBe(2)
    expect(fetcher.mock.calls.every(([, init]) => !init?.method)).toBe(true)
  })

  it('操作者篩選與瀏覽器返回沿用 URL 狀態', async () => {
    const fetcher = mockFetch(undefined, undefined, () =>
      Response.json({
        items: [
          {
            actor_id: actorId,
            actor_snapshot: '安娜．甲公司',
            username: 'anna',
            is_deleted: false,
            count: 3,
            last_at: '2026-10-10T08:30:00Z',
          },
          {
            actor_id: 'retired-id-not-for-display',
            actor_snapshot: '林承安（事件快照）',
            username: null,
            is_deleted: true,
            count: 1,
            last_at: '2026-10-09T08:30:00Z',
          },
          {
            actor_id: 'inactive-id',
            actor_snapshot: '陳小美',
            username: 'inactive-user',
            is_deleted: false,
            count: 2,
            last_at: '2026-10-08T08:30:00Z',
          },
        ],
        next_cursor: null,
      }),
    )
    render(
      <MemoryRouter initialEntries={[operatorEntry('project_zone.created')]}>
        <AuditLogPage />
        <RouterProbe />
      </MemoryRouter>,
    )

    expect(await screen.findByText('3')).toBeVisible()
    expect(screen.getByText('已刪除人員')).toBeVisible()
    expect(screen.getByText('帳號：inactive-user')).toBeVisible()
    expect(screen.getByText('林承安（事件快照）')).toBeVisible()
    expect(document.body.textContent).not.toContain(
      'retired-id-not-for-display',
    )
    const summaryRequest = fetcher.mock.calls
      .map(([input]) => new URL(String(input), 'http://localhost'))
      .find((url) => url.pathname.endsWith('/audit-logs/operators'))
    expect(summaryRequest?.searchParams.get('project_id')).toBe(projectId)
    expect(summaryRequest?.searchParams.get('event_type')).toBe(
      'project_zone.created',
    )

    fireEvent.click(screen.getByRole('button', { name: '安娜．甲公司' }))
    await waitFor(() => {
      const params = new URLSearchParams(
        screen.getByTestId('location-search').textContent ?? '',
      )
      expect(params.get('view')).toBe('all')
      expect(params.get('actor_id')).toBe(actorId)
      expect(params.get('project_id')).toBe(projectId)
      expect(params.get('event_type')).toBe('project_zone.created')
    })
    await waitFor(() => {
      const detailRequest = fetcher.mock.calls
        .map(([input]) => new URL(String(input), 'http://localhost'))
        .filter((url) => url.pathname.endsWith('/audit-logs'))
        .at(-1)
      expect(detailRequest?.searchParams.get('actor_id')).toBe(actorId)
    })

    fireEvent.click(screen.getByRole('button', { name: '測試返回' }))
    await waitFor(() => {
      const params = new URLSearchParams(
        screen.getByTestId('location-search').textContent ?? '',
      )
      expect(params.get('view')).toBe('operators')
      expect(params.get('project_id')).toBe(projectId)
    })
  })

  it('操作者載入更多並以 URL 還原已載入列', async () => {
    const secondActorId = 'actor-second-page'
    const fetcher = mockFetch(undefined, undefined, (url) =>
      Response.json(
        url.searchParams.get('cursor')
          ? {
              items: [
                {
                  actor_id: actorId,
                  actor_snapshot: '安娜．甲公司',
                  username: 'anna',
                  is_deleted: false,
                  count: 3,
                  last_at: '2026-10-10T08:30:00Z',
                },
                {
                  actor_id: secondActorId,
                  actor_snapshot: '第二頁操作者',
                  username: 'second-user',
                  is_deleted: false,
                  count: 2,
                  last_at: '2026-10-09T08:30:00Z',
                },
              ],
              next_cursor: null,
            }
          : {
              items: [
                {
                  actor_id: actorId,
                  actor_snapshot: '安娜．甲公司',
                  username: 'anna',
                  is_deleted: false,
                  count: 3,
                  last_at: '2026-10-10T08:30:00Z',
                },
              ],
              next_cursor: 'operator-page-2',
            },
      ),
    )
    render(
      <MemoryRouter initialEntries={[operatorEntry('project.created')]}>
        <AuditLogPage />
        <RouterProbe />
      </MemoryRouter>,
    )

    expect(await screen.findByText('安娜．甲公司')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
    expect(await screen.findByText('第二頁操作者')).toBeVisible()
    expect(screen.getByText('安娜．甲公司')).toBeVisible()
    expect(
      screen.getAllByRole('button', { name: '安娜．甲公司' }),
    ).toHaveLength(1)
    expect(screen.getAllByRole('row')).toHaveLength(3)
    await waitFor(() => {
      const params = new URLSearchParams(
        screen.getByTestId('location-search').textContent ?? '',
      )
      expect(params.getAll('cursor')).toEqual(['operator-page-2'])
      expect(params.get('project_id')).toBe(projectId)
      expect(params.get('event_type')).toBe('project.created')
    })

    fireEvent.click(screen.getByRole('button', { name: '安娜．甲公司' }))
    await screen.findByText('新增位置', { selector: 'h2' })
    fireEvent.click(screen.getByRole('button', { name: '測試返回' }))
    expect(await screen.findByText('安娜．甲公司')).toBeVisible()
    expect(screen.getByText('第二頁操作者')).toBeVisible()
    expect(
      screen.getAllByRole('button', { name: '安娜．甲公司' }),
    ).toHaveLength(1)
    expect(screen.getAllByRole('row')).toHaveLength(3)
    const summaryRequests = fetcher.mock.calls
      .map(([input]) => new URL(String(input), 'http://localhost'))
      .filter((url) => url.pathname.endsWith('/audit-logs/operators'))
    expect(summaryRequests.at(-1)?.searchParams.get('project_id')).toBe(
      projectId,
    )
    expect(summaryRequests.at(-1)?.searchParams.get('cursor')).toBe(
      'operator-page-2',
    )
  })

  it('人員清單失敗時仍以操作者快照顯示舊姓名與單位', async () => {
    mockFetch(undefined, () => Response.json({}, { status: 500 }))
    renderAuditLogPage()
    expect(await screen.findByText('安娜．甲公司')).toBeVisible()
    expect(screen.getByRole('alert')).toHaveTextContent('篩選選項載入失敗')
    expect(screen.queryByText('未知帳號')).toBeNull()
    expect(screen.queryByText('帳號：anna')).toBeNull()
  })

  it('套用四類篩選、翻頁與返回，僅送 GET 查詢', async () => {
    const fetcher = mockFetch()
    renderAuditLogPage()
    expect(
      await screen.findByText('新增位置', { selector: 'h2' }),
    ).toBeInTheDocument()
    expect(
      await screen.findByRole('option', { name: '班 (ben)' }),
    ).toBeInTheDocument()
    // 下拉選項一筆；表格儲存格的代號另包一段不可斷行，文字被拆成兩節點。
    expect(screen.getAllByText('甲專案 (P-1)')).toHaveLength(1)
    expect(screen.getByText('(P-1)')).toHaveClass('audit-project-code')
    expect(screen.getByText('安娜．甲公司')).toBeVisible()
    expect(screen.getByText('帳號：anna')).toBeVisible()
    expect(screen.getByText('安娜新名．乙公司 (anna)')).toBeVisible()
    const userRequests = fetcher.mock.calls
      .map(([input]) => new URL(String(input), 'http://localhost'))
      .filter((url) => url.pathname.endsWith('/users'))
    expect(userRequests).toHaveLength(2)
    expect(userRequests[0].searchParams.get('limit')).toBe('100')
    expect(userRequests[1].searchParams.get('cursor')).toBe('users-page-2')
    fireEvent.change(screen.getByLabelText('專案'), {
      target: { value: projectId },
    })
    fireEvent.change(screen.getByLabelText('操作者'), {
      target: { value: actorId },
    })
    setDateTime('起始時間（含）', auditContract.local_from)
    setDateTime('結束時間（不含）', auditContract.local_to)
    fireEvent.change(screen.getByLabelText('事件類型'), {
      target: { value: auditContract.query.event_type },
    })
    fireEvent.click(screen.getByRole('button', { name: '查詢' }))
    await waitFor(() => {
      const urls = fetcher.mock.calls.map(([input]) => String(input))
      const search = urls.find(
        (url) => url.includes('/audit-logs?') && url.includes('project_id='),
      )
      expect(search).toBeDefined()
      const params = new URL(search!, 'http://localhost').searchParams
      expect(Object.fromEntries(params)).toEqual(auditContract.query)
    })
    fireEvent.click(screen.getByRole('button', { name: '下一頁' }))
    await waitFor(() => {
      const nextRequest = fetcher.mock.calls.find(([input]) =>
        String(input).includes('cursor=second-page'),
      )
      expect(nextRequest).toBeDefined()
      const params = new URL(String(nextRequest?.[0]), 'http://localhost')
        .searchParams
      expect(Object.fromEntries(params)).toEqual({
        ...auditContract.query,
        cursor: 'second-page',
      })
    })
    expect(screen.getByText('第 2 頁')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '上一頁' }))
    await waitFor(() => {
      expect(screen.getByText('第 1 頁')).toBeInTheDocument()
      const auditRequests = fetcher.mock.calls.filter(([input]) =>
        String(input).includes('/audit-logs?'),
      )
      const params = new URL(
        String(auditRequests.at(-1)?.[0]),
        'http://localhost',
      ).searchParams
      expect(params.has('cursor')).toBe(false)
      expect(params.get('project_id')).toBe(projectId)
    })
    expect(fetcher.mock.calls.every(([, init]) => !init?.method)).toBe(true)
  })

  it('事件與對象顯示白話，不露出事件碼與內部編號（#713）', async () => {
    const entityId = '00000000-0000-0000-0000-0000000000aa'
    mockFetch(() =>
      Response.json(
        auditLogPageFixture({
          items: [
            auditLogEntryFixture({
              id: 'a',
              event_type: 'user.active_changed',
              entity_type: 'user',
              entity_id: actorId,
              before: { is_active: true },
              after: { is_active: false },
            }),
            auditLogEntryFixture({
              id: 'b',
              event_type: 'module_permission.granted',
              entity_type: 'module_permission',
              entity_id: entityId,
              after: {
                user_id: actorId,
                permission_code: 'project.create',
                module: 'project',
                source: 'direct',
              },
            }),
            auditLogEntryFixture({
              id: 'c',
              event_type: 'role.created',
              entity_type: 'role',
              entity_id: entityId,
              after: { name: '現場工程師', permission_codes: [] },
            }),
            auditLogEntryFixture({
              id: 'd',
              event_type: 'future.unmapped_event',
              entity_type: 'future_thing',
              entity_id: entityId,
              after: null,
            }),
          ],
        }),
      ),
    )
    renderAuditLogPage()

    expect(await screen.findByText('停用人員')).toBeVisible()
    expect(screen.getByText('開通權限', { selector: 'h2' })).toBeVisible()
    expect(screen.getByText('新增角色', { selector: 'h2' })).toBeVisible()
    expect(screen.getByText('其他操作')).toBeVisible()
    await waitFor(() =>
      expect(screen.getAllByText('帳號：anna')).toHaveLength(4),
    )
    expect(screen.getAllByText('人員：安娜新名 (anna)')).toHaveLength(2)
    expect(screen.getByText('角色：現場工程師')).toBeVisible()
    expect(document.querySelector('td[data-label="對象"]')).toBeVisible()
    // 收合的「改前與改後內容」是給稽核者看的原始資料，不在白話範圍。
    const page = document.body.cloneNode(true) as HTMLElement
    page.querySelectorAll('details').forEach((node) => node.remove())
    const visible = page.textContent ?? ''
    expect(visible).not.toContain(entityId)
    expect(visible).not.toContain(actorId)
    expect(visible).not.toContain('user.active_changed')
    expect(visible).not.toContain('future_thing')
  })

  it('拒絕反向時間範圍且不送出查詢', async () => {
    const fetcher = mockFetch()
    renderAuditLogPage()
    await screen.findByText('新增位置', { selector: 'h2' })
    const before = fetcher.mock.calls.length
    setDateTime('起始時間（含）', '2026-10-11T08:00')
    const toInput = setDateTime('結束時間（不含）', '2026-10-10T08:00')
    fireEvent.click(screen.getByRole('button', { name: '查詢' }))
    expect(screen.getByRole('alert')).toHaveTextContent(
      '起始時間不得晚於結束時間。',
    )
    expect(toInput).toHaveFocus()
    expect(toInput).toHaveAttribute('aria-invalid', 'true')
    expect(toInput).toHaveAttribute(
      'aria-describedby',
      'audit-to-error audit-to-hint',
    )
    expect(fetcher.mock.calls).toHaveLength(before)
    expect(
      screen.getByText('新增位置', { selector: 'h2' }),
    ).toBeInTheDocument()

    setDateTime('起始時間（含）', '2026-10-09T08:00')
    expect(toInput).toHaveAttribute('aria-invalid', 'false')
    expect(toInput).toHaveAttribute('aria-describedby', 'audit-to-hint')
    expect(screen.queryByText('起始時間不得晚於結束時間。')).toBeNull()
    expect(fetcher.mock.calls).toHaveLength(before)
  })

  it('頁面標題是「操作紀錄」，不再叫稽核紀錄', async () => {
    mockFetch()
    renderAuditLogPage()
    expect(
      await screen.findByRole('heading', { level: 1, name: '操作紀錄' }),
    ).toBeVisible()
    expect(
      screen.queryByRole('heading', { name: '稽核紀錄' }),
    ).not.toBeInTheDocument()
  })

  it('事件類型是白話下拉，含「全部」，送出時仍傳事件碼', async () => {
    const fetcher = mockFetch()
    renderAuditLogPage()
    await screen.findByText('新增位置', { selector: 'h2' })
    const select = screen.getByRole('combobox', { name: '事件類型' })
    expect(select).toHaveValue('')
    const options = within(select).getAllByRole('option')
    expect(options[0]).toHaveTextContent('全部')
    expect(
      within(select).getByRole('option', { name: '新增位置' }),
    ).toHaveValue('project_zone.created')
    expect(
      within(select).getByRole('option', { name: '停用或啟用人員' }),
    ).toHaveValue('user.active_changed')
    // 選項文字不得露出事件碼。
    options.forEach((option) =>
      expect(option.textContent).not.toMatch(/[a-z_]+\.[a-z_]+/),
    )
    expect(screen.queryByPlaceholderText(/project_zone/)).toBeNull()

    fireEvent.change(select, { target: { value: 'project_zone.updated' } })
    fireEvent.click(screen.getByRole('button', { name: '查詢' }))
    await waitFor(() => {
      const auditRequests = fetcher.mock.calls.filter(([input]) =>
        String(input).includes('/audit-logs?'),
      )
      const params = new URL(
        String(auditRequests.at(-1)?.[0]),
        'http://localhost',
      ).searchParams
      expect(params.get('event_type')).toBe('project_zone.updated')
    })

    fireEvent.change(screen.getByRole('combobox', { name: '事件類型' }), {
      target: { value: '' },
    })
    fireEvent.click(screen.getByRole('button', { name: '查詢' }))
    await waitFor(() => {
      const auditRequests = fetcher.mock.calls.filter(([input]) =>
        String(input).includes('/audit-logs?'),
      )
      const params = new URL(
        String(auditRequests.at(-1)?.[0]),
        'http://localhost',
      ).searchParams
      expect(params.has('event_type')).toBe(false)
    })
  })

  it('在第二頁更改篩選後重新查第一頁', async () => {
    const fetcher = mockFetch()
    renderAuditLogPage()
    await screen.findByText('新增位置', { selector: 'h2' })
    fireEvent.click(screen.getByRole('button', { name: '下一頁' }))
    await screen.findByText('第 2 頁')
    fireEvent.change(screen.getByLabelText('事件類型'), {
      target: { value: 'project_zone.updated' },
    })
    fireEvent.click(screen.getByRole('button', { name: '查詢' }))

    await waitFor(() => {
      expect(screen.getByText('第 1 頁')).toBeInTheDocument()
      const auditRequests = fetcher.mock.calls.filter(([input]) =>
        String(input).includes('/audit-logs?'),
      )
      const params = new URL(
        String(auditRequests.at(-1)?.[0]),
        'http://localhost',
      ).searchParams
      expect(params.get('event_type')).toBe('project_zone.updated')
      expect(params.has('cursor')).toBe(false)
    })
  })

  it.each([
    [422, '操作失敗，請稍後再試。'],
    [500, '伺服器暫時無法處理，請稍後再試。'],
  ])('顯示查詢 API %i 錯誤並結束載入', async (status, message) => {
    mockFetch(() =>
      Response.json({ error: { code: 'request.invalid' } }, { status }),
    )
    renderAuditLogPage()

    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(screen.queryByText('載入稽核紀錄中…')).toBeNull()
    expect(screen.queryByText('新增位置', { selector: 'h2' })).toBeNull()
  })

  it('顯示空結果狀態', async () => {
    mockFetch(() => Response.json(auditLogPageFixture({ items: [] })))
    renderAuditLogPage()

    expect(
      await screen.findByText('沒有符合條件的稽核紀錄。'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '下一頁' })).toBeDisabled()
  })
})

it('T13：範本快照先顯示白話欄位，識別碼只在進階原文', async () => {
  const systemId = '00000000-0000-0000-0000-000000000735'
  const before = { system_id: systemId, title: '排水管坡度檢查', sequence: 1 }
  const after = {
    system_id: systemId,
    title: '排水管坡度檢查（業主版）',
    sequence: 1,
    instruction: '確認排水方向。',
    inspection_points: {
      items: [
        {
          sequence: 1,
          title: '量測坡度',
          instruction: '以水平儀測量。',
          measurement_fields: [
            {
              name: '坡度',
              field_type: 'number',
              unit: '%',
              sort_order: 1,
            },
          ],
          numeric_standard: { value: '2', condition: '>=', unit: '%' },
        },
      ],
    },
  }
  mockFetch(() =>
    Response.json(
      auditLogPageFixture({
        items: [
          auditLogEntryFixture({
            event_type: 'template_item.updated',
            entity_type: 'template_item',
            before,
            after,
          }),
        ],
      }),
    ),
  )
  renderAuditLogPage()
  const heading = await screen.findByRole('heading', { name: '修改範本項目' })
  const card = heading.closest('tr') as HTMLElement
  expect(
    within(card).getByText('範本項目：排水管坡度檢查（業主版）'),
  ).toBeVisible()
  const toggle = within(card).getByRole('button', {
    name: '查看內容',
  })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  // 展開內容在該列正下方、跨全部欄，不在事件欄裡。
  const detail = card.nextElementSibling as HTMLElement
  expect(detail).toHaveClass('data-table-detail')
  expect(detail.querySelector('td')).toHaveAttribute('colspan', '5')
  expect(card.contains(detail)).toBe(false)
  const column = within(detail).getByRole('region', { name: '改了什麼' })
  const changedName = within(column).getByRole('row', { name: /名稱/ })
  expect(changedName).toHaveTextContent('排水管坡度檢查（業主版）')
  expect(
    within(column).getByRole('row', { name: /檢查項目/ }),
  ).toHaveTextContent('1 項')
  expect(within(column).queryByRole('row', { name: /順序/ })).toBeNull()
  expect(column.textContent).not.toMatch(/system_id|field_type|title/)
  expect(column.textContent).not.toContain(systemId)
  const advanced = within(detail)
    .getByText('技術細節（工程人員用）')
    .closest('details') as HTMLDetailsElement
  expect(advanced).not.toHaveAttribute('open')
  fireEvent.click(within(advanced).getByText('技術細節（工程人員用）'))
  const originals = advanced.querySelectorAll('pre')
  expect(originals[0]).toHaveTextContent(systemId)
  expect(originals[1].textContent).toBe(JSON.stringify(after, null, 2))
  expect(originals[1]).toBeVisible()
})

it('首次設定臨時密碼顯示設定，不誤稱重設', async () => {
  mockFetch(() =>
    Response.json(
      auditLogPageFixture({
        items: [
          auditLogEntryFixture({
            event_type: 'user.password_set',
            entity_type: 'user',
            before: null,
            after: { is_temporary: true },
          }),
        ],
      }),
    ),
  )
  renderAuditLogPage()
  fireEvent.click(await screen.findByRole('button', { name: '查看內容' }))
  expect(
    await screen.findByText('已設定臨時密碼（不記錄密碼內容）'),
  ).toBeVisible()
})

it('before 為空但改後不是臨時密碼時不誤標首次臨時設定', async () => {
  mockFetch(() =>
    Response.json(
      auditLogPageFixture({
        items: [
          auditLogEntryFixture({
            event_type: 'user.password_set',
            entity_type: 'user',
            before: null,
            after: { is_temporary: false },
          }),
        ],
      }),
    ),
  )
  renderAuditLogPage()
  fireEvent.click(await screen.findByRole('button', { name: '查看內容' }))
  expect(await screen.findByText('已變更密碼（不記錄密碼內容）')).toBeVisible()
  expect(screen.queryByText('已設定臨時密碼（不記錄密碼內容）')).toBeNull()
})

it('密碼事件改後欄位缺漏時保留既有文案', async () => {
  mockFetch(() =>
    Response.json(
      auditLogPageFixture({
        items: [
          auditLogEntryFixture({
            event_type: 'user.password_set',
            entity_type: 'user',
            before: null,
            after: null,
          }),
        ],
      }),
    ),
  )
  renderAuditLogPage()
  fireEvent.click(await screen.findByRole('button', { name: '查看內容' }))
  expect(
    await screen.findByText('已重設臨時密碼（不記錄密碼內容）'),
  ).toBeVisible()
})

it('#1196：UUID 與不認得的代碼只出現在技術細節，白話區顯示業務欄位', async () => {
  const taskId = '0190a000-0000-7000-8000-0000000000c1'
  const after = {
    project_id: taskId,
    task_id: taskId,
    point_id: '0190a000-0000-7000-8000-0000000000c2',
    outcome: 'IMPROVED',
    note: '已重新灌漿',
    photo_count: 2,
    internal_flag: 'SECRET_CODE',
  }
  mockFetch(() =>
    Response.json(
      auditLogPageFixture({
        items: [
          auditLogEntryFixture({
            event_type: 'inspection_result.follow_up_registered',
            entity_type: 'inspection_result',
            before: null,
            after,
          }),
        ],
      }),
    ),
  )
  renderAuditLogPage()
  fireEvent.click(await screen.findByText('查看內容'))
  const area = screen.getByRole('region', { name: '改了什麼' })
  expect(area).toHaveTextContent('結果已改善')
  expect(area).toHaveTextContent('說明已重新灌漿')
  expect(area).toHaveTextContent('照片數量2 張')
  expect(area.textContent).not.toContain(taskId)
  expect(area.textContent).not.toContain('SECRET_CODE')
  expect(area.textContent).not.toContain('IMPROVED')
  const advanced = screen
    .getByText('技術細節（工程人員用）')
    .closest('details') as HTMLDetailsElement
  fireEvent.click(within(advanced).getByText('技術細節（工程人員用）'))
  const originals = advanced.querySelectorAll('pre')
  expect(originals[1]).toHaveTextContent(taskId)
  expect(originals[1]).toHaveTextContent('SECRET_CODE')
})

it('舊制角色識別在歷史事件中只顯示「舊制角色」，不露 UUID', async () => {
  mockFetch(() =>
    Response.json(
      auditLogPageFixture({
        items: [
          auditLogEntryFixture({
            event_type: 'project_member.roles_changed',
            entity_type: 'project_member',
            before: { role_ids: [] },
            after: { role_ids: ['field-role'] },
          }),
        ],
      }),
    ),
  )
  renderAuditLogPage()
  fireEvent.click(await screen.findByText('查看內容'))
  expect(await screen.findByText('舊制角色')).toBeVisible()
  expect(screen.queryByText('field-role')).toBeNull()
})

function searchOf(): URLSearchParams {
  return new URLSearchParams(
    screen.getByTestId('location-search').textContent ?? '',
  )
}

function renderWithProbe(entry: string) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <AuditLogPage />
      <RouterProbe />
    </MemoryRouter>,
  )
}

function requestsTo(fetcher: ReturnType<typeof mockFetch>, suffix: string) {
  return fetcher.mock.calls
    .map(([input]) => new URL(String(input), 'http://localhost'))
    .filter((url) => url.pathname.endsWith(suffix))
}

/** 依 cursor 回不同頁的操作者摘要；key 為 cursor（首頁為空字串）。 */
function operatorPages(
  pages: Record<string, { name: string; next: string | null }>,
) {
  return (url: URL) => {
    const page = pages[url.searchParams.get('cursor') ?? '']
    return Response.json(
      auditLogOperatorPageFixture({
        items: [
          auditLogOperatorFixture({
            actor_id: `actor-${page.name}`,
            actor_snapshot: page.name,
          }),
        ],
        next_cursor: page.next,
      }),
    )
  }
}

describe('稽核查詢頁：網址驅動與操作者彙總', () => {
  it('載入更多失敗時保留已載入列，重試只重打失敗那一頁', async () => {
    let secondPageCalls = 0
    const fetcher = mockFetch(undefined, undefined, (url) => {
      const cursor = url.searchParams.get('cursor')
      if (!cursor) {
        return operatorPages({ '': { name: '第一頁操作者', next: 'p2' } })(url)
      }
      secondPageCalls += 1
      if (secondPageCalls === 1) return Response.json({}, { status: 500 })
      return operatorPages({ p2: { name: '第二頁操作者', next: null } })(url)
    })
    renderWithProbe(operatorEntry('project.created'))

    expect(await screen.findByText('第一頁操作者')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '載入更多' }))

    expect(await screen.findByRole('alert')).toBeVisible()
    expect(screen.getByText('第一頁操作者')).toBeVisible()
    expect(screen.queryByText('第二頁操作者')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '重新載入' }))

    expect(await screen.findByText('第二頁操作者')).toBeVisible()
    expect(screen.getByText('第一頁操作者')).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
    // 首頁只打一次；失敗頁共兩次（失敗＋重試），沒有整條鏈重播。
    const cursors = requestsTo(fetcher, '/audit-logs/operators').map((url) =>
      url.searchParams.get('cursor'),
    )
    expect(cursors).toEqual([null, 'p2', 'p2'])
  })

  it('多段 cursor 鏈存進網址，重新開啟時依序重播', async () => {
    const pages = {
      '': { name: '甲', next: 'p2' },
      p2: { name: '乙', next: 'p3' },
      p3: { name: '丙', next: null },
    }
    mockFetch(undefined, undefined, operatorPages(pages))
    const first = renderWithProbe(operatorEntry('project.created'))
    await screen.findByText('甲')
    fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
    await screen.findByText('乙')
    fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
    await screen.findByText('丙')
    await waitFor(() => {
      expect(searchOf().getAll('cursor')).toEqual(['p2', 'p3'])
    })
    first.unmount()

    const fetcher = mockFetch(undefined, undefined, operatorPages(pages))
    const reopened = new URLSearchParams(
      operatorEntry('project.created').split('?')[1],
    )
    reopened.append('cursor', 'p2')
    reopened.append('cursor', 'p3')
    renderWithProbe(`/admin/audit-logs?${reopened.toString()}`)

    expect(await screen.findByText('丙')).toBeVisible()
    expect(screen.getByText('甲')).toBeVisible()
    expect(screen.getByText('乙')).toBeVisible()
    expect(
      requestsTo(fetcher, '/audit-logs/operators').map((url) =>
        url.searchParams.get('cursor'),
      ),
    ).toEqual([null, 'p2', 'p3'])
    // 沒有下一頁就不顯示停用的「載入更多」。
    expect(screen.queryByRole('button', { name: '載入更多' })).toBeNull()
  })

  it('載入更多進行中顯示「載入中…」並標示 aria-busy', async () => {
    let release: (response: Response) => void = () => {}
    mockFetch(undefined, undefined, (url) => {
      if (url.searchParams.get('cursor')) {
        return new Promise<Response>((resolve) => {
          release = resolve
        }) as unknown as Response
      }
      return operatorPages({ '': { name: '甲', next: 'p2' } })(url)
    })
    renderWithProbe(operatorEntry('project.created'))
    await screen.findByText('甲')
    fireEvent.click(screen.getByRole('button', { name: '載入更多' }))

    const busy = await screen.findByRole('button', { name: '載入中…' })
    expect(busy).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByText('甲')).toBeVisible()
    release(
      operatorPages({ p2: { name: '乙', next: null } })(
        new URL('http://localhost/x?cursor=p2'),
      ),
    )
    expect(await screen.findByText('乙')).toBeVisible()
  })

  it('全部紀錄的頁碼由網址的 cursor 鏈決定，重新整理後上一頁仍可用', async () => {
    const fetcher = mockFetch((url) =>
      Response.json(
        auditLogPageFixture({
          items: [
            auditLogEntryFixture({
              id: `entry-${url.searchParams.get('cursor') ?? 'first'}`,
            }),
          ],
          next_cursor: 'c-next',
        }),
      ),
    )
    renderWithProbe('/admin/audit-logs?view=all&cursor=c1&cursor=c2')

    expect(await screen.findByText('第 3 頁')).toBeVisible()
    expect(screen.getByRole('button', { name: '上一頁' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: '上一頁' }))
    await waitFor(() => expect(searchOf().getAll('cursor')).toEqual(['c1']))
    expect(await screen.findByText('第 2 頁')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '上一頁' }))
    expect(await screen.findByText('第 1 頁')).toBeVisible()
    expect(searchOf().has('cursor')).toBe(false)
    expect(screen.getByRole('button', { name: '上一頁' })).toBeDisabled()
    expect(
      requestsTo(fetcher, '/audit-logs').map((url) =>
        url.searchParams.get('cursor'),
      ),
    ).toEqual(['c2', 'c1', null])
  })

  it('只有單一 cursor 的網址上一頁回首頁，頁碼與資料一致', async () => {
    mockFetch()
    renderWithProbe('/admin/audit-logs?view=all&cursor=second-page')

    expect(await screen.findByText('第 2 頁')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '上一頁' }))
    expect(await screen.findByText('第 1 頁')).toBeVisible()
    expect(searchOf().has('cursor')).toBe(false)
  })

  it('切換分段不重掛頁面：名單只載一次、焦點不掉到 body', async () => {
    const fetcher = mockFetch(undefined, undefined, () =>
      Response.json(auditLogOperatorPageFixture()),
    )
    renderWithProbe('/admin/audit-logs')
    await screen.findByText('新增位置', { selector: 'h2' })

    const operatorsSegment = screen.getByRole('button', { name: /依操作者/ })
    operatorsSegment.focus()
    fireEvent.click(operatorsSegment)
    expect(await screen.findByText('已載入 1 位操作者')).toBeVisible()
    expect(searchOf().get('view')).toBe('operators')
    expect(document.activeElement).toBe(operatorsSegment)
    expect(operatorsSegment).toHaveAttribute('aria-pressed', 'true')
    expect(operatorsSegment).toHaveTextContent('✓')

    // 點已選中的分段不動作，網址與請求都不變。
    const operatorCalls = requestsTo(fetcher, '/audit-logs/operators').length
    fireEvent.click(operatorsSegment)
    expect(requestsTo(fetcher, '/audit-logs/operators')).toHaveLength(
      operatorCalls,
    )

    expect(requestsTo(fetcher, '/roles')).toHaveLength(0)
    expect(requestsTo(fetcher, '/projects')).toHaveLength(1)
    expect(requestsTo(fetcher, '/users')).toHaveLength(2)
  })

  it('點操作者後焦點移到結果狀態區，且不重抓名單', async () => {
    const fetcher = mockFetch(undefined, undefined, () =>
      Response.json(auditLogOperatorPageFixture()),
    )
    renderWithProbe(operatorEntry('project_zone.created'))
    const link = await screen.findByRole('button', { name: '安娜．甲公司' })
    link.focus()
    fireEvent.click(link)

    await screen.findByText('新增位置', { selector: 'h2' })
    expect(document.activeElement).not.toBe(document.body)
    await waitForFocus(() => screen.getByText('本頁 1 筆紀錄'))
    expect(requestsTo(fetcher, '/roles')).toHaveLength(0)
    expect(requestsTo(fetcher, '/projects')).toHaveLength(1)
  })

  it('從操作者清單點姓名後顯示「某人的操作紀錄」，可返回並保留其他篩選', async () => {
    mockFetch(undefined, undefined, () =>
      Response.json(auditLogOperatorPageFixture()),
    )
    renderWithProbe(operatorEntry('project_zone.created'))
    expect(screen.queryByText(/的操作紀錄/)).toBeNull()
    fireEvent.click(
      await screen.findByRole('button', { name: '安娜．甲公司' }),
    )

    expect(
      await screen.findByRole('heading', { name: '安娜．甲公司 的操作紀錄' }),
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '‹ 返回操作者清單' }))

    await waitFor(() => {
      const params = new URLSearchParams(
        screen.getByTestId('location-search').textContent ?? '',
      )
      expect(params.get('view')).toBe('operators')
      expect(params.has('actor_id')).toBe(false)
      expect(params.get('project_id')).toBe(projectId)
      expect(params.get('event_type')).toBe('project_zone.created')
    })
    expect(screen.queryByText(/的操作紀錄/)).toBeNull()
    expect(
      screen.queryByRole('button', { name: '‹ 返回操作者清單' }),
    ).toBeNull()
  })

  it('重新整理後網址已有操作者篩選，仍顯示標題與返回連結', async () => {
    mockFetch()
    renderWithProbe(`/admin/audit-logs?view=all&actor_id=${actorId}`)

    expect(
      await screen.findByRole('heading', { name: '安娜．甲公司 的操作紀錄' }),
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: '‹ 返回操作者清單' }),
    ).toBeVisible()
  })

  it('沒有操作者篩選時不顯示操作者標題', async () => {
    mockFetch()
    renderWithProbe('/admin/audit-logs?view=all')

    await screen.findByText('新增位置', { selector: 'h2' })
    expect(screen.queryByText(/的操作紀錄/)).toBeNull()
    expect(
      screen.queryByRole('button', { name: '‹ 返回操作者清單' }),
    ).toBeNull()
  })

  it('專案欄把代號包成不可斷行的一段，並給專案欄下限寬度', async () => {
    mockFetch()
    renderWithProbe('/admin/audit-logs?view=all')

    const code = await screen.findByText('(P-1)')
    expect(code).toHaveClass('audit-project-code')
    expect(code.closest('td')).toHaveTextContent('甲專案 (P-1)')

    const css = readFileSync('src/admin/audit-log/AuditLogPage.css', 'utf8')
    expect(css).toMatch(
      /\.audit-table \.audit-col-project\s*\{[^}]*min-width:\s*12em/,
    )
    expect(css).toMatch(/\.audit-project-code\s*\{[^}]*white-space:\s*nowrap/)
    // 事件欄不得再吃掉剩餘寬度。
    expect(css).not.toMatch(/\.audit-col-event\s*\{[^}]*width/)
  })

  it('篩選的操作者不在人員名單時，下拉補上快照姓名並標「已刪除」', async () => {
    mockFetch(() =>
      Response.json(
        auditLogPageFixture({
          items: [
            auditLogEntryFixture({
              created_by: 'deleted-actor',
              actor_snapshot: '林承安（事件快照）',
            }),
          ],
        }),
      ),
    )
    renderWithProbe('/admin/audit-logs?view=all&actor_id=deleted-actor')

    const option = await screen.findByRole('option', {
      name: '林承安（事件快照）（已刪除）',
    })
    expect(option).toHaveValue('deleted-actor')
    expect(screen.getByLabelText('操作者')).toHaveValue('deleted-actor')
    expect(document.body.textContent).not.toContain('全部操作者已選')
  })

  it('操作者彙總表有名稱，筆數欄靠右並使用等寬數字', async () => {
    mockFetch(undefined, undefined, () =>
      Response.json(auditLogOperatorPageFixture()),
    )
    renderWithProbe(operatorEntry('project.created'))
    const table = await screen.findByRole('table', { name: '操作者彙總' })
    const header = within(table).getByRole('columnheader', {
      name: '符合紀錄數',
    })
    expect(header).toHaveClass('data-table-number')
    expect(within(table).getByRole('cell', { name: '3' })).toHaveClass(
      'data-table-number',
    )
  })

  it('開頁載入失敗不搶焦點，使用者重試後再失敗才揭露錯誤', async () => {
    mockFetch(() => Response.json({}, { status: 500 }))
    renderAuditLogPage()

    const alert = await screen.findByRole('alert')
    expect(document.activeElement).not.toBe(alert)
    expect(alert.contains(document.activeElement)).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('alert'))
    })
  })

  it('依操作者重播失敗同樣不在開頁時搶焦點', async () => {
    mockFetch(undefined, undefined, () => Response.json({}, { status: 500 }))
    renderAuditLogPage([operatorEntry('project.created')])

    const alert = await screen.findByRole('alert')
    expect(document.activeElement).not.toBe(alert)
  })

  it('查詢成功後焦點留在查詢鈕，不移到結果狀態區', async () => {
    mockFetch()
    renderAuditLogPage()
    await screen.findByText('新增位置', { selector: 'h2' })
    fireEvent.change(screen.getByLabelText('事件類型'), {
      target: { value: 'project_zone.updated' },
    })
    const submit = screen.getByRole('button', { name: '查詢' })
    submit.focus()
    fireEvent.click(submit)

    await screen.findByText('新增位置', { selector: 'h2' })
    expect(document.activeElement).toBe(submit)
  })

  it.each([
    ['全部紀錄', '/admin/audit-logs', '/audit-logs'],
    ['依操作者', '/admin/audit-logs?view=operators', '/audit-logs/operators'],
  ])('%s：篩選改變只打一次請求', async (_name, entry, suffix) => {
    const fetcher = mockFetch(undefined, undefined, () =>
      Response.json(auditLogOperatorPageFixture()),
    )
    renderWithProbe(entry)
    await waitFor(() => expect(requestsTo(fetcher, suffix)).toHaveLength(1))
    fireEvent.change(screen.getByLabelText('事件類型'), {
      target: { value: 'project_zone.updated' },
    })
    fireEvent.click(screen.getByRole('button', { name: '查詢' }))

    await waitFor(() => {
      expect(searchOf().get('event_type')).toBe('project_zone.updated')
    })
    // 等請求都送完再數，避免漏掉稍後才出現的重複請求。
    await new Promise((resolve) => setTimeout(resolve, 50))
    const calls = requestsTo(fetcher, suffix)
    expect(calls).toHaveLength(2)
    expect(
      calls.filter(
        (url) => url.searchParams.get('event_type') === 'project_zone.updated',
      ),
    ).toHaveLength(1)
  })

  it('首次載入失敗後的第一個操作，焦點留在觸發的分段鈕', async () => {
    let auditCalls = 0
    mockFetch(
      () => {
        auditCalls += 1
        return auditCalls === 1
          ? Response.json({}, { status: 500 })
          : Response.json(auditLogPageFixture())
      },
      undefined,
      () => Response.json(auditLogOperatorPageFixture()),
    )
    renderWithProbe('/admin/audit-logs')
    await screen.findByRole('alert')

    const segment = screen.getByRole('button', { name: /依操作者/ })
    segment.focus()
    fireEvent.click(segment)

    expect(await screen.findByText('已載入 1 位操作者')).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(document.activeElement).toBe(segment)
  })

  it('互動過後瀏覽器返回造成的載入失敗不搶焦點', async () => {
    let plainCalls = 0
    mockFetch((url) => {
      if (url.searchParams.get('event_type')) {
        return Response.json(auditLogPageFixture())
      }
      plainCalls += 1
      return plainCalls === 1
        ? Response.json(auditLogPageFixture())
        : Response.json({}, { status: 500 })
    })
    renderWithProbe('/admin/audit-logs')
    await screen.findByText('新增位置', { selector: 'h2' })
    fireEvent.change(screen.getByLabelText('事件類型'), {
      target: { value: 'project_zone.updated' },
    })
    fireEvent.click(screen.getByRole('button', { name: '查詢' }))
    await waitFor(() => {
      expect(searchOf().get('event_type')).toBe('project_zone.updated')
    })
    await screen.findByText('新增位置', { selector: 'h2' })

    const back = screen.getByRole('button', { name: '測試返回' })
    back.focus()
    fireEvent.click(back)

    const alert = await screen.findByRole('alert')
    expect(document.activeElement).not.toBe(alert)
    expect(alert.contains(document.activeElement)).toBe(false)
  })

  it('依操作者初次載入尚無資料時不顯示載入更多鈕', async () => {
    mockFetch(
      undefined,
      undefined,
      () => new Promise<Response>(() => {}) as unknown as Response,
    )
    renderWithProbe(operatorEntry('project.created'))

    expect(await screen.findByText('載入操作者彙總中…')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: /載入更多|載入中/ }),
    ).toBeNull()
  })

  it('起訖時間永遠是 datetime-local：空值未聚焦顯示「不限」，聚焦或有值顯示原生欄位', async () => {
    mockFetch()
    renderAuditLogPage()
    await screen.findByText('新增位置', { selector: 'h2' })

    const input = screen.getByLabelText('起始時間（含）')
    const control = input.closest('.audit-datetime-control') as HTMLElement
    expect(input).toHaveAttribute('type', 'datetime-local')
    expect(input).toHaveValue('')
    expect(input).toHaveAccessibleDescription('留空表示不限')
    expect(control).toHaveAttribute('data-unlimited')
    expect(within(control).getByText('不限')).toHaveAttribute(
      'aria-hidden',
      'true',
    )
    expect(within(control).getByText('不限')).toHaveAttribute(
      'data-audit-ignore',
      'Safari 原生空日期欄會覆蓋這個裝飾文字',
    )
    expect(screen.queryByRole('button', { name: '清除起始時間' })).toBeNull()

    // Tab 進入（聚焦）：同一個欄位，不換型態，覆蓋層消失。
    fireEvent.focus(input)
    expect(screen.getByLabelText('起始時間（含）')).toBe(input)
    expect(control).not.toHaveAttribute('data-unlimited')
    expect(within(control).queryByText('不限')).toBeNull()
    // 沒填就離開，回到「不限」。
    fireEvent.blur(input)
    expect(control).toHaveAttribute('data-unlimited')
  })

  it('有值時顯示原生欄位；清除後焦點留在欄位並可再輸入，離開才顯示「不限」', async () => {
    mockFetch()
    renderAuditLogPage()
    await screen.findByText('新增位置', { selector: 'h2' })

    const input = setDateTime('起始時間（含）', '2026-10-10T08:00')
    const control = input.closest('.audit-datetime-control') as HTMLElement
    expect(control).not.toHaveAttribute('data-unlimited')
    fireEvent.click(screen.getByRole('button', { name: '清除起始時間' }))
    expect(input).toHaveValue('')
    expect(input).toHaveFocus()
    // 仍聚焦：顯示原生空欄位，可以直接再輸入或再點擊。
    expect(control).not.toHaveAttribute('data-unlimited')
    expect(screen.queryByRole('button', { name: '清除起始時間' })).toBeNull()
    fireEvent.change(input, { target: { value: '2026-10-12T09:30' } })
    expect(input).toHaveValue('2026-10-12T09:30')
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.blur(input)
    expect(control).toHaveAttribute('data-unlimited')

    setDateTime('結束時間（不含）', '2026-10-11T08:00')
    fireEvent.click(screen.getByRole('button', { name: '清除結束時間' }))
    expect(screen.getByLabelText('結束時間（不含）')).toHaveValue('')
  })

  it('編輯中（含網址帶值後）清掉一段不會被換成「不限」', async () => {
    mockFetch()
    renderWithProbe('/admin/audit-logs?view=all&from=2026-10-10T00:00:00.000Z')
    await screen.findByText('新增位置', { selector: 'h2' })
    const input = screen.getByLabelText('起始時間（含）') as HTMLInputElement
    expect(input.value).not.toBe('')
    input.focus()
    // Backspace 清掉一段時，瀏覽器會讓 value 變成空字串。
    fireEvent.change(input, { target: { value: '' } })
    const control = input.closest('.audit-datetime-control') as HTMLElement
    expect(screen.getByLabelText('起始時間（含）')).toBe(input)
    expect(input).toHaveFocus()
    expect(control).not.toHaveAttribute('data-unlimited')
    expect(within(control).queryByText('不限')).toBeNull()
  })

  it('showPicker 只在「點在不限覆蓋層」時開一次：空值未聚焦的 pointerdown 後接 click', async () => {
    const showPicker = installShowPicker()
    mockFetch()
    renderAuditLogPage()
    await screen.findByText('新增位置', { selector: 'h2' })
    const input = screen.getByLabelText('起始時間（含）')

    fireEvent.pointerDown(input)
    fireEvent.click(input)
    expect(showPicker).toHaveBeenCalledTimes(1)

    // 旗標用完即清：之後沒有新的 pointerdown，單獨的 click 不再開。
    fireEvent.click(input)
    expect(showPicker).toHaveBeenCalledTimes(1)
  })

  it('showPicker 不會在已聚焦、已有值或沒有 pointerdown 的 click 呼叫', async () => {
    const showPicker = installShowPicker()
    mockFetch()
    renderAuditLogPage()
    await screen.findByText('新增位置', { selector: 'h2' })
    const input = screen.getByLabelText('起始時間（含）')

    // 沒有 pointerdown 的 click（例如鍵盤或程式觸發）。
    fireEvent.click(input)
    // 已聚焦（編輯各段）：覆蓋層不在，不彈視窗。
    fireEvent.focus(input)
    fireEvent.pointerDown(input)
    fireEvent.click(input)
    fireEvent.blur(input)
    // 有值：沒有「不限」覆蓋層。
    fireEvent.change(input, { target: { value: '2026-10-10T08:00' } })
    fireEvent.pointerDown(input)
    fireEvent.click(input)
    expect(showPicker).not.toHaveBeenCalled()
  })

  it('瀏覽器不支援 showPicker 或呼叫時丟錯，欄位仍可正常輸入', async () => {
    mockFetch()
    renderAuditLogPage()
    await screen.findByText('新增位置', { selector: 'h2' })
    const input = screen.getByLabelText('起始時間（含）')

    // 不支援：HTMLInputElement 上沒有 showPicker。
    expect((input as { showPicker?: () => void }).showPicker).toBeUndefined()
    fireEvent.pointerDown(input)
    expect(() => fireEvent.click(input)).not.toThrow()

    // 支援但丟錯（例如沒有使用者啟用狀態）。
    const showPicker = installShowPicker(() => {
      throw new DOMException('no user activation', 'NotAllowedError')
    })
    fireEvent.pointerDown(input)
    expect(() => fireEvent.click(input)).not.toThrow()
    expect(showPicker).toHaveBeenCalledTimes(1)

    fireEvent.change(input, { target: { value: '2026-10-10T08:00' } })
    expect(input).toHaveValue('2026-10-10T08:00')
  })

  it('網址帶起訖值，清空後離開欄位顯示「不限」，送出不再帶條件', async () => {
    const fetcher = mockFetch()
    renderWithProbe('/admin/audit-logs?view=all&from=2026-10-10T00:00:00.000Z')
    await screen.findByText('新增位置', { selector: 'h2' })
    const input = screen.getByLabelText('起始時間（含）') as HTMLInputElement
    fireEvent.click(screen.getByRole('button', { name: '清除起始時間' }))
    fireEvent.blur(input)
    expect(input.closest('.audit-datetime-control')).toHaveAttribute(
      'data-unlimited',
    )
    fireEvent.click(screen.getByRole('button', { name: '查詢' }))
    await waitFor(() => {
      expect(searchOfFetch(fetcher).has('from')).toBe(false)
    })
    expect(searchOf().has('from')).toBe(false)
  })

  it('起訖時間填值後送出的值不變，清除後不再帶條件', async () => {
    const fetcher = mockFetch()
    renderAuditLogPage()
    await screen.findByText('新增位置', { selector: 'h2' })
    setDateTime('起始時間（含）', auditContract.local_from)
    fireEvent.click(screen.getByRole('button', { name: '查詢' }))
    await waitFor(() => {
      expect(searchOfFetch(fetcher).get('from')).toBe(auditContract.query.from)
    })
    fireEvent.click(screen.getByRole('button', { name: '清除起始時間' }))
    fireEvent.click(screen.getByRole('button', { name: '查詢' }))
    await waitFor(() => {
      expect(searchOfFetch(fetcher).has('from')).toBe(false)
    })
  })

  it('事件類型下拉依類別分組，並涵蓋每個事件', async () => {
    mockFetch()
    renderAuditLogPage()
    await screen.findByText('新增位置', { selector: 'h2' })
    const select = screen.getByRole('combobox', { name: '事件類型' })
    const groups = [...select.querySelectorAll('optgroup')]
    expect(groups.map((group) => group.label)).toEqual([
      '照片',
      '查驗單與計畫',
      '專案與檢查表',
      '位置與角色',
      '人員與帳號',
      '公司',
      '權限',
      '範本與範本建議',
      '報告',
    ])
    expect(
      within(groups[0]).getByRole('option', { name: '刪除照片' }),
    ).toHaveValue('evidence.photo_deleted')
    const grouped = groups.flatMap((group) =>
      [...group.querySelectorAll('option')].map((option) => option.value),
    )
    expect(new Set(grouped)).toEqual(new Set(auditContract.event_types))
  })

  it('操作者下拉與表格都是「姓名．單位」，舊的外部協作類別文字改顯示姓名', async () => {
    mockFetch(() =>
      Response.json(
        auditLogPageFixture({
          items: [
            auditLogEntryFixture({
              id: 'legacy',
              created_by: 'user-2',
              actor_snapshot: '外部協作人員（未填單位）',
            }),
          ],
        }),
      ),
    )
    renderAuditLogPage()

    const row = (
      await screen.findByText('新增位置', { selector: 'h2' })
    ).closest('tr') as HTMLElement
    const link = await within(row).findByRole('button', { name: '班' })
    expect(link).toBeVisible()
    expect(within(row).getByText('外部協作人員（未填單位）')).toBeVisible()
    expect(within(row).getByText('帳號：ben')).toBeVisible()
    expect(
      await screen.findByRole('option', { name: '班 (ben)' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('option', { name: '安娜新名．乙公司 (anna)' }),
    ).toBeInTheDocument()
  })

  it('人員名單查不到時，對象借用同頁的名稱快照而不是只顯示「人員」', async () => {
    mockFetch(() =>
      Response.json(
        auditLogPageFixture({
          items: [
            auditLogEntryFixture({
              id: 'active',
              event_type: 'user.active_changed',
              entity_type: 'user',
              entity_id: 'gone-user',
              before: { is_active: true },
              after: { is_active: false },
            }),
            auditLogEntryFixture({
              id: 'deleted',
              event_type: 'user.deleted',
              entity_type: 'user',
              entity_id: 'gone-user',
              before: { username: 'gone', name_zh: '林家禾' },
              after: null,
            }),
          ],
        }),
      ),
    )
    renderAuditLogPage()

    await screen.findAllByText('人員：林家禾')
    expect(screen.getAllByText('人員：林家禾')).toHaveLength(2)
  })

  it('展開的改前改後在該列下方整列顯示，收合時沒有明細列', async () => {
    mockFetch()
    renderAuditLogPage()
    const row = (
      await screen.findByText('新增位置', { selector: 'h2' })
    ).closest('tr') as HTMLElement
    expect(document.querySelector('.data-table-detail')).toBeNull()
    const toggle = within(row).getByRole('button', {
      name: '查看內容',
    })
    fireEvent.click(toggle)
    expect(document.querySelectorAll('.data-table-detail')).toHaveLength(1)
    expect(toggle).toHaveAttribute(
      'aria-controls',
      row.nextElementSibling?.querySelector('.audit-detail')?.id,
    )
    fireEvent.click(toggle)
    expect(document.querySelector('.data-table-detail')).toBeNull()
  })

  it('切換檢視時表單還原成網址的條件，網址的事件碼不在下拉時也不顯示「全部」', async () => {
    const fetcher = mockFetch(undefined, undefined, () =>
      Response.json(auditLogOperatorPageFixture()),
    )
    renderWithProbe(
      '/admin/audit-logs?view=all&event_type=project_zone.created',
    )
    await screen.findByText('新增位置', { selector: 'h2' })
    const select = screen.getByRole('combobox', { name: '事件類型' })
    expect(select).toHaveValue('project_zone.created')

    // 改了草稿但沒按「查詢」；名單只吃網址的條件，表單必須一致。
    fireEvent.change(select, { target: { value: 'project_zone.updated' } })
    fireEvent.click(screen.getByRole('button', { name: /依操作者/ }))
    await screen.findByText('已載入 1 位操作者')
    expect(screen.getByRole('combobox', { name: '事件類型' })).toHaveValue(
      'project_zone.created',
    )
    expect(
      requestsTo(fetcher, '/audit-logs/operators')
        .at(-1)
        ?.searchParams.get('event_type'),
    ).toBe('project_zone.created')
  })

  it('網址的事件碼不在下拉分組時補一個選項，不退回「全部」', async () => {
    mockFetch()
    renderAuditLogPage([
      '/admin/audit-logs?view=all&event_type=future.unmapped',
    ])
    await screen.findByText('新增位置', { selector: 'h2' })
    const select = screen.getByRole('combobox', { name: '事件類型' })
    expect(select).toHaveValue('future.unmapped')
    expect(
      within(select).getByRole('option', { name: '其他操作' }),
    ).toBeInTheDocument()
  })

  it('借用同頁快照時取最新一筆（紀錄由新到舊，已有就不覆蓋）', async () => {
    mockFetch(() =>
      Response.json(
        auditLogPageFixture({
          items: [
            auditLogEntryFixture({
              id: 'new',
              created_by: 'gone-user',
              actor_snapshot: '新姓名．甲公司',
              entity_type: 'user',
              entity_id: 'gone-user',
              event_type: 'user.active_changed',
              after: { is_active: false },
            }),
            auditLogEntryFixture({
              id: 'old',
              created_by: 'gone-user',
              actor_snapshot: '舊姓名．甲公司',
              entity_type: 'user',
              entity_id: 'gone-user',
              event_type: 'user.active_changed',
              after: { is_active: true },
            }),
          ],
        }),
      ),
    )
    renderAuditLogPage()

    await waitFor(() =>
      expect(screen.getAllByText('人員：新姓名．甲公司')).toHaveLength(2),
    )
    expect(screen.queryByText('人員：舊姓名．甲公司')).toBeNull()
  })
})
