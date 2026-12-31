import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { TYPE_LABELS } from './labels'
import { resultLabel } from '../field/results/resultCopy'
import {
  METHOD_LABELS,
  SEVERITY_LABELS,
  STATE_LABELS,
} from '../deficiencies/copy'
import { sheetEventSummary, SHEET_EVENT_SUMMARY_TYPES } from './eventSummary'

const UUID = '01a2cae3-1234-7000-8000-123456789abc'
const show = (event_type: string, summary: Record<string, unknown> = {}) =>
  sheetEventSummary({ event_type, summary })
const expectedTypes = [
  'inspection_task.created',
  'inspection_task.dispatched',
  'inspection_task.assigned',
  'inspection_task.cancelled',
  'inspection_task.restored',
  'inspection_task.deleted',
  'inspection_task.renamed',
  'inspection_task.location_updated',
  'inspection_task.corrected',
  'inspection_task.updated',
  'inspection_task.basics_corrected',
  'inspection_task.bulk_na',
  'inspection_task.checklist_applied',
  'inspection_result.overwritten',
  'inspection_result.deficiency_registered',
  'inspection_result.follow_up_registered',
]

it('完整對照後端摘要白名單，新增事件沒有前端摘要時必須失敗', () => {
  const source = readFileSync(
    '../backend/app/services/sheet_events.py',
    'utf8',
  )
  const body = source.split('_SUMMARIES:')[1]!.split('\n}\n')[0]!
  const backend = [...body.matchAll(/^ {4}"([^"]+)":/gm)].map((m) => m[1])
  expect(backend).toHaveLength(16)
  expect(backend.toSorted()).toEqual(expectedTypes.toSorted())
  expect(SHEET_EVENT_SUMMARY_TYPES.toSorted()).toEqual(backend.toSorted())
})

it.each([
  [
    'inspection_task.created',
    { inspection_type: 'BUILD', system: '給排水', status: 'DRAFT' },
    '開查驗單（施工・給排水）',
  ],
  [
    'inspection_task.dispatched',
    { assignee: 'DEMO 甲', dispatched_by: 'DEMO 經理' },
    '派出查驗單（DEMO 甲）',
  ],
  [
    'inspection_task.assigned',
    { from: 'DEMO 甲', to: 'DEMO 乙' },
    '從 DEMO 甲 改派給 DEMO 乙',
  ],
  [
    'inspection_task.cancelled',
    { from_status: 'IN_PROGRESS', reason: 'DEMO 重複開單' },
    '作廢查驗單（原為進行中），原因：DEMO 重複開單',
  ],
  [
    'inspection_task.restored',
    { from_status: 'CANCELLED', status: 'PENDING' },
    '恢復查驗單（待填）',
  ],
  [
    'inspection_task.deleted',
    { status: 'DRAFT', via: 'creation_group' },
    '刪除查驗單（草稿）',
  ],
  [
    'inspection_task.renamed',
    { from: 'DEMO 舊名', to: 'DEMO 新名' },
    '分項名稱從「DEMO 舊名」改為「DEMO 新名」',
  ],
  [
    'inspection_task.location_updated',
    { from: '東側', to: '西側' },
    '位置補充從「東側」改為「西側」',
  ],
  [
    'inspection_task.corrected',
    { target_type: 'PHOTO_CAPTION', reason: 'DEMO 更正註記' },
    '更正照片說明，原因：DEMO 更正註記',
  ],
  [
    'inspection_task.updated',
    {
      changed: {
        name: { from: '甲', to: '乙' },
        zone_id: { from: UUID, to: null },
      },
    },
    '修改基本資料：分項名稱、位置',
  ],
  [
    'inspection_task.basics_corrected',
    {
      changed: {
        arrival_date: { from: '2026-01-01', to: '2026-01-02' },
        received_qty: { from: '1', to: '2' },
      },
      reason: 'DEMO 核對送貨單',
    },
    '更正基本資料：進場日、進貨數量，原因：DEMO 核對送貨單',
  ],
  [
    'inspection_task.bulk_na',
    { point_count: 3, discarded_draft_count: 2 },
    '批次設為不適用：3 項，清除 2 項暫存',
  ],
  [
    'inspection_task.checklist_applied',
    { changed_point_count: 2, reinspect: true, apply_to_open_sheets: true },
    '更新檢查表：2 項異動，重新查核',
  ],
  [
    'inspection_result.overwritten',
    {
      point_id: UUID,
      point_title: '閥件方向',
      previous: {
        outcome: 'FAIL',
        severity: 'MODERATE',
        comment: 'DEMO 原備註',
      },
    },
    '修改檢查結果：閥件方向（原判定：不符合；也改了嚴重度、備註）',
  ],
  [
    'inspection_result.deficiency_registered',
    {
      point_id: UUID,
      deficiency_id: UUID,
      point_title: '閥件方向',
      severity: 'MODERATE',
      description: '標示脫落',
    },
    '新增缺失：閥件方向（一般），標示脫落',
  ],
  [
    'inspection_result.follow_up_registered',
    {
      point_id: UUID,
      deficiency_id: UUID,
      point_title: '閥件方向',
      state: 'IMPROVING',
      method: 'REPAIR',
    },
    '處理缺失：閥件方向，改善中（修復）',
  ],
  [
    'inspection_result.follow_up_registered',
    { point_title: '閥件方向', state: 'IMPROVED', photo_count: 1 },
    '處理缺失：閥件方向，已改善，照片 1\u00a0張',
  ],
] as const)('%s 只以已知欄位組白話句子', (type, summary, expected) => {
  expect(show(type, summary)).toBe(expected)
})

it.each([
  [{ from: 'DEMO 甲', to: 'DEMO 甲' }, '派給 DEMO 甲'],
  [{ from: null, to: 'DEMO 乙' }, '派給 DEMO 乙'],
  [{ from: 'DEMO 甲' }, '調整指派'],
  [{ from: null, to: null }, '調整指派'],
])('改派缺值或沒變時不產生奇怪的句子', (summary, expected) => {
  expect(show('inspection_task.assigned', summary)).toBe(expected)
})

it('未知事件不帶任何內容，即使 reason 看似可讀也不顯示', () => {
  expect(
    show('future.unmapped', { reason: 'DEMO 內容', point_id: UUID }),
  ).toBe('更新查驗單')
})

it('已知事件也不顯示識別碼、未知代碼或多出的欄位', () => {
  const text = show('inspection_result.follow_up_registered', {
    point_id: UUID,
    deficiency_id: UUID,
    point_title: 'DEMO 原文',
    state: 'FUTURE_STATE',
    method: 'NEW_METHOD',
    extra: 'SERVER_CODE',
  })
  expect(text).toBe('處理缺失：DEMO 原文')
  expect(
    show('inspection_task.created', {
      inspection_type: 'NEW_TYPE',
      system: UUID,
      status: 'NEW_STATUS',
    }),
  ).toBe('開查驗單')
})

it('使用者輸入保留原文，不把英文名稱或符號誤認為代碼', () => {
  const name = 'DEMO <A/B>・原名\n第二行'
  const reason = 'DEMO 原因 & 說明'
  expect(show('inspection_task.renamed', { to: name })).toBe(
    `修改分項名稱：${name}`,
  )
  expect(
    show('inspection_task.corrected', {
      target_type: 'FUTURE_TARGET',
      reason,
    }),
  ).toBe(`更正查驗單，原因：${reason}`)
})

it('欄位沒有變或只有未知欄位時不列出代碼，也不重複欄名', () => {
  expect(
    show('inspection_task.updated', {
      changed: {
        name: { from: 'DEMO', to: 'DEMO' },
        unknown_key: { from: UUID, to: 'SERVER_CODE' },
      },
    }),
  ).toBe('修改基本資料')
  expect(
    show('inspection_task.updated', {
      changed: {
        received_qty: { from: 1, to: 2 },
        received_qty_unit: { from: '個', to: '組' },
      },
    }),
  ).toBe('修改基本資料：進貨數量、單位')
})

it.each(Object.entries(METHOD_LABELS))(
  '處置方式 %s 沿用既有用語',
  (method, label) => {
    expect(show('inspection_result.follow_up_registered', { method })).toBe(
      `處理缺失（${label}）`,
    )
  },
)
it.each(Object.entries(STATE_LABELS))(
  '改善狀態 %s 沿用既有用語',
  (state, label) => {
    expect(show('inspection_result.follow_up_registered', { state })).toBe(
      `處理缺失，${label}`,
    )
  },
)
it.each(Object.entries(SEVERITY_LABELS))(
  '嚴重度 %s 沿用既有用語',
  (severity, label) => {
    expect(show('inspection_result.deficiency_registered', { severity })).toBe(
      `新增缺失（${label}）`,
    )
  },
)

describe('容忍舊事件與缺值', () => {
  it.each(expectedTypes)('%s 缺少摘要欄位仍有中文動作', (type) => {
    const value = show(type)
    expect(value).not.toBe('更新查驗單')
    expect(value).toMatch(/[\u4e00-\u9fff]/)
    expect(value).not.toMatch(/undefined|null|\[object Object\]/)
  })
  it.each([
    'evidence.photo_updated',
    'evidence.photo_deleted',
    'evidence.office_version_edited',
    'evidence.layer_updated',
  ])('%s 沒有摘要欄位仍寫出照片動作', (type) => {
    expect(show(type, { raw: 'INTERNAL_CODE' })).not.toContain('INTERNAL_CODE')
    expect(show(type)).not.toBe('更新查驗單')
  })
})

it.each(Object.entries(TYPE_LABELS))(
  '類型 %s 沿用既有用語',
  (inspection_type, name) => {
    expect(show('inspection_task.created', { inspection_type })).toBe(
      `開查驗單（${name}）`,
    )
  },
)
it.each(['PASS', 'FAIL', 'NA'] as const)(
  '前一版判定 %s 沿用既有用語',
  (outcome) => {
    expect(
      show('inspection_result.overwritten', { previous: { outcome } }),
    ).toBe(`修改檢查結果（原判定：${resultLabel(outcome)}）`)
  },
)
it('缺少項目名稱的缺失仍有明確分隔，不串出空白與代碼', () => {
  expect(
    show('inspection_result.deficiency_registered', {
      description: 'DEMO 原文',
    }),
  ).toBe('新增缺失：DEMO 原文')
  expect(
    show('inspection_result.follow_up_registered', {
      state: 'toString',
      method: '__proto__',
      photo_count: -1,
    }),
  ).toBe('處理缺失')
  expect(
    show('inspection_task.updated', {
      changed: { name: null, system: [], secret: 'INTERNAL' },
    }),
  ).toBe('修改基本資料')
})
