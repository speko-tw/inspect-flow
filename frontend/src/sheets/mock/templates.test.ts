import { expect, it } from 'vitest'

import { assertContract } from '../contract'
import { createMockSheets } from './engine'

it('範本清單可帶完整內容，套用後與預覽相同且獨立複製', async () => {
  const { transport, controls } = createMockSheets()
  const world = controls.world()
  const path = { pid: world.project.id }
  const summary = await transport('templates.list', { path })
  expect(summary.data.items[0]).toMatchObject({ inspection_points: null })
  const preview = await transport('templates.list', {
    path,
    query: { include: 'points', limit: 1 },
  })
  assertContract('TemplateOptionPage', preview.data)
  const template = preview.data.items[0]
  const points = template.inspection_points!
  expect(points).toHaveLength(template.point_count)
  expect(template.instruction!.length).toBeGreaterThan(0)
  expect(points.some((p) => p.text_standard)).toBe(true)
  expect(points.some((p) => p.measurement_fields.length)).toBe(true)
  expect(points.every((p) => p.evidence_requirements.length > 0)).toBe(true)
  expect(preview.data.next_cursor).not.toBeNull()
  const second = await transport('templates.list', {
    path,
    query: {
      include: 'points',
      limit: 1,
      cursor: preview.data.next_cursor,
    },
  })
  expect(second.data.items[0].id).not.toBe(template.id)
  const applied = await transport('checklists.apply_template', {
    path,
    body: { template_id: template.id },
  })
  const checklist = world.checklists.find((c) => c.id === applied.data[0].id)!
  expect(checklist.instruction).toBe(template.instruction)
  expect(checklist.points.map((p) => p.title)).toEqual(
    points.map((p) => p.title),
  )
  expect(checklist.points[0].id).not.toBe(points[0].id)
  for (const [index, copied] of checklist.points.entries()) {
    const source = points[index]
    expect(copied.instruction).toBe(source.instruction)
    expect(copied.text_standard).toEqual(source.text_standard)
    expect(copied.measurement_fields.map((f) => ({ ...f, id: null }))).toEqual(
      source.measurement_fields.map((f) => ({ ...f, id: null })),
    )
    expect(
      copied.evidence_requirements.map((e) => ({ ...e, id: null })),
    ).toEqual(source.evidence_requirements.map((e) => ({ ...e, id: null })))
    if (source.numeric_standard) {
      expect({
        ...copied.numeric_standard,
        measurement_field_id: null,
      }).toEqual({ ...source.numeric_standard, measurement_field_id: null })
      const linked = source.measurement_fields.findIndex(
        (f) => f.id === source.numeric_standard?.measurement_field_id,
      )
      expect(copied.numeric_standard?.measurement_field_id).toBe(
        linked < 0 ? null : copied.measurement_fields[linked].id,
      )
    }
  }
  const title = checklist.points[0].title
  points[0].title = 'DEMO changed'
  expect(checklist.points[0].title).toBe(title)
})
