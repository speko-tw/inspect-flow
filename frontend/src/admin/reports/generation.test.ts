import { describe, expect, it } from 'vitest'

import { HttpError } from '../../http'
import type { ReportPreviewItem } from './api'
import { buildSelections, describeGenerationError } from './generation'

const item = {
  id: 'item-1',
  title: '給水管試壓',
  points: [
    {
      id: 'p1',
      sequence: 1,
      result_id: 'r1',
      measurement_ids: ['m1', 'm2'],
    },
    { id: 'p2', sequence: 2, result_id: null, measurement_ids: [] },
  ],
  photos: [
    { id: 'overview', overview: true, point_ids: [], caption: '總覽註記' },
    {
      id: 'linked',
      overview: false,
      point_ids: ['p2'],
      caption: '項次照片註記',
    },
    // 沒連到項次的非總覽照片：後端會整批 422，所以不能送。
    { id: 'unlinked', overview: false, point_ids: [] },
    { id: 'stray', overview: false, point_ids: ['other-item-point'] },
  ],
} as unknown as ReportPreviewItem

describe('buildSelections', () => {
  it('selects the item, all points, results, measurements and usable photos', () => {
    expect(
      buildSelections([item]).map((entry) => [
        entry.selection_type,
        entry.source_record_id,
      ]),
    ).toEqual([
      ['inspection_item', 'item-1'],
      ['inspection_point', 'p1'],
      ['result', 'r1'],
      ['measurement', 'm1'],
      ['measurement', 'm2'],
      ['inspection_point', 'p2'],
      ['evidence', 'overview'],
      ['evidence_caption', 'overview'],
      ['evidence', 'linked'],
      ['evidence_caption', 'linked'],
    ])
    expect(buildSelections([item]).every((entry) => entry.selected)).toBe(true)
  })

  it('excludes selected captions without excluding their photos', () => {
    const entries = buildSelections([item], new Set(['linked']))
    expect(entries).toContainEqual({
      selection_type: 'evidence',
      source_record_id: 'linked',
      selected: true,
    })
    expect(entries).toContainEqual({
      selection_type: 'evidence_caption',
      source_record_id: 'linked',
      selected: false,
    })
    expect(entries).not.toContainEqual(
      expect.objectContaining({
        selection_type: 'evidence_caption',
        source_record_id: 'unlinked',
      }),
    )
  })

  it('preserves independent point, result, photo and caption exclusions', () => {
    const partiallySelected = {
      ...item,
      selected_content: {
        'inspection_point:p2': false,
        'result:r1': false,
        'measurement:m1': false,
        'measurement:m2': false,
        'evidence:overview': false,
      },
    }
    const entries = buildSelections([partiallySelected])
    const selected = new Map(
      entries.map((entry) => [
        `${entry.selection_type}:${entry.source_record_id}`,
        entry.selected,
      ]),
    )
    expect(selected.get('inspection_point:p2')).toBe(false)
    expect(selected.get('result:r1')).toBe(false)
    expect(selected.get('measurement:m1')).toBe(false)
    expect(selected.get('evidence:overview')).toBe(false)
    expect(selected.get('evidence:linked')).toBe(false)
    expect(selected.get('inspection_item:item-1')).toBe(true)
  })

  it('does not restore an empty stored photo selection to defaults', () => {
    const entries = buildSelections([
      {
        ...item,
        selected_content: {
          'evidence:overview': false,
          'evidence:linked': false,
        },
      },
    ])
    expect(
      entries.filter((entry) => entry.selection_type === 'evidence'),
    ).toEqual([
      {
        selection_type: 'evidence',
        source_record_id: 'overview',
        selected: false,
      },
      {
        selection_type: 'evidence',
        source_record_id: 'linked',
        selected: false,
      },
    ])
    expect(
      entries.some(
        (entry) => entry.selection_type === 'result' && entry.selected,
      ),
    ).toBe(true)
    expect(
      entries.filter((entry) => entry.selection_type === 'evidence_caption'),
    ).toEqual([
      {
        selection_type: 'evidence_caption',
        source_record_id: 'overview',
        selected: false,
      },
      {
        selection_type: 'evidence_caption',
        source_record_id: 'linked',
        selected: false,
      },
    ])
  })

  it('preserves a fully excluded result group while keeping selected photos', () => {
    const entries = buildSelections([
      {
        ...item,
        selected_content: {
          'result:r1': false,
          'measurement:m1': false,
          'measurement:m2': false,
        },
      },
    ])
    expect(entries).toContainEqual({
      selection_type: 'result',
      source_record_id: 'r1',
      selected: false,
    })
    expect(entries).toContainEqual({
      selection_type: 'measurement',
      source_record_id: 'm1',
      selected: false,
    })
    expect(
      entries.find((entry) => entry.source_record_id === 'overview')?.selected,
    ).toBe(true)
  })
})

describe('describeGenerationError', () => {
  it('treats a non-HTTP failure as a network problem', () => {
    expect(describeGenerationError(new TypeError('x')).message).toBe(
      '無法連線到伺服器，請稍後再試。',
    )
  })

  it('does not promise a wait time the server did not give', () => {
    const error = new HttpError(429, 'report.generation_busy')
    expect(describeGenerationError(error).message).toContain('請稍等一會兒')
  })

  it('shows API detail strings for other 422 and 409 failures', () => {
    expect(
      describeGenerationError(
        new HttpError(422, 'request.validation_failed', [
          '不同檢查層級不可混合，請另建報告。',
        ]),
      ).message,
    ).toBe('不同檢查層級不可混合，請另建報告。')
    expect(
      describeGenerationError(new HttpError(409, 'request.validation_failed'))
        .message,
    ).toContain('重新整理後再選一次')
  })

  it('falls back to the shared server error for an unknown 503 code', () => {
    expect(
      describeGenerationError(
        new HttpError(503, 'server.temporarily_unavailable', { code: 'X' }),
      ).message,
    ).toBe('伺服器暫時無法處理，請稍後再試。')
  })
})

describe('describeGenerationError for drifted sources', () => {
  it('says the form is saved and a retry is enough for source_changed', () => {
    const failure = describeGenerationError(
      new HttpError(409, 'report.source_changed', { code: 'SOURCE_CHANGED' }),
    )
    expect(failure.message).toContain('表單已保存')
    expect(failure.retry).toBe(true)
    expect(failure.message).not.toContain('另開此報告')
  })

  it('lists each reason and asks to reselect when the selection is outdated', () => {
    const failure = describeGenerationError(
      new HttpError(409, 'report.selection_outdated', [
        '「給水管試壓」有 2 張原本收錄的照片已被刪除或作廢。',
        '請回到「挑選」重新確認範圍後再產生。',
      ]),
    )
    expect(failure.reselect).toBe(true)
    expect(failure.lines).toEqual([
      '「給水管試壓」有 2 張原本收錄的照片已被刪除或作廢。',
    ])
  })

  it('names each broken photo by item and point', () => {
    const failure = describeGenerationError(
      new HttpError(422, 'request.validation_failed', {
        code: 'PHOTO_UNAVAILABLE',
        photo_ids: ['01a2a340-aaaa', '01a2a340-bbbb'],
        photos: [
          { id: '01a2a340-aaaa', label: '給水管試壓：總覽照片' },
          { id: '01a2a340-bbbb', label: '給水管試壓：項次 2 的照片' },
        ],
      }),
    )
    expect(failure.lines).toEqual([
      '給水管試壓：總覽照片',
      '給水管試壓：項次 2 的照片',
    ])
  })
})
