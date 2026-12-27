import { describe, expect, it } from 'vitest'

import type { ReportPreviewItem } from './api'
import { buildSelections, type SelectionChoices } from './selectionModel'

const item = {
  id: 'item-1',
  title: '給水管試壓',
  eligible: true,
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

/** 勾選項目並個別取消指定內容（`層級:id`）。 */
const without = (...excluded: string[]): SelectionChoices => ({
  items: new Set(['item-1']),
  excluded: new Set(excluded),
})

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
    const entries = buildSelections([item], without('evidence_caption:linked'))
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
    const entries = buildSelections(
      [item],
      without(
        'inspection_point:p2',
        'result:r1',
        'measurement:m1',
        'measurement:m2',
        'evidence:overview',
      ),
    )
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
    // 只連到已取消項次的照片跟著不收，但不是使用者個別取消，不能寫成
    // false；否則重開後勾回項次，照片不會跟著回來。
    expect(selected.has('evidence:linked')).toBe(false)
    expect(selected.get('inspection_item:item-1')).toBe(true)
  })

  it('does not restore an empty stored photo selection to defaults', () => {
    const entries = buildSelections(
      [item],
      without('evidence:overview', 'evidence:linked'),
    )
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
    // 註記跟著照片不收，不是個別取消，所以不列；勾回照片時才會恢復。
    expect(
      entries.filter((entry) => entry.selection_type === 'evidence_caption'),
    ).toEqual([])
  })

  it('preserves a fully excluded result group while keeping selected photos', () => {
    const entries = buildSelections(
      [item],
      without('result:r1', 'measurement:m1', 'measurement:m2'),
    )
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
