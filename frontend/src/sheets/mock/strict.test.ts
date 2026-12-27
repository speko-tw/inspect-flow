import { describe, expect, it } from 'vitest'

import type { DraftOut, EndpointId } from '../types'
import { createMockSheets } from './engine'

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function setup() {
  const mock = createMockSheets({ role: 'manager' })
  const world = mock.controls.world()
  const call = (id: EndpointId, args: unknown) =>
    mock.transport(id, args as never)
  const sheet = world.sheets.find((s) => s.status === 'PENDING')!
  const path = { id: sheet.id, pid: world.project.id }
  return { ...mock, world, call, sheet, path }
}

describe('A5 mock 嚴格契約回歸', () => {
  it('停用檢查表回 409 inactive，外來識別仍為 422，皆不建單', async () => {
    const { call, world } = setup()
    const inactive = world.checklists.find((c) => !c.is_active)!
    const before = structuredClone(world.sheets)
    const args = {
      path: { pid: world.project.id },
      idempotencyKey: uuid(900),
      body: {
        mode: 'DRAFT',
        rows: [
          {
            name: 'DEMO',
            inspection_type: 'INTAKE',
            system: { name: 'DEMO' },
            checklist_id: inactive.id,
            locations: [{ zone_id: null }],
          },
        ],
      },
    }
    await expect(call('sheets.create_batch', args)).rejects.toMatchObject({
      status: 409,
      code: 'project_inspection_item.inactive',
    })
    expect(world.sheets).toEqual(before)
    args.body.rows[0].checklist_id = uuid(999)
    await expect(call('sheets.create_batch', args)).rejects.toMatchObject({
      status: 422,
    })
    expect(world.sheets).toEqual(before)
  })

  it.each([undefined, 'invalid'])(
    'A5-01 冪等鍵不可缺少或不是 UUID：%s',
    async (key) => {
      const { call, world } = setup()
      const [sheetId, deficiencies] = [...world.deficiencies].find(
        ([, d]) => d.length > 0,
      )!
      await expect(
        call('follow_ups.create', {
          path: {
            id: sheetId,
            deficiency_id: deficiencies[0].id,
          },
          body: { state: 'IMPROVING', note: 'DEMO' },
          idempotencyKey: key,
        }),
      ).rejects.toMatchObject({
        status: 422,
        fields: expect.arrayContaining([
          expect.objectContaining({ path: '/Idempotency-Key' }),
        ]),
      })
    },
  )

  it.each(['0', '-1', '1.0001', 1, '1000000000'])(
    'A5-01 拒絕非法數量 %s，整批不建立',
    async (qty) => {
      const { world, call } = setup()
      const before = world.sheets.length
      await expect(
        call('sheets.create_batch', {
          path: { pid: world.project.id },
          idempotencyKey: uuid(1),
          body: {
            mode: 'DRAFT',
            rows: [
              {
                name: 'DEMO',
                inspection_type: 'INTAKE',
                system: { name: 'DEMO' },
                checklist_id: world.checklists[0].id,
                received_qty_unit: '件',
                locations: [{ zone_id: null, received_qty: qty }],
              },
            ],
          },
        }),
      ).rejects.toMatchObject({
        status: 422,
        fields: expect.arrayContaining([
          expect.objectContaining({
            path: '/rows/0/locations/0/received_qty',
          }),
        ]),
      })
      expect(world.sheets).toHaveLength(before)
    },
  )

  it.each([{ name: ' ' }, { name: 'x'.repeat(129) }, { name: 'x', extra: 1 }])(
    'A5-01 共用驗證拒絕空名稱、超長與額外鍵 %j',
    async (body) => {
      const { world, call } = setup()
      const before = structuredClone(world.zones)
      await expect(
        call('zones.create', {
          path: { pid: world.project.id },
          body,
        }),
      ).rejects.toMatchObject({ status: 422 })
      expect(world.zones).toEqual(before)
    },
  )

  it('A5-01 合法數量正規化，省略維持既有值', async () => {
    const { world, call } = setup()
    const sheet = world.sheets.find(
      (s) => s.inspection_type === 'INTAKE' && s.status === 'PENDING',
    )!
    const path = { id: sheet.id }
    const result = await call('sheets.update', {
      path,
      body: {
        expected_row_version: sheet.row_version,
        received_qty: '12.500',
        received_qty_unit: ' 件 ',
      },
    })
    expect(result.data).toMatchObject({
      intake: {
        received_qty: '12.5',
        received_qty_unit: '件',
      },
    })
    await call('sheets.update', {
      path,
      body: {
        expected_row_version: sheet.row_version,
        name: 'DEMO',
      },
    })
    expect(sheet.intake?.received_qty).toBe('12.5')
  })

  it('A5-02 單邊清空數量或不存在批次皆失敗且不改資料', async () => {
    const { world, call } = setup()
    const sheet = world.sheets.find(
      (s) => s.inspection_type === 'INTAKE' && s.status === 'PENDING',
    )!
    sheet.intake!.received_qty = '12'
    sheet.intake!.received_qty_unit = '件'
    for (const patch of [
      { received_qty: null },
      { received_qty_unit: null },
      { batch_id: uuid(999) },
      { phase: 'BEFORE' },
    ]) {
      const before = structuredClone(sheet)
      await expect(
        call('sheets.update', {
          path: { id: sheet.id },
          body: {
            expected_row_version: sheet.row_version,
            name: '不應寫入',
            ...patch,
          },
        }),
      ).rejects.toMatchObject({ status: 422 })
      expect(sheet).toEqual(before)
    }
    await call('sheets.update', {
      path: { id: sheet.id },
      body: {
        expected_row_version: sheet.row_version,
        received_qty: null,
        received_qty_unit: null,
      },
    })
    expect(sheet.intake).toMatchObject({
      received_qty: null,
      received_qty_unit: null,
    })
  })

  it.each([null, uuid(999)])(
    'A5-02 更正施工單拒絕空或外來位置 %s',
    async (zone_id) => {
      const { world, call } = setup()
      const sheet = world.sheets.find(
        (s) => s.inspection_type === 'BUILD' && s.status === 'COMPLETED',
      )!
      const before = structuredClone(sheet)
      await expect(
        call('sheets.correct_basics', {
          path: { id: sheet.id },
          body: {
            expected_row_version: sheet.row_version,
            reason: 'DEMO',
            changes: { zone_id, name: '不應寫入' },
          },
        }),
      ).rejects.toMatchObject({ status: 422 })
      expect(sheet).toEqual(before)
    },
  )

  it('A5-02 更正拒絕停用位置，數量與單位以合併後的值驗證', async () => {
    const { world, call } = setup()
    const sheet = world.sheets.find(
      (s) => s.inspection_type === 'INTAKE' && s.status === 'COMPLETED',
    )!
    sheet.intake!.received_qty = '2'
    sheet.intake!.received_qty_unit = '件'
    const inactive = world.zones.find((z) => !z.is_active)!
    for (const changes of [
      { zone_id: inactive.id },
      { received_qty: null },
      { received_qty_unit: null },
    ]) {
      const before = structuredClone(sheet)
      await expect(
        call('sheets.correct_basics', {
          path: { id: sheet.id },
          body: {
            expected_row_version: sheet.row_version,
            reason: 'DEMO',
            changes,
          },
        }),
      ).rejects.toMatchObject({ status: 422 })
      expect(sheet).toEqual(before)
    }
    await call('sheets.correct_basics', {
      path: { id: sheet.id },
      body: {
        expected_row_version: sheet.row_version,
        reason: 'DEMO',
        changes: { received_qty: '12.500', received_qty_unit: '件' },
      },
    })
    expect(sheet.intake?.received_qty).toBe('12.5')
  })

  it('A5-02 更正拒絕其他類型專用欄位，合法位置可更正', async () => {
    const { world, call } = setup()
    const sheet = world.sheets.find(
      (s) => s.inspection_type === 'BUILD' && s.status === 'COMPLETED',
    )!
    await expect(
      call('sheets.correct_basics', {
        path: { id: sheet.id },
        body: {
          expected_row_version: sheet.row_version,
          reason: 'DEMO',
          changes: { arrival_date: '2026-12-24' },
        },
      }),
    ).rejects.toMatchObject({ status: 422 })
    const zone = world.zones.find(
      (z) => z.is_active && z.id !== sheet.zone?.id,
    )!
    await call('sheets.correct_basics', {
      path: { id: sheet.id },
      body: {
        expected_row_version: sheet.row_version,
        reason: 'DEMO',
        changes: { zone_id: zone.id },
      },
    })
    expect(sheet.zone?.id).toBe(zone.id)
  })

  it('A5-03 暫存拒絕外來、重複欄位與非法格式，仍允許不完整內容', async () => {
    const { call, sheet, path, world } = setup()
    await call('sheets.start', { path })
    const point = sheet.points.find((p) => p.measurement_fields.length)!
    const field = point.measurement_fields[0]
    const draftPath = { id: sheet.id, point_id: point.point_id }
    field.field_type = 'number'
    const bad = [
      [{ field_id: uuid(999), value: 'bad' }],
      [{ field_id: field.field_id, value: 'Infinity' }],
      [{ field_id: field.field_id, value: '0x10' }],
      [{ field_id: field.field_id, value: 'x'.repeat(501) }],
      [1, 2].map(() => ({ field_id: field.field_id, value: '1' })),
    ]
    for (const measurements of bad) {
      const before = structuredClone(world.drafts)
      await expect(
        call('drafts.put', {
          path: draftPath,
          body: { expected_version: null, measurements },
        }),
      ).rejects.toMatchObject({ status: 422 })
      expect(world.drafts).toEqual(before)
    }
    field.field_type = 'datetime'
    for (const value of [
      '2026-02-30T10:00',
      '2026-12-24T25:00',
      '2026-12-24T10:00Z',
    ]) {
      await expect(
        call('drafts.put', {
          path: draftPath,
          body: {
            expected_version: null,
            measurements: [{ field_id: field.field_id, value }],
          },
        }),
      ).rejects.toMatchObject({ status: 422 })
    }
    const saved = await call('drafts.put', {
      path: draftPath,
      body: {
        expected_version: null,
        outcome: 'FAIL',
        measurements: [],
      },
    })
    expect(saved.status).toBe(201)
    await call('drafts.put', {
      path: draftPath,
      body: {
        expected_version: (saved.data as DraftOut).version,
        measurements: [
          { field_id: field.field_id, value: '2026-12-24T10:00' },
        ],
      },
    })
  })

  it('A5-04 已綁定照片同鍵可回放，新鍵不得重綁', async () => {
    const { world, call } = setup()
    const [sheetId, deficiencies] = [...world.deficiencies].find(
      ([, d]) => d.length > 0,
    )!
    const path = { id: sheetId, deficiency_id: deficiencies[0].id }
    const photo = await call('follow_ups.upload_photo', {
      path,
      idempotencyKey: uuid(1),
      body: { sha256: 'a'.repeat(64), capture_source: 'camera' },
      file: new Blob(['DEMO']),
    })
    const photoId = (photo.data as { id: string }).id
    const args = {
      path,
      idempotencyKey: uuid(2),
      body: {
        state: 'IMPROVING',
        note: 'DEMO',
        photo_ids: [photoId],
      },
    }
    const previousCount = deficiencies[0].follow_ups.length
    await call('follow_ups.create', args)
    const replay = await call('follow_ups.create', args)
    expect(replay.replayed).toBe(true)
    expect(deficiencies[0].follow_ups).toHaveLength(previousCount + 1)
    await expect(
      call('follow_ups.create', { ...args, idempotencyKey: uuid(3) }),
    ).rejects.toMatchObject({ status: 422 })
    expect(deficiencies[0].follow_ups).toHaveLength(previousCount + 1)
  })

  it('A5-05 存 PASS 不補照片，預檢及完成皆拒絕；NA 免照片', async () => {
    const { call, sheet, path } = setup()
    await call('sheets.start', { path })
    for (const point of sheet.points) {
      expect(point.photo_count).toBe(0)
      await call('results.put', {
        path: { ...path, point_id: point.point_id },
        body: {
          outcome: 'PASS',
          measurements: point.measurement_fields
            .filter((f) => f.required)
            .map((f) => ({
              field_id: f.field_id,
              value:
                f.field_type === 'number'
                  ? '1'
                  : f.field_type === 'datetime'
                    ? '2026-12-24T10:00'
                    : 'DEMO',
            })),
        },
      })
      expect(point.photo_count).toBe(0)
    }
    const check = await call('completion_check.get', { path })
    expect(check.data).toMatchObject({
      ready: false,
      problems: expect.arrayContaining([
        expect.objectContaining({ kind: 'photos_insufficient' }),
      ]),
    })
    await expect(
      call('sheets.complete', { path, body: {} }),
    ).rejects.toMatchObject({ code: 'inspection_task.items_incomplete' })
    for (const point of sheet.points) {
      await call('results.put', {
        path: { ...path, point_id: point.point_id },
        body: { outcome: 'NA', na_kind: 'NONE' },
      })
    }
    expect((await call('completion_check.get', { path })).data).toMatchObject({
      ready: true,
    })
  })

  it.each(['CLOSED', 'ARCHIVED'] as const)(
    'A5-06 %s 所有非 GET 入口守門，讀取仍可用',
    async (state) => {
      const { controls, world, call } = setup()
      controls.setLifecycle(state)
      const { endpoints } = await import('../contract.generated')
      for (const [id, endpoint] of Object.entries(endpoints)) {
        if (endpoint.method === 'GET') continue
        const before = structuredClone(world)
        await expect(call(id as EndpointId, {})).rejects.toMatchObject({
          status: 409,
          code: `project.${state.toLowerCase()}`,
        })
        expect(world).toEqual(before)
      }
      expect(
        (
          await call('zones.list', {
            path: { pid: world.project.id },
          })
        ).status,
      ).toBe(200)
    },
  )
})
