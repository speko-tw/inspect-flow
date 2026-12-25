import { describe, expect, it } from 'vitest'

import { contractProblems } from './contract'
import { endpoints, enums, shapes } from './contract.generated'
import {
  endpointFixtures,
  errorFixtures,
  fixtureFor,
  type FixtureKind,
} from './fixtureFiles'
import type { EndpointId } from './types'

const ids = Object.keys(endpoints) as EndpointId[]

describe('端點表', () => {
  it('涵蓋規格端點總表的 52 列、53 個操作', () => {
    expect(ids).toHaveLength(53)
    const rows = new Set(ids.map((id) => endpoints[id].n))
    expect([...rows].sort((a, b) => a - b)).toEqual(
      Array.from({ length: 52 }, (_, index) => index + 1),
    )
  })

  it('每個端點的方法與路徑唯一', () => {
    const keys = ids.map(
      (id) => `${endpoints[id].method} ${endpoints[id].path}`,
    )
    expect(new Set(keys).size).toBe(ids.length)
  })

  it('端點引用的模型都存在於形狀表', () => {
    for (const id of ids) {
      const spec = endpoints[id]
      for (const model of [
        spec.query,
        spec.request,
        spec.response,
        spec.conflict,
      ]) {
        if (model !== null)
          expect(shapes[model], `${id}: ${model}`).toBeDefined()
      }
    }
  })
})

describe('與後端共用的範例', () => {
  it('每個端點的每個宣告形狀至少有一個範例', () => {
    const missing: string[] = []
    for (const id of ids) {
      const spec = endpoints[id]
      for (const kind of [
        'query',
        'request',
        'response',
        'conflict',
      ] as FixtureKind[]) {
        if (spec[kind] !== null && !fixtureFor(id, kind)) {
          missing.push(`${id}.${kind}`)
        }
      }
    }
    expect(missing).toEqual([])
  })

  it.each(endpointFixtures.map((fixture) => [fixture.file, fixture]))(
    '%s 符合前端形狀',
    (_file, fixture) => {
      expect(contractProblems(fixture.model, fixture.data)).toEqual([])
    },
  )

  it.each(errorFixtures.map((fixture) => [fixture.file, fixture]))(
    '%s 是合法的錯誤封包',
    (_file, fixture) => {
      expect(contractProblems(fixture.model, fixture.data)).toEqual([])
    },
  )
})

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

describe('驗證是精確的', () => {
  const detail = fixtureFor('sheets.get', 'response')!.data as Record<
    string,
    unknown
  >

  it('多出來的鍵與缺少的鍵都算錯', () => {
    expect(contractProblems('SheetDetail', detail)).toEqual([])
    expect(
      contractProblems('SheetDetail', { ...detail, surprise: 1 }),
    ).toEqual(['/surprise: unknown key'])
    const missing = clone(detail)
    delete missing.row_version
    expect(contractProblems('SheetDetail', missing)).toEqual([
      '/row_version: missing',
    ])
  })

  it('巢狀物件同樣精確', () => {
    const nested = clone(detail) as { progress: Record<string, unknown> }
    nested.progress.extra = true
    expect(contractProblems('SheetDetail', nested)).toEqual([
      '/progress/extra: unknown key',
    ])
  })

  it('列舉、日期、時間、UUID、數量與整數不寬鬆轉換', () => {
    const cases: Array<[string, unknown]> = [
      ['status', 'ARCHIVED'],
      ['due_date', '2026/12/31'],
      ['due_date', '2026-02-31'],
      ['created_at', '2026-12-21T02:05:00+00:00'],
      ['created_at', '2026-12-21T02:05:00.123Z'],
      ['id', 'not-a-uuid'],
      ['row_version', '4'],
      ['has_record', 'true'],
    ]
    for (const [key, value] of cases) {
      expect(
        contractProblems('SheetDetail', { ...detail, [key]: value }),
        `${key}=${String(value)}`,
      ).not.toEqual([])
    }
  })

  it('回應端的數量不收數字與帶尾零以外的格式', () => {
    const row = {
      name: '避震器',
      unit: '組',
      total_qty: '48',
      sheet_count: 3,
      unfinished_qty: '12.5',
      return_or_exchange_count: 1,
    }
    expect(contractProblems('IntakeQuantityRow', row)).toEqual([])
    expect(
      contractProblems('IntakeQuantityRow', { ...row, total_qty: 48 }),
    ).not.toEqual([])
    expect(
      contractProblems('IntakeQuantityRow', { ...row, total_qty: '4e1' }),
    ).not.toEqual([])
  })

  it('可空欄位與聯集：null 可以、其他型別不行', () => {
    expect(contractProblems('ZoneItem', zoneItem({ floor: null }))).toEqual([])
    expect(contractProblems('ZoneItem', zoneItem({ floor: 3 }))).not.toEqual(
      [],
    )
  })

  it('請求端的選填鍵可省略，未知鍵不行', () => {
    expect(contractProblems('ZonePatch', {})).toEqual([])
    expect(contractProblems('ZonePatch', { name: 'x' })).toEqual([])
    expect(contractProblems('ZonePatch', { nope: 1 })).toEqual([
      '/nope: unknown key',
    ])
  })

  it('頂層陣列的模型逐筆驗證', () => {
    const list = fixtureFor('checklists.apply_template', 'response')!.data
    expect(contractProblems('AppliedChecklistList', list)).toEqual([])
    expect(contractProblems('AppliedChecklistList', {})).not.toEqual([])
  })
})

function zoneItem(patch: Record<string, unknown>): Record<string, unknown> {
  return {
    id: '6c1f0e0a-0000-4000-8000-000000000015',
    name: '3F 東區',
    floor: '3F',
    kind: 'ZONE',
    is_active: true,
    sheet_count: 1,
    ...patch,
  }
}

describe('代碼列舉', () => {
  it('列舉值與規格一致', () => {
    expect(enums.InspectionType).toEqual(['INTAKE', 'BUILD', 'TEST'])
    expect(enums.SheetStatus).toEqual([
      'DRAFT',
      'PENDING',
      'IN_PROGRESS',
      'COMPLETED',
      'CANCELLED',
    ])
    expect(enums.FieldType).toEqual(['text', 'number', 'datetime'])
    expect(enums.NaKind).toEqual(['NONE', 'CANNOT_MEASURE'])
    expect(enums.DeficiencyState).toEqual(['OPEN', 'IMPROVING', 'IMPROVED'])
  })
})
