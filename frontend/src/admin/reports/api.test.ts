import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { request } from '../../http'
import {
  generateReport,
  getReportPreviewSources,
  previewDownloadUrl,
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

describe('generateReport', () => {
  beforeEach(() => vi.mocked(request).mockReset())

  it('posts the selections to the generate endpoint', async () => {
    vi.mocked(request).mockResolvedValue({ report_id: 'r' })
    const selections = [
      {
        selection_type: 'inspection_item' as const,
        source_record_id: 'i',
        selected: true,
      },
      {
        selection_type: 'evidence_caption' as const,
        source_record_id: 'photo-1',
        selected: true,
      },
    ]
    await generateReport('project-1', selections)
    expect(request).toHaveBeenCalledWith(
      '/projects/project-1/reports:generate',
      { method: 'POST', body: JSON.stringify({ selections }) },
    )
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
