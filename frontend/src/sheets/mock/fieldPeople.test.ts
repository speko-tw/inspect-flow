import { expect, it } from 'vitest'

import { createMockSheets } from './engine'

it('現場清單與詳情可辨認建議人已停用，不能再改派給停用人員', async () => {
  const { transport, controls } = createMockSheets({ role: 'manager' })
  const world = controls.world()
  const sheet = world.sheets.find((s) => s.status === 'PENDING')!
  const membersBefore = (
    await transport('summary.get', {
      path: { pid: world.project.id },
    })
  ).data.member_count
  const person = world.people[3]
  person.is_active = false
  expect(
    (
      await transport('summary.get', {
        path: { pid: world.project.id },
      })
    ).data.member_count,
  ).toBe(membersBefore - 1)
  sheet.assignee = { id: person.id, name_zh: person.name_zh }
  const page = await transport('field.sheets.list', {
    query: { assigned_to_me: false, limit: 100 },
  })
  expect(
    page.data.items.find((s) => s.id === sheet.id)?.suggested_assignee,
  ).toEqual({ name_zh: person.name_zh, is_active: false, is_me: false })
  const detail = await transport('field.sheets.get', {
    path: { id: sheet.id },
  })
  expect(detail.data.suggested_assignee).toEqual({
    name_zh: person.name_zh,
    is_active: false,
    is_me: false,
  })
  await expect(
    transport('sheets.assign', {
      path: { id: sheet.id },
      body: { assignee_id: person.id },
    }),
  ).rejects.toMatchObject({ status: 422 })
})

it('別人建議的單由本人開始，開始回應及現場資料保留真正開始者快照', async () => {
  const { transport, controls } = createMockSheets({ role: 'inspector' })
  const world = controls.world()
  const actor = { ...world.people[0] }
  const advised = world.people[3]
  const sheet = world.sheets.find((s) => s.status === 'PENDING')!
  sheet.assignee = { id: advised.id, name_zh: advised.name_zh }
  const path = { id: sheet.id }
  expect(
    (await transport('field.sheets.get', { path })).data.started_by,
  ).toBeNull()
  const started = await transport('sheets.start', { path })
  expect(started.data.started_by_user).toEqual({
    id: actor.id,
    name_zh: actor.name_zh,
  })
  const page = await transport('field.sheets.list', {
    query: { assigned_to_me: false, limit: 100 },
  })
  expect(page.data.items.find((s) => s.id === sheet.id)?.started_by).toEqual({
    name_zh: actor.name_zh,
    is_me: true,
  })
  const timestamp = sheet.started_at
  const revision = sheet.row_version
  world.people[0].name_zh = 'DEMO 新姓名'
  ;[world.people[0], world.people[1]] = [world.people[1], world.people[0]]
  const replay = await transport('sheets.start', { path })
  expect(replay.data.started_by_user).toEqual({
    id: actor.id,
    name_zh: actor.name_zh,
  })
  expect(sheet.started_at).toBe(timestamp)
  expect(sheet.row_version).toBe(revision)
  const detail = await transport('field.sheets.get', { path })
  expect(detail.data.started_by).toEqual({
    name_zh: actor.name_zh,
    is_me: false,
  })
  expect(detail.data.started_by).not.toHaveProperty('id')
  expect(detail.data.suggested_assignee).not.toHaveProperty('id')
})
