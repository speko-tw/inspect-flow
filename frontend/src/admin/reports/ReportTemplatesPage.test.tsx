import { StrictMode } from 'react'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import userEvent from '@testing-library/user-event'

import { HttpError } from '../../http'
import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import * as api from './ReportTemplateApi'
import ReportTemplatesPage from './ReportTemplatesPage'

vi.mock('./ReportTemplateApi', async (original) => ({
  ...(await original<typeof import('./ReportTemplateApi')>()),
  listTemplates: vi.fn(),
  listVersions: vi.fn(),
  checkTemplate: vi.fn(),
  importTemplate: vi.fn(),
  updateTemplate: vi.fn(),
  activateTemplate: vi.fn(),
  loadTemplatePreview: vi.fn(),
  getRemovalImpact: vi.fn(),
  removeTemplateVersion: vi.fn(),
}))
vi.mock('./ReportTemplateCatalog', () => ({
  ReportTemplateCatalog: () => <div>欄位清單</div>,
}))
const template: api.ReportTemplate = {
  id: 'demo-template',
  name: '示範查驗表',
  description: '合成資料專用',
  is_builtin: false,
  active_version_id: 'v2',
}
const mapping: api.TemplateMapping = {
  fields: [
    {
      name: '工程名稱',
      source_path: 'project.name',
      location: '主文件段落 1',
    },
  ],
  blocks: [],
}
const versions: api.TemplateVersion[] = [
  { id: 'v1', version: 1, active: false, removed_at: null, mapping },
  { id: 'v2', version: 2, active: true, removed_at: null, mapping },
]
function page(path = '/templates/report', canManage = true) {
  render(
    <DataMemoryRouter initialEntries={[path]}>
      <ReportTemplatesPage canManage={canManage} />
    </DataMemoryRouter>,
  )
}
// FileList 注入後此環境仍判 required 無值；單元測試送 submit 事件驗業務，
// 原生檔案驗證與按鈕流程另以真 Chrome 走查，不修改產品的 required。
async function chooseFile(name = 'demo.docx') {
  const input = await screen.findByLabelText('Word 檔（必填）')
  await userEvent.upload(
    input,
    new File(['DEMO'], name, {
      type:
        'application/vnd.openxmlformats-officedocument.' +
        'wordprocessingml.document',
    }),
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.listTemplates).mockResolvedValue({ items: [template] })
  vi.mocked(api.listVersions).mockResolvedValue({ items: versions })
  vi.mocked(api.checkTemplate).mockResolvedValue({ mapping })
  vi.mocked(api.loadTemplatePreview).mockResolvedValue('blob:demo')
  vi.mocked(api.getRemovalImpact).mockResolvedValue({
    pending_report_count: 5,
    replacement_version: 2,
  })
})

it('唯讀成員可看名稱、說明、版本和合成預覽，沒有管理操作', async () => {
  page('/templates/report', false)
  fireEvent.click(await screen.findByRole('link', { name: template.name }))
  expect(
    await screen.findByRole('heading', { name: 'v2・使用中' }),
  ).toBeVisible()
  expect(screen.getByText('合成資料專用')).toBeVisible()
  expect(screen.queryByRole('link', { name: '上傳新版本' })).toBeNull()
  expect(screen.queryByRole('button', { name: '移除 v1' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '預覽 v2' }))
  expect(await screen.findByTitle('v2 合成資料預覽')).toHaveAttribute(
    'src',
    'blob:demo',
  )
  expect(
    screen.getByText('這是合成示範資料，不是任何專案的報告。'),
  ).toBeVisible()
  expect(screen.getByText('主文件段落 1')).toBeVisible()
})

it('上傳先說明檢查錯誤，修正重傳後列逐項結果，防重送再保存', async () => {
  vi.mocked(api.checkTemplate).mockRejectedValueOnce(
    new HttpError(422, 'request.validation_failed', {
      hint: '缺少文件編號標記',
      location: '主文件段落 1',
    }),
  )
  let finish:
    | ((result: {
        template_id: string
        version_id: string
        version: number
      }) => void)
    | undefined
  vi.mocked(api.importTemplate).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  page('/templates/report/new')
  fireEvent.change(await screen.findByLabelText('樣板名稱（必填）'), {
    target: { value: '另一份合成樣板' },
  })
  await chooseFile('bad.docx')
  expect(
    (screen.getByLabelText('Word 檔（必填）') as HTMLInputElement).files,
  ).toHaveLength(1)
  fireEvent.submit(
    screen.getByRole('button', { name: '上傳並檢查' }).closest('form')!,
  )
  expect(
    await screen.findByText('缺少文件編號標記（主文件段落 1）'),
  ).toBeVisible()
  await chooseFile('fixed.docx')
  fireEvent.submit(
    screen.getByRole('button', { name: '上傳並檢查' }).closest('form')!,
  )
  const save = await screen.findByRole('button', { name: '儲存這個版本' })
  expect(screen.getByText('主文件段落 1')).toBeVisible()
  fireEvent.submit(save.closest('form')!)
  fireEvent.submit(save.closest('form')!)
  expect(api.importTemplate).toHaveBeenCalledTimes(1)
  finish?.({ template_id: template.id, version_id: 'v3', version: 3 })
  expect(
    await screen.findByText('v3 已上傳，確認預覽後再啟用。'),
  ).toBeVisible()
  expect(api.activateTemplate).not.toHaveBeenCalled()
})

it('同名先提醒，未存離開要確認；取消離開保留輸入', async () => {
  page('/templates/report/new')
  const name = await screen.findByLabelText('樣板名稱（必填）')
  fireEvent.change(name, { target: { value: template.name } })
  expect(
    screen.getByText('已有同名樣板，請換個容易辨認的名稱。'),
  ).toBeVisible()
  expect(screen.getByRole('button', { name: '上傳並檢查' })).toBeDisabled()
  fireEvent.click(screen.getByRole('link', { name: '返回報告樣板' }))
  expect(await screen.findByText('有尚未儲存的變更')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
  expect(name).toHaveValue(template.name)
  expect(api.importTemplate).not.toHaveBeenCalled()
})

it('移除顯示受影響份數、先下載和不可復原；競態拒絕留在確認旁', async () => {
  vi.mocked(api.removeTemplateVersion).mockRejectedValueOnce(
    new HttpError(409, 'request.validation_failed', {
      hint: '有人正在核發，請稍後再試。',
    }),
  )
  page('/templates/report/demo-template')
  fireEvent.click(await screen.findByRole('button', { name: '移除 v1' }))
  expect(
    await screen.findByText(/還沒核發的 5 份報告會改用使用中的/),
  ).toBeVisible()
  expect(
    screen.getByRole('link', { name: '移除前先下載 Word 檔' }),
  ).toBeVisible()
  expect(screen.getByText('移除後不能復原，也不保留 Word 檔。')).toBeVisible()
  const versionRow = screen
    .getByRole('heading', { name: 'v1・未使用' })
    .closest('article')!
  expect(
    within(versionRow).getByRole('button', { name: '確認移除 v1' }),
  ).toBeVisible()
  expect(screen.queryByRole('button', { name: '移除 v2' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '確認移除 v1' }))
  expect(await screen.findByText('有人正在核發，請稍後再試。')).toBeVisible()
  vi.mocked(api.removeTemplateVersion).mockResolvedValue({})
  vi.mocked(api.listVersions).mockResolvedValue({
    items: [
      { ...versions[0], removed_at: '2026-12-24T00:00:00Z' },
      versions[1],
    ],
  })
  fireEvent.click(screen.getByRole('button', { name: '確認移除 v1' }))
  expect(
    await screen.findByRole('heading', { name: 'v1・已移除' }),
  ).toBeVisible()
  expect(screen.queryByRole('link', { name: '下載 Word 檔 v1' })).toBeNull()
  expect(api.removeTemplateVersion).toHaveBeenCalledTimes(2)
  expect(
    within(versionRow).getByText('v1 已移除。已核發報告不受影響。'),
  ).toBeVisible()
})

it('啟用先確認，改名稱與說明有清楚結果且不重傳 Word', async () => {
  vi.mocked(api.activateTemplate).mockResolvedValue({})
  vi.mocked(api.updateTemplate).mockResolvedValue({
    ...template,
    name: '新名稱',
  })
  page('/templates/report/demo-template')
  fireEvent.click(await screen.findByRole('button', { name: '啟用 v1' }))
  fireEvent.click(screen.getByRole('button', { name: '確認啟用 v1' }))
  expect(
    await screen.findByText('v1 已啟用，之後建立報告就能選用。'),
  ).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '修改名稱與說明' }))
  fireEvent.change(screen.getByLabelText('樣板名稱（必填）'), {
    target: { value: '新名稱' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存名稱與說明' }))
  await waitFor(() =>
    expect(api.updateTemplate).toHaveBeenCalledWith(
      template.id,
      '新名稱',
      template.description,
    ),
  )
  expect(api.importTemplate).not.toHaveBeenCalled()
})

it('新版本上傳回覆中斷後以相同識別重試，換檔才換識別', async () => {
  vi.mocked(api.importTemplate).mockRejectedValueOnce(new TypeError('offline'))
  page('/templates/report/demo-template/upload')
  await chooseFile()
  fireEvent.submit(
    screen.getByRole('button', { name: '上傳並檢查' }).closest('form')!,
  )
  fireEvent.submit(
    (await screen.findByRole('button', { name: '儲存這個版本' })).closest(
      'form',
    )!,
  )
  const error = await screen.findByRole('alert')
  expect(within(error).getByText(/連線|網路|失敗|稍後/)).toBeVisible()
  fireEvent.submit(
    screen.getByRole('button', { name: '儲存這個版本' }).closest('form')!,
  )
  await waitFor(() => expect(api.importTemplate).toHaveBeenCalledTimes(2))
  expect(vi.mocked(api.importTemplate).mock.calls[0][4]).toBe(
    vi.mocked(api.importTemplate).mock.calls[1][4],
  )
})

it('預覽失敗在原位置說明原因，可重試，不顯示原始錯誤內容', async () => {
  vi.mocked(api.loadTemplatePreview).mockRejectedValueOnce(
    new HttpError(503, 'server.temporarily_unavailable', {
      hint: '無法轉成 PDF，請稍後再試。',
    }),
  )
  page('/templates/report/demo-template')
  fireEvent.click(await screen.findByRole('button', { name: '預覽 v1' }))
  expect(await screen.findByText(/無法轉成 PDF，請稍後再試/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '重試預覽' }))
  expect(await screen.findByTitle('v1 合成資料預覽')).toBeVisible()
  expect(api.loadTemplatePreview).toHaveBeenCalledTimes(2)
})

it('影響份數變動時退出舊確認，重新取得影響後才能再移除', async () => {
  vi.mocked(api.removeTemplateVersion).mockRejectedValueOnce(
    new HttpError(409, 'request.validation_failed', {
      code: 'TEMPLATE_VERSION_IMPACT_CHANGED',
    }),
  )
  page('/templates/report/demo-template')
  fireEvent.click(await screen.findByRole('button', { name: '移除 v1' }))
  fireEvent.click(await screen.findByRole('button', { name: '確認移除 v1' }))
  expect(
    await screen.findByText('影響範圍已改變，請再按一次「移除」重新確認。'),
  ).toBeVisible()
  expect(screen.queryByRole('button', { name: '確認移除 v1' })).toBeNull()
  vi.mocked(api.getRemovalImpact).mockResolvedValue({
    pending_report_count: 6,
    replacement_version: 2,
  })
  fireEvent.click(screen.getByRole('button', { name: '移除 v1' }))
  expect(await screen.findByText(/還沒核發的 6 份報告/)).toBeVisible()
})

it('沒有報告引用的未啟用首版可移除，不顯示不存在的替代版', async () => {
  vi.mocked(api.listTemplates).mockResolvedValue({
    items: [
      {
        ...template,
        active_version_id: null,
      },
    ],
  })
  vi.mocked(api.listVersions).mockResolvedValue({ items: [versions[0]] })
  vi.mocked(api.getRemovalImpact).mockResolvedValue({
    pending_report_count: 0,
    replacement_version: null,
  })
  page('/templates/report/demo-template')
  fireEvent.click(await screen.findByRole('button', { name: '移除 v1' }))
  expect(await screen.findByText('沒有未核發報告需要換版。')).toBeVisible()
  expect(screen.queryByText(/vnull|vundefined/)).toBeNull()
})

it('內建標示採正式旗標，改名後仍可辨識且名稱相同不會誤認', async () => {
  vi.mocked(api.listTemplates).mockResolvedValue({
    items: [
      { ...template, id: 'builtin', name: '已改名的內建表', is_builtin: true },
      { ...template, name: 'builtin-self-inspection' },
    ],
  })
  page()
  expect(
    await screen.findByRole('link', { name: '已改名的內建表' }),
  ).toBeVisible()
  expect(screen.getAllByText('系統內建報告樣板')).toHaveLength(1)
  expect(
    within(
      screen.getByText('builtin-self-inspection').closest('li')!,
    ).queryByText('系統內建報告樣板'),
  ).toBeNull()
})

it('新增後重新讀取清單，立即進入新樣板詳情而不是找不到', async () => {
  const created = { ...template, id: 'new-template', name: '全新合成樣板' }
  vi.mocked(api.importTemplate).mockResolvedValue({
    template_id: created.id,
    version_id: 'new-version',
    version: 1,
  })
  vi.mocked(api.listTemplates)
    .mockResolvedValueOnce({ items: [template] })
    .mockResolvedValue({ items: [template, created] })
  page('/templates/report/new')
  fireEvent.change(await screen.findByLabelText('樣板名稱（必填）'), {
    target: { value: created.name },
  })
  await chooseFile()
  fireEvent.submit(
    screen.getByRole('button', { name: '上傳並檢查' }).closest('form')!,
  )
  fireEvent.submit(
    (
      await screen.findByRole('button', {
        name: '儲存這個版本',
      })
    ).closest('form')!,
  )
  expect(
    await screen.findByRole('heading', { name: created.name }),
  ).toBeVisible()
  expect(screen.queryByText('找不到這份樣板')).toBeNull()
})

it('StrictMode 重播不重複啟動耗時合成預覽', async () => {
  render(
    <StrictMode>
      <DataMemoryRouter initialEntries={['/templates/report/demo-template']}>
        <ReportTemplatesPage canManage />
      </DataMemoryRouter>
    </StrictMode>,
  )
  fireEvent.click(await screen.findByRole('button', { name: '預覽 v2' }))
  expect(await screen.findByTitle('v2 合成資料預覽')).toBeVisible()
  expect(api.loadTemplatePreview).toHaveBeenCalledTimes(1)
})
