import { describe, expect, it, vi } from 'vitest'
import { formatRecordedTime } from './labelText'

import {
  DEFAULT_LAYER,
  drawLabelLayer,
  PENDING_TIME_TEXT,
  formatLabelTime,
  labelValues,
  officeLabelTime,
  layoutLayer,
  wrapText,
} from './labelLayer'

// 每個字寬度等於字級，與實際字型無關，讓排版結果可預測。
const measure = (text: string, fontSize: number) =>
  Array.from(text).length * fontSize

const values = {
  project_name: '示範工程甲',
  item_title: '鋼筋工程',
  location: '一樓／東側',
  uploader_name: '張先生',
  uploaded_at: '2026/10/31 10:24',
}

describe('wrapText', () => {
  it('每格最多兩行，超出以省略號結尾', () => {
    const lines = wrapText('一二三四五六七八九十', 40, 10, measure)
    expect(lines).toHaveLength(2)
    expect(lines[0]).toBe('一二三四')
    expect(lines[1]).toBe('五六七…')
  })

  it('短文字只有一行，空字串也有一行', () => {
    expect(wrapText('甲乙', 100, 10, measure)).toEqual(['甲乙'])
    expect(wrapText('', 100, 10, measure)).toEqual([''])
  })
})

describe('formatRecordedTime 時區回退', () => {
  it('無效時區不會中斷現場標示，並使用台北時區輸出', () => {
    expect(() =>
      formatRecordedTime('2026-11-01T01:30:59Z', 'Not/A-Time-Zone'),
    ).not.toThrow()
    expect(formatRecordedTime('2026-11-01T01:30:59Z', 'Not/A-Time-Zone')).toBe(
      '2026/11/01 09:30',
    )
  })
})

describe('layoutLayer（FEV-R22 比例）', () => {
  it('中尺寸寬度是短邊 0.78，字級至少 14，疊在照片內', () => {
    const layout = layoutLayer(2000, 1500, DEFAULT_LAYER, values, measure)
    expect(layout).not.toBeNull()
    expect(layout?.size).toBe('medium')
    expect(layout?.width).toBe(Math.round(0.78 * 1500))
    expect(layout?.fontSize).toBe(Math.max(14, Math.round(0.034 * 1500)))
    const margin = Math.max(2, Math.round(0.02 * 1500))
    expect(layout?.x).toBe(margin)
    expect(layout?.y).toBe(1500 - margin - (layout?.height ?? 0))
    expect((layout?.x ?? 0) + (layout?.width ?? 0)).toBeLessThanOrEqual(2000)
  })

  it('四個角落的位置', () => {
    const at = (corner: typeof DEFAULT_LAYER.corner) =>
      layoutLayer(2000, 1500, { ...DEFAULT_LAYER, corner }, values, measure)
    const left = at('top_left')
    const right = at('bottom_right')
    expect(left?.y).toBe(left?.x)
    expect(right?.x).toBe(2000 - (left?.x ?? 0) - (right?.width ?? 0))
    expect(at('top_right')?.y).toBe(left?.y)
  })

  it.each(['top_left', 'top_right', 'bottom_left', 'bottom_right'] as const)(
    '%s 依照片寬高套用正規化偏移，超界時限制整塊於照片內',
    (corner) => {
      const base = layoutLayer(
        2000,
        1500,
        { ...DEFAULT_LAYER, corner },
        values,
        measure,
      )!
      const shifted = layoutLayer(
        2000,
        1500,
        { ...DEFAULT_LAYER, corner, offset_x: 0.1, offset_y: -0.1 },
        values,
        measure,
      )!
      expect(shifted.x).toBe(Math.min(base.x + 200, 2000 - base.width))
      expect(shifted.y).toBe(Math.max(0, base.y - 150))
      const far = layoutLayer(
        2000,
        1500,
        { ...DEFAULT_LAYER, corner, offset_x: 1, offset_y: -1 },
        values,
        measure,
      )!
      expect(far.x).toBe(2000 - far.width)
      expect(far.y).toBe(0)
      const opposite = layoutLayer(
        2000,
        1500,
        { ...DEFAULT_LAYER, corner, offset_x: -1, offset_y: 1 },
        values,
        measure,
      )!
      expect(opposite.x).toBe(0)
      expect(opposite.y).toBe(1500 - opposite.height)
    },
  )

  it('偏移像素與後端 int 一致向零截斷，不四捨五入負數', () => {
    const base = layoutLayer(2000, 1500, DEFAULT_LAYER, values, measure)!
    const moved = layoutLayer(
      2000,
      1500,
      { ...DEFAULT_LAYER, offset_x: 0.0009, offset_y: -0.0011 },
      values,
      measure,
    )!
    expect(moved.x).toBe(base.x + 1)
    expect(moved.y).toBe(base.y - 1)
  })

  it('要求的尺寸放不下直接改試小；仍放不下就回 null，不擋上傳', () => {
    const large = { ...DEFAULT_LAYER, size: 'large' as const }
    const fallback = layoutLayer(2000, 1500, large, values, measure)
    expect(fallback).not.toBeNull()
    expect(layoutLayer(60, 40, DEFAULT_LAYER, values, measure)).toBeNull()
  })
})

describe('labelValues', () => {
  it('上傳前時間顯示伺服器時間待填提示，缺值依規格顯示', () => {
    const shown = labelValues(
      {
        project_name: '',
        item_title: '',
        location: '',
        uploader_name: '',
        uploaded_at: null,
      },
      true,
    )
    expect(shown).toMatchObject({
      project_name: '未記錄',
      item_title: '未記錄',
      location: '未填寫',
      uploader_name: '未記錄',
      uploaded_at: PENDING_TIME_TEXT,
    })
  })

  it('UTC 時間轉成 Asia/Taipei 的 YYYY/MM/DD HH:mm', () => {
    expect(formatLabelTime('2026-10-31T17:30:45Z')).toBe('2026/11/01 01:30')
    expect(formatLabelTime(null)).toBe('未記錄')
    expect(formatLabelTime('壞掉')).toBe('未記錄')
  })
})

describe('工程標示時間來源', () => {
  it('優先使用拍攝時間並依保存時區格式化', () => {
    expect(
      officeLabelTime(
        {
          uploaded_at: '2026-12-17T01:00:00Z',
          captured_at: '2026-12-16T23:30:00Z',
        },
        'Asia/Taipei',
      ),
    ).toEqual({ title: '拍攝時間', value: '2026/12/17 07:30' })
  })

  it.each([null, undefined])(
    '拍攝時間缺值（%s）時標示上傳時間',
    (capturedAt) => {
      expect(
        officeLabelTime({
          uploaded_at: '2026-12-17T01:00:00Z',
          captured_at: capturedAt,
        }),
      ).toEqual({ title: '上傳時間', value: '2026/12/17 09:00' })
    },
  )

  it('舊來源完全沒有 captured_at 時沿用上傳時間', () => {
    const legacy = {
      project_name: null,
      item_title: null,
      location: null,
      uploader_name: null,
      uploaded_at: '2026-12-17T01:00:00Z',
    }
    expect(officeLabelTime(legacy)).toEqual({
      title: '上傳時間',
      value: '2026/12/17 09:00',
    })
  })
})

describe('drawLabelLayer 工程標示時間', () => {
  it.each([
    [
      {
        captured_at: '2026-12-16T23:30:00Z',
        uploaded_at: '2026-12-17T01:00:00Z',
      },
      '拍攝時間',
      '2026/12/17 07:30',
    ],
    [
      { captured_at: null, uploaded_at: '2026-12-17T01:00:00Z' },
      '上傳時間',
      '2026/12/17 09:00',
    ],
    [{ uploaded_at: '2026-12-17T01:00:00Z' }, '上傳時間', '2026/12/17 09:00'],
  ])('畫布實際繪製來源時間與標籤', (times, title, value) => {
    const canvas = document.createElement('canvas')
    canvas.width = 1200
    canvas.height = 800
    const fillText = vi.fn()
    const ctx = {
      font: '',
      textBaseline: '',
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      measureText: (text: string) => ({ width: text.length * 10 }),
      save: vi.fn(),
      restore: vi.fn(),
      scale: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      fillText,
    }
    vi.spyOn(canvas, 'getContext').mockReturnValue(
      ctx as unknown as CanvasRenderingContext2D,
    )
    const layout = drawLabelLayer(canvas, DEFAULT_LAYER, {
      project_name: 'DEMO 工程',
      item_title: 'DEMO 項目',
      location: 'DEMO 位置',
      uploader_name: 'DEMO 人員',
      ...times,
    })
    expect(layout?.rows[4].titleLines.join('')).toBe(title)
    expect(layout?.rows[4].valueLines.join('')).toBe(value)
    expect(
      fillText.mock.calls.flatMap(([text]) => String(text).split('\n')),
    ).toContain(title)
    expect(
      fillText.mock.calls.flatMap(([text]) => String(text).split('\n')),
    ).toContain(value)
  })
})

it.each([
  [215, false],
  [218, true],
  [224, true],
  [225, false],
  [227, false],
  [229, false],
  [230, true],
  [232, true],
] as const)('短邊 %i 與後端容納門檻一致', (edge, fits) => {
  expect(
    layoutLayer(edge, edge, DEFAULT_LAYER, values, measure) !== null,
  ).toBe(fits)
})

it('API 時區跨日與缺值沿用共用格式', () => {
  expect(
    labelValues(
      {
        project_name: null,
        item_title: '',
        location: '',
        uploader_name: '',
        uploaded_at: '2026-11-01T01:30:00Z',
      },
      false,
      'America/New_York',
    ),
  ).toEqual({
    project_name: '未記錄',
    item_title: '未記錄',
    location: '未填寫',
    uploader_name: '未記錄',
    uploaded_at: '2026/10/31 21:30',
  })
})

// FEV-AC41：現場預覽與保存結果印同一段檢查項目文字。
it('畫布在分項名稱後印出檢查項目', () => {
  const canvas = document.createElement('canvas')
  canvas.width = 2000
  canvas.height = 1500
  const fillText = vi.fn()
  vi.spyOn(canvas, 'getContext').mockReturnValue({
    measureText: (text: string) => ({ width: text.length * 10 }),
    save: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    fillText,
  } as unknown as CanvasRenderingContext2D)

  drawLabelLayer(canvas, DEFAULT_LAYER, {
    project_name: 'DEMO 工程',
    item_title: 'DEMO 分項',
    location: 'DEMO 位置',
    uploader_name: 'DEMO 人員',
    uploaded_at: '2027-01-01T01:30:00Z',
    points: [
      { sequence: 1, title: '固定螺栓' },
      { sequence: 3, title: '墊片' },
    ],
  })

  expect(fillText.mock.calls.map(([text]) => text)).toContain(
    'DEMO 分項／檢查項目 1、3',
  )
})
