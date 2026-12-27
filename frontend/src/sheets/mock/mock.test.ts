import { afterEach, describe, expect, it } from 'vitest'

import {
  SheetsApiError,
  batchesApi,
  checklistsApi,
  deficienciesApi,
  draftsApi,
  fieldApi,
  lifecycleApi,
  overdueApi,
  resultsApi,
  setSheetsTransport,
  sheetsApi,
  summaryApi,
  systemsApi,
  zonesApi,
} from '../api'
import { assertContract, errorDetailsProblems } from '../contract'
import { endpoints } from '../contract.generated'
import type {
  EndpointId,
  OpenBatchRequest,
  Sheet,
  SheetRole,
  SheetStatus,
  Transport,
} from '../types'
import {
  collectShapes,
  fieldListProblems,
  fieldSheetProblems,
  listOrderProblems,
  mainListProblems,
  sheetProblems,
  summaryProblems,
} from '../invariants'
import { createMockSheets, type MockControls } from './index'
import { setPointPhotoCount } from './world'

let restore: (() => void) | null = null

/** 啟用假資料，並讓每一個回應都通過契約驗證（與後端共用的形狀）。 */
function start(options: Parameters<typeof createMockSheets>[0] = {}) {
  const mock = createMockSheets(options)
  const seen = new Set<string>()
  const checked = (async (id, args) => {
    let result: Awaited<ReturnType<Transport>>
    try {
      result = await mock.transport(id, args)
    } catch (error) {
      // 錯誤帶的 details 與 current 也要符合契約。
      if (error instanceof SheetsApiError && error.code) {
        expect(
          errorDetailsProblems(id, error.code, error.details),
          error.code,
        ).toEqual([])
        if (error.current !== undefined) {
          const model = endpoints[id].conflict
          if (model) {
            assertContract(model, {
              error: { code: error.code },
              current: error.current,
            })
          }
        }
      }
      throw error
    }
    seen.add(id)
    const model = endpoints[id].response
    if (model && result.data !== undefined) assertContract(model, result.data)
    return result
  }) as Transport
  restore?.()
  restore = setSheetsTransport(checked)
  return { ...mock, seen, pid: mock.controls.world().project.id }
}

afterEach(() => {
  restore?.()
  restore = null
})

async function allSheets(pid: string, view: string): Promise<Sheet[]> {
  const items: Sheet[] = []
  let cursor: string | null = null
  do {
    const page: Awaited<ReturnType<typeof sheetsApi.list>> =
      await sheetsApi.list(pid, {
        view: view as 'ALL',
        limit: 100,
        ...(cursor ? { cursor } : {}),
      })
    items.push(...page.items)
    cursor = page.next_cursor
  } while (cursor)
  return items
}

describe('示範資料的涵蓋面', () => {
  it('涵蓋 50 張以上、各狀態、逾期、缺失、多樓層、無類型', async () => {
    const { pid, controls } = start({ role: 'engineer' })
    const world = controls.world()
    expect(world.sheets.length).toBeGreaterThanOrEqual(50)
    const statuses = new Set(world.sheets.map((sheet) => sheet.status))
    for (const status of [
      'DRAFT',
      'PENDING',
      'IN_PROGRESS',
      'COMPLETED',
      'CANCELLED',
    ] as SheetStatus[]) {
      expect(statuses.has(status), status).toBe(true)
    }

    const stats = await sheetsApi.stats(pid)
    expect(stats.by_view.OVERDUE).toBeGreaterThan(0)
    expect(stats.by_view.DEFICIENCY_OPEN).toBeGreaterThan(0)
    expect(stats.by_view.DRAFT).toBeGreaterThan(0)
    expect(stats.voided_count).toBeGreaterThan(0)
    expect(stats.by_system.length).toBeGreaterThanOrEqual(3)

    const field = await fieldApi.list({ assigned_to_me: false })
    expect(field.header.floors.length).toBeGreaterThanOrEqual(5)
    expect(field.header.floors.at(-1)?.floor).toBeNull()

    const checklists = await checklistsApi.list(pid, { include: 'points' })
    expect(checklists.items.some((c) => c.inspection_type === null)).toBe(true)
    expect(checklists.items.some((c) => !c.is_active)).toBe(true)

    const longest = Math.max(...world.sheets.map((sheet) => sheet.name.length))
    expect(longest).toBeGreaterThan(30)
    const inProgress = world.sheets.filter((s) => s.status === 'IN_PROGRESS')
    const drafts = [...world.drafts.values()].flat()
    expect(drafts.length).toBeGreaterThan(0)
    const partial = inProgress.some((sheet) => {
      const judged = world.results.get(sheet.id)?.length ?? 0
      return judged > 0 && judged < sheet.points.length
    })
    expect(partial).toBe(true)
  })

  it('統計把 view 也當一個維度：類型、系統、負責人套用目前狀態，狀態排除自己', async () => {
    const { controls } = start()
    const pid = controls.world().project.id
    const all = await sheetsApi.stats(pid)
    const clean = await sheetsApi.stats(pid, { view: 'COMPLETED_CLEAN' })
    const rows = async (query: Record<string, string>) => {
      let count = 0
      let cursor: string | null | undefined
      do {
        const page = await sheetsApi.list(pid, {
          ...query,
          ...(cursor ? { cursor } : {}),
        })
        count += page.items.length
        cursor = page.next_cursor
      } while (cursor)
      return count
    }
    for (const type of ['INTAKE', 'BUILD', 'TEST'] as const)
      expect(clean.by_type[type]).toBe(
        await rows({ view: 'COMPLETED_CLEAN', inspection_type: type }),
      )
    expect(
      clean.by_type.INTAKE + clean.by_type.BUILD + clean.by_type.TEST,
    ).toBe(clean.by_view.COMPLETED_CLEAN)
    expect(clean.by_type.INTAKE).toBeLessThan(all.by_type.INTAKE)
    for (const row of clean.by_system)
      expect(row.count).toBe(
        await rows({ view: 'COMPLETED_CLEAN', system_name: row.name }),
      )
    // 狀態自己的張數排除 view，組頭的完成進度不隨狀態變動。
    expect(clean.by_view).toEqual(all.by_view)
    expect(clean.total).toBe(all.total)
    expect(
      clean.by_system.map(({ name, done, total, draft }) => ({
        name,
        done,
        total,
        draft,
      })),
    ).toEqual(
      all.by_system.map(({ name, done, total, draft }) => ({
        name,
        done,
        total,
        draft,
      })),
    )
  })

  it('清單一頁 50 筆，cursor 走完拿全部，換篩選回 422', async () => {
    const { pid } = start({ role: 'manager' })
    const first = await sheetsApi.list(pid, { view: 'ALL' })
    expect(first.items).toHaveLength(50)
    expect(first.next_cursor).not.toBeNull()
    const all = await allSheets(pid, 'ALL')
    expect(new Set(all.map((s) => s.id)).size).toBe(all.length)
    expect(all.length).toBeGreaterThan(50)
    const error = await sheetsApi
      .list(pid, { view: 'PENDING', cursor: first.next_cursor! })
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SheetsApiError)
    expect((error as SheetsApiError).status).toBe(422)
  })

  it('零筆場景：只有內建位置，概況顯示開始使用', async () => {
    const { pid } = start({ scenario: 'empty', role: 'engineer' })
    expect((await sheetsApi.list(pid)).items).toEqual([])
    expect((await zonesApi.list(pid)).items.map((z) => z.kind)).toEqual([
      'WHOLE',
    ])
    const summary = await summaryApi.get(pid)
    expect(summary.onboarding).toEqual({
      has_members: true,
      has_checklists: false,
      has_sheets: false,
    })
    expect(summary.matrix.rows).toEqual([])
    expect(summary.primary_step).toBe('add_inspection_items')
    expect(summary.next_steps.map((step) => step.code)).toEqual([
      'add_members',
      'add_inspection_items',
      'create_tasks',
      'dispatch_draft_tasks',
      'complete_reinspection',
      'create_report',
    ])
    expect((await fieldApi.list()).items).toEqual([])
  })

  it('大量場景有 100 張以上，長名稱選項讓所有名稱變長', async () => {
    const large = start({ scenario: 'large', role: 'manager' })
    expect(large.controls.world().sheets.length).toBeGreaterThan(100)
    const long = start({ longNames: true, role: 'manager' })
    const names = long.controls.world().sheets.map((s) => s.name.length)
    expect(Math.min(...names)).toBeGreaterThan(30)
    const zones = await zonesApi.list(long.pid)
    expect(zones.items.some((z) => z.name.length > 30)).toBe(true)
  })
})

describe('角色與可用動作', () => {
  const statuses: SheetStatus[] = [
    'DRAFT',
    'PENDING',
    'IN_PROGRESS',
    'COMPLETED',
    'CANCELLED',
  ]

  async function actionsByStatus(role: SheetRole, controls: MockControls) {
    controls.setRole(role)
    const out = new Map<string, Set<string>>()
    const pid = controls.world().project.id
    for (const sheet of await allSheets(pid, 'ALL')) {
      const set = out.get(sheet.status) ?? new Set()
      sheet.allowed_actions.forEach((action) => set.add(action))
      out.set(sheet.status, set)
    }
    for (const sheet of await allSheets(pid, 'VOIDED')) {
      const set = out.get(sheet.status) ?? new Set()
      sheet.allowed_actions.forEach((action) => set.add(action))
      out.set(sheet.status, set)
    }
    return out
  }

  it('查閱人員沒有任何動作，也看不到草稿', async () => {
    const { controls } = start()
    const seen = await actionsByStatus('viewer', controls)
    for (const status of statuses) {
      expect([...(seen.get(status) ?? [])], status).toEqual([])
    }
    expect(seen.has('DRAFT')).toBe(false)
    const pid = controls.world().project.id
    const draft = controls.world().sheets.find((s) => s.status === 'DRAFT')!
    const error = (await sheetsApi
      .get(draft.id)
      .catch((e: unknown) => e)) as SheetsApiError
    expect(error.status).toBe(404)
    const stats = await sheetsApi.stats(pid)
    expect(stats.by_view.DRAFT).toBeNull()
    const summary = await summaryApi.get(pid)
    expect(summary.draft_count).toBeNull()
  })

  it('查核人員只能開始、填寫與完成', async () => {
    const { controls } = start()
    const seen = await actionsByStatus('inspector', controls)
    expect([...(seen.get('PENDING') ?? [])].sort()).toEqual(['start'])
    expect([...(seen.get('IN_PROGRESS') ?? [])].sort()).toEqual([
      'complete',
      'fill',
    ])
    expect([...(seen.get('COMPLETED') ?? [])]).toEqual([])
  })

  it('工程師管理單；作廢已完成的單與刪除進行中的單要經理', async () => {
    const { controls } = start()
    const engineer = await actionsByStatus('engineer', controls)
    expect(engineer.get('DRAFT')).toEqual(
      new Set(['edit', 'dispatch', 'assign', 'delete']),
    )
    expect(engineer.get('PENDING')?.has('cancel')).toBe(true)
    expect(engineer.get('COMPLETED')?.has('cancel')).toBe(false)
    expect(engineer.get('COMPLETED')?.has('correct_basics')).toBe(true)
    expect(engineer.get('IN_PROGRESS')?.has('delete')).toBe(false)
    const manager = await actionsByStatus('manager', controls)
    expect(manager.get('COMPLETED')?.has('cancel')).toBe(true)
    expect(manager.get('IN_PROGRESS')?.has('delete')).toBe(true)
  })

  it('權限不足的呼叫回 403', async () => {
    const { pid, controls } = start({ role: 'inspector' })
    const error = (await zonesApi
      .create(pid, { name: '新位置' })
      .catch((e: unknown) => e)) as SheetsApiError
    expect(error.status).toBe(403)
    controls.setRole('engineer')
    const quantities = (await summaryApi
      .intakeQuantities(pid)
      .catch((e: unknown) => e)) as SheetsApiError
    expect(quantities.status).toBe(403)
    controls.setRole('viewer')
    await expect(summaryApi.intakeQuantities(pid)).resolves.toBeDefined()
  })

  it('進貨統計入口：經理、查閱人員與 Admin 為 true，工程師與查核人員為 false（SHT-AC105）', async () => {
    const { pid, controls } = start({ role: 'engineer' })
    const flag = async () =>
      (await summaryApi.get(pid)).can_view_intake_quantities
    expect(await flag()).toBe(false)
    controls.setRole('inspector')
    expect(await flag()).toBe(false)
    controls.setRole('manager')
    expect(await flag()).toBe(true)
    controls.setRole('viewer')
    expect(await flag()).toBe(true)
    // Admin 不是專案角色：即使在專案裡是工程師，進貨統計仍放行。
    controls.setRole('engineer')
    controls.admin = true
    expect(await flag()).toBe(true)
    await expect(summaryApi.intakeQuantities(pid)).resolves.toBeDefined()
  })
})

const row = (checklistId: string, zoneIds: Array<string | null>) =>
  ({
    name: '測試單',
    inspection_type: 'BUILD',
    system: { name: '空調系統', code: 'HVAC' },
    checklist_id: checklistId,
    assignee_id: null,
    locations: zoneIds.map((zone_id) => ({ zone_id })),
  }) as OpenBatchRequest['rows'][number]

describe('開單、冪等與復原', () => {
  it('草稿單建立、冪等重送、復原整批', async () => {
    const { pid, controls } = start({ role: 'engineer' })
    const world = controls.world()
    const build = world.checklists.find((c) => c.inspection_type === 'BUILD')!
    const zones = world.zones.filter((z) => z.kind === 'ZONE' && z.is_active)
    const body: OpenBatchRequest = {
      mode: 'DRAFT',
      rows: [row(build.id, [zones[0].id, zones[1].id])],
    }
    const first = await sheetsApi.createBatch(
      pid,
      body,
      '00000000-0000-4000-8000-000000000001',
    )
    expect(first.replayed).toBe(false)
    expect(first.data.count).toBe(2)
    const before = world.sheets.length
    const again = await sheetsApi.createBatch(
      pid,
      body,
      '00000000-0000-4000-8000-000000000001',
    )
    expect(again.replayed).toBe(true)
    expect(again.data.creation_group_id).toBe(first.data.creation_group_id)
    expect(world.sheets.length).toBe(before)
    const conflict = (await sheetsApi
      .createBatch(
        pid,
        { ...body, rows: [row(build.id, [zones[2].id])] },
        '00000000-0000-4000-8000-000000000001',
      )
      .catch((e: unknown) => e)) as SheetsApiError
    expect(conflict.code).toBe('inspection_task.idempotency_conflict')

    await sheetsApi.undoBatch(pid, {
      creation_group_id: first.data.creation_group_id,
    })
    expect(world.sheets.length).toBe(before - 2)
    const undone = (await sheetsApi
      .createBatch(pid, body, '00000000-0000-4000-8000-000000000001')
      .catch((e: unknown) => e)) as SheetsApiError
    expect(undone.code).toBe('inspection_task.open_request_undone')
  })

  it('驗證失敗整批不建立，欄位錯誤指到第幾列', async () => {
    const { pid, controls } = start({ role: 'engineer' })
    const world = controls.world()
    const build = world.checklists.find((c) => c.inspection_type === 'BUILD')!
    const before = world.sheets.length
    const error = (await sheetsApi
      .createBatch(
        pid,
        {
          mode: 'DISPATCH',
          rows: [row(build.id, [null]), row(build.id, [null])],
        },
        '00000000-0000-4000-8000-000000000002',
      )
      .catch((e: unknown) => e)) as SheetsApiError
    expect(error.status).toBe(422)
    const paths = error.fields?.map((f) => `${f.path}=${f.code}`)
    expect(paths).toContain('/rows/0/assignee_id=field.required')
    expect(paths).toContain(
      '/rows/0/locations/0/zone_id=inspection_task.zone_required',
    )
    expect(world.sheets.length).toBe(before)
  })

  it('展開超過 50 張回 batch_too_large', async () => {
    const { pid, controls } = start({ role: 'engineer' })
    const world = controls.world()
    const intake = world.checklists[0]
    const rows = Array.from({ length: 3 }, () => ({
      ...row(intake.id, [null]),
      inspection_type: 'INTAKE' as const,
      locations: Array.from({ length: 20 }, () => ({ zone_id: null })),
    }))
    const error = (await sheetsApi
      .createBatch(
        pid,
        { mode: 'DRAFT', rows },
        '00000000-0000-4000-8000-000000000003',
      )
      .catch((e: unknown) => e)) as SheetsApiError
    expect(error.code).toBe('inspection_task.batch_too_large')
    expect(error.details).toEqual({ limit: 50, requested: 60 })
  })

  it('已開始的單讓整批復原被擋下並列出原因', async () => {
    const { pid, controls } = start({ role: 'engineer' })
    const group = controls
      .world()
      .sheets.find((s) => s.status === 'IN_PROGRESS')!.creation_group_id
    const error = (await sheetsApi
      .undoBatch(pid, { creation_group_id: group })
      .catch((e: unknown) => e)) as SheetsApiError
    expect(error.code).toBe('inspection_task.undo_blocked')
    expect(
      (error.details as { blocked: unknown[] }).blocked.length,
    ).toBeGreaterThan(0)
  })
})

describe('409 與其他錯誤', () => {
  it('修改用過期的 row_version：409 帶目前的單', async () => {
    const { controls } = start({ role: 'engineer' })
    const sheet = controls.world().sheets.find((s) => s.status === 'PENDING')!
    const stale = sheet.row_version
    await sheetsApi.update(sheet.id, {
      expected_row_version: stale,
      name: '第一次更新',
    })
    const error = (await sheetsApi
      .update(sheet.id, { expected_row_version: stale, name: '改名' })
      .catch((e: unknown) => e)) as SheetsApiError
    expect(error.status).toBe(409)
    expect(error.code).toBe('inspection_task.version_conflict')
    assertContract('Sheet', error.current)
    expect((error.current as Sheet).row_version).toBe(sheet.row_version)
    const updated = await sheetsApi.update(sheet.id, {
      expected_row_version: sheet.row_version,
      name: '改名',
    })
    expect(updated.name).toBe('改名')
    expect(updated.row_version).toBe(sheet.row_version)
  })

  it('failNext 注入一次性的失敗，之後恢復正常', async () => {
    const { pid, controls } = start()
    controls.failNext('sheets.list', {
      status: 503,
      code: 'server.busy',
      retryAfterSeconds: 2,
    })
    const error = (await sheetsApi
      .list(pid)
      .catch((e: unknown) => e)) as SheetsApiError
    expect(error.status).toBe(503)
    expect(error.retryAfterSeconds).toBe(2)
    await expect(sheetsApi.list(pid)).resolves.toBeDefined()
    controls.failNext('*', { status: 500 })
    await expect(zonesApi.list(pid)).rejects.toBeInstanceOf(SheetsApiError)
  })

  it('已被現行已核發報告收錄的單不能作廢', async () => {
    const { controls } = start({ role: 'manager' })
    const world = controls.world()
    const issued = world.sheets.find((sheet) =>
      world.reports.get(sheet.id)?.some((ref) => ref.state === 'ISSUED'),
    )!
    const error = (await sheetsApi
      .cancel(issued.id, { reason: '測試' })
      .catch((e: unknown) => e)) as SheetsApiError
    expect(error.code).toBe('inspection_task.in_issued_report')
    expect(error.details).toMatchObject({ report_number: expect.any(String) })
  })

  it('有紀錄的單不能刪除，並回各類紀錄張數', async () => {
    const { controls } = start({ role: 'manager' })
    const world = controls.world()
    const sheet = world.sheets.find(
      (s) =>
        s.status === 'IN_PROGRESS' &&
        (world.results.get(s.id)?.length ?? 0) > 0,
    )!
    const error = (await sheetsApi
      .remove(sheet.id)
      .catch((e: unknown) => e)) as SheetsApiError
    expect(error.code).toBe('inspection_task.has_record')
    expect(error.details).toMatchObject({ results: expect.any(Number) })
  })
})

describe('現場一輪：開始、暫存、填寫、完成、缺失與改善', () => {
  it('走完整個流程並維持狀態規則', async () => {
    const { pid, controls } = start({ role: 'engineer' })
    const world = controls.world()
    const build = world.checklists.find((c) => c.inspection_type === 'BUILD')!
    const zone = world.zones.find((z) => z.kind === 'ZONE' && z.is_active)!
    const assignee = world.people[0]
    const opened = await sheetsApi.createBatch(
      pid,
      {
        mode: 'DISPATCH',
        rows: [{ ...row(build.id, [zone.id]), assignee_id: assignee.id }],
      },
      '00000000-0000-4000-8000-000000000004',
    )
    const id = opened.data.items[0].sheet.id
    expect(opened.data.items[0].sheet.status).toBe('PENDING')

    controls.setRole('inspector')
    expect((await sheetsApi.start(id)).status).toBe('IN_PROGRESS')
    expect((await sheetsApi.start(id)).status).toBe('IN_PROGRESS')
    const detail = await sheetsApi.get(id)
    const [first, second] = detail.points

    const notYet = (await sheetsApi
      .complete(id)
      .catch((e: unknown) => e)) as SheetsApiError
    expect(notYet.code).toBe('inspection_task.items_incomplete')

    const draft = await draftsApi.put(id, second.point_id, {
      expected_version: null,
      comment: '待補',
    })
    expect(draft.created).toBe(true)
    const stale = (await draftsApi
      .put(id, second.point_id, { expected_version: null, comment: 'x' })
      .catch((e: unknown) => e)) as SheetsApiError
    expect(stale.code).toBe('result_draft.version_conflict')
    assertContract('DraftOut', stale.current)
    const checkWithDraft = await resultsApi.completionCheck(id)
    expect(
      checkWithDraft.problems.some((p) => p.kind === 'draft_pending'),
    ).toBe(true)

    for (const point of detail.points) {
      const fields = point.measurement_fields
        .filter((f) => f.required)
        .map((f) => ({
          field_id: f.field_id,
          value: f.field_type === 'number' ? '5.5' : 'A-1',
        }))
      const failing = point.point_id === first.point_id
      const result = await resultsApi.put(id, point.point_id, {
        outcome: failing ? 'FAIL' : 'PASS',
        severity: failing ? 'MODERATE' : null,
        comment: failing ? '間距過大' : null,
        measurements: fields,
      })
      expect(result.created).toBe(true)
    }
    expect((await draftsApi.list(id)).items).toEqual([])
    // mock 不替結果補照片；此故事另種入已上傳照片的覆蓋。
    expect((await resultsApi.completionCheck(id)).ready).toBe(false)
    world.sheets
      .find((s) => s.id === id)!
      .points.forEach((point) => {
        setPointPhotoCount(world, id, point.point_id, point.min_photos)
      })
    expect((await resultsApi.completionCheck(id)).ready).toBe(true)

    const done = await sheetsApi.complete(id, {
      inspection_date: '2026-12-24',
    })
    expect(done.status).toBe('COMPLETED')
    expect(done.deficiency).toEqual({ total: 1, open: 1 })
    const [deficiency] = (await deficienciesApi.list(id)).items
    expect(deficiency.origin).toBe('AUTO')

    const locked = (await resultsApi
      .put(id, first.point_id, { outcome: 'PASS', measurements: [] })
      .catch((e: unknown) => e)) as SheetsApiError
    expect(locked.code).toBe('inspection_result.task_locked')

    // 改善照片和一般照片一樣要附雜湊；缺了或格式不對都是 422（INTEG P5）。
    for (const sha256 of [undefined, 'XYZ']) {
      const rejected = (await deficienciesApi
        .uploadPhoto(
          id,
          deficiency.id,
          { sha256, capture_source: 'camera' } as never,
          new Blob(['x']),
          '00000000-0000-4000-8000-0000000000a1',
        )
        .catch((e: unknown) => e)) as SheetsApiError
      expect(rejected.status).toBe(422)
    }
    const photo = await deficienciesApi.uploadPhoto(
      id,
      deficiency.id,
      { sha256: 'a'.repeat(64), capture_source: 'camera' },
      new Blob(['x']),
      '00000000-0000-4000-8000-000000000005',
    )
    const improving = await deficienciesApi.registerFollowUp(
      id,
      deficiency.id,
      { state: 'IMPROVING', note: '已排定', photo_ids: [photo.data.id] },
      '00000000-0000-4000-8000-000000000007',
    )
    expect(improving.data.state).toBe('IMPROVING')
    const forbidden = (await deficienciesApi
      .registerFollowUp(
        id,
        deficiency.id,
        { state: 'IMPROVED', note: '完成', photo_ids: [photo.data.id] },
        '00000000-0000-4000-8000-000000000008',
      )
      .catch((e: unknown) => e)) as SheetsApiError
    expect(forbidden.status).toBe(403)

    controls.setRole('engineer')
    const missingPhoto = (await deficienciesApi
      .registerFollowUp(
        id,
        deficiency.id,
        { state: 'IMPROVED', note: '完成' },
        '00000000-0000-4000-8000-000000000009',
      )
      .catch((e: unknown) => e)) as SheetsApiError
    expect(missingPhoto.code).toBe('deficiency.photo_required')
    expect(missingPhoto.fields).toEqual([
      { path: '/photo_ids', code: 'field.required' },
    ])
    const afterPhoto = await deficienciesApi.uploadPhoto(
      id,
      deficiency.id,
      { sha256: 'a'.repeat(64), capture_source: 'camera' },
      new Blob(['after']),
      '00000000-0000-4000-8000-000000000006',
    )
    const improved = await deficienciesApi.registerFollowUp(
      id,
      deficiency.id,
      { state: 'IMPROVED', note: '已改善', photo_ids: [afterPhoto.data.id] },
      '00000000-0000-4000-8000-000000000009',
    )
    expect(improved.data.state).toBe('IMPROVED')
    const replay = await deficienciesApi.registerFollowUp(
      id,
      deficiency.id,
      { state: 'IMPROVED', note: '已改善', photo_ids: [afterPhoto.data.id] },
      '00000000-0000-4000-8000-000000000009',
    )
    expect(replay.replayed).toBe(true)
    expect((await sheetsApi.get(id)).deficiency.open).toBe(0)

    controls.setRole('manager')
    const cancelled = await sheetsApi.cancel(id, { reason: '重開' })
    expect(cancelled.status).toBe('CANCELLED')
    expect(cancelled.cancelled?.from_status).toBe('COMPLETED')
    expect((await sheetsApi.restore(id)).status).toBe('COMPLETED')
  })

  it('起訖時間：結束早於開始回 end_before_start', async () => {
    const { controls } = start({ role: 'inspector' })
    const world = controls.world()
    const sheet = world.sheets.find(
      (s) => s.inspection_type === 'TEST' && s.status === 'PENDING',
    )!
    await sheetsApi.start(sheet.id)
    const [open, close] = sheet.points
    const startField = open.measurement_fields.find(
      (f) => f.time_role === 'START',
    )!
    const pressure = open.measurement_fields.find(
      (f) => f.field_type === 'number',
    )!
    const endField = close.measurement_fields.find(
      (f) => f.time_role === 'END',
    )!
    await resultsApi.put(sheet.id, open.point_id, {
      outcome: 'PASS',
      measurements: [
        { field_id: startField.field_id, value: '2026-12-24T10:00' },
        { field_id: pressure.field_id, value: '10' },
      ],
    })
    const error = (await resultsApi
      .put(sheet.id, close.point_id, {
        outcome: 'PASS',
        measurements: [
          { field_id: endField.field_id, value: '2026-12-24T09:00' },
        ],
      })
      .catch((e: unknown) => e)) as SheetsApiError
    expect(error.fields).toEqual([
      {
        path: '/measurements/0/value',
        code: 'inspection_result.end_before_start',
      },
    ])
  })

  it('不適用：必須帶種類；應查但無法量測要原因', async () => {
    const { controls } = start({ role: 'inspector' })
    const sheet = controls.world().sheets.find((s) => s.status === 'PENDING')!
    await sheetsApi.start(sheet.id)
    const point = sheet.points[0].point_id
    const missing = (await resultsApi
      .put(sheet.id, point, { outcome: 'NA' })
      .catch((e: unknown) => e)) as SheetsApiError
    expect(missing.fields).toContainEqual({
      path: '/na_kind',
      code: 'field.required',
    })
    const reason = (await resultsApi
      .put(sheet.id, point, { outcome: 'NA', na_kind: 'CANNOT_MEASURE' })
      .catch((e: unknown) => e)) as SheetsApiError
    expect(reason.fields).toContainEqual({
      path: '/na_reason',
      code: 'field.required',
    })
    const bulk = await resultsApi.bulkNa(sheet.id, {
      point_ids: [sheet.points[1].point_id, sheet.points[2].point_id],
    })
    expect(bulk.items.map((item) => item.na_kind)).toEqual(['NONE', 'NONE'])
    const conflict = (await resultsApi
      .bulkNa(sheet.id, { point_ids: [sheet.points[1].point_id] })
      .catch((e: unknown) => e)) as SheetsApiError
    expect(conflict.code).toBe('inspection_result.bulk_conflict')
  })
})

describe('位置、批次、檢查表與統計', () => {
  it('位置：改名同步到單、停用不影響既有單、內建位置受保護', async () => {
    const { pid, controls } = start({ role: 'engineer' })
    const world = controls.world()
    const used = world.zones.find(
      (z) =>
        z.kind === 'ZONE' &&
        z.is_active &&
        world.sheets.some((s) => s.zone?.id === z.id),
    )!
    await zonesApi.update(pid, used.id, { name: '3F 新名稱', floor: '3F' })
    expect(
      world.sheets.filter((s) => s.zone?.id === used.id)[0].zone?.name,
    ).toBe('3F 新名稱')
    const inUse = (await zonesApi
      .remove(pid, used.id)
      .catch((e: unknown) => e)) as SheetsApiError
    expect(inUse.code).toBe('project_zone.in_use')
    const whole = world.zones.find((z) => z.kind === 'WHOLE')!
    const protectedError = (await zonesApi
      .update(pid, whole.id, { name: '改' })
      .catch((e: unknown) => e)) as SheetsApiError
    expect(protectedError.code).toBe('project_zone.protected')
    const created = await zonesApi.batchCreate(pid, {
      rows: [{ name: '甲區', floor: '9F' }, { name: '乙區' }],
    })
    expect(created.items).toHaveLength(2)
    const duplicate = (await zonesApi
      .batchCreate(pid, { rows: [{ name: '丙區' }, { name: '丙區' }] })
      .catch((e: unknown) => e)) as SheetsApiError
    expect(duplicate.fields).toEqual([
      { path: '/rows/1/name', code: 'project_zone.name_conflict' },
    ])
  })

  it('批次：重名、改名、使用中不能刪', async () => {
    const { pid } = start({ role: 'engineer' })
    const list = await batchesApi.list(pid)
    const clash = (await batchesApi
      .create(pid, { name: ` ${list.items[0].name.toUpperCase()} ` })
      .catch((e: unknown) => e)) as SheetsApiError
    expect(clash.code).toBe('inspection_batch.name_conflict')
    const fresh = await batchesApi.create(pid, { name: '第四批' })
    await batchesApi.remove(pid, fresh.id)
    const used = list.items.find((b) => b.sheet_count > 0)!
    const inUse = (await batchesApi
      .remove(pid, used.id)
      .catch((e: unknown) => e)) as SheetsApiError
    expect(inUse.code).toBe('inspection_batch.in_use')
  })

  it('系統選單合併範本庫與專案用過的值', async () => {
    const { pid } = start()
    const { items } = await systemsApi.list(pid)
    const names = items.map((item) => item.name)
    expect(new Set(names).size).toBe(names.length)
    expect(items.find((item) => item.name === '空調系統')?.source).toBe('BOTH')
  })

  it('檢查表：預覽、套用選擇、使用中不能刪、起訖不重複', async () => {
    const { pid, controls } = start({ role: 'engineer' })
    const world = controls.world()
    const list = await checklistsApi.list(pid, {
      include: 'points',
      sort: 'RECENT',
    })
    expect(list.recent).not.toBeNull()
    const target = list.items.find((c) => c.open_sheet_count)!
    const points = target.inspection_points!
    const proposed = points.map((point, index) => ({
      id: point.id,
      sequence: point.sequence,
      title: `${point.title}${index === 0 ? '（改）' : ''}`,
      instruction: point.instruction,
      text_standard: point.text_standard
        ? { text: point.text_standard.text }
        : null,
      numeric_standard: null,
      measurement_fields: [],
      evidence_requirements: [{ min_count: 1 }],
    }))
    const preview = await checklistsApi.previewChange(pid, target.id, {
      content_version: target.content_version,
      inspection_points: proposed,
    })
    expect(preview.open_sheets.length).toBeGreaterThan(0)
    expect(
      preview.open_sheets[0].points.some(
        (p) =>
          p.change === 'TEXT_ONLY' ||
          p.change === 'STRUCTURAL' ||
          p.change === 'STANDARD',
      ),
    ).toBe(true)

    const needChoice = (await checklistsApi
      .update(pid, target.id, {
        content_version: target.content_version,
        inspection_points: proposed,
        preview_token: preview.preview_token,
      })
      .catch((e: unknown) => e)) as SheetsApiError
    expect(needChoice.code).toBe(
      'project_inspection_item.apply_choice_required',
    )

    const inUse = (await checklistsApi
      .remove(pid, target.id)
      .catch((e: unknown) => e)) as SheetsApiError
    expect(inUse.code).toBe('project_inspection_item.in_use')

    const duplicate = (await checklistsApi
      .create(pid, {
        title: '雙起點',
        instruction: '',
        inspection_points: [
          {
            sequence: 1,
            title: 'x',
            instruction: '',
            measurement_fields: [
              {
                client_id: '6c1f0e0a-0000-4000-8000-0000000000a1',
                name: '甲',
                field_type: 'datetime',
                time_role: 'START',
              },
              {
                client_id: '6c1f0e0a-0000-4000-8000-0000000000a2',
                name: '乙',
                field_type: 'datetime',
                time_role: 'START',
              },
            ],
            evidence_requirements: [{ min_count: 1 }],
          },
        ],
      })
      .catch((e: unknown) => e)) as SheetsApiError
    expect(duplicate.fields?.[0].code).toBe(
      'project_inspection_item.time_role_duplicate',
    )
    expect(world.checklists.some((c) => c.title === '雙起點')).toBe(false)
  })

  it('進貨統計：用 Decimal 加總、不同單位分列、沒填數量的另列', async () => {
    const { pid, controls } = start({ role: 'viewer' })
    const quantities = await summaryApi.intakeQuantities(pid)
    expect(quantities.note).toBe('NOT_INVENTORY')
    expect(quantities.rows.length).toBeGreaterThan(0)
    expect(quantities.missing_qty_sheets.length).toBeGreaterThan(0)
    for (const rowItem of quantities.rows) {
      expect(rowItem.total_qty).toMatch(/^(0|[1-9]\d*)(\.\d*[1-9])?$/)
    }
    void controls
  })

  it('概況的卡片數字等於帶同樣條件的清單張數（SHT-R83）', async () => {
    const { pid, controls } = start({ role: 'manager' })
    const summary = await summaryApi.get(pid)
    const count = async (query: Parameters<typeof sheetsApi.list>[1]) =>
      (await allSheetsWith(pid, query)).length
    expect(summary.cards.waiting).toBe(await count({ view: 'PENDING' }))
    expect(summary.cards.deficiency_open).toBe(
      await count({ view: 'DEFICIENCY_OPEN' }),
    )
    expect(summary.cards.overdue).toBe(await count({ view: 'OVERDUE' }))
    expect(summary.cards.reportable).toBe(
      await count({ view: 'COMPLETED', in_report: 'NONE' }),
    )
    expect(controls.world().sheets.length).toBeGreaterThan(0)
  })

  it('管理台逾期單與單的操作紀錄', async () => {
    const { controls } = start({ role: 'manager' })
    const overdue = await overdueApi.list()
    expect(overdue.items.length).toBeGreaterThan(0)
    expect(overdue.items[0].overdue_days).toBeGreaterThanOrEqual(
      overdue.items.at(-1)!.overdue_days,
    )
    const sheet = controls.world().sheets.find((s) => s.status === 'PENDING')!
    await sheetsApi.assign(sheet.id, {
      assignee_id: controls.world().people[3].id,
    })
    const events = await sheetsApi.events(sheet.id)
    expect(events.items[0].event_type).toBe('inspection_task.assigned')
  })
})

async function allSheetsWith(
  pid: string,
  query: Parameters<typeof sheetsApi.list>[1],
): Promise<Sheet[]> {
  const items: Sheet[] = []
  let cursor: string | null = null
  do {
    const page: Awaited<ReturnType<typeof sheetsApi.list>> =
      await sheetsApi.list(pid, {
        ...query,
        limit: 100,
        ...(cursor ? { cursor } : {}),
      })
    items.push(...page.items)
    cursor = page.next_cursor
  } while (cursor)
  return items
}

describe('54 個端點全部由假資料回答，且回應都符合契約', () => {
  it('逐一呼叫一遍', async () => {
    const run = start({ role: 'manager' })
    const { pid, controls, seen } = run
    const world = controls.world()
    const id = (status: SheetStatus) =>
      world.sheets.find((s) => s.status === status)!
    const keys = new Map<string, string>()
    const key = (name: string) => {
      if (!keys.has(name)) keys.set(name, crypto.randomUUID())
      return keys.get(name)!
    }

    await lifecycleApi.get(pid)
    await zonesApi.list(pid)
    const zone = await zonesApi.create(pid, { name: '巡禮區', floor: '2F' })
    await zonesApi.batchCreate(pid, { rows: [{ name: '巡禮區二' }] })
    await zonesApi.update(pid, zone.id, { is_active: true })
    await zonesApi.remove(pid, zone.id)
    await batchesApi.list(pid)
    const batch = await batchesApi.create(pid, { name: '巡禮批' })
    await batchesApi.rename(pid, batch.id, { name: '巡禮批二' })
    await batchesApi.remove(pid, batch.id)
    await systemsApi.list(pid)

    const build = world.checklists.find((c) => c.inspection_type === 'BUILD')!
    const target = world.zones.find((z) => z.kind === 'ZONE' && z.is_active)!
    const opened = await sheetsApi.createBatch(
      pid,
      { mode: 'DRAFT', rows: [row(build.id, [target.id])] },
      key('open'),
    )
    const draftId = opened.data.items[0].sheet.id
    await sheetsApi.checkDuplicates(pid, {
      items: [{ name: '測試單', zone_id: target.id }],
    })
    await sheetsApi.dispatchBatch(pid, {
      task_ids: [draftId],
      assignee_id: world.people[0].id,
    })
    const second = await sheetsApi.createBatch(
      pid,
      { mode: 'DRAFT', rows: [row(build.id, [target.id])] },
      key('open2'),
    )
    await sheetsApi.undoBatch(pid, {
      creation_group_id: second.data.creation_group_id,
    })
    await sheetsApi.list(pid)
    await sheetsApi.stats(pid)
    await sheetsApi.get(draftId)
    await sheetsApi.update(draftId, {
      expected_row_version: (await sheetsApi.get(draftId)).row_version,
      name: '巡禮',
    })
    await sheetsApi.assign(draftId, { assignee_id: world.people[3].id })
    await sheetsApi.start(draftId)
    const detail = await sheetsApi.get(draftId)
    await resultsApi.list(draftId)
    const point = detail.points[0]
    await draftsApi.list(draftId)
    const storedDraft = await draftsApi.put(draftId, point.point_id, {
      expected_version: null,
      comment: '暫',
    })
    await draftsApi.remove(draftId, point.point_id, {
      expected_version: storedDraft.data.version,
    })
    await resultsApi.put(draftId, point.point_id, {
      outcome: 'FAIL',
      severity: 'MINOR',
      comment: '不符',
      measurements: point.measurement_fields.map((f) => ({
        field_id: f.field_id,
        value: '9',
      })),
    })
    await resultsApi.bulkNa(draftId, {
      point_ids: [detail.points[1].point_id],
    })
    await resultsApi.completionCheck(draftId)
    for (const rest of detail.points.slice(2)) {
      await resultsApi.put(draftId, rest.point_id, {
        outcome: 'PASS',
        measurements: rest.measurement_fields
          .filter((f) => f.required)
          .map((f) => ({ field_id: f.field_id, value: '1' })),
      })
    }
    // 此巡禮的照片由測試資料明確種入，結果 API 不自動補覆蓋。
    world.sheets
      .find((s) => s.id === draftId)!
      .points.forEach((point) => {
        setPointPhotoCount(world, draftId, point.point_id, point.min_photos)
      })
    await sheetsApi.complete(draftId)
    const [deficiency] = (await deficienciesApi.list(draftId)).items
    const added = await deficienciesApi.create(
      draftId,
      point.point_id,
      {
        description: '另一處',
        severity: 'SEVERE',
      },
      key('deficiency'),
    )
    expect(added.severity).toBe('SEVERE')
    const retried = await Promise.all(
      [0, 1].map(() =>
        deficienciesApi.create(
          draftId,
          point.point_id,
          {
            description: '另一處',
            severity: 'SEVERE',
          },
          key('deficiency'),
        ),
      ),
    )
    expect(retried.map((item) => item.id)).toEqual([added.id, added.id])
    await expect(
      deficienciesApi.create(
        draftId,
        point.point_id,
        {
          description: 'DEMO different',
          severity: 'SEVERE',
        },
        key('deficiency'),
      ),
    ).rejects.toMatchObject({
      status: 409,
      code: 'deficiency.idempotency_conflict',
    })

    const photo = await deficienciesApi.uploadPhoto(
      draftId,
      deficiency.id,
      { sha256: 'a'.repeat(64), capture_source: 'library' },
      new Blob(['x']),
      key('photo'),
    )
    await deficienciesApi.registerFollowUp(
      draftId,
      deficiency.id,
      { state: 'IMPROVING', note: 'ok', photo_ids: [photo.data.id] },
      key('fu'),
    )
    await sheetsApi.correctBasics(draftId, {
      expected_row_version: (await sheetsApi.get(draftId)).row_version,
      reason: '更正',
      changes: { name: '巡禮（更正）' },
    })
    await sheetsApi.cancel(draftId, { reason: '巡禮結束' })
    await sheetsApi.restore(draftId)
    await sheetsApi.events(draftId)
    const removable = (
      await sheetsApi.createBatch(
        pid,
        { mode: 'DRAFT', rows: [row(build.id, [target.id])] },
        key('open3'),
      )
    ).data.items[0].sheet.id
    await sheetsApi.dispatch(removable, { assignee_id: world.people[0].id })
    await sheetsApi.cancel(removable, { reason: '不要了' })
    await sheetsApi.remove(removable)
    void id

    const list = await checklistsApi.list(pid, { include: 'points' })
    const created = await checklistsApi.create(pid, {
      title: '巡禮檢查表',
      instruction: '',
      inspection_points: [
        {
          sequence: 1,
          title: 'x',
          instruction: '',
          evidence_requirements: [{ min_count: 1 }],
        },
      ],
    })
    const preview = await checklistsApi.previewChange(pid, created.id, {
      content_version: created.content_version,
      title: '巡禮檢查表二',
    })
    await checklistsApi.update(pid, created.id, {
      content_version: created.content_version,
      title: '巡禮檢查表二',
      preview_token: preview.preview_token,
    })
    await checklistsApi.deactivate(pid, created.id)
    await checklistsApi.activate(pid, created.id)
    await checklistsApi.sheets(pid, list.items[0].id)
    await checklistsApi.templates(pid, { inspection_type: 'INTAKE' })
    await checklistsApi.applyTemplate(pid, {
      template_id: world.templates[2].id,
    })
    await checklistsApi.remove(pid, created.id)

    await summaryApi.get(pid)
    controls.setRole('viewer')
    await summaryApi.intakeQuantities(pid)
    controls.setRole('manager')
    await fieldApi.list({ assigned_to_me: false })
    await fieldApi.get(id('COMPLETED').id)
    await overdueApi.list()
    // 已派出的單再派出：409，單張動作的 invalid_transition 不帶 details。
    await expect(
      sheetsApi.dispatch(opened.data.items[0].sheet.id),
    ).rejects.toMatchObject({
      status: 409,
      code: 'inspection_task.invalid_transition',
      details: undefined,
    })

    expect([...seen].sort()).toEqual(
      (Object.keys(endpoints) as EndpointId[]).sort(),
    )
  })
})

describe('不可能的狀態不會出現（所有場景、所有角色）', () => {
  const roles: SheetRole[] = ['viewer', 'inspector', 'engineer', 'manager']
  const scenarios = [
    { scenario: 'demo' as const },
    { scenario: 'large' as const },
    { scenario: 'empty' as const },
    { scenario: 'demo' as const, longNames: true },
  ]

  for (const options of scenarios) {
    for (const role of roles) {
      it(`${options.scenario}${options.longNames ? '（長名稱）' : ''}／${role}`, async () => {
        const { pid, controls } = start({ ...options, role })
        const main = await allSheets(pid, 'ALL')
        const voided = await allSheets(pid, 'VOIDED')
        expect(mainListProblems(main)).toEqual([])
        expect(listOrderProblems(main)).toEqual([])
        expect([...main, ...voided].flatMap(sheetProblems)).toEqual([])
        const detailed = controls
          .world()
          .sheets.filter(
            (sheet) =>
              sheet.status !== 'DRAFT' ||
              role === 'engineer' ||
              role === 'manager',
          )
          .slice(0, 12)
        for (const stored of detailed) {
          const detail = await sheetsApi.get(stored.id)
          expect(sheetProblems(detail)).toEqual([])
        }
        const summary = await summaryApi.get(pid)
        expect(summaryProblems(summary)).toEqual([])
        if (role !== 'viewer') {
          const field = await fieldApi.list({
            assigned_to_me: false,
            limit: 100,
          })
          expect(fieldListProblems(field.items)).toEqual([])
          expect(field.items.flatMap(fieldSheetProblems)).toEqual([])
        }
        const found = collectShapes(main)
        expect(found.sheets.length).toBe(main.length)
      })
    }
  }
})

describe('SHT-R58：看不到的東西不進任何數字', () => {
  it('查閱人員的位置與批次張數不含草稿', async () => {
    const { pid, controls } = start({ role: 'engineer' })
    const engineerZones = await zonesApi.list(pid)
    const engineerBatches = await batchesApi.list(pid)
    controls.setRole('viewer')
    const zones = await zonesApi.list(pid)
    const batches = await batchesApi.list(pid)
    const world = controls.world()
    const sum = (list: Array<{ sheet_count: number }>) =>
      list.reduce((total, item) => total + item.sheet_count, 0)
    // 作廢單看得到，所以計入；只有草稿被隱藏。
    const viewable = world.sheets.filter((sheet) => sheet.status !== 'DRAFT')
    expect(sum(zones.items)).toBe(
      viewable.filter((sheet) => sheet.zone).length,
    )
    expect(sum(batches.items)).toBe(
      viewable.filter((sheet) => sheet.batch).length,
    )
    expect(sum(engineerZones.items)).toBeGreaterThan(sum(zones.items))
    expect(sum(engineerBatches.items)).toBeGreaterThan(sum(batches.items))
  })

  it('查閱人員看不到草稿單，檢查表的使用清單也一樣', async () => {
    const { pid, controls } = start({ role: 'viewer' })
    const world = controls.world()
    const draft = world.sheets.find((sheet) => sheet.status === 'DRAFT')!
    const used = await checklistsApi.sheets(pid, draft.checklist.id)
    expect(used.items.some((item) => item.id === draft.id)).toBe(false)
    controls.setRole('engineer')
    const full = await checklistsApi.sheets(pid, draft.checklist.id)
    expect(full.items.some((item) => item.id === draft.id)).toBe(true)
  })

  it('看不見的暫存不影響查閱人員的「填齊」張數', async () => {
    const { controls } = start({ role: 'engineer' })
    const world = controls.world()
    const target = world.sheets.find(
      (sheet) =>
        sheet.status === 'IN_PROGRESS' &&
        (world.drafts.get(sheet.id)?.length ?? 0) > 0,
    )!
    const asEngineer = (await sheetsApi.get(target.id)).progress.complete_count
    controls.setRole('viewer')
    const asViewer = await sheetsApi.get(target.id)
    expect(asViewer.progress.draft_count).toBeNull()
    expect(asViewer.points.every((point) => point.draft === null)).toBe(true)
    expect(asViewer.progress.complete_count).toBeGreaterThanOrEqual(asEngineer)
  })
})

describe('檢查表改動後的舊結果與重填', () => {
  it('標為歷史的舊結果仍算有紀錄：單不能刪，概況列出待重填', async () => {
    const { pid, controls } = start({ role: 'manager' })
    const world = controls.world()
    const sheet = world.sheets.find(
      (s) =>
        s.status === 'IN_PROGRESS' &&
        (world.results.get(s.id)?.length ?? 0) > 0 &&
        s.checklist.id === world.checklists[0].id,
    )!
    const record = world.checklists.find((c) => c.id === sheet.checklist.id)!
    const contentVersion = (
      await checklistsApi.list(pid, { include: 'points' })
    ).items.find((row) => row.id === record.id)!.content_version
    // 每項照片下限改成 3 張＝結構變動，所有已填的項目都要重新查核。
    const points = record.points.map((point) => ({
      id: point.id,
      sequence: point.sequence,
      title: point.title,
      instruction: point.instruction,
      text_standard: point.text_standard,
      numeric_standard: null,
      measurement_fields: [],
      evidence_requirements: [{ min_count: 3 }],
    }))
    const before = (world.results.get(sheet.id) ?? []).length
    const preview = await checklistsApi.previewChange(pid, record.id, {
      content_version: contentVersion,
      inspection_points: points,
    })
    await checklistsApi.update(pid, record.id, {
      content_version: contentVersion,
      inspection_points: points,
      apply_to_open_sheets: true,
      preview_token: preview.preview_token,
    })
    const detail = await sheetsApi.get(sheet.id)
    expect(detail.has_record).toBe(true)
    expect(detail.allowed_actions).not.toContain('delete')
    expect((world.voided.get(sheet.id) ?? []).length).toBeGreaterThan(0)
    expect(
      (world.voided.get(sheet.id) ?? []).every(
        (item) => item.void_reason === 'STANDARD_CHANGED',
      ),
    ).toBe(true)
    expect(detail.points.some((point) => point.needs_refill)).toBe(true)
    expect(detail.progress.judged_count).toBeLessThan(before)
    const problems = (await resultsApi.completionCheck(sheet.id)).problems
    expect(problems.some((p) => p.kind === 'needs_refill')).toBe(true)
    const blocked = (await sheetsApi
      .complete(sheet.id)
      .catch((e: unknown) => e)) as SheetsApiError
    expect(blocked.code).toBe('inspection_task.items_incomplete')
    const details = blocked.details as { problems: Array<{ kind: string }> }
    expect(details.problems.map((p) => p.kind)).toEqual(
      problems.map((p) => p.kind),
    )
    const summary = await summaryApi.get(pid)
    expect(summary.pending_reinspection_task_count).toBeGreaterThan(0)
    expect(
      summary.next_steps.find((s) => s.code === 'complete_reinspection')
        ?.pending,
    ).toBe(true)
  })

  it('預檢與完成被擋下時列出同一份問題，照片不足帶下限與張數', async () => {
    const { controls } = start({ role: 'inspector' })
    const world = controls.world()
    const sheet = world.sheets.find(
      (s) =>
        s.status === 'PENDING' && s.checklist.id === world.checklists[0].id,
    )!
    await sheetsApi.start(sheet.id)
    const detail = await sheetsApi.get(sheet.id)
    const point = detail.points.find((p) => p.min_photos >= 2)!
    await resultsApi.put(sheet.id, point.point_id, {
      outcome: 'PASS',
      measurements: point.measurement_fields
        .filter((f) => f.required)
        .map((f) => ({ field_id: f.field_id, value: '3' })),
    })
    setPointPhotoCount(world, sheet.id, point.point_id, 1)
    const check = await resultsApi.completionCheck(sheet.id)
    const photo = check.problems.find((p) => p.kind === 'photos_insufficient')!
    expect(photo.required).toBe(point.min_photos)
    expect(photo.covered).toBe(1)
    const blocked = (await sheetsApi
      .complete(sheet.id)
      .catch((e: unknown) => e)) as SheetsApiError
    expect((blocked.details as { problems: unknown[] }).problems).toEqual(
      check.problems,
    )
  })
})

describe('其他行為', () => {
  it('系統選單：範本庫代碼優先，否則取本專案最近一次用的代碼', async () => {
    const { pid, controls } = start({ role: 'engineer' })
    const world = controls.world()
    const plumbing = world.sheets.filter((s) => s.system.name === '給排水系統')
    expect(plumbing.length).toBeGreaterThan(1)
    plumbing.sort((a, b) => a.created_at.localeCompare(b.created_at))
    plumbing[0].system.code = 'OLD'
    plumbing.at(-1)!.system.code = 'NEW'
    const { items } = await systemsApi.list(pid)
    expect(items.find((i) => i.name === '給排水系統')?.code).toBe('NEW')
    expect(items.find((i) => i.name === '空調系統')?.code).toBe('HVAC')
  })

  it('「我派的未完成」卡不是 0，且與清單同一個數字', async () => {
    const { pid } = start({ role: 'engineer' })
    const summary = await summaryApi.get(pid)
    expect(summary.cards.dispatched_by_me_open).toBeGreaterThan(0)
    const listed = await allSheetsWith(pid, { dispatched_by_me: true })
    expect(listed.length).toBe(summary.cards.dispatched_by_me_open)
  })

  it('呼叫中止時丟 AbortError，與真實 fetch 一致', async () => {
    const { pid, controls } = start({ role: 'engineer' })
    controls.setLatency(50)
    const early = new AbortController()
    early.abort()
    const raw = createMockSheets().transport
    await expect(
      raw('zones.list', { path: { pid }, signal: early.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    const later = new AbortController()
    const pending = createMockSheets({ latencyMs: 200 }).transport(
      'zones.list',
      { path: { pid }, signal: later.signal },
    )
    later.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('張數與刪除守門一致，紀錄不會消失', () => {
  it('張數 0 的位置與批次刪得掉，張數大於 0 的刪不掉', async () => {
    const { pid, controls } = start({ role: 'engineer' })
    const zones = await zonesApi.list(pid, { include_inactive: true })
    for (const zone of zones.items.filter((z) => z.kind === 'ZONE')) {
      const result = await zonesApi
        .remove(pid, zone.id)
        .then(() => 'deleted')
        .catch((e: unknown) => (e as SheetsApiError).code)
      expect(result, `${zone.name} 張數 ${zone.sheet_count}`).toBe(
        zone.sheet_count === 0 ? 'deleted' : 'project_zone.in_use',
      )
    }
    for (const batch of (await batchesApi.list(pid)).items) {
      const result = await batchesApi
        .remove(pid, batch.id)
        .then(() => 'deleted')
        .catch((e: unknown) => (e as SheetsApiError).code)
      expect(result, `${batch.name} 張數 ${batch.sheet_count}`).toBe(
        batch.sheet_count === 0 ? 'deleted' : 'inspection_batch.in_use',
      )
    }
    expect(controls.world().zones.length).toBeGreaterThan(0)
  })

  it('作廢單算在張數裡：只被作廢單使用的位置不是 0 張，也刪不掉', async () => {
    const { pid, controls } = start({ role: 'engineer' })
    const world = controls.world()
    const target = world.sheets.find((sheet) => sheet.zone)!.zone!
    for (const sheet of world.sheets) {
      if (sheet.zone?.id === target.id) sheet.status = 'CANCELLED'
    }
    const zone = (await zonesApi.list(pid)).items.find(
      (i) => i.id === target.id,
    )!
    expect(zone.sheet_count).toBeGreaterThan(0)
    const error = (await zonesApi
      .remove(pid, target.id)
      .catch((e: unknown) => e)) as SheetsApiError
    expect(error.code).toBe('project_zone.in_use')
  })

  // 只有一種紀錄的單：每一種都要擋下刪除，details 也要算到。
  const recordKinds: Array<{
    name: string
    key: 'results' | 'drafts' | 'photos'
    setup: (
      world: ReturnType<MockControls['world']>,
      sheet: ReturnType<MockControls['world']>['sheets'][number],
    ) => void
  }> = [
    {
      name: '只有有效的暫存草稿',
      key: 'drafts',
      setup: (world, sheet) => {
        world.drafts.set(sheet.id, [
          {
            point_id: sheet.points[0].point_id,
            version: 1,
            comment: '先記著',
            outcome: null,
            severity: null,
            na_kind: null,
            na_reason: null,
            measurements: [],
            saved_by: sheet.assignee!,
            updated_at: world.clock.now,
          },
        ])
      },
    },
    {
      name: '只有照片',
      key: 'photos',
      setup: (world, sheet) => {
        setPointPhotoCount(world, sheet.id, sheet.points[0].point_id, 2)
      },
    },
    {
      name: '只有被標為歷史的舊結果',
      key: 'results',
      setup: (world, sheet) => {
        world.voided.set(sheet.id, [
          {
            point_id: sheet.points[0].point_id,
            outcome: 'PASS',
            severity: null,
            comment: null,
            na_kind: null,
            na_reason: null,
            recorded_by: { name_zh: '王小明', is_me: true },
            measurements: [],
            revision: 1,
            filled_by: {
              name_zh: '王小明',
              company_name: null,
              department: null,
              is_external_collaborator: false,
            },
            judged_by: {
              name_zh: '王小明',
              company_name: null,
              department: null,
              is_external_collaborator: false,
            },
            filled_by_me: true,
            updated_at: world.clock.now,
            voided_at: world.clock.now,
            void_reason: 'STANDARD_CHANGED',
          },
        ])
      },
    },
    {
      name: '只有被標為歷史的暫存草稿',
      key: 'drafts',
      setup: (world, sheet) => {
        world.voidedDrafts.set(sheet.id, [
          {
            point_id: sheet.points[0].point_id,
            version: 1,
            comment: '舊的暫存',
            outcome: null,
            severity: null,
            na_kind: null,
            na_reason: null,
            measurements: [],
            saved_by: sheet.assignee!,
            updated_at: world.clock.now,
          },
        ])
      },
    },
    {
      name: '只有被標為歷史的照片',
      key: 'photos',
      setup: (world, sheet) => {
        world.voidedPhotos.set(sheet.id, 3)
      },
    },
  ]

  for (const kind of recordKinds) {
    it(`${kind.name}的單不能刪，details 算到那一項`, async () => {
      const { controls } = start({ role: 'manager' })
      const world = controls.world()
      const sheet = world.sheets.find(
        (s) =>
          s.status === 'IN_PROGRESS' &&
          !world.results.get(s.id)?.length &&
          !world.drafts.get(s.id)?.length,
      )!
      // 先確認它原本沒有紀錄、經理刪得掉。
      expect((await sheetsApi.get(sheet.id)).has_record).toBe(false)
      expect((await sheetsApi.get(sheet.id)).allowed_actions).toContain(
        'delete',
      )
      kind.setup(world, sheet)
      const detail = await sheetsApi.get(sheet.id)
      expect(detail.has_record).toBe(true)
      expect(detail.allowed_actions).not.toContain('delete')
      const error = (await sheetsApi
        .remove(sheet.id)
        .catch((e: unknown) => e)) as SheetsApiError
      expect(error.code).toBe('inspection_task.has_record')
      const counts = error.details as Record<string, number>
      expect(counts[kind.key]).toBeGreaterThan(0)
    })
  }

  it('有紀錄的單所屬檢查表，使用中的紀錄數也要算到', async () => {
    const { pid, controls } = start({ role: 'engineer' })
    const world = controls.world()
    const sheet = world.sheets.find(
      (s) =>
        s.status === 'IN_PROGRESS' &&
        !world.results.get(s.id)?.length &&
        !world.drafts.get(s.id)?.length,
    )!
    const checklist = world.checklists.find(
      (c) => c.id === sheet.checklist.id,
    )!
    const before = (await checklistsApi
      .remove(pid, checklist.id)
      .catch((e: unknown) => e)) as SheetsApiError
    setPointPhotoCount(world, sheet.id, sheet.points[0].point_id, 1)
    const after = (await checklistsApi
      .remove(pid, checklist.id)
      .catch((e: unknown) => e)) as SheetsApiError
    const withRecords = (error: SheetsApiError) =>
      (error.details as { with_record_count: number }).with_record_count
    expect(withRecords(after)).toBe(withRecords(before) + 1)
  })
})

describe('四點澄清的行為', () => {
  const completedWithDeficiency = (controls: MockControls) => {
    const world = controls.world()
    return world.sheets.find(
      (sheet) =>
        sheet.status === 'COMPLETED' &&
        (world.deficiencies.get(sheet.id)?.length ?? 0) > 0,
    )!
  }

  it('缺失的動作依角色與專案狀態：結案與封存為空', async () => {
    const { controls } = start({ role: 'viewer' })
    const sheet = completedWithDeficiency(controls)
    const actionsFor = async () =>
      (await deficienciesApi.list(sheet.id)).items.map(
        (item) => item.allowed_actions,
      )
    expect((await actionsFor()).every((list) => list.length === 0)).toBe(true)
    controls.setRole('inspector')
    expect((await actionsFor())[0]).toEqual(['register_improving'])
    controls.setRole('engineer')
    expect((await actionsFor())[0]).toEqual([
      'register_improving',
      'register_improved',
      'add_place',
    ])
    controls.setLifecycle('CLOSED')
    expect((await actionsFor()).every((list) => list.length === 0)).toBe(true)
    controls.setLifecycle('ARCHIVED')
    expect((await actionsFor()).every((list) => list.length === 0)).toBe(true)
  })

  it('結案時單只剩 make_report，封存時什麼都沒有', async () => {
    const { pid, controls } = start({ role: 'manager' })
    controls.setLifecycle('CLOSED')
    const closed = await allSheets(pid, 'ALL')
    expect(sheetsOf(closed).problems).toEqual([])
    const kinds = new Set(closed.flatMap((sheet) => sheet.allowed_actions))
    expect([...kinds]).toEqual(['make_report'])
    expect((await summaryApi.get(pid)).project.lifecycle_state).toBe('CLOSED')
    controls.setLifecycle('ARCHIVED')
    const archived = await allSheets(pid, 'ALL')
    expect(archived.flatMap((sheet) => sheet.allowed_actions)).toEqual([])
    const field = await fieldApi.list({ assigned_to_me: false })
    expect(field.items[0].project_lifecycle_state).toBe('ARCHIVED')
  })

  it('改善紀錄新的在前', async () => {
    const { controls } = start({ role: 'engineer' })
    const sheet = completedWithDeficiency(controls)
    const [deficiency] = (await deficienciesApi.list(sheet.id)).items
    for (const [index, state] of (
      ['IMPROVING', 'IMPROVING'] as const
    ).entries()) {
      await deficienciesApi.registerFollowUp(
        sheet.id,
        deficiency.id,
        { state, note: `第 ${index + 1} 次` },
        crypto.randomUUID(),
      )
    }
    const [after] = (await deficienciesApi.list(sheet.id)).items
    expect(after.follow_ups[0].note).toBe('第 2 次')
    expect(after.follow_ups.at(-1)?.note).not.toBe('第 2 次')
  })

  it('PATCH：省略不動、null 清空；name 與 system 傳 null 回 422', async () => {
    const { controls } = start({ role: 'engineer' })
    const world = controls.world()
    const sheet = world.sheets.find(
      (s) =>
        s.status === 'PENDING' && s.due_date && s.location_text !== undefined,
    )!
    const before = await sheetsApi.get(sheet.id)
    const cleared = await sheetsApi.update(sheet.id, {
      expected_row_version: before.row_version,
      due_date: null,
    })
    expect(cleared.due_date).toBeNull()
    expect(cleared.name).toBe(before.name)
    const bad = (await sheetsApi
      .update(sheet.id, {
        expected_row_version: cleared.row_version,
        name: null as unknown as string,
      })
      .catch((e: unknown) => e)) as SheetsApiError
    expect(bad.status).toBe(422)
    expect(bad.fields).toContainEqual({
      path: '/name',
      code: 'field.required',
    })
  })

  it('needs_after_photos 只受「我的／全部」與搜尋影響，不受晶片與樓層影響', async () => {
    const { controls } = start({ role: 'engineer' })
    const world = controls.world()
    const sheet = completedWithDeficiency(controls)
    const target = world.deficiencies.get(sheet.id)![0]
    target.state = 'IMPROVING'
    target.follow_ups = [
      {
        id: '6c1f0e0a-0000-4000-8000-0000000000f1',
        state: 'IMPROVING',
        method: null,
        note: '待補照片',
        photos: [],
        created_by: sheet.assignee
          ? {
              name_zh: sheet.assignee.name_zh,
              company_name: null,
              department: null,
              is_external_collaborator: false,
            }
          : {
              name_zh: null,
              company_name: null,
              department: null,
              is_external_collaborator: false,
            },
        created_at: world.clock.now,
      },
    ]
    const all = await fieldApi.list({ assigned_to_me: false })
    expect(all.header.needs_after_photos).toBeGreaterThan(0)
    const chip = await fieldApi.list({
      assigned_to_me: false,
      view: 'WAITING',
    })
    const floor = await fieldApi.list({ assigned_to_me: false, floor: 'NONE' })
    expect(chip.header.needs_after_photos).toBe(all.header.needs_after_photos)
    expect(floor.header.needs_after_photos).toBe(all.header.needs_after_photos)
    const searched = await fieldApi.list({
      assigned_to_me: false,
      q: '不存在的名稱',
    })
    expect(searched.header.needs_after_photos).toBe(0)
  })
})

function sheetsOf(items: Sheet[]) {
  return { problems: items.flatMap(sheetProblems) }
}

it('草稿送出或刪除後重建，舊裝置不能覆寫或丟棄新草稿', async () => {
  const { controls } = start({ role: 'inspector' })
  const sheet = controls
    .world()
    .sheets.find((item) => item.status === 'IN_PROGRESS')!
  const id = sheet.id
  const pointId = sheet.points[0].point_id
  const current = (await draftsApi.list(id)).items.find(
    (item) => item.point_id === pointId,
  )
  if (current)
    await draftsApi.remove(id, pointId, { expected_version: current.version })
  const first = await draftsApi.put(id, pointId, {
    expected_version: null,
    comment: 'DEMO A',
  })
  await draftsApi.remove(id, pointId, { expected_version: first.data.version })
  const localInput = {
    expected_version: first.data.version,
    comment: 'DEMO unsent input',
  }
  await expect(draftsApi.put(id, pointId, localInput)).rejects.toMatchObject({
    status: 409,
    current: null,
  })
  await expect(
    draftsApi.remove(id, pointId, { expected_version: first.data.version }),
  ).rejects.toMatchObject({ status: 409, current: null })
  expect(localInput.comment).toBe('DEMO unsent input')
  const newer = await draftsApi.put(id, pointId, {
    expected_version: null,
    comment: 'DEMO B',
  })
  expect(newer.data.version).toBeGreaterThan(first.data.version)
  await expect(
    draftsApi.put(id, pointId, {
      expected_version: first.data.version,
      comment: 'DEMO stale',
    }),
  ).rejects.toMatchObject({ status: 409, current: newer.data })
  await expect(
    draftsApi.remove(id, pointId, { expected_version: first.data.version }),
  ).rejects.toMatchObject({ status: 409, current: newer.data })
  expect(
    (await draftsApi.list(id)).items.find((item) => item.point_id === pointId),
  ).toEqual(newer.data)
})
