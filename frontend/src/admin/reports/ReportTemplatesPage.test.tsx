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
  metadata_revision: 4,
  active_version: 2,
  issued_report_count: 7,
  pending_report_count: 1,
  updated_at: '2026-12-20T02:00:00Z',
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
  {
    id: 'v1',
    version: 1,
    active: false,
    removed_at: null,
    mapping,
    created_by_name: '示範管理員甲',
    created_at: '2026-11-02T02:00:00Z',
    change_note: '',
    issued_report_count: 3,
    pending_report_count: 0,
  },
  {
    id: 'v2',
    version: 2,
    active: true,
    removed_at: null,
    mapping,
    created_by_name: '示範管理員乙',
    created_at: '2026-12-20T02:00:00Z',
    change_note: '簽名欄改成三格',
    issued_report_count: 7,
    pending_report_count: 1,
  },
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
      4,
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

it('清單列出使用中版次、使用份數與最後更新日期', async () => {
  page()
  const row = (
    await screen.findByRole('link', { name: template.name })
  ).closest('li')!
  expect(within(row).getByText('v2')).toBeVisible()
  expect(within(row).getByText('已核發 7 份・未核發 1 份')).toBeVisible()
  expect(within(row).getByText('2026/12/20')).toBeVisible()
})

it('每一版列出上傳者、日期、改了什麼與使用份數', async () => {
  page('/templates/report/demo-template')
  const first = (
    await screen.findByRole('heading', { name: 'v1・未使用' })
  ).closest('article')!
  expect(within(first).getByText('示範管理員甲・2026/11/02')).toBeVisible()
  expect(within(first).getByText('第一版')).toBeVisible()
  expect(within(first).getByText('已核發 3 份・未核發 0 份')).toBeVisible()
  const second = screen
    .getByRole('heading', { name: 'v2・使用中' })
    .closest('article')!
  expect(within(second).getByText('簽名欄改成三格')).toBeVisible()
})

it('查閱人員拿不到份數時，不顯示使用份數欄位', async () => {
  const hidden = { issued_report_count: null, pending_report_count: null }
  vi.mocked(api.listTemplates).mockResolvedValue({
    items: [{ ...template, ...hidden }],
  })
  vi.mocked(api.listVersions).mockResolvedValue({
    items: versions.map((version) => ({ ...version, ...hidden })),
  })
  page('/templates/report', false)
  const link = await screen.findByRole('link', { name: template.name })
  expect(screen.getByText('v2')).toBeVisible()
  expect(screen.queryByText('使用這版的報告')).toBeNull()
  fireEvent.click(link)
  await screen.findByRole('heading', { name: 'v2・使用中' })
  expect(screen.queryByText('使用這版的報告')).toBeNull()
})

it('檢查不過一次列出全部問題，附位置、修法與可複製的建議', async () => {
  const issue = {
    code: 'UNKNOWN_FIELD',
    marker: '{{案名}}',
    location: '頁首 1 表 1 第 1 列：案名：{{案名}}',
    hint: '請依欄位目錄更正標記名稱，名稱須逐字相同',
    suggestion: '{{工程名稱}}',
  }
  vi.mocked(api.checkTemplate).mockRejectedValueOnce(
    new HttpError(422, 'request.validation_failed', {
      ...issue,
      issues: [
        issue,
        {
          code: 'UNMATCHED_BLOCK',
          marker: '{{#照片}}',
          location: '主文件 表 4 第 2 列：{{#照片}}照片',
          hint: '請補齊同名的 {{#區塊}} 與 {{/區塊}}',
          suggestion: '{{/照片}}',
        },
        {
          code: 'MISSING_REQUIRED_FIELD',
          marker: '{{文件編號}}',
          location: '主文件：文件編號',
          hint: '請加入 {{文件編號}} 標記',
          suggestion: '{{文件編號}}',
        },
      ],
    }),
  )
  const write = vi.fn(async () => undefined)
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: write } })
  page('/templates/report/new')
  fireEvent.change(await screen.findByLabelText('樣板名稱（必填）'), {
    target: { value: '另一份合成樣板' },
  })
  await chooseFile('bad.docx')
  fireEvent.submit(
    screen.getByRole('button', { name: '上傳並檢查' }).closest('form')!,
  )
  const list = await screen.findByRole('region', { name: '要先處理的問題' })
  expect(
    within(list).getByText('有 3 個問題要先處理，現在還不能儲存。'),
  ).toBeVisible()
  expect(within(list).getAllByRole('listitem')).toHaveLength(3)
  expect(
    within(list).getByText('位置：頁首 1 表 1 第 1 列：案名：{{案名}}'),
  ).toBeVisible()
  expect(within(list).getByText('位置：整份檔案都找不到')).toBeVisible()
  fireEvent.click(
    within(list).getByRole('button', { name: '複製 {{工程名稱}}' }),
  )
  expect(await within(list).findByText('已複製 {{工程名稱}}')).toBeVisible()
  expect(write).toHaveBeenCalledWith('{{工程名稱}}')
  // 換成修好的檔案後，舊的問題清單不留在畫面上。
  await chooseFile('fixed.docx')
  expect(screen.queryByRole('region', { name: '要先處理的問題' })).toBeNull()
  vi.unstubAllGlobals()
})

it('複製檢查建議失敗時使用錯誤提示', async () => {
  const issue = {
    code: 'UNKNOWN_FIELD',
    marker: '{{案名}}',
    location: '主文件段落 1',
    hint: '請修正欄位名稱。',
    suggestion: '{{工程名稱}}',
  }
  vi.mocked(api.checkTemplate).mockRejectedValueOnce(
    new HttpError(422, 'request.validation_failed', {
      ...issue,
      issues: [issue],
    }),
  )
  vi.stubGlobal('navigator', {
    ...navigator,
    clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
  })
  page('/templates/report/new')
  fireEvent.change(await screen.findByLabelText('樣板名稱（必填）'), {
    target: { value: '另一份合成樣板' },
  })
  await chooseFile('bad.docx')
  fireEvent.submit(
    screen.getByRole('button', { name: '上傳並檢查' }).closest('form')!,
  )
  const list = await screen.findByRole('region', { name: '要先處理的問題' })
  fireEvent.click(
    within(list).getByRole('button', { name: '複製 {{工程名稱}}' }),
  )
  const feedback =
    await within(list).findByText('無法自動複製，請選取文字手動複製。')
  expect(feedback.closest('.notice')).toHaveClass('notice-error')
  vi.unstubAllGlobals()
})

it('欄位放在區塊外：說明放錯位置並給可直接貼上的寫法', async () => {
  vi.mocked(api.checkTemplate).mockRejectedValueOnce(
    new HttpError(422, 'request.validation_failed', {
      code: 'PHOTO_FIELD_OUTSIDE_BLOCK',
      issues: [
        {
          code: 'PHOTO_FIELD_OUTSIDE_BLOCK',
          marker: '{{照片}}',
          location: '主文件 段落 2：照片：{{照片}}',
          hint: '請把照片欄位放進 {{#照片}} 與 {{/照片}} 包住的表格列',
          suggestion: '{{#照片}}{{照片}}{{/照片}}',
        },
      ],
    }),
  )
  page('/templates/report/demo-template/upload')
  await chooseFile('bad.docx')
  fireEvent.submit(
    screen.getByRole('button', { name: '上傳並檢查' }).closest('form')!,
  )
  const list = await screen.findByRole('region', { name: '要先處理的問題' })
  expect(within(list).getByText(/放錯位置/)).toBeVisible()
  expect(within(list).getByText(/可以寫成/)).toHaveTextContent(
    '可以寫成：{{#照片}}{{照片}}{{/照片}}',
  )
})

it('連續分節的樣板：說明為什麼退回、在哪裡與怎麼改', async () => {
  vi.mocked(api.checkTemplate).mockRejectedValueOnce(
    new HttpError(422, 'request.validation_failed', {
      code: 'CONTINUOUS_SECTION_ON_ITEM_PAGE',
      issues: [
        {
          code: 'CONTINUOUS_SECTION_ON_ITEM_PAGE',
          marker: '分節符號（接續本頁）',
          location: '主文件 段落 3：在「檢查人員 {{檢查人員}}」後面',
          hint: '請刪掉這個分節符號',
          suggestion: null,
        },
      ],
    }),
  )
  page('/templates/report/demo-template/upload')
  await chooseFile('bad.docx')
  fireEvent.submit(
    screen.getByRole('button', { name: '上傳並檢查' }).closest('form')!,
  )
  const list = await screen.findByRole('region', { name: '要先處理的問題' })
  expect(within(list).getByText(/表頭和項次會對不上/)).toHaveTextContent(
    '分節符號（接續本頁）：表頭和項次會對不上',
  )
  expect(within(list).getByText(/在「檢查人員/)).toBeVisible()
  expect(within(list).getByText('請刪掉這個分節符號')).toBeVisible()
  expect(within(list).queryByRole('button', { name: /複製/ })).toBeNull()
})

it('另開預覽只開已經印好的那一份，試印中與失敗時不提供連結', async () => {
  // 直接連到試印端點會再轉一次檔；試印中會被擋，新分頁只看到錯誤代碼。
  let finish: ((url: string) => void) | undefined
  vi.mocked(api.loadTemplatePreview)
    .mockRejectedValueOnce(new HttpError(429, 'report.generation_busy'))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
  page('/templates/report/demo-template')
  const first = (
    await screen.findByRole('heading', { name: 'v1・未使用' })
  ).closest('article')!
  fireEvent.click(within(first).getByRole('button', { name: '預覽 v1' }))
  const link = () =>
    within(first).queryByRole('link', { name: '另開預覽 PDF' })
  const retry = await within(first).findByRole('button', { name: '重試預覽' })
  expect(link()).toBeNull()
  fireEvent.click(retry)
  await waitFor(() => expect(finish).toBeDefined())
  expect(link()).toBeNull()
  finish!('blob:printed')
  await waitFor(() => expect(link()).toHaveAttribute('href', 'blob:printed'))
  expect(link()).toHaveAttribute('target', '_blank')
  expect(api.loadTemplatePreview).toHaveBeenCalledTimes(2)
})

it('試印結果在該版本的區塊內並捲入視窗，按鈕旁有進度', async () => {
  let finish: ((url: string) => void) | undefined
  vi.mocked(api.loadTemplatePreview).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const reveal = vi.fn()
  Element.prototype.scrollIntoView = reveal
  page('/templates/report/demo-template')
  const first = (
    await screen.findByRole('heading', { name: 'v1・未使用' })
  ).closest('article')!
  fireEvent.click(within(first).getByRole('button', { name: '預覽 v1' }))
  const button = within(first).getByRole('button', { name: '試印 v1 中…' })
  expect(button).toHaveAttribute('aria-busy', 'true')
  const panel = within(first).getByRole('region', { name: 'v1 預覽' })
  expect(reveal.mock.instances).toContain(panel)
  await waitFor(() => expect(finish).toBeDefined())
  finish?.('blob:demo')
  expect(await within(panel).findByTitle('v1 合成資料預覽')).toBeVisible()
  fireEvent.click(within(first).getByRole('button', { name: '收起 v1 預覽' }))
  expect(within(first).queryByRole('region', { name: 'v1 預覽' })).toBeNull()
})

it('上傳新版本可寫這版改了什麼，新樣板不需要', async () => {
  vi.mocked(api.importTemplate).mockResolvedValue({
    template_id: template.id,
    version_id: 'v3',
    version: 3,
  })
  page('/templates/report/demo-template/upload')
  fireEvent.change(await screen.findByLabelText('這版改了什麼（選填）'), {
    target: { value: '照片改成一頁三張' },
  })
  await chooseFile()
  fireEvent.submit(
    screen.getByRole('button', { name: '上傳並檢查' }).closest('form')!,
  )
  fireEvent.submit(
    (await screen.findByRole('button', { name: '儲存這個版本' })).closest(
      'form',
    )!,
  )
  await screen.findByText('v3 已上傳，確認預覽後再啟用。')
  expect(vi.mocked(api.importTemplate).mock.calls[0][6]).toBe(
    '照片改成一頁三張',
  )
})

it('別人先改過名稱：保留輸入並可載入最新內容', async () => {
  vi.mocked(api.updateTemplate).mockRejectedValueOnce(
    new HttpError(409, 'request.validation_failed', {
      code: 'TEMPLATE_METADATA_CHANGED',
      hint: '有人剛改過這份樣板的名稱或說明，你的修改還沒存進去；請載入最新內容後再改一次',
    }),
  )
  page('/templates/report/demo-template')
  fireEvent.click(
    await screen.findByRole('button', { name: '修改名稱與說明' }),
  )
  fireEvent.change(screen.getByLabelText('樣板名稱（必填）'), {
    target: { value: '我的名稱' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存名稱與說明' }))
  expect(await screen.findByText(/你的修改還沒存進去/)).toBeVisible()
  expect(screen.getByLabelText('樣板名稱（必填）')).toHaveValue('我的名稱')
  vi.mocked(api.listTemplates).mockResolvedValue({
    items: [{ ...template, name: '同事的名稱', metadata_revision: 5 }],
  })
  fireEvent.click(screen.getByRole('button', { name: '載入最新內容' }))
  expect(
    await screen.findByRole('heading', { name: '同事的名稱' }),
  ).toBeVisible()
})

it('內建樣板說明是跟著系統還是固定用自己選的，啟用前講清楚', async () => {
  vi.mocked(api.listTemplates).mockResolvedValue({
    items: [{ ...template, is_builtin: true, follows_system: false }],
  })
  vi.mocked(api.listVersions).mockResolvedValue({
    items: [{ ...versions[0], is_system: true }, versions[1]],
  })
  page('/templates/report/demo-template')
  expect(
    await screen.findByText(/目前固定用你們自己選的版本.*請啟用 v1/),
  ).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '啟用 v1' }))
  expect(screen.getByText(/會自動改用新的/)).toBeVisible()
})
