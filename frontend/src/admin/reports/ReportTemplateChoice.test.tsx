import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { ReportTemplateChoice } from './ReportTemplateChoice'
import { createReportDraft } from './api'
import { importTemplate } from './ReportTemplateApi'

afterEach(() => vi.unstubAllGlobals())

it('專案候選顯示名稱說明與版本，選用傳實際版本識別', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    Response.json({
      items: [
        {
          id: 'template',
          name: '合成自主表',
          description: '自訂合成版面',
          active_version_id: 'version',
          version: 2,
        },
      ],
    }),
  )
  vi.stubGlobal('fetch', fetch)
  const change = vi.fn()
  const { rerender } = render(
    <ReportTemplateChoice projectId="project" value="" onChange={change} />,
  )
  await screen.findByRole('option', { name: '合成自主表・v2' })
  fireEvent.change(screen.getByLabelText('報告樣板'), {
    target: { value: 'version' },
  })
  expect(change).toHaveBeenCalledWith('version')
  rerender(
    <ReportTemplateChoice
      projectId="project"
      value="version"
      onChange={change}
    />,
  )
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
  await importTemplate(file, '合成表', '說明', 'template', 'upload-id')
  const options = fetch.mock.calls[0][1] as RequestInit
  const body = options.body as FormData
  expect(body.get('upload_request_id')).toBe('upload-id')
  expect(body.get('template_id')).toBe('template')
  expect(body.get('name')).toBe('合成表')
  expect(body.get('file')).toBeInstanceOf(File)
})

it('預設候選由正式旗標辨識內建，改名後仍顯示管理者名稱', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        items: [
          {
            id: 'builtin',
            name: '管理者已改名',
            description: '已改說明',
            is_builtin: true,
            active_version_id: 'builtin-v2',
            version: 2,
          },
        ],
      }),
    ),
  )
  render(
    <ReportTemplateChoice projectId="project" value="" onChange={vi.fn()} />,
  )
  expect(
    await screen.findByRole('option', {
      name: '管理者已改名・v2（系統內建）',
    }),
  ).toHaveValue('')
  expect(screen.getByText('已改說明')).toBeVisible()
  expect(screen.getAllByRole('option')).toHaveLength(1)
})
