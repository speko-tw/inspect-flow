import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import userEvent from '@testing-library/user-event'

import { HttpTimeoutError } from '../../http'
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
  getRemovalImpact: vi.fn(),
  removeTemplateVersion: vi.fn(),
}))
vi.mock('./ReportTemplateCatalog', () => ({
  ReportTemplateCatalog: () => null,
}))
const mapping: api.TemplateMapping = { fields: [], blocks: [] }
const template: api.ReportTemplate = {
  id: 'DEMO',
  name: '示範樣板',
  description: '',
  is_builtin: false,
  active_version_id: 'v2',
  metadata_revision: 1,
  active_version: 2,
}
const versions: api.TemplateVersion[] = [1, 2].map((version) => ({
  id: `v${version}`,
  version,
  active: version === 2,
  removed_at: null,
  mapping,
}))
function page(path = '/templates/report/DEMO') {
  render(
    <DataMemoryRouter initialEntries={[path]}>
      <ReportTemplatesPage canManage />
    </DataMemoryRouter>,
  )
}
async function checkedUpload() {
  page('/templates/report/new')
  fireEvent.change(await screen.findByLabelText('樣板名稱（必填）'), {
    target: { value: '示範新樣板' },
  })
  await userEvent.upload(
    screen.getByLabelText('Word 檔（必填）'),
    new File(['DEMO'], 'DEMO.docx', {
      type:
        'application/vnd.openxmlformats-officedocument.' +
        'wordprocessingml.document',
    }),
  )
  // 原生檔案驗證由真瀏覽器負責；jsdom 直接提交原來的 Form。
  fireEvent.submit(
    screen
      .getByRole('button', {
        name: '上傳並檢查',
      })
      .closest('form')!,
  )
  return screen.findByRole('button', { name: '儲存這個版本' })
}
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.listTemplates).mockResolvedValue({ items: [template] })
  vi.mocked(api.listVersions).mockResolvedValue({ items: versions })
  vi.mocked(api.checkTemplate).mockResolvedValue({ mapping })
  vi.mocked(api.getRemovalImpact).mockResolvedValue({
    pending_report_count: 1,
    replacement_version: 2,
  })
})

it('名稱儲存逾時不重送；舊修訂重讀不解鎖，新修訂才更新畫面', async () => {
  vi.mocked(api.updateTemplate).mockRejectedValue(
    new HttpTimeoutError('PATCH'),
  )
  page()
  fireEvent.click(
    await screen.findByRole('button', {
      name: '修改名稱與說明',
    }),
  )
  fireEvent.change(screen.getByLabelText('樣板名稱（必填）'), {
    target: { value: '示範新名稱' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存名稱與說明' }))
  expect(await screen.findByText(/還不確定名稱與說明/)).toBeVisible()
  const submit = screen.getByRole('button', { name: '儲存名稱與說明' })
  expect(submit).toBeDisabled()
  expect(screen.getByLabelText('樣板名稱（必填）')).toHaveValue('示範新名稱')
  fireEvent.submit(submit.closest('form')!)
  expect(api.updateTemplate).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }))
  expect(await screen.findByText(/目前仍未確認儲存結果/)).toBeVisible()
  expect(submit).toBeDisabled()
  vi.mocked(api.listTemplates).mockResolvedValue({
    items: [{ ...template, name: '示範新名稱', metadata_revision: 2 }],
  })
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }))
  expect(
    await screen.findByRole('heading', {
      name: '示範新名稱',
    }),
  ).toBeVisible()
  expect(api.updateTemplate).toHaveBeenCalledTimes(1)
})

it.each(['activate', 'remove'] as const)(
  '%s 逾時只重讀版本；尚未確認不解鎖，確認完成後才顯示結果',
  async (kind) => {
    const write =
      kind === 'activate' ? api.activateTemplate : api.removeTemplateVersion
    vi.mocked(write).mockRejectedValue(
      new HttpTimeoutError(kind === 'activate' ? 'POST' : 'DELETE'),
    )
    page()
    const verb = kind === 'activate' ? '啟用' : '移除'
    fireEvent.click(
      await screen.findByRole('button', {
        name: `${verb} v1`,
      }),
    )
    fireEvent.click(
      await screen.findByRole('button', {
        name: `確認${verb} v1`,
      }),
    )
    expect(await screen.findByText(/還不確定 v1/)).toBeVisible()
    expect(
      screen.getByRole('button', {
        name: `${verb} v1`,
      }),
    ).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '重新確認' }))
    expect(await screen.findByText(/目前仍未確認操作結果/)).toBeVisible()
    expect(write).toHaveBeenCalledTimes(1)
    vi.mocked(api.listVersions).mockResolvedValue({
      items: versions.map((version) =>
        kind === 'activate'
          ? { ...version, active: version.id === 'v1' }
          : version.id === 'v1'
            ? { ...version, removed_at: '2026-12-28T00:00:00Z' }
            : version,
      ),
    })
    fireEvent.click(screen.getByRole('button', { name: '重新確認' }))
    expect(await screen.findByText(new RegExp(`v1 已${verb}`))).toBeVisible()
    expect(write).toHaveBeenCalledTimes(1)
  },
)

it('上傳儲存逾時保留檔案及內容，重讀清單也不直接重送', async () => {
  vi.mocked(api.importTemplate).mockRejectedValue(new HttpTimeoutError('POST'))
  const submit = await checkedUpload()
  fireEvent.submit(submit.closest('form')!)
  expect(await screen.findByText(/還不確定這個版本是否已儲存/)).toBeVisible()
  expect(submit).toBeDisabled()
  expect(screen.getByLabelText('樣板名稱（必填）')).toHaveValue('示範新樣板')
  expect(
    (screen.getByLabelText('Word 檔（必填）') as HTMLInputElement).files,
  ).toHaveLength(1)
  fireEvent.submit(submit.closest('form')!)
  expect(api.importTemplate).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }))
  expect(await screen.findByText(/目前清單尚未出現這份樣板/)).toBeVisible()
  expect(submit).toBeDisabled()
  expect(api.importTemplate).toHaveBeenCalledTimes(1)
})

it('檢查逾時不誤稱已儲存，仍可檢查同一份保留的檔案', async () => {
  vi.mocked(api.checkTemplate).mockRejectedValueOnce(
    new HttpTimeoutError('POST'),
  )
  page('/templates/report/DEMO/upload')
  await userEvent.upload(
    await screen.findByLabelText('Word 檔（必填）'),
    new File(['DEMO'], 'DEMO.docx'),
  )
  const submit = screen.getByRole('button', { name: '上傳並檢查' })
  fireEvent.submit(submit.closest('form')!)
  expect(await screen.findByText(/檢查逾時，尚未送出儲存/)).toBeVisible()
  expect(submit).toBeEnabled()
  fireEvent.submit(submit.closest('form')!)
  expect(
    await screen.findByRole('button', {
      name: '儲存這個版本',
    }),
  ).toBeVisible()
  expect(api.checkTemplate).toHaveBeenCalledTimes(2)
  expect(api.importTemplate).not.toHaveBeenCalled()
})

it('已儲存但清單讀回失敗時，不把成功寫入重新送一次', async () => {
  vi.mocked(api.importTemplate).mockResolvedValue({
    template_id: 'NEW',
    version_id: 'new-v1',
    version: 1,
  })
  const submit = await checkedUpload()
  vi.mocked(api.listTemplates).mockRejectedValueOnce(new Error('offline'))
  fireEvent.submit(submit.closest('form')!)
  expect(
    await screen.findByText(/版本已儲存，但尚未讀回最新清單/),
  ).toBeVisible()
  expect(submit).toBeDisabled()
  fireEvent.submit(submit.closest('form')!)
  await waitFor(() => expect(api.importTemplate).toHaveBeenCalledTimes(1))
})

it('啟用送出中鎖住確認與取消，Esc不丟掉進行中的結果', async () => {
  let finish: (() => void) | undefined
  vi.mocked(api.activateTemplate).mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      }),
  )
  page()
  fireEvent.click(await screen.findByRole('button', { name: '啟用 v1' }))
  fireEvent.click(await screen.findByRole('button', { name: '確認啟用 v1' }))
  const cancel = screen.getByRole('button', { name: '取消' })
  await waitFor(() => expect(cancel).toBeDisabled())
  expect(screen.getByRole('button', { name: '確認啟用 v1' })).toBeDisabled()
  fireEvent.keyDown(cancel, { key: 'Escape' })
  expect(screen.getByRole('button', { name: '確認啟用 v1' })).toBeVisible()
  expect(api.activateTemplate).toHaveBeenCalledTimes(1)
  finish!()
  expect(await screen.findByText(/v1 已啟用/)).toBeVisible()
})
