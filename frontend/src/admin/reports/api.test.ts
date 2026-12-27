import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { request } from '../../http'
import {
  getReportPreviewSources,
  getReport,
  listReports,
  previewDownloadUrl,
  reportHistory,
  fetchReportEvents,
  voidReportEvent,
  saveReportSelections,
} from './api'

vi.mock('../../http', () => ({ request: vi.fn() }))

describe('getReportPreviewSources', () => {
  beforeEach(() => vi.mocked(request).mockReset())

  it('sends selected calendar dates unchanged for Taipei-day filtering', async () => {
    const signal = new AbortController().signal
    vi.mocked(request).mockResolvedValue({ items: [] })

    await getReportPreviewSources(
      'project-1',
      {
        completed_from: '2026-11-30',
        completed_to: '2026-11-30',
      },
      signal,
    )

    const [path, init] = vi.mocked(request).mock.calls[0]!
    const params = new URL(path, 'https://test.invalid').searchParams
    expect(params.get('completed_from')).toBe('2026-11-30')
    expect(params.get('completed_to')).toBe('2026-11-30')
    expect(init).toEqual({ signal })
  })
})

describe('previewDownloadUrl', () => {
  afterEach(() => {
    document.head.querySelector('meta[name="inspectflow-base-path"]')?.remove()
  })

  it('adds the deployment base path (DPL-R09) and leaves root deploys alone', () => {
    const path = '/api/v1/projects/p/reports/r/preview.docx'
    expect(previewDownloadUrl(path)).toBe(path)
    const meta = document.createElement('meta')
    meta.name = 'inspectflow-base-path'
    meta.content = '/inspectflow'
    document.head.append(meta)
    expect(previewDownloadUrl(path)).toBe(`/inspectflow${path}`)
  })
})

it('sends the saved form revision when changing report scope', async () => {
  vi.mocked(request).mockReset()
  vi.mocked(request).mockResolvedValue({ form_revision: 8 })
  await saveReportSelections('p1', 'r1', [], 7)
  expect(request).toHaveBeenCalledWith('/projects/p1/reports/r1/selections', {
    method: 'PUT',
    body: JSON.stringify({ selections: [], expected_form_revision: 7 }),
  })
})

describe('report API contract adapters', () => {
  beforeEach(() => vi.mocked(request).mockReset())

  it(
    ['normalizes legacy list and detail letter', 'and lifecycle fields'].join(
      ' ',
    ),
    async () => {
      const legacy = {
        id: 'r1',
        status: 'ISSUED',
        revision: 2,
        revision_label: 'B',
        document_number: 'DEMO-1',
        preview_stale: false,
        last_attempt: null,
        name: null,
      }
      vi.mocked(request)
        .mockResolvedValueOnce({ items: [legacy], next_cursor: null })
        .mockResolvedValueOnce(legacy)
      await expect(listReports('p1')).resolves.toMatchObject({
        items: [{ letter: 'B', lifecycle: 'CURRENT' }],
        next_cursor: null,
      })
      const legacyDetail = await getReport('p1', 'r1')
      expect(legacyDetail).toMatchObject({ letter: 'B', lifecycle: 'CURRENT' })
      expect('sent_on' in legacyDetail).toBe(false)
      expect('numbering' in legacyDetail).toBe(false)
    },
  )

  it(
    [
      'normalizes legacy history letters',
      'and maps all lifecycle states',
    ].join(' '),
    async () => {
      vi.mocked(request).mockResolvedValue({
        items: [
          {
            report_id: 'r1',
            revision: 1,
            revision_letter: 'A',
            status: 'ISSUED',
            is_current: true,
          },
          {
            report_id: 'r2',
            revision: 2,
            revision_letter: 'B',
            status: 'SUPERSEDED',
            sent_on: '2026-12-01',
          },
          {
            report_id: 'r3',
            revision: 3,
            revision_letter: 'C',
            status: 'SUPERSEDED',
          },
          {
            report_id: 'r4',
            revision: 4,
            revision_letter: 'D',
            status: 'DRAFT',
          },
          {
            report_id: 'r5',
            revision: 5,
            revision_letter: 'E',
            status: 'GENERATING',
          },
          {
            report_id: 'r6',
            revision: 6,
            revision_letter: 'F',
            status: 'CANCELLED',
          },
        ],
        next_cursor: null,
      })
      const page = await reportHistory('p1', 'r1')
      expect(page.items.map((item) => [item.letter, item.lifecycle])).toEqual([
        ['A', 'CURRENT'],
        ['B', 'SUPERSEDED_SENT'],
        ['C', 'SUPERSEDED_UNSENT'],
        ['D', 'WORKING'],
        ['E', 'GENERATING'],
        ['F', 'CANCELLED'],
      ])
    },
  )

  it(
    ['requests event audience and cursor', 'and preserves file metadata'].join(
      ' ',
    ),
    async () => {
      vi.mocked(request).mockResolvedValue({
        items: [
          {
            id: 'e1',
            kind: 'OWNER_REJECTED',
            audience: 'EXTERNAL',
            created_at: '2026-12-01T00:00:00Z',
            actor_name: 'DEMO',
            note: null,
            file: { downloadable: true, name: 'DEMO.pdf' },
          },
        ],
        next_cursor: 'next',
      })
      await expect(
        fetchReportEvents('p1', 'r1', {
          audience: 'EXTERNAL',
          cursor: 'after',
        }),
      ).resolves.toMatchObject({
        items: [{ file: { downloadable: true, name: 'DEMO.pdf' } }],
        next_cursor: 'next',
      })
      expect(request).toHaveBeenCalledWith(
        '/projects/p1/reports/r1/events?audience=EXTERNAL&cursor=after',
      )
    },
  )

  it('posts the exact append-only event void payload', async () => {
    vi.mocked(request).mockResolvedValue({ event: { id: 'v1' } })
    await voidReportEvent('p1', 'r1', 'e1', '誤按，尚未送出')
    expect(request).toHaveBeenCalledWith(
      '/projects/p1/reports/r1/events/e1:void',
      {
        method: 'POST',
        body: JSON.stringify({ note: '誤按，尚未送出' }),
      },
    )
  })
})

it('可列印篩選傳伺服器true並保留cursor，不由當頁計算', async () => {
  vi.mocked(request).mockResolvedValue({ items: [], next_cursor: null })
  await listReports('p1', 'next-page', true)
  expect(request).toHaveBeenLastCalledWith(
    '/projects/p1/reports?limit=30&print_ready=true&cursor=next-page',
  )
})
it('正式預設設定PATCH只送傳入的欄位', async () => {
  const { getReportDefaults, patchReportDefaults } = await import('./api')
  vi.mocked(request).mockResolvedValue({
    default_template_id: null,
    report_number_start: null,
  })
  await getReportDefaults('p1')
  expect(request).toHaveBeenLastCalledWith('/projects/p1/report-defaults')
  await patchReportDefaults('p1', { default_template_id: 'demo' })
  expect(request).toHaveBeenLastCalledWith('/projects/p1/report-defaults', {
    method: 'PATCH',
    body: '{"default_template_id":"demo"}',
  })
})
