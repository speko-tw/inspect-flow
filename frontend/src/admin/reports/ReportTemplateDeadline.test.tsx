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

it('名稱儲存逾時：成功讀回即解鎖，未生效時保留內容可重做', async () => {
  vi.mocked(api.updateTemplate).mockRejectedValueOnce(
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
  expect(await screen.findByText(/剛才沒有生效，可以再做一次/)).toBeVisible()
  expect(submit).toBeEnabled()
  expect(screen.getByLabelText('樣板名稱（必填）')).toBeEnabled()
  expect(screen.getByRole('button', { name: '取消編輯' })).toBeEnabled()
  fireEvent.submit(submit.closest('form')!)
  await waitFor(() => expect(api.updateTemplate).toHaveBeenCalledTimes(2))
})

it.each(['activate', 'remove'] as const)(
  '%s 逾時後成功讀回未生效狀態，解鎖並可重做',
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
    expect(await screen.findByText(/剛才沒有生效，可以再做一次/)).toBeVisible()
    expect(write).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: `${verb} v1` })).toBeEnabled()
    expect(screen.queryByRole('button', { name: '重新確認' })).toBeNull()
    expect(write).toHaveBeenCalledTimes(1)
  },
)

it('版本重新確認 GET 失敗時繼續鎖定；成功 GET 才解鎖', async () => {
  vi.mocked(api.activateTemplate).mockRejectedValue(
    new HttpTimeoutError('POST'),
  )
  page()
  fireEvent.click(await screen.findByRole('button', { name: '啟用 v1' }))
  fireEvent.click(screen.getByRole('button', { name: '確認啟用 v1' }))
  await screen.findByText(/還不確定 v1/)
  vi.mocked(api.listVersions).mockRejectedValueOnce(new Error('offline'))
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }))
  await screen.findByRole('alert')
  expect(screen.getByRole('button', { name: '啟用 v1' })).toBeDisabled()
  vi.mocked(api.listVersions).mockResolvedValue({ items: versions })
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }))
  expect(await screen.findByText(/剛才沒有生效，可以再做一次/)).toBeVisible()
  expect(screen.getByRole('button', { name: '啟用 v1' })).toBeEnabled()
  expect(api.activateTemplate).toHaveBeenCalledTimes(1)
})

it.each(['activate', 'remove'] as const)(
  '%s 重新確認讀回已生效狀態後顯示成功並停止鎖定',
  async (kind) => {
    const write =
      kind === 'activate' ? api.activateTemplate : api.removeTemplateVersion
    vi.mocked(write).mockRejectedValueOnce(
      new HttpTimeoutError(kind === 'activate' ? 'POST' : 'DELETE'),
    )
    page()
    const verb = kind === 'activate' ? '啟用' : '移除'
    fireEvent.click(await screen.findByRole('button', { name: `${verb} v1` }))
    fireEvent.click(
      await screen.findByRole('button', { name: `確認${verb} v1` }),
    )
    await screen.findByText(/還不確定 v1/)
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

it('名稱重新確認 GET 失敗時維持鎖定直到下一次成功讀回', async () => {
  vi.mocked(api.updateTemplate).mockRejectedValue(
    new HttpTimeoutError('PATCH'),
  )
  page()
  fireEvent.click(
    await screen.findByRole('button', { name: '修改名稱與說明' }),
  )
  fireEvent.change(screen.getByLabelText('樣板名稱（必填）'), {
    target: { value: '新名稱' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存名稱與說明' }))
  await screen.findByText(/還不確定名稱與說明/)
  vi.mocked(api.listTemplates).mockRejectedValueOnce(new Error('offline'))
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }))
  await screen.findByRole('alert')
  expect(screen.getByLabelText('樣板名稱（必填）')).toBeDisabled()
  vi.mocked(api.listTemplates).mockResolvedValue({ items: [template] })
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }))
  expect(await screen.findByText(/剛才沒有生效，可以再做一次/)).toBeVisible()
  expect(screen.getByLabelText('樣板名稱（必填）')).toBeEnabled()
  expect(screen.getByLabelText('樣板名稱（必填）')).toHaveValue('新名稱')
})

it('名稱讀回相同內容即使修訂不變也確認成功', async () => {
  vi.mocked(api.updateTemplate).mockRejectedValueOnce(
    new HttpTimeoutError('PATCH'),
  )
  page()
  fireEvent.click(
    await screen.findByRole('button', { name: '修改名稱與說明' }),
  )
  fireEvent.change(screen.getByLabelText('樣板名稱（必填）'), {
    target: { value: '新名稱' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存名稱與說明' }))
  await screen.findByText(/還不確定名稱與說明/)
  vi.mocked(api.listTemplates).mockResolvedValue({
    items: [{ ...template, name: '新名稱', metadata_revision: 1 }],
  })
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }))
  expect(await screen.findByText('名稱與說明已儲存。')).toBeVisible()
  expect(screen.queryByLabelText('樣板名稱（必填）')).toBeNull()
  expect(api.updateTemplate).toHaveBeenCalledTimes(1)
})

it('重新確認遇到別人已改的修訂時保留自己的輸入並解除鎖定', async () => {
  vi.mocked(api.updateTemplate).mockRejectedValue(
    new HttpTimeoutError('PATCH'),
  )
  page()
  fireEvent.click(
    await screen.findByRole('button', { name: '修改名稱與說明' }),
  )
  fireEvent.change(screen.getByLabelText('樣板名稱（必填）'), {
    target: { value: '我的草稿名稱' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存名稱與說明' }))
  await screen.findByText(/還不確定名稱與說明/)
  vi.mocked(api.listTemplates).mockResolvedValue({
    items: [{ ...template, name: '同事已存的名稱', metadata_revision: 2 }],
  })
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }))
  expect(await screen.findByText('剛才沒有生效，可以再做一次。')).toBeVisible()
  expect(screen.getByLabelText('樣板名稱（必填）')).toHaveValue('我的草稿名稱')
  expect(screen.getByLabelText('樣板名稱（必填）')).toBeEnabled()
  expect(screen.getByRole('button', { name: '取消編輯' })).toBeEnabled()
})

it('樣板已被移除時，讀回清單後解除鎖定並呈現返回清單', async () => {
  vi.mocked(api.updateTemplate).mockRejectedValue(
    new HttpTimeoutError('PATCH'),
  )
  page()
  fireEvent.click(
    await screen.findByRole('button', { name: '修改名稱與說明' }),
  )
  fireEvent.change(screen.getByLabelText('樣板名稱（必填）'), {
    target: { value: '新名稱' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存名稱與說明' }))
  await screen.findByText(/還不確定名稱與說明/)
  vi.mocked(api.listTemplates).mockResolvedValue({ items: [] })
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }))
  expect(await screen.findByText('找不到這份樣板')).toBeVisible()
  expect(screen.getByRole('link', { name: '返回報告樣板' })).toBeVisible()
})

it('上傳逾時後讀回缺少樣板：解鎖但保留未知結果並允許手動重試', async () => {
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
  expect(
    await screen.findByText(/目前尚未讀回這份樣板，無法確認剛才是否儲存/),
  ).toBeVisible()
  expect(submit).toBeEnabled()
  expect(screen.getByLabelText('樣板名稱（必填）')).toHaveValue('示範新樣板')
  expect(screen.getByLabelText('Word 檔（必填）')).toBeEnabled()
  const firstKey = vi.mocked(api.importTemplate).mock.calls[0][4]
  fireEvent.submit(submit.closest('form')!)
  await waitFor(() => expect(api.importTemplate).toHaveBeenCalledTimes(2))
  expect(vi.mocked(api.importTemplate).mock.calls[1][4]).toBe(firstKey)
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

it('上傳重新確認 GET 失敗維持鎖定，成功讀回缺少樣板後解除鎖定', async () => {
  vi.mocked(api.importTemplate).mockRejectedValue(new HttpTimeoutError('POST'))
  const submit = await checkedUpload()
  fireEvent.submit(submit.closest('form')!)
  await screen.findByText(/還不確定這個版本是否已儲存/)
  vi.mocked(api.listTemplates).mockRejectedValueOnce(new Error('offline'))
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }))
  await screen.findByRole('alert')
  expect(screen.getByLabelText('樣板名稱（必填）')).toBeDisabled()
  vi.mocked(api.listTemplates).mockResolvedValue({ items: [template] })
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }))
  expect(
    await screen.findByText(/目前尚未讀回這份樣板，無法確認剛才是否儲存/),
  ).toBeVisible()
  expect(screen.getByLabelText('樣板名稱（必填）')).toBeEnabled()
  expect(screen.getByLabelText('樣板名稱（必填）')).toHaveValue('示範新樣板')
})

it('上傳內容改變時換冪等鍵', async () => {
  vi.mocked(api.importTemplate).mockRejectedValueOnce(
    new HttpTimeoutError('POST'),
  )
  const submit = await checkedUpload()
  fireEvent.submit(submit.closest('form')!)
  await screen.findByText(/還不確定這個版本是否已儲存/)
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }))
  await screen.findByText(/目前尚未讀回這份樣板，無法確認剛才是否儲存/)
  const firstKey = vi.mocked(api.importTemplate).mock.calls[0][4]
  fireEvent.change(screen.getByLabelText('樣板名稱（必填）'), {
    target: { value: '已修改名稱' },
  })
  fireEvent.submit(submit.closest('form')!)
  await waitFor(() => expect(api.importTemplate).toHaveBeenCalledTimes(2))
  expect(vi.mocked(api.importTemplate).mock.calls[1][4]).not.toBe(firstKey)
})

it('同名候選連續讀回兩次仍不冒稱成功，也不自動重送', async () => {
  vi.mocked(api.importTemplate).mockRejectedValue(new HttpTimeoutError('POST'))
  page('/templates/report/new')
  fireEvent.change(await screen.findByLabelText('樣板名稱（必填）'), {
    target: { value: '示範新樣板' },
  })
  await userEvent.upload(
    screen.getByLabelText('Word 檔（必填）'),
    new File(['DEMO'], 'DEMO.docx'),
  )
  fireEvent.submit(
    screen.getByRole('button', { name: '上傳並檢查' }).closest('form')!,
  )
  fireEvent.submit(
    (await screen.findByRole('button', { name: '儲存這個版本' })).closest(
      'form',
    )!,
  )
  await screen.findByText(/還不確定這個版本是否已儲存/)
  vi.mocked(api.listTemplates).mockResolvedValue({
    items: [{ ...template, id: 'same-name', name: '示範新樣板' }],
  })
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }))
  expect(
    await screen.findByText(/已讀回目前版本，無法確認是否為剛才儲存/),
  ).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }))
  expect(
    await screen.findByText(/已讀回目前版本，無法確認是否為剛才儲存/),
  ).toBeVisible()
  expect(screen.queryByText(/已上傳，確認預覽/)).toBeNull()
  expect(api.importTemplate).toHaveBeenCalledTimes(1)
})

it('其他管理者新增的版本不會被當成這次上傳成功', async () => {
  vi.mocked(api.importTemplate).mockRejectedValue(new HttpTimeoutError('POST'))
  page('/templates/report/DEMO/upload')
  await userEvent.upload(
    await screen.findByLabelText('Word 檔（必填）'),
    new File(['DEMO'], 'DEMO.docx'),
  )
  fireEvent.submit(
    screen.getByRole('button', { name: '上傳並檢查' }).closest('form')!,
  )
  fireEvent.submit(
    (await screen.findByRole('button', { name: '儲存這個版本' })).closest(
      'form',
    )!,
  )
  await screen.findByText(/還不確定這個版本是否已儲存/)
  vi.mocked(api.listVersions).mockResolvedValue({
    items: [...versions, { ...versions[0], id: 'other-v3', version: 3 }],
  })
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }))
  expect(
    await screen.findByText(/已讀回目前版本，無法確認是否為剛才儲存/),
  ).toBeVisible()
  expect(screen.queryByText(/目前可用的最新版本為 v3/)).toBeNull()
  expect(api.importTemplate).toHaveBeenCalledTimes(1)
})

it('既有樣板上傳不做無可靠用途的送出前版本讀取', async () => {
  vi.mocked(api.importTemplate).mockResolvedValue({
    template_id: 'DEMO',
    version_id: 'v3',
    version: 3,
  })
  vi.mocked(api.listVersions).mockRejectedValueOnce(
    new HttpTimeoutError('GET'),
  )
  page('/templates/report/DEMO/upload')
  await userEvent.upload(
    await screen.findByLabelText('Word 檔（必填）'),
    new File(['DEMO'], 'DEMO.docx'),
  )
  fireEvent.submit(
    screen.getByRole('button', { name: '上傳並檢查' }).closest('form')!,
  )
  fireEvent.submit(
    (await screen.findByRole('button', { name: '儲存這個版本' })).closest(
      'form',
    )!,
  )
  expect(api.importTemplate).toHaveBeenCalledTimes(1)
  expect(
    await screen.findByRole('heading', { name: '示範樣板' }),
  ).toBeVisible()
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
  expect(
    screen.queryByRole('heading', { name: '有尚未儲存的變更' }),
  ).toBeNull()
  expect(submit).toBeDisabled()
  fireEvent.submit(submit.closest('form')!)
  await waitFor(() => expect(api.importTemplate).toHaveBeenCalledTimes(1))
})

it('已知上傳完成但清單讀回失敗，不再提示未儲存內容', async () => {
  vi.mocked(api.importTemplate).mockResolvedValue({
    template_id: 'DEMO',
    version_id: 'v3',
    version: 3,
  })
  page('/templates/report/DEMO/upload')
  await userEvent.upload(
    await screen.findByLabelText('Word 檔（必填）'),
    new File(['DEMO'], 'DEMO.docx'),
  )
  fireEvent.change(screen.getByLabelText('這版改了什麼（選填）'), {
    target: { value: '更新封面' },
  })
  fireEvent.submit(
    screen.getByRole('button', { name: '上傳並檢查' }).closest('form')!,
  )
  vi.mocked(api.listTemplates).mockRejectedValueOnce(new Error('offline'))
  fireEvent.submit(
    (await screen.findByRole('button', { name: '儲存這個版本' })).closest(
      'form',
    )!,
  )
  expect(
    await screen.findByText(/版本已儲存，但尚未讀回最新清單/),
  ).toBeVisible()
  fireEvent.click(screen.getByRole('link', { name: '查看目前版本' }))
  expect(screen.queryByText('有尚未儲存的變更')).toBeNull()
  expect(api.importTemplate).toHaveBeenCalledTimes(1)
})

it('已知儲存後修改欄位會重新保護未儲存變更並更換冪等鍵', async () => {
  vi.mocked(api.importTemplate).mockResolvedValue({
    template_id: 'DEMO',
    version_id: 'v3',
    version: 3,
  })
  page('/templates/report/DEMO/upload')
  await userEvent.upload(
    await screen.findByLabelText('Word 檔（必填）'),
    new File(['DEMO'], 'DEMO.docx'),
  )
  fireEvent.change(screen.getByLabelText('這版改了什麼（選填）'), {
    target: { value: '更新封面' },
  })
  fireEvent.submit(
    screen.getByRole('button', { name: '上傳並檢查' }).closest('form')!,
  )
  vi.mocked(api.listTemplates).mockRejectedValueOnce(new Error('offline'))
  fireEvent.submit(
    (await screen.findByRole('button', { name: '儲存這個版本' })).closest(
      'form',
    )!,
  )
  await screen.findByText(/版本已儲存，但尚未讀回最新清單/)
  vi.mocked(api.listVersions).mockResolvedValue({
    items: [...versions, { ...versions[0], id: 'v3', version: 3 }],
  })
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }))
  await screen.findByText('v3 已上傳，確認預覽後再啟用。')
  const savedKey = vi.mocked(api.importTemplate).mock.calls[0][4]
  fireEvent.change(screen.getByLabelText('這版改了什麼（選填）'), {
    target: { value: '再改一項' },
  })
  expect(screen.getByLabelText('這版改了什麼（選填）')).toBeEnabled()
  expect(vi.mocked(api.importTemplate).mock.calls[0][4]).toBe(savedKey)
  fireEvent.click(screen.getByRole('link', { name: '返回樣板詳情' }))
  expect(await screen.findByText('有尚未儲存的變更')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
  expect(api.importTemplate).toHaveBeenCalledTimes(1)
  fireEvent.submit(
    screen.getByRole('button', { name: '儲存這個版本' }).closest('form')!,
  )
  await waitFor(() => expect(api.importTemplate).toHaveBeenCalledTimes(2))
  expect(vi.mocked(api.importTemplate).mock.calls[1][4]).not.toBe(savedKey)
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
