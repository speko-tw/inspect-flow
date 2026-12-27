import { describe, expect, it } from 'vitest'

import { contractProblems, errorDetailsProblems } from './contract'
import { endpoints, enums, errorDetails, shapes } from './contract.generated'
import {
  collectShapes,
  fieldListProblems,
  fieldSheetProblems,
  listOrderProblems,
  mainListProblems,
  sheetProblems,
  summaryProblems,
} from './invariants'
import {
  endpointFixtures,
  errorFixtures,
  fixtureFor,
  type FixtureKind,
} from './fixtureFiles'
import type { EndpointId } from './types'

const ids = Object.keys(endpoints) as EndpointId[]

describe('端點表', () => {
  it('涵蓋規格端點總表的 53 列、54 個操作', () => {
    expect(ids).toHaveLength(54)
    const rows = new Set(ids.map((id) => endpoints[id].n))
    expect([...rows].sort((a, b) => a - b)).toEqual(
      Array.from({ length: 53 }, (_, index) => index + 1),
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

const boundCodes = Object.keys(errorDetails).map((key) => {
  const [endpoint, code] = key.split('|')
  return { endpoint, code }
})

describe('錯誤附帶資料', () => {
  it('每個有型別的 details 都有範例，且符合綁定端點的模型', () => {
    const seen = new Set<string>()
    for (const fixture of errorFixtures) {
      const error = (
        fixture.data as { error: { code: string; details?: unknown } }
      ).error
      const bounds = boundCodes.filter((item) => item.code === error.code)
      if (bounds.length === 0) continue
      seen.add(error.code)
      for (const bound of bounds) {
        expect(
          errorDetailsProblems(bound.endpoint, error.code, error.details),
        ).toEqual([])
      }
    }
    const uniqueCodes = [...new Set(boundCodes.map((item) => item.code))]
    expect([...seen].sort()).toEqual(uniqueCodes.sort())
  })

  it('綁定的端點都存在於端點表', () => {
    for (const { endpoint } of boundCodes) {
      expect(Object.keys(endpoints)).toContain(endpoint)
    }
  })

  it('details 多一個鍵或型別不對都算錯', () => {
    const at = 'sheets.delete'
    expect(
      errorDetailsProblems(at, 'inspection_task.has_record', {
        results: 1,
        drafts: 0,
        photos: 0,
        deficiencies: 0,
        corrections: 0,
        extra: 1,
      }),
    ).toEqual(['/extra: unknown key'])
    expect(
      errorDetailsProblems(
        'sheets.create_batch',
        'inspection_task.batch_too_large',
        { limit: '50', requested: 62 },
      ),
    ).not.toEqual([])
    expect(
      errorDetailsProblems(
        'sheets.undo_batch',
        'inspection_task.undo_blocked',
        {},
      ),
    ).toEqual(['/blocked: missing'])
    expect(errorDetailsProblems(at, 'field.required', undefined)).toEqual([])
  })

  it('同名錯誤碼在其他端點不帶 details（單張動作的 invalid_transition）', () => {
    const code = 'inspection_task.invalid_transition'
    expect(
      errorDetailsProblems('sheets.dispatch_batch', code, {
        task_ids: ['6c1f0e0a-0000-4000-8000-000000000001'],
      }),
    ).toEqual([])
    expect(errorDetailsProblems('sheets.dispatch', code, undefined)).toEqual(
      [],
    )
    expect(
      errorDetailsProblems('sheets.dispatch', code, { task_ids: [] }),
    ).not.toEqual([])
  })
})

describe('缺失範例', () => {
  it('改善紀錄新的在前，且每筆缺失都帶 allowed_actions', () => {
    const lists = ['deficiencies.list', 'deficiencies.create'] as const
    for (const id of lists) {
      const data = fixtureFor(id, 'response')!.data as {
        items?: Array<{ follow_ups: Array<{ created_at: string }> }>
      }
      const items = data.items ?? [data as never]
      for (const item of items as Array<{
        follow_ups: Array<{ created_at: string }>
        allowed_actions: string[]
      }>) {
        const stamps = item.follow_ups.map((f) => f.created_at)
        expect(stamps).toEqual([...stamps].sort().reverse())
        expect(Array.isArray(item.allowed_actions)).toBe(true)
      }
    }
  })
})

describe('共用範例不含規格排除的狀態', () => {
  const all = endpointFixtures.map((fixture) => collectShapes(fixture.data))
  const sheets = all.flatMap((found) => found.sheets)
  const fields = all.flatMap((found) => found.fieldSheets)
  const summaries = all.flatMap((found) => found.summaries)

  it('找得到單、現場單與概況範例', () => {
    expect(sheets.length).toBeGreaterThan(15)
    expect(fields.length).toBeGreaterThan(2)
    expect(summaries.length).toBeGreaterThan(0)
  })

  it('每張單都過狀態、紀錄、動作矩陣檢查', () => {
    expect(sheets.flatMap(sheetProblems)).toEqual([])
  })

  it('現場清單的每一列都過檢查', () => {
    expect(fields.flatMap(fieldSheetProblems)).toEqual([])
    const list = fixtureFor('field.sheets.list', 'response')!.data as {
      items: Parameters<typeof fieldListProblems>[0]
    }
    expect(fieldListProblems(list.items)).toEqual([])
  })

  it('概況的數字彼此一致', () => {
    expect(summaries.flatMap(summaryProblems)).toEqual([])
  })

  it('清單範例依 R81 排序，主清單沒有作廢單', () => {
    const main = fixtureFor('sheets.list', 'response')!.data as {
      items: Parameters<typeof listOrderProblems>[0]
    }
    expect(listOrderProblems(main.items)).toEqual([])
    expect(mainListProblems(main.items)).toEqual([])
  })

  it('檢查本身擋得住壞資料', () => {
    const good = fixtureFor('sheets.start', 'response')!.data as Record<
      string,
      unknown
    >
    type Probe = Parameters<typeof sheetProblems>[0]
    const probe = (patch: Record<string, unknown>) =>
      sheetProblems({ ...good, ...patch } as unknown as Probe)
    expect(probe({})).toEqual([])
    expect(probe({ status: 'DRAFT' })).not.toEqual([])
    expect(probe({ assignee: null })).not.toEqual([])
    expect(
      probe({ status: 'CANCELLED', allowed_actions: ['restore', 'delete'] }),
    ).not.toEqual([])
    expect(
      probe({ has_record: true, allowed_actions: ['fill', 'delete'] }),
    ).not.toEqual([])
    expect(
      probe({ status: 'PENDING', started_at: '2026-12-22T01:00:00Z' }),
    ).not.toEqual([])
    const items = (
      fixtureFor('sheets.list', 'response')!.data as { items: Probe[] }
    ).items
    expect(listOrderProblems([...items].reverse())).not.toEqual([])
    const summary = summaries[0]
    expect(
      summaryProblems({ ...summary, primary_step: 'create_report' }),
    ).not.toEqual([])
    expect(
      summaryProblems({
        ...summary,
        cards: { ...summary.cards, waiting: 99 },
      }),
    ).not.toEqual([])
    // 同一個呼叫者的草稿數不能一半有、一半 null。
    const mixed = structuredClone(summary)
    mixed.matrix.rows[0].cells.BUILD!.draft = null
    expect(summaryProblems(mixed)).not.toEqual([])
    const hidden = structuredClone(summary)
    hidden.draft_count = null
    expect(summaryProblems(hidden)).not.toEqual([])
  })
})
