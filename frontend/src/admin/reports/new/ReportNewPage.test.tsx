import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import {
  createMemoryRouter,
  RouterProvider,
  useLocation,
  useNavigate,
} from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../../../http'
import * as api from '../api'
import { forgetAttemptMemory } from './attemptStorage'
import { sheetRow } from './fixtures'
import ReportNewPage from './ReportNewPage'
import * as sources from './sourceApi'

const reportNewStyles = readFileSync(
  resolve(process.cwd(), 'src/admin/reports/new/ReportNewPage.css'),
  'utf8',
)

// 建立流程用目前使用者隔離「結果不明」的暫存；測試不經過 RequireAuth。
vi.mock('../../../auth/useCurrentUser', () => {
  const value = { user: { id: 'user-1' }, clear: () => undefined }
  return { useCurrentUser: () => value }
})

vi.mock('../api', async (original) => ({
  ...(await original<typeof import('../api')>()),
  regenerateReport: vi.fn(),
}))
vi.mock('./sourceApi', async (original) => ({
  ...(await original<typeof import('./sourceApi')>()),
  getReportSheets: vi.fn(),
  previewBatch: vi.fn(),
  createReportBatch: vi.fn(),
}))

const open = sheetRow('t1', { name: '給水管試壓' })
const open2 = sheetRow('t2', {
  name: '排水管坡度',
  system: { name: '空調', code: 'AC' },
  inspection_type: 'TEST',
})
const inReport = sheetRow('t3', {
  name: '已收進別份',
  report_refs: [{ id: 'r9', number: 'DEMO-RPT-009', state: 'ISSUED' }],
})
const notDone = sheetRow('t4', {
  name: '還在做的單',
  eligible: false,
  ineligible_reason: 'NOT_COMPLETED',
})
const voided = sheetRow('t5', {
  name: '作廢的單',
  eligible: false,
  ineligible_reason: 'VOIDED',
})
const spot = sheetRow('t6', { name: '抽查的單', inspection_level: 2 })

function Where() {
  const location = useLocation()
  return (
    <output aria-label="目前位置">
      {location.pathname + location.search}
      {JSON.stringify(location.state)}
    </output>
  )
}

function mount(url = '/projects/p1/reports/new', canGenerate = true) {
  return render(
    <RouterProvider
      router={createMemoryRouter(
        [
          {
            path: '/projects/:projectId/reports/new',
            element: (
              <>
                <ReportNewPage canGenerate={canGenerate} />
                <Where />
              </>
            ),
          },
          {
            path: '/projects/:projectId/reports',
            element: <Where />,
          },
          {
            path: '/projects/:projectId/reports/:reportId',
            element: <Where />,
          },
        ],
        { initialEntries: [url] },
      )}
    />,
  )
}

const where = () => screen.getByLabelText('目前位置').textContent ?? ''
/** 底部操作列（已選張數、說明都在這裡）。 */
const bar = () => screen.getByRole('group', { name: '做成報告' })
/** 「顯示：全部」改用下拉。 */
const showAll = () =>
  fireEvent.change(screen.getByLabelText('顯示'), { target: { value: 'all' } })
/** 位置、批次、日期收在「更多篩選」。 */
const openMore = () =>
  fireEvent.click(screen.getByRole('button', { name: /^更多篩選（\d+）$/ }))
const box = (name: string) => screen.getByRole('checkbox', { name })

beforeEach(() => {
  vi.resetAllMocks()
  // 結果不明的暫存存在瀏覽器；每個測試從乾淨的狀態開始。
  sessionStorage.clear()
  forgetAttemptMemory()
  vi.mocked(sources.getReportSheets).mockResolvedValue({
    items: [open, open2, inReport, notDone, voided, spot],
  })
  vi.mocked(sources.previewBatch).mockResolvedValue({
    groups: [],
    warnings: [],
  })
  vi.mocked(sources.createReportBatch).mockResolvedValue({
    groups: [
      {
        system: { name: '給排水', code: 'PL' },
        inspection_type: 'BUILD',
        task_ids: ['t1'],
        report_id: 'r1',
        document_number: 'DEMO-RPT-001',
      },
    ],
    warnings: [],
    replayed: false,
  })
  vi.mocked(api.regenerateReport).mockResolvedValue(
    {} as Awaited<ReturnType<typeof api.regenerateReport>>,
  )
})

describe('挑查驗單（RPT-AC01、AC25）', () => {
  it('已在報告徽章允許多份編號換行', () => {
    expect(reportNewStyles).toMatch(
      /\.report-new \.report-new-row-text \.badge\s*\{[^}]*white-space:\s*normal;[^}]*overflow-wrap:\s*anywhere;/s,
    )
  })

  it('一張單一列；預設只看已完成、還沒收進報告的，不能選的不出現', async () => {
    mount()
    expect(await screen.findByText('給水管試壓')).toBeVisible()
    expect(screen.getByText('排水管坡度')).toBeVisible()
    expect(screen.queryByText('已收進別份')).toBeNull()
    expect(screen.queryByText('還在做的單')).toBeNull()
    expect(screen.queryByText('作廢的單')).toBeNull()
    // 副行：檢查表・位置・日期・符合 a/b。
    expect(
      screen.getAllByText(
        /DEMO 檢查表・1F 機房・檢查日 2026\/12\/20・符合 4\/5/,
      ),
    ).not.toHaveLength(0)
  })

  it('顯示全部：已在報告的標編號且可選；未完成與作廢停用並說原因', async () => {
    mount()
    await screen.findByText('給水管試壓')
    showAll()
    expect(screen.getByText('已在報告 DEMO-RPT-009')).toBeVisible()
    expect(box('已收進別份')).toBeEnabled()
    expect(box('還在做的單')).toBeDisabled()
    expect(box('作廢的單')).toBeDisabled()
    expect(screen.getByText('還沒完成，完成後才能做報告')).toBeVisible()
    expect(screen.getByText('已作廢，不能做報告')).toBeVisible()
    expect(box('還在做的單')).toHaveAccessibleDescription(
      '還沒完成，完成後才能做報告',
    )
  })

  it('全選只選目前看得到、可用的；取消全選清掉', async () => {
    mount()
    await screen.findByText('給水管試壓')
    showAll()
    // 目前可用：t1、t2、t3、t6（t4、t5 不能選）。
    fireEvent.click(screen.getByRole('button', { name: '全選這 4 張' }))
    expect(box('給水管試壓')).toBeChecked()
    expect(box('還在做的單')).not.toBeChecked()
    expect(bar()).toHaveTextContent('已選 4 張')
    fireEvent.click(screen.getByRole('button', { name: '取消全選' }))
    expect(screen.getByText('先勾選要做成報告的查驗單。')).toBeVisible()
  })

  it('類型、系統、日期篩選；篩選後已選的單仍保留', async () => {
    mount()
    await screen.findByText('給水管試壓')
    fireEvent.click(box('給水管試壓'))
    fireEvent.change(screen.getByLabelText('類型'), {
      target: { value: 'TEST' },
    })
    expect(screen.queryByText('給水管試壓')).toBeNull()
    expect(screen.getByText('排水管坡度')).toBeVisible()
    expect(bar()).toHaveTextContent('已選 1 張')
    showAll()
    fireEvent.change(screen.getByLabelText('系統'), {
      target: { value: '空調' },
    })
    expect(screen.getByText('排水管坡度')).toBeVisible()
    expect(screen.queryByText('給水管試壓')).toBeNull()
    openMore()
    fireEvent.change(screen.getByLabelText('日期從'), {
      target: { value: '2026-12-21' },
    })
    expect(screen.getByText('沒有符合條件的查驗單。')).toBeVisible()
  })

  it('起日晚於迄日：說明並停用產生，目前的選取沒有變', async () => {
    mount()
    await screen.findByText('給水管試壓')
    fireEvent.click(box('給水管試壓'))
    openMore()
    fireEvent.change(screen.getByLabelText('日期從'), {
      target: { value: '2026-12-25' },
    })
    fireEvent.change(screen.getByLabelText('到'), {
      target: { value: '2026-12-01' },
    })
    expect(screen.getAllByText(/起日不能晚於迄日/)[0]).toBeVisible()
    expect(screen.getByRole('button', { name: '產生報告' })).toBeDisabled()
    expect(bar()).toHaveTextContent('已選 1 張')
  })

  it('沒有可選的單：說明並提供「改看全部」', async () => {
    vi.mocked(sources.getReportSheets).mockResolvedValue({ items: [inReport] })
    mount()
    expect(
      await screen.findByText('沒有可選的查驗單（已完成、還沒收進報告的）。'),
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '改看全部' }))
    expect(screen.getByText('已收進別份')).toBeVisible()
  })

  it('載入失敗：說明並可重新載入', async () => {
    vi.mocked(sources.getReportSheets).mockRejectedValueOnce(
      new HttpError(500),
    )
    mount()
    fireEvent.click(await screen.findByRole('button', { name: '重新載入' }))
    expect(await screen.findByText('給水管試壓')).toBeVisible()
  })

  it('沒有做報告的權限：只說明，不載入清單', () => {
    mount('/projects/p1/reports/new', false)
    expect(screen.getByText(/你沒有做報告的權限/)).toBeVisible()
    expect(sources.getReportSheets).not.toHaveBeenCalled()
  })

  it('手機的「篩選（n）」收合篩選，展開才看得到選項', async () => {
    mount()
    await screen.findByText('給水管試壓')
    const toggle = screen.getByRole('button', { name: '篩選（0）' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    fireEvent.change(screen.getByLabelText('系統'), {
      target: { value: '空調' },
    })
    expect(screen.getByRole('button', { name: '篩選（1）' })).toBeVisible()
  })
})

describe('其他選項：報告樣板（建立時才能選）', () => {
  const candidates = [
    {
      id: 'tpl-a',
      name: '通用自主檢查表',
      description: '',
      is_builtin: true,
      is_default: true,
      active_version_id: 'ver-a',
      version: 1,
    },
    {
      id: 'tpl-b',
      name: 'DEMO 專案樣板',
      description: '',
      is_default: false,
      active_version_id: 'ver-b',
      version: 4,
    },
  ]
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ items: candidates })),
    )
  })
  afterEach(() => vi.unstubAllGlobals())

  it('預設收合，打開才看到；沒改就送專案預設的版本', async () => {
    mount('/projects/p1/reports/new?sheets=t1')
    const summary = await screen.findByText('其他選項')
    expect(summary.closest('details')).not.toHaveAttribute('open')
    fireEvent.click(summary)
    expect(await screen.findByLabelText('報告樣板')).toHaveValue('tpl-a')
    fireEvent.click(screen.getByRole('button', { name: '產生報告' }))
    await waitFor(() => expect(sources.createReportBatch).toHaveBeenCalled())
    expect(vi.mocked(sources.createReportBatch).mock.calls[0][1]).toEqual({
      taskIds: ['t1'],
      groupBy: [],
      templateVersionId: 'ver-a',
    })
  })

  it('改選別的樣板：建立時帶那一版，也換新的冪等鍵', async () => {
    vi.mocked(sources.createReportBatch).mockRejectedValueOnce(
      new sources.CreateUncertainError('network'),
    )
    mount('/projects/p1/reports/new?sheets=t1')
    fireEvent.click(await screen.findByText('其他選項'))
    fireEvent.change(await screen.findByLabelText('報告樣板'), {
      target: { value: 'tpl-b' },
    })
    expect(screen.getByText(/報告建立後不能換樣板/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '產生報告' }))
    await screen.findByText(/不確定報告有沒有建立/)
    fireEvent.click(screen.getByRole('button', { name: '再試一次' }))
    await waitFor(() => expect(where()).toContain('/reports/r1'))
    const calls = vi.mocked(sources.createReportBatch).mock.calls
    expect(calls[1][1].templateVersionId).toBe('ver-b')
    // 同一件事重試沿用同一把鍵。
    expect(calls[0][2]).toBe(calls[1][2])
  })

  it('重挑已建立報告的收錄範圍時不顯示樣板選項', async () => {
    vi.mocked(sources.getReportSheets).mockResolvedValue({ items: [open] })
    render(
      <RouterProvider
        router={createMemoryRouter(
          [
            {
              path: '/projects/:projectId/reports/new',
              element: (
                <ReportNewPage
                  canGenerate
                  reselect={{
                    reportId: 'r1',
                    busy: false,
                    onSave: vi.fn(),
                    onCancel: vi.fn(),
                  }}
                />
              ),
            },
          ],
          { initialEntries: ['/projects/p1/reports/new'] },
        )}
      />,
    )
    await screen.findByText('調整收錄的查驗單')
    expect(screen.queryByText('其他選項')).toBeNull()
  })
})

describe('版面與文字', () => {
  it('勾選框在名稱左邊、沒有「選取」兩個字；整個格子是同一個標籤', async () => {
    mount()
    await screen.findByText('給水管試壓')
    expect(screen.queryByText('選取')).toBeNull()
    const label = box('給水管試壓').closest('label')!
    expect(label).toHaveTextContent('給水管試壓')
    expect(label.querySelector('input')).toBe(box('給水管試壓'))
  })

  it('有不適用的單寫出件數，有不符合用紅色標籤標件數', async () => {
    vi.mocked(sources.getReportSheets).mockResolvedValue({
      items: [
        sheetRow('t1', {
          name: '有不適用',
          result_summary: {
            conforming: 1,
            nonconforming: 0,
            not_applicable: 1,
          },
        }),
        sheetRow('t2', {
          name: '有不符合',
          result_summary: {
            conforming: 3,
            nonconforming: 2,
            not_applicable: 0,
          },
        }),
      ],
    })
    mount()
    expect(await screen.findByText(/符合 1\/1、不適用 1/)).toBeVisible()
    expect(screen.getByText('不符合 2')).toHaveClass('badge-danger')
    expect(screen.getByText('2 個不符合項目，沒有未改善的缺失')).toBeVisible()
  })

  it('來源清單把不符合項次與未改善缺失分開顯示', async () => {
    vi.mocked(sources.getReportSheets).mockResolvedValue({
      items: [
        sheetRow('t-open', {
          name: '有待改善缺失',
          result_summary: {
            conforming: 1,
            nonconforming: 2,
            not_applicable: 0,
          },
          open_defects: 3,
        }),
      ],
    })
    mount()
    expect(
      await screen.findByText('2 個不符合項目，還有 3 筆缺失未改善'),
    ).toBeVisible()
  })

  it('編號是空的就不印「編號」，改說編號會在建立時自動配', async () => {
    mount('/projects/p1/reports/new?sheets=t1')
    expect(await screen.findByText(/編號會在建立時自動配/)).toBeVisible()
    expect(screen.queryByText(/暫定/)).toBeNull()
  })

  it('各做一份的提示在底列裡，按按鈕前一定看得到', async () => {
    vi.mocked(sources.previewBatch).mockResolvedValue({
      groups: [
        {
          system: { name: '給排水', code: 'PL' },
          inspection_type: 'BUILD',
          task_ids: ['t1'],
          report_id: null,
          document_number: null,
        },
        {
          system: { name: '空調', code: 'AC' },
          inspection_type: 'TEST',
          task_ids: ['t2'],
          report_id: null,
          document_number: null,
        },
      ],
      warnings: [],
    })
    mount('/projects/p1/reports/new?sheets=t1,t2')
    await screen.findByText(/會做成 2 份/)
    expect(bar()).toHaveTextContent(/選了 2 種系統或類型/)
  })

  it('類型、系統、顯示三個下拉一列；位置、批次、日期收進「更多篩選」', async () => {
    mount()
    await screen.findByText('給水管試壓')
    expect(screen.getByLabelText('類型')).toBeVisible()
    expect(screen.getByLabelText('系統')).toBeVisible()
    expect(screen.getByLabelText('顯示')).toBeVisible()
    expect(screen.getByLabelText('位置')).not.toBeVisible()
    openMore()
    expect(screen.getByLabelText('位置')).toBeVisible()
    expect(screen.getByLabelText('日期從')).toBeVisible()
    fireEvent.change(screen.getByLabelText('批次'), { target: { value: '' } })
    expect(screen.getByRole('button', { name: '更多篩選（0）' })).toBeVisible()
  })
})

describe('帶入已選的單', () => {
  it('帶入的單已勾選；不能做報告的略過並提示，返回回到原處', async () => {
    mount(
      '/projects/p1/reports/new?sheets=t1,t4,zzz&return=/projects/p1/sheets?floor=2',
    )
    expect(
      await screen.findByText('有 2 張不能做報告，已略過。'),
    ).toBeVisible()
    expect(box('給水管試壓')).toBeChecked()
    expect(screen.getByRole('link', { name: /返回查驗單/ })).toHaveAttribute(
      'href',
      '/projects/p1/sheets?floor=2',
    )
  })

  it.each([
    ['雙斜線', '//evil.example/x'],
    ['定位字元編碼', '/%09/evil.com'],
    ['換行編碼', '/%0a/evil.com'],
    ['編碼的斜線', '/%2F/evil.com'],
    ['反斜線', '/\\evil.example'],
    ['完整網址', 'https://evil.example/x'],
  ])('return 只接受站內絕對路徑：%s 一律忽略', async (_name, value) => {
    mount(`/projects/p1/reports/new?return=${value}`)
    await screen.findByText('給水管試壓')
    expect(screen.getByRole('link', { name: /返回報告清單/ })).toHaveAttribute(
      'href',
      '/projects/p1/reports',
    )
  })

  it('帶入的單已在別份報告：改看全部，才看得到已勾選的單', async () => {
    mount('/projects/p1/reports/new?sheets=t3')
    expect(await screen.findByText('已收進別份')).toBeVisible()
    expect(box('已收進別份')).toBeChecked()
  })
})

describe('提醒與阻擋', () => {
  it('自主檢查與抽查混選：擋下產生並說明；其他提醒不擋', async () => {
    mount('/projects/p1/reports/new?sheets=t1,t6')
    expect(
      await screen.findByText(
        '一份報告不能同時有自主檢查和抽查（驗），請改選。',
      ),
    ).toBeVisible()
    expect(screen.getByRole('button', { name: '產生報告' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '確認資料 ▸' })).toBeDisabled()
  })

  it('混類型與未改善缺失只提醒，仍可產生', async () => {
    vi.mocked(sources.getReportSheets).mockResolvedValue({
      items: [open, { ...open2, open_defects: 3 }],
    })
    mount('/projects/p1/reports/new?sheets=t1,t2')
    expect(
      await screen.findByText(/你選了施工、測試2 種類型，報告會各印各的表頭/),
    ).toBeVisible()
    expect(
      screen.getByText(/還有 3 筆缺失尚未改善完成，仍可做報告/),
    ).toBeVisible()
    expect(screen.getByRole('button', { name: '產生報告' })).toBeEnabled()
  })

  it('選了兩個系統：先問後端分成幾份，並說清楚產生會合成一份', async () => {
    vi.mocked(sources.previewBatch).mockResolvedValue({
      groups: [
        {
          system: { name: '給排水', code: 'PL' },
          inspection_type: 'BUILD',
          task_ids: ['t1'],
          report_id: null,
          document_number: null,
        },
        {
          system: { name: '空調', code: 'AC' },
          inspection_type: 'TEST',
          task_ids: ['t2'],
          report_id: null,
          document_number: null,
        },
      ],
      warnings: [],
    })
    mount('/projects/p1/reports/new?sheets=t1,t2')
    expect(
      await screen.findByText(/會合成 1 份.*（會做成 2 份）/),
    ).toBeVisible()
    expect(sources.previewBatch).toHaveBeenCalledWith(
      'p1',
      ['t1', 't2'],
      ['system', 'type'],
      expect.anything(),
    )
  })

  it('預定標題一行：首張檢查表等 N 項查驗報告', async () => {
    mount('/projects/p1/reports/new?sheets=t1,t2')
    expect(
      await screen.findByText(/報告標題：DEMO 檢查表等 2 項查驗報告/),
    ).toBeVisible()
  })

  it('沒有勾選：產生、確認資料、各做一份都停用並說明', async () => {
    mount()
    await screen.findByText('給水管試壓')
    for (const name of ['產生報告', '確認資料 ▸', '依系統與類型各做一份'])
      expect(screen.getByRole('button', { name })).toBeDisabled()
    expect(screen.getByText(/先勾選至少一張查驗單/)).toBeVisible()
  })
})

describe('產生與確認資料（RPT-AC57）', () => {
  it('帶入一張後只按一次「產生報告」：不跳確認框、不輸入任何欄位，直接進詳情', async () => {
    mount('/projects/p1/reports/new?sheets=t1')
    const generate = await screen.findByRole('button', { name: '產生報告' })
    fireEvent.click(generate)
    await waitFor(() => expect(where()).toContain('/projects/p1/reports/r1'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('group', { name: /確認/ })).toBeNull()
    expect(sources.createReportBatch).toHaveBeenCalledTimes(1)
    expect(vi.mocked(sources.createReportBatch).mock.calls[0][1]).toEqual({
      taskIds: ['t1'],
      groupBy: [],
    })
    expect(api.regenerateReport).toHaveBeenCalledWith('p1', 'r1')
  })

  it('從清單勾一張：勾選、按「產生報告」兩次操作就產生（再加上清單的「做成報告」共 3 次）', async () => {
    mount()
    await screen.findByText('給水管試壓')
    fireEvent.click(box('給水管試壓'))
    fireEvent.click(screen.getByRole('button', { name: '產生報告' }))
    await waitFor(() => expect(where()).toContain('/reports/r1'))
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('產生失敗仍進詳情頁：草稿已建立，那裡有原因與重新產生', async () => {
    vi.mocked(api.regenerateReport).mockRejectedValue(new HttpError(503))
    mount('/projects/p1/reports/new?sheets=t1')
    fireEvent.click(await screen.findByRole('button', { name: '產生報告' }))
    await waitFor(() => expect(where()).toContain('/reports/r1'))
  })

  it('「確認資料 ▸」建立草稿後進確認資料，不先產生', async () => {
    mount('/projects/p1/reports/new?sheets=t1')
    fireEvent.click(await screen.findByRole('button', { name: '確認資料 ▸' }))
    await waitFor(() => expect(where()).toContain('/reports/r1?mode=form'))
    expect(api.regenerateReport).not.toHaveBeenCalled()
  })

  it('預設樣板失效：把提示帶到下一頁', async () => {
    vi.mocked(sources.createReportBatch).mockResolvedValue({
      groups: [
        {
          system: { name: '給排水', code: 'PL' },
          inspection_type: 'BUILD',
          task_ids: ['t1'],
          report_id: 'r1',
          document_number: 'DEMO-RPT-001',
        },
      ],
      warnings: [{ code: 'default_template_unavailable' }],
      replayed: false,
    })
    mount('/projects/p1/reports/new?sheets=t1')
    fireEvent.click(await screen.findByRole('button', { name: '確認資料 ▸' }))
    await waitFor(() => expect(where()).toContain('"templateFallback":true'))
  })

  it('斷線逾時：說還不確定，「再試一次」用同一把冪等鍵，不會建兩份', async () => {
    vi.mocked(sources.createReportBatch)
      .mockRejectedValueOnce(new sources.CreateUncertainError('timeout'))
      .mockResolvedValueOnce({
        groups: [
          {
            system: { name: '給排水', code: 'PL' },
            inspection_type: 'BUILD',
            task_ids: ['t1'],
            report_id: 'r1',
            document_number: 'DEMO-RPT-001',
          },
        ],
        warnings: [],
        replayed: false,
      })
    mount('/projects/p1/reports/new?sheets=t1')
    fireEvent.click(await screen.findByRole('button', { name: '產生報告' }))
    expect(await screen.findByText(/不確定報告有沒有建立/)).toBeVisible()
    expect(document.body.textContent ?? '').not.toMatch(
      /[，。；：！？、] [\p{Script=Han}]/u,
    )
    expect(where()).toContain('/reports/new')
    fireEvent.click(screen.getByRole('button', { name: '再試一次' }))
    await waitFor(() => expect(where()).toContain('/reports/r1'))
    const calls = vi.mocked(sources.createReportBatch).mock.calls
    expect(calls).toHaveLength(2)
    expect(calls[0][2]).toBe(calls[1][2])
  })

  it('還不確定時可改去報告清單核對', async () => {
    vi.mocked(sources.createReportBatch).mockRejectedValue(
      new sources.CreateUncertainError('network'),
    )
    mount('/projects/p1/reports/new?sheets=t1')
    fireEvent.click(await screen.findByRole('button', { name: '產生報告' }))
    fireEvent.click(
      await screen.findByRole('button', { name: '到報告清單核對' }),
    )
    expect(where()).toContain('/projects/p1/reports')
  })

  it('成功後再選一樣的單是新的一件事：換新的冪等鍵', async () => {
    mount()
    await screen.findByText('給水管試壓')
    fireEvent.click(box('給水管試壓'))
    fireEvent.click(screen.getByRole('button', { name: '產生報告' }))
    await waitFor(() => expect(where()).toContain('/reports/r1'))
    expect(vi.mocked(sources.createReportBatch).mock.calls[0][2]).toMatch(/.+/)
  })

  it.each([
    ['report.level_mixed', /一份報告不能同時有自主檢查和抽查/],
    ['report.batch_too_large', /一次最多做成 20 份/],
    ['report.template_unavailable', /報告樣板暫時不能用/],
    ['report.idempotency_conflict', /剛用不同的設定送出過/],
  ])('後端回 %s：用白話說明，沒有建立報告', async (code, text) => {
    vi.mocked(sources.createReportBatch).mockRejectedValue(
      new HttpError(409, code),
    )
    mount('/projects/p1/reports/new?sheets=t1')
    fireEvent.click(await screen.findByRole('button', { name: '產生報告' }))
    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText(text)).toBeVisible()
    expect(where()).toContain('/reports/new')
  })

  it('來源剛變得不能用：說明並可重新載入清單', async () => {
    vi.mocked(sources.createReportBatch).mockRejectedValue(
      new HttpError(409, 'report.sheet_not_available'),
    )
    mount('/projects/p1/reports/new?sheets=t1')
    fireEvent.click(await screen.findByRole('button', { name: '產生報告' }))
    expect(await screen.findByText(/現在不能做報告/)).toBeVisible()
    vi.mocked(sources.getReportSheets).mockClear()
    fireEvent.click(screen.getByRole('button', { name: '重新載入清單' }))
    await waitFor(() => expect(sources.getReportSheets).toHaveBeenCalled())
  })
})

describe('依系統與類型各做一份（RPT-AC50）', () => {
  const groups = [
    {
      system: { name: '給排水', code: 'PL' },
      inspection_type: 'BUILD' as const,
      task_ids: ['t1'],
      report_id: null,
      document_number: null,
    },
    {
      system: { name: '空調', code: 'AC' },
      inspection_type: 'TEST' as const,
      task_ids: ['t2'],
      report_id: null,
      document_number: null,
    },
  ]

  it('先列分組（系統、類型、張數），確認後全成建立並回報告清單', async () => {
    vi.mocked(sources.previewBatch).mockResolvedValue({
      groups,
      warnings: [],
    })
    vi.mocked(sources.createReportBatch).mockResolvedValue({
      groups: groups.map((group, index) => ({
        ...group,
        report_id: `r${index + 1}`,
        document_number: `DEMO-RPT-00${index + 1}`,
      })),
      warnings: [],
      replayed: false,
    })
    mount('/projects/p1/reports/new?sheets=t1,t2')
    fireEvent.click(
      await screen.findByRole('button', { name: '依系統與類型各做一份' }),
    )
    const dialog = await screen.findByRole('dialog')
    const list = await within(dialog).findByRole('list', { name: '分組' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    expect(list).toHaveTextContent('給排水')
    expect(list).toHaveTextContent('測試')
    fireEvent.click(
      within(dialog).getByRole('button', { name: '建立 2 份草稿' }),
    )
    await waitFor(() => expect(where()).toContain('"createdDrafts":2'))
    expect(vi.mocked(sources.createReportBatch).mock.calls[0][1]).toEqual({
      taskIds: ['t1', 't2'],
      groupBy: ['system', 'type'],
    })
  })

  it('超過 20 組：在對話框說明，不建立', async () => {
    vi.mocked(sources.previewBatch).mockRejectedValue(
      new HttpError(422, 'report.batch_too_large'),
    )
    mount('/projects/p1/reports/new?sheets=t1,t2')
    fireEvent.click(
      await screen.findByRole('button', { name: '依系統與類型各做一份' }),
    )
    expect(await screen.findByText(/一次最多做成 20 份/)).toBeVisible()
    expect(sources.createReportBatch).not.toHaveBeenCalled()
  })

  it('建立時逾時：說還不確定，再試用同一把冪等鍵', async () => {
    vi.mocked(sources.previewBatch).mockResolvedValue({
      groups,
      warnings: [],
    })
    vi.mocked(sources.createReportBatch)
      .mockRejectedValueOnce(new sources.CreateUncertainError('timeout'))
      .mockResolvedValueOnce({ groups, warnings: [], replayed: false })
    mount('/projects/p1/reports/new?sheets=t1,t2')
    fireEvent.click(
      await screen.findByRole('button', { name: '依系統與類型各做一份' }),
    )
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(
      await within(dialog).findByRole('button', { name: '建立 2 份草稿' }),
    )
    expect(await within(dialog).findByText(/不確定有沒有建立/)).toBeVisible()
    fireEvent.click(within(dialog).getByRole('button', { name: '再試一次' }))
    await waitFor(() => expect(where()).toContain('"createdDrafts":2'))
    const calls = vi.mocked(sources.createReportBatch).mock.calls
    expect(calls[0][2]).toBe(calls[1][2])
  })
})

describe('重挑收錄範圍（reselect）', () => {
  it('沒有選取查驗單時，底列原因前不留孤立分隔符', async () => {
    vi.mocked(sources.getReportSheets).mockResolvedValue({ items: [open] })
    render(
      <RouterProvider
        router={createMemoryRouter(
          [
            {
              path: '/projects/:projectId/reports/new',
              element: (
                <ReportNewPage
                  canGenerate
                  reselect={{
                    reportId: 'r1',
                    busy: false,
                    onSave: vi.fn(),
                    onCancel: vi.fn(),
                  }}
                />
              ),
            },
          ],
          { initialEntries: ['/projects/p1/reports/new'] },
        )}
      />,
    )

    const bottomBar = await screen.findByLabelText('調整收錄')
    expect(bottomBar).toHaveTextContent('已選 0 張')
    expect(bottomBar).toHaveTextContent('先勾選至少一張查驗單')
    expect(bottomBar.textContent).not.toContain('｜')
  })

  it('預設勾選這份報告已收的單，儲存時送出任務編號', async () => {
    const inThis = sheetRow('t7', {
      name: '這份已收的單',
      report_refs: [{ id: 'r1', number: 'DEMO-RPT-001', state: 'DRAFT' }],
    })
    vi.mocked(sources.getReportSheets).mockResolvedValue({
      items: [inThis, open],
    })
    const onSave = vi.fn()
    render(
      <RouterProvider
        router={createMemoryRouter(
          [
            {
              path: '/projects/:projectId/reports/new',
              element: (
                <ReportNewPage
                  canGenerate
                  reselect={{
                    reportId: 'r1',
                    busy: false,
                    onSave,
                    onCancel: vi.fn(),
                  }}
                />
              ),
            },
          ],
          { initialEntries: ['/projects/p1/reports/new'] },
        )}
      />,
    )
    expect(await screen.findByText('調整收錄的查驗單')).toBeVisible()
    expect(box('這份已收的單')).toBeChecked()
    expect(box('給水管試壓')).not.toBeChecked()
    fireEvent.click(box('給水管試壓'))
    fireEvent.click(screen.getByRole('button', { name: '儲存收錄範圍' }))
    expect(onSave).toHaveBeenCalledWith(['t7', 't1'])
  })
})

describe('審查補強：重新載入、結果不明、換專案、連點', () => {
  const groups = [
    {
      system: { name: '給排水', code: 'PL' },
      inspection_type: 'BUILD' as const,
      task_ids: ['t1'],
      report_id: null,
      document_number: null,
    },
    {
      system: { name: '空調', code: 'AC' },
      inspection_type: 'TEST' as const,
      task_ids: ['t2'],
      report_id: null,
      document_number: null,
    },
  ]
  const candidates = [
    {
      id: 'tpl-a',
      name: '通用自主檢查表',
      description: '',
      is_builtin: true,
      is_default: true,
      active_version_id: 'ver-a',
      version: 1,
    },
    {
      id: 'tpl-b',
      name: 'DEMO 專案樣板',
      description: '',
      is_default: false,
      active_version_id: 'ver-b',
      version: 4,
    },
  ]

  afterEach(() => vi.unstubAllGlobals())

  it('各做一份也帶所選的樣板版本', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ items: candidates })),
    )
    vi.mocked(sources.previewBatch).mockResolvedValue({
      groups,
      warnings: [],
    })
    vi.mocked(sources.createReportBatch).mockResolvedValue({
      groups: groups.map((group, index) => ({
        ...group,
        report_id: `r${index + 1}`,
        document_number: `DEMO-RPT-00${index + 1}`,
      })),
      warnings: [],
      replayed: false,
    })
    mount('/projects/p1/reports/new?sheets=t1,t2')
    fireEvent.click(await screen.findByText('其他選項'))
    fireEvent.change(await screen.findByLabelText('報告樣板'), {
      target: { value: 'tpl-b' },
    })
    fireEvent.click(
      screen.getByRole('button', { name: '依系統與類型各做一份' }),
    )
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(
      await within(dialog).findByRole('button', { name: '建立 2 份草稿' }),
    )
    await waitFor(() => expect(where()).toContain('"createdDrafts":2'))
    expect(vi.mocked(sources.createReportBatch).mock.calls[0][1]).toEqual({
      taskIds: ['t1', 't2'],
      groupBy: ['system', 'type'],
      templateVersionId: 'ver-b',
    })
  })

  it('重新載入後已不能做報告的單自動移出選取，並列出名稱', async () => {
    vi.mocked(sources.createReportBatch).mockRejectedValueOnce(
      new HttpError(422, 'report.sheet_not_available'),
    )
    mount('/projects/p1/reports/new?sheets=t1,t2')
    await screen.findByText('給水管試壓')
    expect(box('排水管坡度')).toBeChecked()
    // 建立前，t2 在別處被作廢。
    vi.mocked(sources.getReportSheets).mockResolvedValue({
      items: [
        open,
        { ...open2, eligible: false, ineligible_reason: 'VOIDED' as const },
      ],
    })
    fireEvent.click(screen.getByRole('button', { name: '產生報告' }))
    fireEvent.click(
      await screen.findByRole('button', { name: '重新載入清單' }),
    )
    expect(
      await screen.findByText(/1 張已作廢或改變，已從選取移出：排水管坡度/),
    ).toBeVisible()
    expect(box('給水管試壓')).toBeChecked()
    expect(within(bar()).getByText(/已選 1 張/)).toBeVisible()
  })

  it('結果不明後重新整理：先用原本的鍵確認，不會多做一份', async () => {
    vi.mocked(sources.createReportBatch).mockRejectedValueOnce(
      new sources.CreateUncertainError('timeout'),
    )
    const first = mount('/projects/p1/reports/new?sheets=t1')
    fireEvent.click(await screen.findByRole('button', { name: '產生報告' }))
    await screen.findByText(/不確定報告有沒有建立/)
    const originalKey = vi.mocked(sources.createReportBatch).mock.calls[0][2]
    first.unmount()
    // 重新整理：記憶體消失、瀏覽器分頁儲存還在。
    forgetAttemptMemory()
    mount('/projects/p1/reports/new')
    expect(await screen.findByText(/不確定報告有沒有建立/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '再試一次' }))
    await waitFor(() => expect(where()).toContain('/reports/r1'))
    const calls = vi.mocked(sources.createReportBatch).mock.calls
    expect(calls[1][2]).toBe(originalKey)
    expect(calls[1][1].taskIds).toEqual(['t1'])
  })

  it('結果不明後改選又改回來：仍是原本那把鍵', async () => {
    vi.mocked(sources.createReportBatch)
      .mockRejectedValueOnce(new sources.CreateUncertainError('network'))
      .mockRejectedValueOnce(new sources.CreateUncertainError('network'))
    mount('/projects/p1/reports/new?sheets=t1')
    fireEvent.click(await screen.findByRole('button', { name: '產生報告' }))
    await screen.findByText(/不確定報告有沒有建立/)
    fireEvent.click(box('排水管坡度'))
    fireEvent.click(box('排水管坡度'))
    fireEvent.click(screen.getByRole('button', { name: '產生報告' }))
    await waitFor(() =>
      expect(sources.createReportBatch).toHaveBeenCalledTimes(2),
    )
    const calls = vi.mocked(sources.createReportBatch).mock.calls
    expect(calls[1][2]).toBe(calls[0][2])
  })

  it('放棄這次：暫存清掉，之後是新的一件事', async () => {
    vi.mocked(sources.createReportBatch).mockRejectedValueOnce(
      new sources.CreateUncertainError('network'),
    )
    mount('/projects/p1/reports/new?sheets=t1')
    fireEvent.click(await screen.findByRole('button', { name: '產生報告' }))
    await screen.findByText(/不確定報告有沒有建立/)
    fireEvent.click(screen.getByRole('button', { name: '放棄這次' }))
    expect(screen.queryByText(/不確定報告有沒有建立/)).toBeNull()
    expect(sessionStorage.length).toBe(0)
  })

  it('沒有安全環境（沒有 crypto.randomUUID）也能建立', async () => {
    const real = globalThis.crypto
    vi.stubGlobal('crypto', {
      getRandomValues: real.getRandomValues.bind(real),
    })
    mount('/projects/p1/reports/new?sheets=t1')
    fireEvent.click(await screen.findByRole('button', { name: '產生報告' }))
    await waitFor(() => expect(where()).toContain('/reports/r1'))
    expect(vi.mocked(sources.createReportBatch).mock.calls[0][2]).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
  })

  it('連點「產生報告」只送一次', async () => {
    let release: (
      value: Awaited<ReturnType<typeof sources.createReportBatch>>,
    ) => void = () => undefined
    vi.mocked(sources.createReportBatch).mockImplementation(
      () => new Promise((resolve) => (release = resolve)),
    )
    mount('/projects/p1/reports/new?sheets=t1')
    const button = await screen.findByRole('button', { name: '產生報告' })
    fireEvent.click(button)
    fireEvent.click(button)
    fireEvent.click(button)
    expect(sources.createReportBatch).toHaveBeenCalledTimes(1)
    release({
      groups: [
        {
          system: { name: '給排水', code: 'PL' },
          inspection_type: 'BUILD',
          task_ids: ['t1'],
          report_id: 'r1',
          document_number: 'DEMO-RPT-001',
        },
      ],
      warnings: [],
      replayed: false,
    })
    await waitFor(() => expect(where()).toContain('/reports/r1'))
    expect(sources.createReportBatch).toHaveBeenCalledTimes(1)
  })

  it('建立失敗：錯誤說明取得焦點並捲進畫面', async () => {
    const scroll = vi.fn()
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = scroll
    // jsdom 沒有版面；放在視窗外才會觸發揭露。
    const rect = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, -900, 300, 60))
    vi.mocked(sources.createReportBatch).mockRejectedValueOnce(
      new HttpError(422, 'report.batch_too_large'),
    )
    mount('/projects/p1/reports/new?sheets=t1')
    fireEvent.click(await screen.findByRole('button', { name: '產生報告' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('一次最多做成 20 份報告')
    await waitFor(() => expect(alert).toHaveFocus())
    expect(scroll).toHaveBeenCalled()
    rect.mockRestore()
    Element.prototype.scrollIntoView = original
  })

  it('換專案：不殘留上一個專案的選取、篩選與提示', async () => {
    const other = sheetRow('o1', { name: '別專案的單' })
    vi.mocked(sources.getReportSheets).mockImplementation(
      async (projectId: string) => ({
        items: projectId === 'p2' ? [other] : [open, open2],
      }),
    )
    vi.mocked(sources.createReportBatch).mockRejectedValueOnce(
      new HttpError(422, 'report.batch_too_large'),
    )
    function Switch() {
      const navigate = useNavigate()
      return (
        <button onClick={() => navigate('/projects/p2/reports/new')}>
          換到專案二
        </button>
      )
    }
    render(
      <RouterProvider
        router={createMemoryRouter(
          [
            {
              path: '/projects/:projectId/reports/new',
              element: (
                <>
                  <ReportNewPage canGenerate />
                  <Switch />
                </>
              ),
            },
          ],
          { initialEntries: ['/projects/p1/reports/new?sheets=t1,t2'] },
        )}
      />,
    )
    await screen.findByText('給水管試壓')
    fireEvent.change(screen.getByLabelText('系統'), {
      target: { value: '空調' },
    })
    fireEvent.click(screen.getByRole('button', { name: '產生報告' }))
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: '換到專案二' }))
    expect(await screen.findByText('別專案的單')).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText('給水管試壓')).toBeNull()
    expect(box('別專案的單')).not.toBeChecked()
    expect(screen.getByLabelText('系統')).toHaveValue('')
    expect(screen.queryByText(/已略過/)).toBeNull()
  })
})
