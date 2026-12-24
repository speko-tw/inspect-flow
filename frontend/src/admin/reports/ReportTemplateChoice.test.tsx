import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { ReportTemplateChoice } from './ReportTemplateChoice'
import { createReportDraft } from './api'
import { importTemplate } from './ReportTemplateApi'
import { useReportTemplateChoice } from './useReportTemplateChoice'

afterEach(() => vi.unstubAllGlobals())

/** 接上實際的讀取與選擇，另外顯示「下一步」會送出的版本。 */
function Picker() {
  const choice = useReportTemplateChoice('project', true)
  return (
    <>
      <ReportTemplateChoice choice={choice} />
      <output>{choice.selected?.active_version_id ?? '未指定'}</output>
      <button type="button" onClick={choice.reload}>
        重新讀取
      </button>
    </>
  )
}

const builtin = {
  id: 'builtin',
  name: '管理者已改名',
  description: '已改說明',
  is_builtin: true,
  is_default: true,
  active_version_id: 'builtin-v2',
  version: 2,
}
const olderBuiltin = {
  ...builtin,
  id: 'older',
  name: '通用自主檢查表',
  description: '',
  is_default: false,
  active_version_id: 'older-v1',
  version: 1,
}
const custom = {
  id: 'template',
  name: '合成自主表',
  description: '自訂合成版面',
  is_builtin: false,
  is_default: false,
  active_version_id: 'version',
  version: 2,
}

function respond(...pages: object[][]) {
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    Response.json({ items: pages.length > 1 ? pages.shift() : pages[0] }),
  )
  vi.stubGlobal('fetch', fetch)
  return fetch
}

it('專案候選顯示名稱說明與版本，選用傳實際版本識別', async () => {
  const fetch = respond([custom])
  render(<Picker />)
  await screen.findByRole('option', { name: '合成自主表・v2' })
  fireEvent.change(screen.getByLabelText('報告樣板'), {
    target: { value: 'template' },
  })
  expect(screen.getByRole('status')).toHaveTextContent('version')
  expect(screen.getByText('自訂合成版面')).toBeVisible()
  expect(fetch.mock.calls[0][0]).toBe(
    '/api/v1/projects/project/report-templates',
  )
})

it('建立草稿把選定版本送至原有專案 API，不走樣板管理 API', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    Response.json({ id: 'report' }),
  )
  vi.stubGlobal('fetch', fetch)
  await createReportDraft('project', [], 'version')
  expect(fetch).toHaveBeenCalledWith(
    '/api/v1/projects/project/reports',
    expect.objectContaining({
      body: JSON.stringify({
        selections: [],
        template_version_id: 'version',
      }),
    }),
  )
})

it('追加版本帶同次上傳識別，Word 與說明沿 multipart 傳送', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    Response.json({
      template_id: 'template',
      version_id: 'version',
      version: 2,
    }),
  )
  vi.stubGlobal('fetch', fetch)
  const file = new File(['DEMO'], 'demo.docx')
  await importTemplate(
    file,
    '合成表',
    '說明',
    'template',
    'upload-id',
    undefined,
    '簽名欄改成三格',
  )
  const options = fetch.mock.calls[0][1] as RequestInit
  const body = options.body as FormData
  expect(body.get('upload_request_id')).toBe('upload-id')
  expect(body.get('template_id')).toBe('template')
  expect(body.get('name')).toBe('合成表')
  expect(body.get('change_note')).toBe('簽名欄改成三格')
  expect(body.get('file')).toBeInstanceOf(File)
})

it('每一份內建樣板都列出，預設送出畫面顯示的實際版本', async () => {
  respond([builtin, olderBuiltin, custom])
  render(<Picker />)
  expect(
    await screen.findByRole('option', {
      name: '管理者已改名・v2（系統內建）・預設',
    }),
  ).toBeVisible()
  expect(
    screen.getAllByRole('option').map((option) => option.textContent),
  ).toEqual([
    '管理者已改名・v2（系統內建）・預設',
    '通用自主檢查表・v1（系統內建）',
    '合成自主表・v2',
  ])
  expect(screen.getByRole('status')).toHaveTextContent('builtin-v2')
  expect(screen.getByText('已改說明')).toBeVisible()
  fireEvent.change(screen.getByLabelText('報告樣板'), {
    target: { value: 'older' },
  })
  expect(screen.getByRole('status')).toHaveTextContent('older-v1')
})

it('選好之後樣板換版，重新讀取仍是同一份樣板並顯示新版本', async () => {
  respond(
    [builtin, custom],
    [builtin, { ...custom, active_version_id: 'version-3', version: 3 }],
  )
  render(<Picker />)
  await screen.findByRole('option', { name: '合成自主表・v2' })
  fireEvent.change(screen.getByLabelText('報告樣板'), {
    target: { value: 'template' },
  })
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' }))
  await screen.findByRole('option', { name: '合成自主表・v3' })
  expect(screen.getByLabelText('報告樣板')).toHaveValue('template')
  expect(screen.getByRole('status')).toHaveTextContent('version-3')
})

it('還沒有內建樣板時不指定版本，由建立報告時補建', async () => {
  respond([])
  render(<Picker />)
  expect(
    await screen.findByRole('option', { name: '系統內建自主檢查表' }),
  ).toBeVisible()
  expect(screen.getByRole('status')).toHaveTextContent('未指定')
})
