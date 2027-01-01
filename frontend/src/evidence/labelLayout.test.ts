import { describe, expect, it } from 'vitest'

import cases from './fixtures/label-layout-cases.json'
import { layoutLabel, type Measure } from './labelLayout'
import { getLayerBox, moveLayerOffset } from './layerGeometry'

// 每個字寬度等於字級，與後端測試相同，結果不受字型影響。
const measure: Measure = (text, fontSize) => Array.from(text).length * fontSize
const TITLES = ['工程名稱', '檢驗項目', '檢驗位置', '檢驗人員', '上傳時間']
const KEYS = [
  'project_name',
  'item_title',
  'location',
  'uploader_name',
  'uploaded_at',
] as const

describe('layoutLabel（FEV-R22、FEV-AC41）', () => {
  it.each(cases)('$name 與後端框、換行、列高一致', (entry) => {
    const layout = layoutLabel(
      entry.image,
      entry.layer as Parameters<typeof layoutLabel>[1],
      KEYS.map((key, index) => ({
        title: TITLES[index],
        value: entry.values[key],
      })),
      entry.points,
      measure,
    )
    const { box, rows } = layout
    expect({
      left: box.left,
      top: box.top,
      width: box.width,
      height: box.height,
    }).toEqual(entry.expected.box)
    expect(rows.map((row) => row.valueLines)).toEqual(
      entry.expected.valueLines,
    )
    expect(rows.map((row) => row.height)).toEqual(entry.expected.rowHeights)
    expect(rows.map((row) => row.titleLines)).toEqual(
      'titleLines' in entry.expected
        ? entry.expected.titleLines
        : TITLES.map((title) => [title]),
    )
  })

  it('字級是短邊 3.4%，單行列不保留兩行高', () => {
    const box = getLayerBox(
      { width: 2560, height: 1920 },
      {
        corner: 'bottom_left',
        size: 'medium',
        offset_x: 0,
        offset_y: 0,
      },
    )
    expect(box).toMatchObject({ fontSize: 65, lineHeight: 78, height: 534 })
    // 改版前固定遮住 19.9%。
    expect((box.width * box.height) / (2560 * 1920)).toBeCloseTo(0.163, 3)
  })

  it('拖曳限制使用實際列高算出的框高', () => {
    const image = { width: 2560, height: 1920 }
    const layer = {
      corner: 'top_left',
      size: 'medium',
      offset_x: 0,
      offset_y: 0,
    } as const
    const rowLines = [1, 2, 1, 1, 1]
    const moved = moveLayerOffset(image, layer, 0, 5000, rowLines)
    const box = getLayerBox(image, { ...layer, ...moved }, rowLines)
    expect(box.top + box.height).toBe(1920)
    expect(box.height).toBe(612)
  })
})
