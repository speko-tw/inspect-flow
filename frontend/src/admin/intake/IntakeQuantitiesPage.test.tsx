import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { CurrentUserProvider } from '../../auth/useCurrentUser'
import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import { currentUserFixture } from '../../testing/contractFixtures'
import summary from '../../sheets/fixtures/summary.get.response.json'
import quantities from '../../sheets/fixtures/intake_quantities.get.response.json'
import sheet from '../../sheets/fixtures/sheets.list.response.json'
import { SheetsApiError } from '../../sheets'
import { WorkflowSummaryProvider } from '../projectHome/WorkflowSummaryProvider'
import IntakeQuantitiesPage from './IntakeQuantitiesPage'

const mocks = vi.hoisted(() => ({
  summary: vi.fn(),
  quantities: vi.fn(),
  list: vi.fn(),
}))
vi.mock('../projectHome/api', () => ({ getWorkflowSummary: mocks.summary }))
vi.mock('../../sheets', async (original) => ({
  ...(await original<typeof import('../../sheets')>()),
  summaryApi: { intakeQuantities: mocks.quantities },
  sheetsApi: { list: mocks.list },
}))

function show(search = '', role = 'manager') {
  return render(
    <DataMemoryRouter
      initialEntries={[`/projects/demo/intake-quantities${search}`]}
    >
      <CurrentUserProvider
        value={{
          user: currentUserFixture({
            has_project_access: true,
            project_roles: [role],
            is_admin: role === 'admin',
          }),
          clear: vi.fn(),
        }}
      >
        <WorkflowSummaryProvider>
          <Routes>
            <Route
              path="/projects/:projectId/intake-quantities"
              element={<IntakeQuantitiesPage />}
            />
          </Routes>
        </WorkflowSummaryProvider>
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.summary.mockResolvedValue(summary)
  mocks.quantities.mockResolvedValue(quantities)
})

describe('SHT 進貨數量統計', () => {
  it('摘要尚未確認時只顯示權限確認，不閃現專案框架', async () => {
    let resolve!: (value: typeof summary) => void
    mocks.summary.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      }),
    )
    show('', 'inspector')
    expect(screen.getByRole('status')).toHaveTextContent('正在確認專案權限')
    expect(screen.queryByRole('heading')).toBeNull()
    expect(screen.queryByText('篩選材料與進場日')).toBeNull()
    expect(screen.queryByRole('navigation', { name: '專案區段' })).toBeNull()
    await act(async () =>
      resolve({ ...summary, can_view_intake_quantities: false }),
    )
    expect(
      await screen.findByRole('heading', { name: '無權限' }),
    ).toBeVisible()
    expect(mocks.quantities).not.toHaveBeenCalled()
  })

  it.each(['manager', 'viewer', 'admin'])(
    'AC105 %s 的能力 true 可以讀取，保留十進位字串',
    async (role) => {
      show('', role)
      expect(await screen.findByRole('table')).toHaveTextContent('48 組')
      expect(
        within(screen.getByRole('navigation', { name: '麵包屑' })).getByText(
          '進貨數量統計',
        ),
      ).toHaveAttribute('aria-current', 'page')
      expect(screen.getByRole('table')).toHaveTextContent('12.5 組')
      expect(screen.getByRole('table')).toHaveTextContent('1 張')
      expect(screen.getByText(/這是進貨數量統計，不是庫存/)).toBeVisible()
      fireEvent.click(screen.getByText(/張進料單還沒填進貨數量/))
      expect(screen.getByRole('link', { name: '打開' })).toHaveAttribute(
        'href',
        '/projects/demo/sheets/' + quantities.missing_qty_sheets[0].id,
      )
    },
  )

  it.each(['engineer', 'inspector'])(
    'AC105 %s 直接輸入網址無權限且不呼叫進貨端點',
    async (role) => {
      mocks.summary.mockResolvedValue({
        ...summary,
        can_view_intake_quantities: false,
      })
      show('', role)
      expect(
        await screen.findByRole('heading', { name: '無權限' }),
      ).toBeVisible()
      expect(mocks.quantities).not.toHaveBeenCalled()
    },
  )

  it.each([403, 404])('API %s 不會變成零筆資料', async (status) => {
    mocks.quantities.mockRejectedValue(new SheetsApiError(status))
    show()
    await waitFor(() => expect(mocks.quantities).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByText('載入中…')).toBeNull())
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByText(/還沒有填過進貨數量的單/)).toBeNull()
    expect(
      screen.getByRole('heading', {
        name: status === 403 ? '無權限' : /找不到/,
      }),
    ).toBeVisible()
  })

  it('AC104 同名不同單位分列、不以 Number 重算數量', async () => {
    mocks.quantities.mockResolvedValue({
      ...quantities,
      rows: [
        { ...quantities.rows[0], total_qty: '9007199254740993.123' },
        { ...quantities.rows[0], unit: '箱', total_qty: '0.3' },
      ],
    })
    show()
    const table = await screen.findByRole('table')
    expect(table).toHaveTextContent('9007199254740993.123 組')
    expect(table).toHaveTextContent('0.3 箱')
  })

  it('篩選同步網址、送出 q 與進場日期，清除後重新查詢', async () => {
    show()
    await screen.findByRole('table')
    const heading = screen.getByRole('heading', { name: '進貨數量統計' })
    fireEvent.click(screen.getByText('篩選材料與進場日'))
    fireEvent.change(screen.getByLabelText('材料名稱'), {
      target: { value: ' 水管 ' },
    })
    fireEvent.change(screen.getByLabelText('進場日從'), {
      target: { value: '2026-12-01' },
    })
    fireEvent.change(screen.getByLabelText('進場日到'), {
      target: { value: '2026-12-25' },
    })
    fireEvent.click(screen.getByRole('button', { name: '篩選' }))
    await waitFor(() =>
      expect(mocks.quantities).toHaveBeenLastCalledWith('demo', {
        q: '水管',
        arrival_from: '2026-12-01',
        arrival_to: '2026-12-25',
      }),
    )
    expect(mocks.summary).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('heading', { name: '進貨數量統計' })).toBe(heading)
    expect(screen.getByLabelText('材料名稱')).toHaveValue('水管')
    fireEvent.click(screen.getByRole('link', { name: '清除條件' }))
    await waitFor(() =>
      expect(mocks.quantities).toHaveBeenLastCalledWith('demo', {
        q: undefined,
        arrival_from: undefined,
        arrival_to: undefined,
      }),
    )
    expect(screen.getByLabelText('材料名稱')).toHaveValue('')
    expect(screen.getByLabelText('進場日從')).toHaveValue('')
    expect(mocks.summary).toHaveBeenCalledTimes(1)
  })

  it('反向日期就近回饋，不送出錯誤條件', async () => {
    show()
    await screen.findByRole('table')
    fireEvent.click(screen.getByText('篩選材料與進場日'))
    fireEvent.change(screen.getByLabelText('進場日從'), {
      target: { value: '2026-12-25' },
    })
    fireEvent.change(screen.getByLabelText('進場日到'), {
      target: { value: '2026-12-01' },
    })
    fireEvent.click(screen.getByRole('button', { name: '篩選' }))
    expect(screen.getByRole('alert')).toHaveTextContent(
      '結束日期不能早於開始日期',
    )
    expect(mocks.quantities).toHaveBeenCalledTimes(1)
  })

  it.each(['', '?q=DEMO'])(
    '零筆資料區分沒有填過數量與篩選無結果 %s',
    async (search) => {
      mocks.quantities.mockResolvedValue({
        rows: [],
        missing_qty_sheets: [],
        note: 'NOT_INVENTORY',
      })
      show(search)
      expect(
        await screen.findByRole('heading', {
          name: search
            ? '找不到符合的已填進貨數量的進料單'
            : '還沒有填過進貨數量的單',
        }),
      ).toBeVisible()
    },
  )

  it('載入與錯誤可見，重試後恢復資料', async () => {
    let reject!: (error: Error) => void
    mocks.quantities.mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail
      }),
    )
    show()
    expect(screen.getByRole('status')).toHaveTextContent('正在確認專案權限')
    await waitFor(() => expect(mocks.quantities).toHaveBeenCalled())
    expect(screen.getByRole('status')).toHaveTextContent('載入中')
    await act(async () => {
      reject(new Error('network'))
    })
    expect(await screen.findByRole('alert')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
    expect(await screen.findByRole('table')).toHaveTextContent('48 組')
    expect(
      within(screen.getByRole('navigation', { name: '麵包屑' })).getByText(
        '進貨數量統計',
      ),
    ).toHaveAttribute('aria-current', 'page')
  })

  it('看明細讀完分頁，只顯示同單位、同日期、非草稿非作廢的單', async () => {
    const sample = {
      ...sheet.items[0],
      name: '避震器',
      status: 'PENDING',
      intake: {
        ...sheet.items[0].intake,
        received_qty: '24',
        received_qty_unit: '組',
        arrival_date: '2026-12-20',
        delivery_no: 'DEMO-DEL-01',
      },
    }
    mocks.list
      .mockResolvedValueOnce({
        items: [
          { ...sample, id: 'one' },
          { ...sample, id: 'draft', status: 'DRAFT' },
        ],
        next_cursor: 'next',
      })
      .mockResolvedValueOnce({
        items: [
          { ...sample, id: 'two' },
          {
            ...sample,
            id: 'old',
            intake: { ...sample.intake, arrival_date: '2026-11-01' },
          },
          {
            ...sample,
            id: 'box',
            intake: { ...sample.intake, received_qty_unit: '箱' },
          },
        ],
        next_cursor: null,
      })
    show('?arrival_from=2026-12-01')
    fireEvent.click(
      await screen.findByRole('button', { name: '看明細：避震器' }),
    )
    const list = await screen.findByRole('list', { name: '避震器進貨明細' })
    expect(list.querySelectorAll('li')).toHaveLength(2)
    expect(list).toHaveTextContent('送貨單 DEMO-DEL-01')
    expect(list).toHaveTextContent('還沒查完')
    expect(mocks.list).toHaveBeenLastCalledWith('demo', {
      inspection_type: 'INTAKE',
      name_exact: '避震器',
      limit: 100,
      cursor: 'next',
    })
    fireEvent.click(screen.getByRole('button', { name: '收起：避震器' }))
    expect(screen.queryByRole('list', { name: '避震器進貨明細' })).toBeNull()
  })
})
