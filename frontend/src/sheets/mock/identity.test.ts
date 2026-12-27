import { expect, it } from 'vitest'

import type { ChecklistPointOut, PointIn } from '../types'
import { createMockSheets } from './engine'
import { fillSheet } from './world'

function input(point: ChecklistPointOut): PointIn {
  const field = point.numeric_standard?.measurement_field_id
  const standard = point.numeric_standard
    ? Object.fromEntries(
        Object.entries(point.numeric_standard).filter(
          ([key]) => key !== 'measurement_field_id',
        ),
      )
    : null
  return {
    id: point.id,
    sequence: point.sequence,
    title: point.title,
    instruction: point.instruction,
    text_standard: point.text_standard,
    numeric_standard: point.numeric_standard
      ? ({
          ...standard,
          measurement_field_client_id: field!,
        } as never)
      : null,
    measurement_fields: point.measurement_fields.map((f) => ({
      ...f,
      client_id: f.id,
    })),
    evidence_requirements: point.evidence_requirements.map((e) => ({
      min_count: e.min_count,
    })),
  }
}

it('以 id 重排保留項目、實測欄、結果、草稿與照片，完成單不動', async () => {
  const { transport, controls } = createMockSheets({ role: 'manager' })
  const world = controls.world()
  const sheet = world.sheets.find((s) => s.status === 'IN_PROGRESS')!
  const checklist = world.checklists.find((c) => c.id === sheet.checklist.id)!
  const old = structuredClone(sheet)
  const results = structuredClone(world.results)
  const drafts = structuredClone(world.drafts)
  const done = structuredClone(
    world.sheets.filter((s) => s.status === 'COMPLETED'),
  )
  const inspection_points = checklist.points.toReversed().map((p, i) => ({
    ...input(p),
    sequence: i + 1,
    title: `${p.title} DEMO`,
  }))
  const path = { pid: world.project.id, item_id: checklist.id }
  const beforePreview = structuredClone(world)
  const preview = await transport('checklists.preview_change', {
    path,
    body: { inspection_points },
  })
  expect(world).toEqual(beforePreview)
  const changes = preview.data.open_sheets.find((s) => s.id === sheet.id)!
  expect(changes.points.every((p) => p.change === 'TEXT_ONLY')).toBe(true)
  await transport('checklists.update', {
    path,
    body: {
      inspection_points,
      apply_to_open_sheets: true,
      preview_token: preview.data.preview_token,
    },
  })
  expect(sheet.points.map((p) => p.point_id)).toEqual(
    old.points.map((p) => p.point_id).toReversed(),
  )
  for (const point of sheet.points) {
    const previous = old.points.find((p) => p.point_id === point.point_id)!
    expect(point.measurement_fields).toEqual(previous.measurement_fields)
    expect(point.photo_count).toBe(previous.photo_count)
  }
  expect(world.results).toEqual(results)
  expect(world.drafts).toEqual(drafts)
  expect(world.sheets.filter((s) => s.status === 'COMPLETED')).toEqual(done)
})

it('預覽及套用依每單快照分類，未套用的舊單仍為結構變動', async () => {
  const { transport, controls } = createMockSheets({ role: 'manager' })
  const world = controls.world()
  const sheet = world.sheets.find((s) => s.status === 'IN_PROGRESS')!
  const checklist = world.checklists.find((c) => c.id === sheet.checklist.id)!
  const path = { pid: world.project.id, item_id: checklist.id }
  const changed = checklist.points.map((p) => input(p))
  changed[0].evidence_requirements = [{ min_count: 3 }]
  const firstPreview = await transport('checklists.preview_change', {
    path,
    body: { inspection_points: changed },
  })
  await transport('checklists.update', {
    path,
    body: {
      inspection_points: changed,
      apply_to_open_sheets: false,
      preview_token: firstPreview.data.preview_token,
    },
  })
  const preview = await transport('checklists.preview_change', {
    path,
    body: { inspection_points: changed },
  })
  expect(
    preview.data.open_sheets.find((s) => s.id === sheet.id)?.points,
  ).toContainEqual(
    expect.objectContaining({
      point_id: sheet.points[0].point_id,
      change: 'STRUCTURAL',
    }),
  )
  const secondPreview = await transport('checklists.preview_change', {
    path,
    body: { inspection_points: changed },
  })
  await transport('checklists.update', {
    path,
    body: {
      inspection_points: changed,
      apply_to_open_sheets: true,
      preview_token: secondPreview.data.preview_token,
    },
  })
  expect(sheet.points[0].min_photos).toBe(3)
  expect(sheet.points[0].photo_count).toBe(0)
})

it('未知／重複項目與欄位 id 拒絕，省略 id 的新項不得冒用同序舊身分', async () => {
  const { transport, controls } = createMockSheets({ role: 'manager' })
  const world = controls.world()
  const checklist = world.checklists[0]
  const path = { pid: world.project.id, item_id: checklist.id }
  for (const points of [
    [{ ...input(checklist.points[0]), id: world.checklists[1].points[0].id }],
    [input(checklist.points[0]), input(checklist.points[0])],
    [
      {
        ...input(checklist.points[0]),
        measurement_fields: [
          {
            client_id: checklist.points[0].id,
            id: checklist.points[0].id,
            name: 'DEMO',
            field_type: 'text' as const,
          },
        ],
      },
    ],
  ]) {
    const before = structuredClone(world)
    const preview = await transport('checklists.preview_change', {
      path,
      body: {},
    })
    await expect(
      transport('checklists.update', {
        path,
        body: {
          inspection_points: points,
          apply_to_open_sheets: false,
          preview_token: preview.data.preview_token,
        },
      }),
    ).rejects.toMatchObject({ status: 422 })
    expect(world).toEqual(before)
  }
  const original = checklist.points[0].id
  const fresh = input(checklist.points[0])
  delete fresh.id
  fresh.measurement_fields = []
  fresh.numeric_standard = null
  const preview = await transport('checklists.preview_change', {
    path,
    body: { inspection_points: [fresh] },
  })
  await transport('checklists.update', {
    path,
    body: {
      inspection_points: [fresh],
      apply_to_open_sheets: false,
      preview_token: preview.data.preview_token,
    },
  })
  expect(checklist.points[0].id).not.toBe(original)
})

it('只重排同 id 實測欄為文字變動，套用保留結果、草稿與照片', async () => {
  const { transport, controls } = createMockSheets({ role: 'manager' })
  const world = controls.world()
  const sheet = world.sheets.find(
    (s) =>
      s.status === 'IN_PROGRESS' &&
      s.points.some((p) => p.measurement_fields.length > 1),
  )!
  expect(sheet).toBeDefined()
  fillSheet(world, sheet, { judged: 1, drafts: [2] }, world.people[0])
  expect(world.results.get(sheet.id)).toHaveLength(1)
  expect(world.drafts.get(sheet.id)).toHaveLength(1)
  expect(sheet.points[0].photo_count).toBeGreaterThan(0)
  const checklist = world.checklists.find((c) => c.id === sheet.checklist.id)!
  const old = structuredClone(sheet)
  const results = structuredClone(world.results)
  const drafts = structuredClone(world.drafts)
  const voided = structuredClone(world.voided)
  const voidedDrafts = structuredClone(world.voidedDrafts)
  const voidedPhotos = structuredClone(world.voidedPhotos)
  const inspection_points = checklist.points.map((p) => ({
    ...input(p),
    measurement_fields: input(p).measurement_fields!.toReversed(),
  }))
  const path = { pid: world.project.id, item_id: checklist.id }
  const before = structuredClone(world)
  const preview = await transport('checklists.preview_change', {
    path,
    body: { inspection_points },
  })
  expect(world).toEqual(before)
  const changes = preview.data.open_sheets.find((s) => s.id === sheet.id)!
  expect(changes.points.length).toBeGreaterThan(0)
  expect(changes.points.every((p) => p.change === 'TEXT_ONLY')).toBe(true)
  await transport('checklists.update', {
    path,
    body: {
      inspection_points,
      apply_to_open_sheets: true,
      preview_token: preview.data.preview_token,
    },
  })
  for (const point of sheet.points) {
    const previous = old.points.find((p) => p.point_id === point.point_id)!
    expect(point.measurement_fields).toEqual(
      previous.measurement_fields.toReversed(),
    )
    expect(point.numeric_standard).toEqual(previous.numeric_standard)
    expect(point.photo_count).toBe(previous.photo_count)
    expect(point.needs_refill).toBe(previous.needs_refill)
  }
  expect(world.results).toEqual(results)
  expect(world.drafts).toEqual(drafts)
  expect(world.voided).toEqual(voided)
  expect(world.voidedDrafts).toEqual(voidedDrafts)
  expect(world.voidedPhotos).toEqual(voidedPhotos)
})

it('缺少或過期 token 回錯誤且不改 mock world', async () => {
  const { transport, controls } = createMockSheets({ role: 'manager' })
  const world = controls.world()
  const sheet = world.sheets.find((row) => row.status === 'IN_PROGRESS')!
  const checklist = world.checklists.find(
    (row) => row.id === sheet.checklist.id,
  )!
  const path = { pid: world.project.id, item_id: checklist.id }
  const points = checklist.points.map((point) => ({
    ...input(point),
    title: `${point.title} DEMO`,
  }))
  const missingBefore = structuredClone(world)
  await expect(
    transport('checklists.update', {
      path,
      body: { inspection_points: points, apply_to_open_sheets: true },
    }),
  ).rejects.toMatchObject({
    status: 422,
    fields: [{ path: '/preview_token', code: 'field.required' }],
  })
  expect(world).toEqual(missingBefore)

  const preview = await transport('checklists.preview_change', {
    path,
    body: { inspection_points: points },
  })
  fillSheet(world, sheet, { judged: 1, drafts: [2] }, world.people[0])
  const staleBefore = structuredClone(world)
  await expect(
    transport('checklists.update', {
      path,
      body: {
        inspection_points: points,
        apply_to_open_sheets: true,
        preview_token: preview.data.preview_token,
      },
    }),
  ).rejects.toMatchObject({
    status: 409,
    code: 'project_inspection_item.preview_stale',
  })
  expect(world).toEqual(staleBefore)
})

it('來源與查驗單版本、結果刪除及作廢狀態變動都使 token 過期', async () => {
  const mutations = [
    'delete',
    'revision',
    'void',
    'updated_at',
    'row_version',
  ] as const
  for (const mutation of mutations) {
    const { transport, controls } = createMockSheets({ role: 'manager' })
    const world = controls.world()
    const sheet = world.sheets.find((row) => row.status === 'IN_PROGRESS')!
    fillSheet(world, sheet, { judged: 1, drafts: [2] }, world.people[0])
    const checklist = world.checklists.find(
      (row) => row.id === sheet.checklist.id,
    )!
    const path = { pid: world.project.id, item_id: checklist.id }
    const preview = await transport('checklists.preview_change', {
      path,
      body: { title: `${checklist.title} DEMO` },
    })
    const result = world.results.get(sheet.id)![0]
    if (mutation === 'delete') {
      world.results.set(sheet.id, world.results.get(sheet.id)!.slice(1))
    } else if (mutation === 'revision') {
      result.revision += 1
    } else if (mutation === 'updated_at') {
      checklist.updated_at = '2026-12-26T00:00:00Z'
    } else if (mutation === 'row_version') {
      sheet.row_version += 1
    } else {
      world.results.set(sheet.id, world.results.get(sheet.id)!.slice(1))
      world.voided.set(sheet.id, [
        ...(world.voided.get(sheet.id) ?? []),
        { ...result, voided_at: world.clock.now, void_reason: 'DEMO' },
      ])
    }
    const staleBefore = structuredClone(world)
    await expect(
      transport('checklists.update', {
        path,
        body: {
          title: `${checklist.title} DEMO`,
          preview_token: preview.data.preview_token,
        },
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: 'project_inspection_item.preview_stale',
    })
    expect(world).toEqual(staleBefore)
  }
})

it('草稿版本變動使預覽 token 過期', async () => {
  const { transport, controls } = createMockSheets({ role: 'manager' })
  const world = controls.world()
  const sheet = world.sheets.find((row) => row.status === 'IN_PROGRESS')!
  fillSheet(world, sheet, { judged: 1, drafts: [2] }, world.people[0])
  const checklist = world.checklists.find(
    (row) => row.id === sheet.checklist.id,
  )!
  const path = { pid: world.project.id, item_id: checklist.id }
  const preview = await transport('checklists.preview_change', {
    path,
    body: { title: `${checklist.title} DEMO` },
  })
  world.drafts.get(sheet.id)![0].version += 1
  const staleBefore = structuredClone(world)
  await expect(
    transport('checklists.update', {
      path,
      body: {
        title: `${checklist.title} DEMO`,
        preview_token: preview.data.preview_token,
      },
    }),
  ).rejects.toMatchObject({
    status: 409,
    code: 'project_inspection_item.preview_stale',
  })
  expect(world).toEqual(staleBefore)
})

it('多張查驗單搭配長內容仍可預覽並套用 token', async () => {
  const { transport, controls } = createMockSheets({
    role: 'manager',
    scenario: 'large',
  })
  const world = controls.world()
  const sheet = world.sheets.find((row) => row.status === 'IN_PROGRESS')!
  const checklist = world.checklists.find(
    (row) => row.id === sheet.checklist.id,
  )!
  const affectedCount = world.sheets.filter(
    (row) => row.checklist.id === checklist.id && row.status !== 'COMPLETED',
  ).length
  const inspection_points = checklist.points.map((point) => ({
    ...input(point),
    instruction: `${point.instruction}${' DEMO'.repeat(250)}`,
  }))
  const path = { pid: world.project.id, item_id: checklist.id }
  const preview = await transport('checklists.preview_change', {
    path,
    body: { inspection_points },
  })
  expect(affectedCount).toBeGreaterThan(1)
  expect(preview.data.preview_token).toMatch(/^[0-9a-f]{64}$/)

  await expect(
    transport('checklists.update', {
      path,
      body: {
        inspection_points,
        apply_to_open_sheets: true,
        preview_token: preview.data.preview_token,
      },
    }),
  ).resolves.toMatchObject({ status: 200 })
})
