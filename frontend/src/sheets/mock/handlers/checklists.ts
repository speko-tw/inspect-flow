// 檢查表與檢查表範本的假資料處理器（端點 38、39、46～52）。

import type {
  ApplyTemplateBody,
  ChangeKind,
  ChecklistCreate,
  ChecklistOut,
  ChecklistPatch,
  ChecklistPointOut,
  ChecklistPreviewBody,
  PointIn,
  PersonRef,
  SheetDetail,
} from '../../types'
import type { HttpFieldError } from '../../../http'
import { atLeast, recordCounts, visibleTo } from '../rules'
import {
  fail,
  emit,
  invalid,
  notFound,
  paginate,
  pathParam,
  requireRole,
  view,
  type Ctx,
  type Handler,
} from '../support'
import { copyChecklistPoints, nextId, snapshotPoint } from '../world'
import type { ChecklistRecord } from '../world'

const OPEN = ['DRAFT', 'PENDING', 'IN_PROGRESS']
const fold = (text: string) => text.trim().toLowerCase()

/** 產生 mock 比對開啟時檢查表內容的版本識別（SHT-R48）。 */
export function checklistContentVersion(record: ChecklistRecord): string {
  const content = JSON.stringify({
    title: record.title,
    instruction: record.instruction,
    inspection_type: record.inspection_type,
    default_system: record.default_system,
    inspection_points: record.points,
    is_active: record.is_active,
  })
  let hash = 2166136261
  for (let index = 0; index < content.length; index += 1) {
    hash = Math.imul(hash ^ content.charCodeAt(index), 16777619)
  }
  return Array.from({ length: 8 }, (_, index) =>
    ((hash ^ Math.imul(index + 1, 0x9e3779b1)) >>> 0)
      .toString(16)
      .padStart(8, '0'),
  ).join('')
}

function checkContentVersion(
  record: ChecklistRecord,
  submitted: string,
): void {
  const current = checklistContentVersion(record)
  if (submitted === current) return
  fail(409, 'project_inspection_item.changed', {
    details: {
      content_version: current,
      updated_by: record.last_updated_by ?? null,
      updated_at: record.updated_at,
    },
  })
}

function lastEditor(ctx: Ctx): PersonRef {
  const { id, name_zh } = ctx.me()
  return { id, name_zh }
}

function usedBy(ctx: Ctx, checklistId: string): SheetDetail[] {
  return ctx.world.sheets.filter((sheet) => sheet.checklist.id === checklistId)
}

function toOut(
  ctx: Ctx,
  record: ChecklistRecord,
  withPoints: boolean,
): ChecklistOut {
  const engineer = atLeast(ctx.role(), 'engineer')
  const used = usedBy(ctx, record.id)
  const latest = [...used].sort((a, b) =>
    b.created_at.localeCompare(a.created_at),
  )[0]
  const {
    points,
    updated_at: _updatedAt,
    last_updated_by: _lastUpdatedBy,
    ...rest
  } = record
  void _updatedAt
  void _lastUpdatedBy
  return {
    ...rest,
    content_version: checklistContentVersion(record),
    point_count: points.length,
    last_used_at: engineer ? (latest?.created_at ?? null) : null,
    last_system: engineer && latest ? { ...latest.system } : null,
    used_sheet_count: engineer ? used.length : null,
    open_sheet_count: engineer
      ? used.filter((sheet) => OPEN.includes(sheet.status)).length
      : null,
    inspection_points: withPoints ? points : null,
  }
}

function findChecklist(ctx: Ctx, id: string): ChecklistRecord {
  return ctx.world.checklists.find((item) => item.id === id) ?? notFound()
}

function validateIdentities(
  inputs: PointIn[],
  previous: ChecklistPointOut[],
): void {
  const seen = new Set<string>()
  inputs.forEach((point, index) => {
    const base = `/inspection_points/${index}`
    const old = previous.find((p) => p.id === point.id)
    if (point.id && (!old || seen.has(point.id))) invalid(`${base}/id`)
    if (point.id) seen.add(point.id)
    const fieldIds = new Set<string>()
    point.measurement_fields?.forEach((field, f) => {
      if (
        field.id &&
        (!old?.measurement_fields.some((m) => m.id === field.id) ||
          fieldIds.has(field.id))
      )
        invalid(`${base}/measurement_fields/${f}/id`)
      if (field.id) fieldIds.add(field.id)
    })
  })
}

function snapshotContent(sheet: SheetDetail): ChecklistPointOut[] {
  return sheet.points.map((point) => ({
    id: point.point_id,
    sequence: point.sequence,
    title: point.title,
    instruction: point.instruction ?? '',
    text_standard: point.text_standard,
    numeric_standard: point.numeric_standard,
    measurement_fields: point.measurement_fields.map((field) => ({
      id: field.field_id,
      name: field.name,
      field_type: field.field_type,
      unit: field.unit,
      required: field.required,
      time_role: field.time_role,
    })),
    evidence_requirements: [
      {
        id: point.point_id,
        evidence_type: 'PHOTO',
        required: true,
        min_count: point.min_photos,
        max_count: null,
      },
    ],
  }))
}

function pointsFromInput(
  ctx: Ctx,
  inputs: PointIn[],
  previous: ChecklistPointOut[],
): ChecklistPointOut[] {
  return inputs.map((input) => {
    const old = previous.find((point) => point.id === input.id)
    const fields = (input.measurement_fields ?? []).map((field) => {
      const oldField = old?.measurement_fields.find(
        (candidate) => candidate.id === field.id,
      )
      return {
        client: field.client_id,
        out: {
          id: oldField?.id ?? nextId(ctx.world, 'field'),
          name: field.name,
          field_type: field.field_type,
          unit: field.unit ?? null,
          required: field.required ?? true,
          time_role: field.time_role ?? null,
        },
      }
    })
    const linked = input.numeric_standard
      ? fields.find(
          (f) =>
            f.client === input.numeric_standard?.measurement_field_client_id,
        )
      : undefined
    return {
      id: old?.id ?? nextId(ctx.world, 'point'),
      sequence: input.sequence,
      title: input.title,
      instruction: input.instruction,
      text_standard: input.text_standard
        ? { text: input.text_standard.text }
        : null,
      numeric_standard: input.numeric_standard
        ? {
            value: input.numeric_standard.value ?? null,
            condition: input.numeric_standard.condition,
            unit: input.numeric_standard.unit,
            tolerance: input.numeric_standard.tolerance ?? null,
            range_form: input.numeric_standard.range_form ?? null,
            lower_bound: input.numeric_standard.lower_bound ?? null,
            upper_bound: input.numeric_standard.upper_bound ?? null,
            measurement_field_id: linked?.out.id ?? null,
          }
        : null,
      measurement_fields: fields.map((f) => f.out),
      evidence_requirements: [
        {
          id:
            old?.evidence_requirements[0]?.id ?? nextId(ctx.world, 'evidence'),
          evidence_type: 'PHOTO',
          required: true,
          min_count: input.evidence_requirements[0]?.min_count ?? 1,
          max_count: null,
        },
      ],
    }
  })
}

function validateContent(inputs: PointIn[] | null | undefined): void {
  const fields: HttpFieldError[] = []
  const seenRoles = new Set<string>()
  inputs?.forEach((point, p) => {
    const measurementFields = point.measurement_fields ?? []
    measurementFields.forEach((field, f) => {
      const base = `/inspection_points/${p}/measurement_fields/${f}`
      if (field.field_type === 'datetime' && field.unit) {
        fields.push({ path: `${base}/unit`, code: 'field.invalid' })
      }
      if (field.time_role && field.field_type !== 'datetime') {
        fields.push({ path: `${base}/time_role`, code: 'field.invalid' })
      }
      // 一張檢查表至多各一個開始、結束欄（SHT-R69）。
      if (field.time_role) {
        if (seenRoles.has(field.time_role)) {
          fields.push({
            path: `${base}/time_role`,
            code: 'project_inspection_item.time_role_duplicate',
          })
        }
        seenRoles.add(field.time_role)
      }
    })
  })
  if (fields.length > 0) fail(422, 'request.validation_failed', { fields })
}

/** 逐項比較新舊內容，得到 SHT「檢查表套用」的 change 類別。 */
function classify(
  previous: ChecklistPointOut[],
  next: ChecklistPointOut[],
): Array<{ point_id: string; change: ChangeKind }> {
  const changes: Array<{ point_id: string; change: ChangeKind }> = []
  for (const old of previous) {
    const now = next.find((point) => point.id === old.id)
    if (!now) {
      changes.push({ point_id: old.id, change: 'REMOVED' })
      continue
    }
    const shape = (point: ChecklistPointOut) =>
      JSON.stringify([
        point.measurement_fields
          // 穩定識別相同的欄位只重排，不是結構變動（TPL-R38）。
          .toSorted((a, b) => a.id.localeCompare(b.id))
          .map((f) => [
            f.id,
            f.name,
            f.field_type,
            f.unit,
            f.required,
            f.time_role,
          ]),
        point.evidence_requirements.map((e) => e.min_count),
        point.numeric_standard?.measurement_field_id ?? null,
      ])
    const standard = (point: ChecklistPointOut) =>
      JSON.stringify([
        point.text_standard,
        { ...point.numeric_standard, measurement_field_id: null },
      ])
    if (shape(old) !== shape(now))
      changes.push({ point_id: old.id, change: 'STRUCTURAL' })
    else if (standard(old) !== standard(now))
      changes.push({ point_id: old.id, change: 'STANDARD' })
    else changes.push({ point_id: old.id, change: 'TEXT_ONLY' })
  }
  for (const now of next) {
    if (!previous.some((old) => old.id === now.id)) {
      changes.push({ point_id: now.id, change: 'ADDED' })
    }
  }
  return changes
}

function impact(
  ctx: Ctx,
  record: ChecklistRecord,
  content: ChecklistPreviewBody,
) {
  if (content.inspection_points)
    validateIdentities(content.inspection_points, record.points)
  const scratch = { ...ctx, world: { ...ctx.world } }
  const next = content.inspection_points
    ? pointsFromInput(scratch, content.inspection_points, record.points)
    : record.points
  const used = usedBy(ctx, record.id)
  const open = used
    .filter((sheet) => OPEN.includes(sheet.status))
    .map((sheet) => ({
      sheet,
      points: classify(snapshotContent(sheet), next).map((change) => {
        const hasDraft = ctx.world.drafts
          .get(sheet.id)
          ?.some((draft) => draft.point_id === change.point_id)
        return {
          ...change,
          has_result:
            ctx.world.results
              .get(sheet.id)
              ?.some((result) => result.point_id === change.point_id) ?? false,
          draft_count: hasDraft ? 1 : 0,
        }
      }),
    }))
  return {
    next,
    sequence: scratch.world.sequence,
    completed: used.filter((sheet) => sheet.status === 'COMPLETED').length,
    open,
    draftCount: open.reduce(
      (count, row) =>
        count + row.points.reduce((sum, point) => sum + point.draft_count, 0),
      0,
    ),
  }
}

function previewToken(
  ctx: Ctx,
  record: ChecklistRecord,
  result: ReturnType<typeof impact>,
  content: ChecklistPreviewBody,
): string {
  const has = (key: keyof ChecklistPreviewBody) =>
    Object.prototype.hasOwnProperty.call(content, key)
  const source = JSON.stringify([
    record.standard_revision,
    record.updated_at,
    record.is_active,
    record.title,
    record.instruction,
    record.inspection_type,
    record.default_system,
    record.points,
    {
      title: content.title == null ? record.title : content.title.trim(),
      instruction: content.instruction ?? record.instruction,
      inspection_type: has('inspection_type')
        ? content.inspection_type
        : record.inspection_type,
      default_system: has('default_system')
        ? content.default_system
          ? {
              name: content.default_system.name,
              code: content.default_system.code ?? null,
            }
          : null
        : record.default_system,
      inspection_points: result.next,
    },
    result.open.map(({ sheet, points }) => [
      sheet.id,
      sheet.row_version,
      (ctx.world.results.get(sheet.id) ?? []).map((row) => [
        'active',
        row.point_id,
        row.revision,
      ]),
      (ctx.world.voided.get(sheet.id) ?? []).map((row) => [
        'voided',
        row.point_id,
        row.revision,
        row.voided_at,
      ]),
      (ctx.world.drafts.get(sheet.id) ?? []).map((row) => [
        'active',
        row.point_id,
        row.version,
      ]),
      (ctx.world.voidedDrafts.get(sheet.id) ?? []).map((row) => [
        'voided',
        row.point_id,
        row.version,
      ]),
      sheet.points
        .filter((point) => {
          const change = points.find(
            (item) => item.point_id === point.point_id,
          )
          if (!change || change.change === 'ADDED') return false
          if (change.change !== 'TEXT_ONLY') return true
          const next = result.next.find((item) => item.id === point.point_id)
          return (
            next?.sequence !== point.sequence ||
            next?.title !== point.title ||
            next?.instruction !== (point.instruction ?? '')
          )
        })
        .map((point) => [
          point.point_id,
          point.photo_count,
          ctx.world.evidencePointLinks
            .filter(
              (link) =>
                link.sheet_id === sheet.id &&
                link.point_id === point.point_id &&
                link.voided_at === null,
            )
            .map((link) => [link.id, link.photo_id])
            .toSorted((a, b) =>
              JSON.stringify(a).localeCompare(JSON.stringify(b)),
            ),
        ]),
    ]),
  ])
  const seeds = [
    2166136261, 2246822519, 3266489917, 668265263, 374761393, 1274126177,
    42595009, 1597334677,
  ]
  return seeds
    .map((initial) => {
      let hash = initial
      for (let index = 0; index < source.length; index += 1) {
        hash = Math.imul(hash ^ source.charCodeAt(index), 16777619)
      }
      return (hash >>> 0).toString(16).padStart(8, '0')
    })
    .join('')
}

export const checklists = {
  'checklists.list': (ctx, args) => {
    const query = args.query ?? {}
    const withPoints = query.include === 'points'
    let rows = ctx.world.checklists.filter((record) => {
      if (
        query.is_active !== undefined &&
        query.is_active !== null &&
        record.is_active !== query.is_active
      )
        return false
      if (
        query.inspection_type &&
        record.inspection_type !== null &&
        record.inspection_type !== query.inspection_type
      )
        return false
      if (query.q && !fold(record.title).includes(fold(String(query.q))))
        return false
      return true
    })
    if (query.sort === 'RECENT') {
      const latest = (record: ChecklistRecord) =>
        usedBy(ctx, record.id)
          .map((sheet) => sheet.created_at)
          .sort()
          .at(-1) ?? ''
      rows = [...rows].sort((a, b) => latest(b).localeCompare(latest(a)))
    } else {
      rows = [...rows].sort((a, b) =>
        a.title.localeCompare(b.title, 'zh-Hant'),
      )
    }
    const engineer = atLeast(ctx.role(), 'engineer')
    const newest = [...ctx.world.sheets].sort((a, b) =>
      b.created_at.localeCompare(a.created_at),
    )[0]
    const page = paginate(
      rows.map((row) => toOut(ctx, row, withPoints)),
      query,
    )
    return {
      data: {
        ...page,
        recent: engineer
          ? { inspection_type: newest?.inspection_type ?? null }
          : null,
      },
    }
  },

  'checklists.create': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const body = args.body as unknown as ChecklistCreate
    if (
      ctx.world.checklists.some(
        (item) => fold(item.title) === fold(body.title),
      )
    ) {
      fail(409, 'project_inspection_item.duplicate_name')
    }
    validateContent(body.inspection_points)
    validateIdentities(body.inspection_points, [])
    const record: ChecklistRecord = {
      id: nextId(ctx.world, 'checklist'),
      title: body.title.trim(),
      instruction: body.instruction,
      inspection_type: body.inspection_type ?? null,
      default_system: body.default_system
        ? {
            name: body.default_system.name,
            code: body.default_system.code ?? null,
          }
        : null,
      is_active: true,
      standard_revision: 1,
      updated_at: ctx.world.clock.now,
      last_updated_by: lastEditor(ctx),
      point_count: body.inspection_points.length,
      source: null,
      inspection_points: null,
      points: pointsFromInput(ctx, body.inspection_points, []),
    }
    ctx.world.checklists.push(record)
    return { data: toOut(ctx, record, true) }
  },

  'checklists.preview_change': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const record = findChecklist(ctx, pathParam(args, 'item_id'))
    const content = args.body as unknown as ChecklistPreviewBody
    checkContentVersion(record, content.content_version)
    const result = impact(ctx, record, content)
    return {
      data: {
        preview_token: previewToken(ctx, record, result, content),
        completed_sheet_count: result.completed,
        draft_count: result.draftCount,
        open_sheets: result.open.map(({ sheet, points }) => ({
          id: sheet.id,
          name: sheet.name,
          status: sheet.status,
          points,
        })),
      },
    }
  },

  'checklists.update': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const record = findChecklist(ctx, pathParam(args, 'item_id'))
    const body = args.body as unknown as ChecklistPatch
    checkContentVersion(record, body.content_version)
    validateContent(body.inspection_points)
    if (
      body.title &&
      ctx.world.checklists.some(
        (item) =>
          item.id !== record.id && fold(item.title) === fold(body.title!),
      )
    ) {
      fail(409, 'project_inspection_item.duplicate_name')
    }
    const result = impact(ctx, record, body)
    if (!body.preview_token) invalid('/preview_token', 'field.required')
    const currentToken = previewToken(ctx, record, result, body)
    if (body.preview_token !== currentToken) {
      fail(409, 'project_inspection_item.preview_stale', {
        details: {
          preview_token: currentToken,
          completed_sheet_count: result.completed,
          open_sheets: result.open.map(({ sheet, points }) => ({
            id: sheet.id,
            name: sheet.name,
            status: sheet.status,
            points,
          })),
          draft_count: result.draftCount,
        },
      })
    }
    const touchesPoints =
      body.inspection_points !== undefined && body.inspection_points !== null
    if (
      touchesPoints &&
      result.open.length > 0 &&
      body.apply_to_open_sheets == null
    ) {
      fail(409, 'project_inspection_item.apply_choice_required', {
        details: { open_sheet_count: result.open.length },
      })
    }
    const standardChanged = result.open.some(({ points }) =>
      points.some((point) => point.change === 'STANDARD' && point.has_result),
    )
    if (
      body.apply_to_open_sheets &&
      standardChanged &&
      body.reinspect == null
    ) {
      fail(409, 'project_inspection_item.reinspection_choice_required')
    }
    ctx.world.sequence = result.sequence
    if (body.apply_to_open_sheets) {
      for (const { sheet, points } of result.open) {
        const results = ctx.world.results.get(sheet.id) ?? []
        const drop = new Set(
          points
            .filter(
              (p) =>
                p.change === 'STRUCTURAL' ||
                p.change === 'REMOVED' ||
                (p.change === 'STANDARD' && body.reinspect === true),
            )
            .map((p) => p.point_id),
        )
        if (drop.size > 0) {
          // 舊結果標為歷史（保留紀錄，不計進度與統計），不能默默消失。
          ctx.world.voided.set(sheet.id, [
            ...(ctx.world.voided.get(sheet.id) ?? []),
            ...results
              .filter((r) => drop.has(r.point_id))
              .map((r) => ({
                ...r,
                voided_at: ctx.world.clock.now,
                void_reason: 'STANDARD_CHANGED',
              })),
          ])
          ctx.world.results.set(
            sheet.id,
            results.filter((r) => !drop.has(r.point_id)),
          )
          // 暫存與照片也標為歷史：保留紀錄與檔案，不計覆蓋與進度（R48）。
          const drafts = ctx.world.drafts.get(sheet.id) ?? []
          ctx.world.voidedDrafts.set(sheet.id, [
            ...(ctx.world.voidedDrafts.get(sheet.id) ?? []),
            ...drafts.filter((d) => drop.has(d.point_id)),
          ])
          ctx.world.drafts.set(
            sheet.id,
            drafts.filter((d) => !drop.has(d.point_id)),
          )
          const lostPhotos = sheet.points
            .filter((point) => drop.has(point.point_id))
            .reduce((sum, point) => sum + point.photo_count, 0)
          sheet.points
            .filter((point) => drop.has(point.point_id))
            .forEach((point) => {
              ctx.world.evidencePointLinks
                .filter(
                  (link) =>
                    link.sheet_id === sheet.id &&
                    link.point_id === point.point_id &&
                    link.voided_at === null,
                )
                .forEach((link) => {
                  link.voided_at = ctx.world.clock.now
                })
            })
          ctx.world.voidedPhotos.set(
            sheet.id,
            (ctx.world.voidedPhotos.get(sheet.id) ?? 0) + lostPhotos,
          )
        }
        const kept = new Map(
          sheet.points.map((point) => [point.point_id, point]),
        )
        sheet.points = result.next.map((point) => {
          const fresh = snapshotPoint(point)
          const old = kept.get(point.id)
          return old && !drop.has(point.id)
            ? {
                ...fresh,
                photo_count: old.photo_count,
                needs_refill: old.needs_refill,
              }
            : { ...fresh, needs_refill: Boolean(old) }
        })
        sheet.row_version += 1
        emit(ctx, sheet.id, 'inspection_task.checklist_applied', {
          apply_to_open_sheets: true,
          reinspect: body.reinspect ?? null,
        })
      }
    }
    if (body.title) record.title = body.title.trim()
    if (body.instruction !== undefined && body.instruction !== null)
      record.instruction = body.instruction
    if (body.inspection_type !== undefined)
      record.inspection_type = body.inspection_type
    if (body.default_system !== undefined) {
      record.default_system = body.default_system
        ? {
            name: body.default_system.name,
            code: body.default_system.code ?? null,
          }
        : null
    }
    record.updated_at = ctx.world.clock.now
    record.last_updated_by = lastEditor(ctx)
    if (touchesPoints) {
      record.points = result.next
      record.standard_revision += 1
    }
    return { data: toOut(ctx, record, true) }
  },

  'checklists.deactivate': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const record = findChecklist(ctx, pathParam(args, 'item_id'))
    record.is_active = false
    record.updated_at = ctx.world.clock.now
    record.last_updated_by = lastEditor(ctx)
    return { data: toOut(ctx, record, false) }
  },

  'checklists.activate': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const record = findChecklist(ctx, pathParam(args, 'item_id'))
    record.is_active = true
    record.updated_at = ctx.world.clock.now
    record.last_updated_by = lastEditor(ctx)
    return { data: toOut(ctx, record, false) }
  },

  'checklists.delete': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const record = findChecklist(ctx, pathParam(args, 'item_id'))
    const used = usedBy(ctx, record.id)
    if (used.length > 0) {
      fail(409, 'project_inspection_item.in_use', {
        details: {
          sheet_count: used.length,
          draft_count: used.filter((s) => s.status === 'DRAFT').length,
          with_record_count: used.filter((s) => recordCounts(ctx.world, s).any)
            .length,
        },
      })
    }
    ctx.world.checklists = ctx.world.checklists.filter(
      (item) => item.id !== record.id,
    )
    return {}
  },

  'checklists.sheets': (ctx, args) => {
    requireRole(ctx, 'viewer')
    const record = findChecklist(ctx, pathParam(args, 'item_id'))
    const items = usedBy(ctx, record.id)
      .filter((sheet) => visibleTo(ctx.role(), sheet))
      .map((sheet) => ({
        id: sheet.id,
        name: sheet.name,
        status: sheet.status,
        has_record: view(ctx, sheet).has_record,
        zone_name: sheet.zone?.name ?? null,
      }))
    return { data: paginate(items, args.query) }
  },

  'checklists.apply_template': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const body = args.body as unknown as ApplyTemplateBody
    if (Boolean(body.template_id) === Boolean(body.system_id)) {
      fail(422, 'request.validation_failed')
    }
    const templates = body.template_id
      ? ctx.world.templates.filter((item) => item.id === body.template_id)
      : ctx.world.templates.filter(
          (item) => item.system && item.id === body.system_id,
        )
    if (templates.length === 0) return notFound()
    // 先驗完整批次，避免第二份重名時已套用第一份。
    for (const template of templates) {
      if (
        ctx.world.checklists.some(
          (item) => fold(item.title) === fold(template.name),
        )
      ) {
        fail(409, 'project_inspection_item.duplicate_name', {
          details: [template.name],
        })
      }
      if (!template.inspection_points) invalid('/template_id')
    }
    const created = templates.map((template) => {
      const record: ChecklistRecord = {
        id: nextId(ctx.world, 'checklist'),
        title: template.name,
        instruction: template.instruction ?? '',
        inspection_type: template.inspection_type,
        default_system: template.system ? { ...template.system } : null,
        is_active: true,
        standard_revision: 1,
        updated_at: ctx.world.clock.now,
        point_count: template.point_count,
        source: {
          template_name: template.name,
          category_name: template.category_name,
          system_name: template.system?.name ?? null,
        },
        inspection_points: null,
        points: copyChecklistPoints(ctx.world, template.inspection_points!),
      }
      ctx.world.checklists.push(record)
      return {
        id: record.id,
        project_id: ctx.world.project.id,
        source_template_name: template.name,
        source_category_name: template.category_name,
        source_system_name: template.system?.name ?? null,
        applied_at: ctx.world.clock.now,
      }
    })
    return { data: created }
  },

  'templates.list': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const type = args.query?.inspection_type
    const rows = ctx.world.templates.filter(
      (item) =>
        !type ||
        item.inspection_type === null ||
        item.inspection_type === type,
    )
    const withPoints = args.query?.include === 'points'
    return {
      data: paginate(
        rows.map((template) => ({
          ...structuredClone(template),
          instruction: withPoints ? (template.instruction ?? '') : null,
          inspection_points: withPoints
            ? structuredClone(template.inspection_points)
            : null,
        })),
        args.query,
      ),
    }
  },
} satisfies Record<string, Handler>
