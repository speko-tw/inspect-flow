import { expect, it } from 'vitest'

import type { ChecklistPointOut, PointIn } from '../types'
import { createMockSheets } from './engine'
import { checklistContentVersion } from './handlers/checklists'
import {
  fillSheet,
  addVoidedPointPhotoLink,
  replacePointPhotoLinks,
  setPointPhotoCount,
} from './world'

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
  const contentVersion = checklistContentVersion(checklist)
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
    body: { content_version: contentVersion, inspection_points },
  })
  expect(world).toEqual(beforePreview)
  const changes = preview.data.open_sheets.find((s) => s.id === sheet.id)!
  expect(changes.points.every((p) => p.change === 'TEXT_ONLY')).toBe(true)
  await transport('checklists.update', {
    path,
    body: {
      content_version: contentVersion,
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
  let contentVersion = checklistContentVersion(checklist)
  const path = { pid: world.project.id, item_id: checklist.id }
  const changed = checklist.points.map((p) => input(p))
  changed[0].evidence_requirements = [{ min_count: 3 }]
  const firstPreview = await transport('checklists.preview_change', {
    path,
    body: { content_version: contentVersion, inspection_points: changed },
  })
  const firstUpdate = await transport('checklists.update', {
    path,
    body: {
      content_version: contentVersion,
      inspection_points: changed,
      apply_to_open_sheets: false,
      preview_token: firstPreview.data.preview_token,
    },
  })
  contentVersion = firstUpdate.data.content_version
  const preview = await transport('checklists.preview_change', {
    path,
    body: { content_version: contentVersion, inspection_points: changed },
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
    body: { content_version: contentVersion, inspection_points: changed },
  })
  await transport('checklists.update', {
    path,
    body: {
      content_version: contentVersion,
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
  const contentVersion = checklistContentVersion(checklist)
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
      body: { content_version: contentVersion },
    })
    await expect(
      transport('checklists.update', {
        path,
        body: {
          content_version: contentVersion,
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
    body: { content_version: contentVersion, inspection_points: [fresh] },
  })
  await transport('checklists.update', {
    path,
    body: {
      content_version: contentVersion,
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
  const contentVersion = checklistContentVersion(checklist)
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
    body: { content_version: contentVersion, inspection_points },
  })
  expect(world).toEqual(before)
  const changes = preview.data.open_sheets.find((s) => s.id === sheet.id)!
  expect(changes.points.length).toBeGreaterThan(0)
  expect(changes.points.every((p) => p.change === 'TEXT_ONLY')).toBe(true)
  await transport('checklists.update', {
    path,
    body: {
      content_version: contentVersion,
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
  const contentVersion = checklistContentVersion(checklist)
  const path = { pid: world.project.id, item_id: checklist.id }
  const points = checklist.points.map((point) => ({
    ...input(point),
    title: `${point.title} DEMO`,
  }))
  const missingBefore = structuredClone(world)
  await expect(
    transport('checklists.update', {
      path,
      body: {
        content_version: contentVersion,
        inspection_points: points,
        apply_to_open_sheets: true,
      },
    }),
  ).rejects.toMatchObject({
    status: 422,
    fields: [{ path: '/preview_token', code: 'field.required' }],
  })
  expect(world).toEqual(missingBefore)

  const preview = await transport('checklists.preview_change', {
    path,
    body: { content_version: contentVersion, inspection_points: points },
  })
  fillSheet(world, sheet, { judged: 1, drafts: [2] }, world.people[0])
  const staleBefore = structuredClone(world)
  await expect(
    transport('checklists.update', {
      path,
      body: {
        content_version: contentVersion,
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

it('preview 與 PATCH 缺少 content_version 時拒絕且不改 mock world', async () => {
  const { transport, controls } = createMockSheets({ role: 'manager' })
  const world = controls.world()
  const checklist = world.checklists[0]
  const path = { pid: world.project.id, item_id: checklist.id }
  const before = structuredClone(world)

  await expect(
    transport('checklists.preview_change', {
      path,
      body: { title: 'DEMO stale proposal' },
    } as never),
  ).rejects.toMatchObject({
    status: 422,
    fields: [{ path: '/content_version', code: 'field.required' }],
  })
  await expect(
    transport('checklists.update', {
      path,
      body: { title: 'DEMO stale proposal' },
    } as never),
  ).rejects.toMatchObject({
    status: 422,
    fields: [{ path: '/content_version', code: 'field.required' }],
  })
  expect(world).toEqual(before)
})

it('preview token 綁定正規化提案，但不綁確認階段控制欄位', async () => {
  const { transport, controls } = createMockSheets({ role: 'manager' })
  const world = controls.world()
  const checklist = world.checklists[0]
  const contentVersion = checklistContentVersion(checklist)
  const path = { pid: world.project.id, item_id: checklist.id }
  const preview = await transport('checklists.preview_change', {
    path,
    body: { content_version: contentVersion, title: 'DEMO proposal A ' },
  })
  await expect(
    transport('checklists.update', {
      path,
      body: {
        content_version: contentVersion,
        title: 'DEMO proposal B',
        preview_token: preview.data.preview_token,
      },
    }),
  ).rejects.toMatchObject({
    status: 409,
    code: 'project_inspection_item.preview_stale',
  })

  const sameProposal = await transport('checklists.preview_change', {
    path,
    body: { content_version: contentVersion, title: 'DEMO proposal A' },
  })
  await expect(
    transport('checklists.update', {
      path,
      body: {
        content_version: contentVersion,
        title: 'DEMO proposal A ',
        apply_to_open_sheets: false,
        reinspect: false,
        preview_token: sameProposal.data.preview_token,
      },
    }),
  ).resolves.toMatchObject({ status: 200 })
})

it('舊表單內容版本不能覆蓋另一位編輯者的新內容', async () => {
  const { transport, controls } = createMockSheets({ role: 'manager' })
  const world = controls.world()
  const checklist = world.checklists[0]
  const path = { pid: world.project.id, item_id: checklist.id }
  const openedVersion = checklistContentVersion(checklist)
  const winner = await transport('checklists.preview_change', {
    path,
    body: {
      title: 'DEMO winner title',
      content_version: openedVersion,
    },
  })
  await transport('checklists.update', {
    path,
    body: {
      title: 'DEMO winner title',
      content_version: openedVersion,
      preview_token: winner.data.preview_token,
    },
  })
  const latestVersion = checklistContentVersion(checklist)
  expect(latestVersion).not.toBe(openedVersion)
  const before = structuredClone(world)
  await expect(
    transport('checklists.preview_change', {
      path,
      body: {
        title: 'DEMO stale title',
        instruction: 'DEMO stale description',
        content_version: openedVersion,
      },
    }),
  ).rejects.toMatchObject({
    status: 409,
    code: 'project_inspection_item.changed',
    details: {
      content_version: latestVersion,
      updated_by: {
        id: world.people[0].id,
        name_zh: world.people[0].name_zh,
      },
      updated_at: checklist.updated_at,
    },
  })
  expect(world).toEqual(before)
})

it.each(['result', 'draft', 'photo'] as const)(
  '單獨新增 %s 會使相關預覽 token 失效',
  async (recordType) => {
    const { transport, controls } = createMockSheets({ role: 'manager' })
    const world = controls.world()
    const sheet = world.sheets.find((row) => row.status === 'IN_PROGRESS')!
    const checklist = world.checklists.find(
      (row) => row.id === sheet.checklist.id,
    )!
    const contentVersion = checklistContentVersion(checklist)
    const inspection_points = checklist.points.map((point, index) => ({
      ...input(point),
      evidence_requirements:
        index === 0
          ? [{ min_count: point.evidence_requirements[0].min_count + 1 }]
          : input(point).evidence_requirements,
    }))
    const path = { pid: world.project.id, item_id: checklist.id }
    const preview = await transport('checklists.preview_change', {
      path,
      body: { content_version: contentVersion, inspection_points },
    })
    const pointId = sheet.points[0].point_id
    if (recordType === 'result') {
      const existing = [...world.results.values()].flat()[0]!
      world.results.set(sheet.id, [{ ...existing, point_id: pointId }])
    } else if (recordType === 'draft') {
      const existing = [...world.drafts.values()].flat()[0]!
      world.drafts.set(sheet.id, [{ ...existing, point_id: pointId }])
    } else {
      setPointPhotoCount(
        world,
        sheet.id,
        sheet.points[0].point_id,
        sheet.points[0].photo_count + 1,
      )
    }
    expect(checklistContentVersion(checklist)).toBe(contentVersion)
    const staleBefore = structuredClone(world)
    await expect(
      transport('checklists.update', {
        path,
        body: {
          content_version: contentVersion,
          inspection_points,
          apply_to_open_sheets: true,
          preview_token: preview.data.preview_token,
        },
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: 'project_inspection_item.preview_stale',
    })
    expect(world).toEqual(staleBefore)
  },
)

it('有效照片連結同張數換身分會讓預覽 token 過期', async () => {
  const { transport, controls } = createMockSheets({ role: 'manager' })
  const world = controls.world()
  const sheet = world.sheets.find((row) => row.status === 'IN_PROGRESS')!
  const checklist = world.checklists.find(
    (row) => row.id === sheet.checklist.id,
  )!
  const point = sheet.points[0]
  setPointPhotoCount(world, sheet.id, point.point_id, 1)
  const oldLink = world.evidencePointLinks.find(
    (link) => link.sheet_id === sheet.id && link.point_id === point.point_id,
  )!
  const inspection_points = checklist.points.map((item, index) => ({
    ...input(item),
    title: index === 0 ? `${item.title} DEMO changed` : item.title,
  }))
  const contentVersion = checklistContentVersion(checklist)
  const path = { pid: world.project.id, item_id: checklist.id }
  const preview = await transport('checklists.preview_change', {
    path,
    body: { content_version: contentVersion, inspection_points },
  })

  replacePointPhotoLinks(world, sheet.id, point.point_id, [
    'DEMO-photo-rebound',
  ])
  expect(point.photo_count).toBe(1)
  expect(
    world.evidencePointLinks.find(
      (link) =>
        link.sheet_id === sheet.id &&
        link.point_id === point.point_id &&
        link.voided_at === null,
    )?.id,
  ).not.toBe(oldLink.id)
  expect(checklistContentVersion(checklist)).toBe(contentVersion)
  const beforePatch = structuredClone(world)

  await expect(
    transport('checklists.update', {
      path,
      body: {
        content_version: contentVersion,
        inspection_points,
        apply_to_open_sheets: true,
        preview_token: preview.data.preview_token,
      },
    }),
  ).rejects.toMatchObject({
    status: 409,
    code: 'project_inspection_item.preview_stale',
  })
  expect(world).toEqual(beforePatch)
})

it('作廢連結及同單未受影響點位的有效連結不使 token 過期', async () => {
  const { transport, controls } = createMockSheets({ role: 'manager' })
  const world = controls.world()
  const sheet = world.sheets.find((row) => row.status === 'IN_PROGRESS')!
  const checklist = world.checklists.find(
    (row) => row.id === sheet.checklist.id,
  )!
  const affected = sheet.points[0]
  const unaffected = sheet.points[1]
  setPointPhotoCount(world, sheet.id, affected.point_id, 1)
  setPointPhotoCount(world, sheet.id, unaffected.point_id, 1)
  const inspection_points = checklist.points.map((item, index) => ({
    ...input(item),
    title: index === 0 ? `${item.title} DEMO changed` : item.title,
  }))
  const contentVersion = checklistContentVersion(checklist)
  const path = { pid: world.project.id, item_id: checklist.id }
  const preview = await transport('checklists.preview_change', {
    path,
    body: { content_version: contentVersion, inspection_points },
  })

  addVoidedPointPhotoLink(
    world,
    sheet.id,
    affected.point_id,
    'DEMO-photo-voided',
  )
  replacePointPhotoLinks(world, sheet.id, unaffected.point_id, [
    'DEMO-photo-unaffected-rebound',
  ])
  expect(affected.photo_count).toBe(1)
  expect(unaffected.photo_count).toBe(1)
  expect(checklistContentVersion(checklist)).toBe(contentVersion)

  await expect(
    transport('checklists.update', {
      path,
      body: {
        content_version: contentVersion,
        inspection_points,
        apply_to_open_sheets: true,
        preview_token: preview.data.preview_token,
      },
    }),
  ).resolves.toMatchObject({ status: 200 })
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
    const contentVersion = checklistContentVersion(checklist)
    const path = { pid: world.project.id, item_id: checklist.id }
    const preview = await transport('checklists.preview_change', {
      path,
      body: {
        content_version: contentVersion,
        title: `${checklist.title} DEMO`,
      },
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
          content_version: contentVersion,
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
  const contentVersion = checklistContentVersion(checklist)
  const path = { pid: world.project.id, item_id: checklist.id }
  const preview = await transport('checklists.preview_change', {
    path,
    body: {
      content_version: contentVersion,
      title: `${checklist.title} DEMO`,
    },
  })
  world.drafts.get(sheet.id)![0].version += 1
  const staleBefore = structuredClone(world)
  await expect(
    transport('checklists.update', {
      path,
      body: {
        content_version: contentVersion,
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
  const contentVersion = checklistContentVersion(checklist)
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
    body: { content_version: contentVersion, inspection_points },
  })
  expect(affectedCount).toBeGreaterThan(1)
  expect(preview.data.preview_token).toMatch(/^[0-9a-f]{64}$/)

  await expect(
    transport('checklists.update', {
      path,
      body: {
        content_version: contentVersion,
        inspection_points,
        apply_to_open_sheets: true,
        preview_token: preview.data.preview_token,
      },
    }),
  ).resolves.toMatchObject({ status: 200 })
})
