import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../../http'
import * as api from './api'
import ReportForm from './ReportForm'
import { CUSTOM_TEMPLATE_HINT } from './ReportConfirmCards'

vi.mock('./api', async (original) => ({
  ...(await original<typeof import('./api')>()),
  saveReportForm: vi.fn(),
  regenerateReport: vi.fn(),
  getReport: vi.fn(),
  getReportCoverage: vi.fn(async () => []),
}))
vi.mock('../projects/projectCompaniesApi', () => ({
  getCompanyCandidates: vi.fn(async () => [
    { id: 'c1', name: 'DEMO 營造', is_active: true },
    { id: 'c2', name: 'DEMO 監造', is_active: true },
  ]),
}))

function detail(extra: Partial<api.ReportDetail> = {}): api.ReportDetail {
  return {
    id: 'r1',
    name: '示範報告',
    default_name: '示範報告',
    document_number: 'RPT-001',
    revision: 1,
    revision_label: 'A',
    text_fields: {},
    defaults: { 'header.project.name': '示範工程' },
    form_revision: 2,
    editable_fields: [],
    coverage: [
      {
        id: 'i1',
        title: '給水管試壓',
        task_name: '任務',
        zone_name: null,
        location_text: null,
        completed_at: null,
      },
      {
        id: 'i2',
        title: '排水檢查',
        task_name: '任務',
        zone_name: null,
        location_text: null,
        completed_at: null,
      },
    ],
    template_name: '通用自主檢查表',
    template_version: 3,
    template_is_builtin: true,
    optional_pages: [],
    company_roles: [
      {
        role_key: 'contractor',
        company_id: 'c1',
        company_name: 'DEMO 營造',
        source: 'PROJECT',
        field_overrides: {},
      },
      {
        role_key: 'supervisor',
        company_id: null,
        company_name: null,
        source: 'EMPTY',
        field_overrides: {},
      },
    ],
    ...extra,
  } as unknown as api.ReportDetail
}

const onSelect = vi.fn()
const onSaved = vi.fn()

function show(value: api.ReportDetail = detail(), state: unknown = undefined) {
  return render(
    <RouterProvider
      router={createMemoryRouter(
        [
          {
            path: '/',
            element: (
              <ReportForm
                detail={value}
                projectId="p1"
                onSelect={onSelect}
                onSaved={onSaved}
                onReload={vi.fn()}
              />
            ),
          },
        ],
        { initialEntries: [{ pathname: '/', state }] },
      )}
    />,
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.saveReportForm).mockResolvedValue({ form_revision: 3 })
  vi.mocked(api.getReport).mockResolvedValue(detail())
  vi.mocked(api.getReportCoverage).mockResolvedValue([])
  vi.mocked(api.regenerateReport).mockResolvedValue(
    {} as Awaited<ReturnType<typeof api.regenerateReport>>,
  )
})

describe('確認資料（步驟 ②，RPT-AC55、AC45）', () => {
  it('只有一個返回出口，儲存草稿與產生報告同在操作列', () => {
    show()
    const back = screen.getByRole('button', { name: '← 返回上一步' })
    const generate = screen.getByRole('button', { name: '產生報告' })
    const saveDraft = screen.getByRole('button', { name: '儲存草稿' })
    expect(screen.getAllByRole('button', { name: /返回上一步/ })).toHaveLength(
      1,
    )
    expect(back.closest('.report-titlebar')).not.toBeNull()
    expect(back.closest('[data-bottom-bar]')).toBeNull()
    expect(screen.queryByRole('button', { name: '取消' })).toBeNull()
    expect(saveDraft.closest('[data-bottom-bar]')).toBe(
      generate.closest('[data-bottom-bar]'),
    )
  })

  it('內嵌收錄沒有第二個回到挑選出口', async () => {
    show()
    await waitFor(() => expect(screen.queryByText('載入收錄內容…')).toBeNull())
    expect(screen.queryByRole('button', { name: '回到挑選' })).toBeNull()
    expect(screen.getByRole('button', { name: '← 返回上一步' })).toBeVisible()
  })

  it('有修改時返回會先儲存成功才回選單', async () => {
    show()
    const name = screen.getByLabelText('報告名稱')
    fireEvent.change(name, { target: { value: 'DEMO 已修改報告' } })
    fireEvent.click(screen.getByRole('button', { name: '← 返回上一步' }))
    await waitFor(() => expect(api.saveReportForm).toHaveBeenCalled())
    await waitFor(() => expect(onSelect).toHaveBeenCalled())
    expect(
      vi.mocked(api.saveReportForm).mock.invocationCallOrder[0],
    ).toBeLessThan(onSelect.mock.invocationCallOrder[0])
  })

  it('返回儲存失敗時保留內容且不離開', async () => {
    vi.mocked(api.saveReportForm).mockRejectedValueOnce(
      new HttpError(409, 'report.form_conflict'),
    )
    show()
    const name = screen.getByLabelText('報告名稱')
    fireEvent.change(name, { target: { value: 'DEMO 未存變更' } })
    fireEvent.click(screen.getByRole('button', { name: '← 返回上一步' }))
    expect(await screen.findByText(/別的分頁或同事剛改過/)).toBeVisible()
    expect(screen.getByLabelText('報告名稱')).toHaveValue('DEMO 未存變更')
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('收錄失效時保留頁首返回出口並指向它重新挑選', async () => {
    vi.mocked(api.regenerateReport).mockRejectedValueOnce(
      new HttpError(409, 'report.selection_outdated', [
        '收錄內容已更新，請重新選擇。',
      ]),
    )
    show()
    fireEvent.click(screen.getByRole('button', { name: '產生報告' }))
    expect(
      await screen.findByText(/收錄的內容和目前的查核資料對不上/),
    ).toBeVisible()
    expect(screen.getByRole('button', { name: '← 返回上一步' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '回到「挑選」' })).toBeNull()
    expect(
      screen.getByText(/使用頁首「返回上一步」重新選擇；表單會先儲存/),
    ).toBeVisible()
  })

  it('標題與說明清楚；底部主按鈕「產生報告」', () => {
    show()
    expect(screen.getByRole('heading', { name: '確認資料' })).toBeVisible()
    expect(
      screen.getByText(
        '資料已按專案與所選查驗單帶入。' +
          '請在下方核對或修改，再按「產生報告」。' +
          '改動只影響這份報告。',
      ),
    ).toBeVisible()
    expect(screen.getByRole('button', { name: '產生報告' })).toHaveClass(
      'btn-primary',
    )
    fireEvent.click(screen.getByRole('button', { name: '← 返回上一步' }))
    expect(onSelect).toHaveBeenCalledWith(detail())
  })

  it.each(['目前的樣板不會印出這一欄', '印在報告抬頭'])(
    '業主、地點欄的「印在哪裡」說明照後端給的字顯示，不寫死：%s',
    (where) => {
      // 後端依目前樣板能不能印出這一欄決定說法（格式 2 內建版面會印業主
      // 與地點，說法是「印在報告抬頭」）；畫面只負責原樣顯示。
      show(
        detail({
          editable_fields: [
            {
              key: 'header.company.client',
              label: '業主',
              where,
              help: '',
            },
            {
              key: 'header.project.location',
              label: '地點',
              where,
              help: '',
            },
          ],
        }),
      )
      expect(screen.getAllByText(where)).toHaveLength(2)
    },
  )

  it('「← 返回上一步」沒改動時直接回選單，保留選取', () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: '← 返回上一步' }))
    expect(onSelect).toHaveBeenCalled()
    expect(api.saveReportForm).not.toHaveBeenCalled()
  })

  it('選配頁三項可勾；不勾回到沒有時，不送 optional_pages', async () => {
    show(detail({ optional_pages: ['cover'] }))
    const cover = screen.getByRole('checkbox', { name: '附上送審面單' })
    const application = screen.getByRole('checkbox', {
      name: '附上查驗申請單',
    })
    expect(cover).toBeChecked()
    expect(application).not.toBeChecked()
    fireEvent.click(application)
    fireEvent.click(application)
    fireEvent.click(screen.getByRole('button', { name: '儲存草稿' }))
    await waitFor(() => expect(api.saveReportForm).toHaveBeenCalled())
    expect(vi.mocked(api.saveReportForm).mock.calls[0]).toHaveLength(5)
  })

  it('改選配頁：送固定順序的 optional_pages，只改這份', async () => {
    show()
    fireEvent.click(screen.getByRole('checkbox', { name: '附上查驗申請單' }))
    fireEvent.click(screen.getByRole('checkbox', { name: /業主查驗表/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: '附上送審面單' }))
    fireEvent.click(screen.getByRole('button', { name: '儲存草稿' }))
    await waitFor(() => expect(api.saveReportForm).toHaveBeenCalled())
    expect(vi.mocked(api.saveReportForm).mock.calls[0][5]).toEqual({
      optional_pages: ['cover', 'owner_form', 'application'],
    })
  })

  it('自訂樣板的選配頁卡片有「不會因這些選項增頁」的提示；內建沒有', () => {
    const { unmount } = show(detail({ template_is_builtin: false }))
    expect(screen.getByText(`${CUSTOM_TEMPLATE_HINT}。`)).toBeVisible()
    unmount()
    show()
    expect(screen.queryByText(`${CUSTOM_TEMPLATE_HINT}。`)).toBeNull()
  })

  it('承包廠商與監造單位預填，可更換公司與逐欄覆寫，只送有改的角色', async () => {
    show()
    const card = within(
      screen.getByRole('group', { name: /承包廠商與監造單位/ }),
    )
    expect(card.getByLabelText('承包廠商')).toHaveValue('c1')
    expect(card.getByLabelText('監造單位')).toHaveValue('')
    expect(
      await screen.findAllByRole('option', { name: 'DEMO 監造' }),
    ).not.toHaveLength(0)
    fireEvent.change(card.getByLabelText('監造單位'), {
      target: { value: 'c2' },
    })
    fireEvent.change(card.getByLabelText('承包廠商名稱'), {
      target: { value: 'DEMO 營造（本案名稱）' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存草稿' }))
    await waitFor(() => expect(api.saveReportForm).toHaveBeenCalled())
    expect(vi.mocked(api.saveReportForm).mock.calls[0][5]).toEqual({
      company_roles: [
        {
          role_key: 'contractor',
          company_id: 'c1',
          field_overrides: { name: 'DEMO 營造（本案名稱）' },
        },
        { role_key: 'supervisor', company_id: 'c2', field_overrides: {} },
      ],
    })
  })

  it('後端還沒提供公司角色時，整張卡不出現', () => {
    show(detail({ company_roles: undefined }))
    expect(
      screen.queryByRole('group', { name: /承包廠商與監造單位/ }),
    ).toBeNull()
  })

  it('報告樣板卡顯示名稱、版次與內建；預設樣板失效時有改用內建的提示', () => {
    show(detail(), { templateFallback: true })
    expect(
      within(screen.getByRole('region', { name: '報告樣板' })).getByText(
        /通用自主檢查表（版次 3），系統內建/,
      ),
    ).toBeVisible()
    expect(screen.getByText(/改用系統內建樣板/)).toBeVisible()
    expect(document.body.textContent ?? '').not.toMatch(
      /[，。；：！？、] [\p{Script=Han}]/u,
    )
  })
})

it('資料卡以區塊標題標示群組，保留真正欄位標籤', () => {
  show()
  for (const name of [
    '文件編號與名稱',
    '抬頭資料：承包廠商與監造單位',
    '要附上的頁面（選填）',
    '本報告的專案文字',
  ]) {
    const group = screen.getByRole('group', { name })
    expect(within(group).getByRole('heading', { name })).toBeVisible()
    expect(group.querySelector('legend')).toBeNull()
  }
  expect(screen.getByLabelText('報告名稱')).toBeVisible()
})
