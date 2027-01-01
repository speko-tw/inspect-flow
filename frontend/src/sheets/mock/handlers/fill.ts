// 現場填寫、暫存、缺失與改善的假資料處理器（端點 27～37）。

import type {
  BulkNaBody,
  DeficiencyCreate,
  DeficiencyOut,
  DraftOut,
  DraftDelete,
  DraftPut,
  FollowUpCreate,
  FollowUpPhotoForm,
  FollowUpPhotoReceipt,
  FollowUpOut,
  Method,
  ResultOut,
  ResultPut,
  SheetDetail,
} from '../../types'
import type { HttpFieldError } from '../../../http'
import { atLeast, completionProblems, deficiencyActions } from '../rules'
import {
  emit,
  fail,
  findSheet,
  forbidden,
  idempotent,
  invalid,
  notFound,
  pathParam,
  requireRole,
  view,
  type Ctx,
  type Handler,
} from '../support'
import { identityOf, nextId, personRef } from '../world'

const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/
const METHODS: Record<string, Method[]> = {
  INTAKE: ['RETURN', 'EXCHANGE', 'RECHECK', 'OTHER'],
  BUILD: ['REPAIR', 'REWORK', 'OTHER'],
  TEST: ['RETEST', 'OTHER'],
}

/** 缺失加上這個角色此刻可做的動作（只供顯示）。 */
function shown(
  ctx: Ctx,
  sheet: SheetDetail,
  item: DeficiencyOut,
): DeficiencyOut {
  return {
    ...item,
    allowed_actions: deficiencyActions(
      ctx.role(),
      ctx.world.project.lifecycle,
      sheet.status,
    ),
  }
}

function pointOf(sheet: SheetDetail, id: string) {
  return sheet.points.find((point) => point.point_id === id) ?? notFound()
}

function requireInProgress(sheet: SheetDetail): void {
  if (sheet.status !== 'IN_PROGRESS')
    fail(409, 'inspection_result.task_locked')
}

function measurementProblems(
  sheet: SheetDetail,
  pointId: string,
  values: Array<{ field_id: string; value: string }>,
): HttpFieldError[] {
  const point = pointOf(sheet, pointId)
  const fields: HttpFieldError[] = []
  const seen = new Set<string>()
  values.forEach((value, index) => {
    const base = `/measurements/${index}`
    const field = point.measurement_fields.find(
      (f) => f.field_id === value.field_id,
    )
    if (!field || seen.has(value.field_id)) {
      fields.push({ path: `${base}/field_id`, code: 'field.invalid' })
    } else if (value.value !== '') {
      let valid = true
      if (field.field_type === 'number') {
        valid =
          NUMBER.test(value.value) && Number.isFinite(Number(value.value))
      } else if (field.field_type === 'datetime') {
        const parsed = new Date(`${value.value}:00Z`)
        valid =
          DATETIME.test(value.value) &&
          Number.isFinite(parsed.getTime()) &&
          parsed.toISOString().slice(0, 16) === value.value
      }
      if (!valid) fields.push({ path: `${base}/value`, code: 'field.invalid' })
    }
    seen.add(value.field_id)
  })
  return fields
}

function validateResult(
  sheet: SheetDetail,
  pointId: string,
  body: ResultPut,
): HttpFieldError[] {
  const point = pointOf(sheet, pointId)
  const fields: HttpFieldError[] = []
  if (body.outcome === 'NA') {
    if (!body.na_kind)
      fields.push({ path: '/na_kind', code: 'field.required' })
    if (body.na_kind === 'CANNOT_MEASURE' && !body.na_reason?.trim()) {
      fields.push({ path: '/na_reason', code: 'field.required' })
    }
    if (body.measurements?.length) {
      fields.push({ path: '/measurements', code: 'field.invalid' })
    }
  } else {
    if (body.na_kind) fields.push({ path: '/na_kind', code: 'field.invalid' })
    if (body.outcome === 'FAIL') {
      if (!body.severity)
        fields.push({ path: '/severity', code: 'field.required' })
      if (!body.comment?.trim())
        fields.push({ path: '/comment', code: 'field.required' })
    }
    for (const field of point.measurement_fields.filter((f) => f.required)) {
      if (
        !body.measurements?.some(
          (m) => m.field_id === field.field_id && m.value !== '',
        )
      ) {
        fields.push({ path: '/measurements', code: 'field.required' })
        break
      }
    }
    fields.push(
      ...measurementProblems(sheet, pointId, body.measurements ?? []),
    )
  }
  return fields
}

/** 整張單的起訖時間：結束不得早於開始（SHT-R69）。 */
function endBeforeStart(
  sheet: SheetDetail,
  results: ResultOut[],
  pointId: string,
  body: ResultPut,
): string | null {
  const times = new Map<
    string,
    { role: string; value: string; path: string }
  >()
  const collect = (
    point: SheetDetail['points'][number],
    values: Array<{ field_id: string; value: string }>,
    path: string,
  ) => {
    values.forEach((value, index) => {
      const field = point.measurement_fields.find(
        (f) => f.field_id === value.field_id,
      )
      if (field?.time_role && value.value) {
        times.set(field.time_role, {
          role: field.time_role,
          value: value.value,
          path: `${path}/${index}/value`,
        })
      }
    })
  }
  for (const result of results) {
    if (result.point_id === pointId) continue
    collect(pointOf(sheet, result.point_id), result.measurements, '')
  }
  const written = new Map(times)
  collect(pointOf(sheet, pointId), body.measurements ?? [], '/measurements')
  const start = times.get('START')
  const end = times.get('END')
  if (!start || !end || end.value >= start.value) return null
  const mine = [start, end].find(
    (item) =>
      !written.has(item.role) || written.get(item.role)?.value !== item.value,
  )
  return (mine ?? end).path
}

function saveResult(
  ctx: Ctx,
  sheet: SheetDetail,
  pointId: string,
  body: ResultPut,
): { result: ResultOut; created: boolean } {
  const results = ctx.world.results.get(sheet.id) ?? []
  const existing = results.find((item) => item.point_id === pointId)
  const point = pointOf(sheet, pointId)
  const me = identityOf(ctx.me())
  const result: ResultOut = {
    point_id: pointId,
    outcome: body.outcome,
    severity: body.outcome === 'FAIL' ? (body.severity ?? null) : null,
    comment: body.comment?.trim() || null,
    na_kind: body.outcome === 'NA' ? (body.na_kind ?? null) : null,
    na_reason: body.outcome === 'NA' ? body.na_reason?.trim() || null : null,
    measurements: (body.measurements ?? []).map((value) => ({
      field_id: value.field_id,
      value: value.value,
      unit:
        point.measurement_fields.find((f) => f.field_id === value.field_id)
          ?.unit ?? null,
    })),
    revision: (existing?.revision ?? 0) + 1,
    filled_by: me,
    judged_by: me,
    filled_by_me: true,
    updated_at: ctx.world.clock.now,
    voided_at: null,
    void_reason: null,
  }
  ctx.world.results.set(sheet.id, [
    ...results.filter((item) => item.point_id !== pointId),
    result,
  ])
  point.needs_refill = false
  const cleared = (ctx.world.drafts.get(sheet.id) ?? []).find(
    (draft) => draft.point_id === pointId,
  )
  if (cleared)
    sheet.row_version = Math.max(sheet.row_version, cleared.version) + 1
  // 判定成功寫入的同交易刪除該項暫存（SHT-R61）。
  ctx.world.drafts.set(
    sheet.id,
    (ctx.world.drafts.get(sheet.id) ?? []).filter(
      (d) => d.point_id !== pointId,
    ),
  )
  sheet.started_by_user = sheet.started_by_user ?? personRef(ctx.me())
  return { result, created: !existing }
}

export const fill = {
  'results.list': (ctx, args) => {
    requireRole(ctx, 'viewer')
    const sheet = view(ctx, findSheet(ctx, pathParam(args, 'id')))
    const checklist = ctx.world.checklists.find(
      (item) => item.id === sheet.checklist.id,
    )
    return {
      data: {
        items: [
          {
            item_id: sheet.checklist.id,
            title: checklist?.title ?? sheet.checklist.title,
            points: sheet.points.map((point) => ({
              point_id: point.point_id,
              sequence: point.sequence,
              title: point.title,
              measurement_fields: point.measurement_fields,
              result: point.result,
            })),
          },
        ],
        has_defects: sheet.progress.fail_count > 0,
      },
    }
  },

  'results.put': (ctx, args) => {
    requireRole(ctx, 'inspector')
    const sheet = findSheet(ctx, pathParam(args, 'id'))
    const pointId = pathParam(args, 'point_id')
    const body = args.body as unknown as ResultPut
    pointOf(sheet, pointId)
    requireInProgress(sheet)
    const existing = ctx.world.results
      .get(sheet.id)
      ?.find((item) => item.point_id === pointId)
    if (
      body.expected_revision !== undefined &&
      body.expected_revision !== null &&
      body.expected_revision !== (existing?.revision ?? 0)
    ) {
      fail(409, 'inspection_result.revision_conflict', {
        current: existing ?? null,
      })
    }
    const fields = validateResult(sheet, pointId, body)
    if (fields.length > 0) fail(422, 'request.validation_failed', { fields })
    const clash = endBeforeStart(
      sheet,
      ctx.world.results.get(sheet.id) ?? [],
      pointId,
      body,
    )
    if (clash) {
      fail(422, 'request.validation_failed', {
        fields: [{ path: clash, code: 'inspection_result.end_before_start' }],
      })
    }
    const { result, created } = saveResult(ctx, sheet, pointId, body)
    if (
      existing &&
      (existing.outcome !== result.outcome ||
        existing.severity !== result.severity)
    ) {
      emit(ctx, sheet.id, 'inspection_result.overwritten', {
        point: pointOf(sheet, pointId).title,
        previous: existing.outcome,
      })
    }
    return { status: created ? 201 : 200, data: result }
  },

  'results.bulk_na': (ctx, args) => {
    requireRole(ctx, 'inspector')
    const sheet = findSheet(ctx, pathParam(args, 'id'))
    requireInProgress(sheet)
    const body = args.body as unknown as BulkNaBody
    body.point_ids.forEach((id) => pointOf(sheet, id))
    const results = ctx.world.results.get(sheet.id) ?? []
    const taken = body.point_ids.filter((id) =>
      results.some((item) => item.point_id === id),
    )
    if (taken.length > 0) {
      fail(409, 'inspection_result.bulk_conflict', {
        details: { point_ids: taken },
      })
    }
    const discarded = (ctx.world.drafts.get(sheet.id) ?? []).filter((draft) =>
      body.point_ids.includes(draft.point_id),
    ).length
    const items = body.point_ids.map(
      (id) =>
        saveResult(ctx, sheet, id, {
          outcome: 'NA',
          na_kind: 'NONE',
          na_reason: body.na_reason ?? null,
          measurements: [],
        }).result,
    )
    emit(ctx, sheet.id, 'inspection_task.bulk_na', {
      discarded_draft_count: discarded,
    })
    return { data: { items, discarded_draft_count: discarded } }
  },

  'completion_check.get': (ctx, args) => {
    requireRole(ctx, 'inspector')
    const sheet = view(ctx, findSheet(ctx, pathParam(args, 'id')))
    const problems = completionProblems(sheet)
    const results = sheet.points.flatMap((point) =>
      point.result ? [point.result] : [],
    )
    return {
      data: {
        ready: problems.length === 0,
        problems,
        summary: {
          point_count: sheet.points.length,
          answered_count: results.length,
          pass_count: results.filter((r) => r.outcome === 'PASS').length,
          fail_count: results.filter((r) => r.outcome === 'FAIL').length,
          na_count: results.filter((r) => r.outcome === 'NA').length,
        },
      },
    }
  },

  'drafts.list': (ctx, args) => {
    requireRole(ctx, 'inspector')
    const sheet = findSheet(ctx, pathParam(args, 'id'))
    return { data: { items: ctx.world.drafts.get(sheet.id) ?? [] } }
  },

  'drafts.put': (ctx, args) => {
    requireRole(ctx, 'inspector')
    const sheet = findSheet(ctx, pathParam(args, 'id'))
    const pointId = pathParam(args, 'point_id')
    pointOf(sheet, pointId)
    requireInProgress(sheet)
    const body = args.body as unknown as DraftPut
    const drafts = ctx.world.drafts.get(sheet.id) ?? []
    const existing = drafts.find((item) => item.point_id === pointId)
    const supplied = existing?.version ?? null
    if ((body.expected_version ?? null) !== supplied) {
      fail(409, 'result_draft.version_conflict', { current: existing ?? null })
    }
    const empty =
      !body.comment &&
      !body.outcome &&
      !body.severity &&
      !body.na_kind &&
      !body.na_reason &&
      !(body.measurements?.length ?? 0)
    if (empty) fail(422, 'result_draft.empty')
    const fields = measurementProblems(sheet, pointId, body.measurements ?? [])
    if (body.severity && body.outcome !== 'FAIL') {
      fields.push({ path: '/severity', code: 'field.invalid' })
    }
    if ((body.na_kind || body.na_reason) && body.outcome !== 'NA') {
      fields.push({
        path: body.na_kind ? '/na_kind' : '/na_reason',
        code: 'field.invalid',
      })
    }
    if (fields.length > 0) fail(422, 'request.validation_failed', { fields })
    sheet.row_version = Math.max(sheet.row_version, existing?.version ?? 0) + 1
    const draft: DraftOut = {
      point_id: pointId,
      version: sheet.row_version,
      comment: body.comment ?? null,
      outcome: body.outcome ?? null,
      severity: body.severity ?? null,
      na_kind: body.na_kind ?? null,
      na_reason: body.na_reason ?? null,
      measurements: body.measurements ?? [],
      saved_by: personRef(ctx.me()),
      updated_at: ctx.world.clock.now,
    }
    ctx.world.drafts.set(sheet.id, [
      ...drafts.filter((item) => item.point_id !== pointId),
      draft,
    ])
    return { status: existing ? 200 : 201, data: draft }
  },

  'drafts.delete': (ctx, args) => {
    requireRole(ctx, 'inspector')
    const sheet = findSheet(ctx, pathParam(args, 'id'))
    requireInProgress(sheet)
    const pointId = pathParam(args, 'point_id')
    pointOf(sheet, pointId)
    const body = args.body as unknown as DraftDelete
    const current = (ctx.world.drafts.get(sheet.id) ?? []).find(
      (item) => item.point_id === pointId,
    )
    if ((current?.version ?? null) !== body.expected_version) {
      fail(409, 'result_draft.version_conflict', { current: current ?? null })
    }
    if (current)
      sheet.row_version = Math.max(sheet.row_version, current.version) + 1
    ctx.world.drafts.set(
      sheet.id,
      (ctx.world.drafts.get(sheet.id) ?? []).filter(
        (item) => item.point_id !== pathParam(args, 'point_id'),
      ),
    )
    return {}
  },

  'deficiencies.list': (ctx, args) => {
    requireRole(ctx, 'viewer')
    const sheet = findSheet(ctx, pathParam(args, 'id'))
    const items = ctx.world.deficiencies.get(sheet.id) ?? []
    return {
      data: { items: items.map((item) => shown(ctx, sheet, item)) },
    }
  },

  'deficiencies.create': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const sheet = findSheet(ctx, pathParam(args, 'id'))
    if (sheet.status !== 'COMPLETED')
      fail(409, 'inspection_result.task_locked')
    const pointId = pathParam(args, 'point_id')
    const result = ctx.world.results
      .get(sheet.id)
      ?.find((item) => item.point_id === pointId && item.outcome === 'FAIL')
    if (!result) return notFound()
    const body = args.body as unknown as DeficiencyCreate
    return idempotent(
      ctx,
      'DEFICIENCY_CREATE',
      args,
      () => {
        const list = ctx.world.deficiencies.get(sheet.id) ?? []
        const deficiency: DeficiencyOut = {
          id: nextId(ctx.world, 'deficiency'),
          result_id: nextId(ctx.world, 'result'),
          point_id: pointId,
          seq: list.filter((item) => item.point_id === pointId).length + 1,
          place_note: body.place_note?.trim() || null,
          description: body.description.trim(),
          severity: body.severity,
          origin: 'MANUAL',
          state: 'OPEN',
          follow_ups: [],
          allowed_actions: [],
        }
        ctx.world.deficiencies.set(sheet.id, [...list, deficiency])
        emit(ctx, sheet.id, 'inspection_result.deficiency_registered', {
          place_note: deficiency.place_note,
        })
        return { data: shown(ctx, sheet, deficiency) }
      },
      'deficiency.idempotency_conflict',
    )
  },

  'follow_ups.create': (ctx, args) => {
    requireRole(ctx, 'inspector')
    const sheet = findSheet(ctx, pathParam(args, 'id'))
    const deficiencyId = pathParam(args, 'deficiency_id')
    const list = ctx.world.deficiencies.get(sheet.id) ?? []
    const deficiency =
      list.find((item) => item.id === deficiencyId) ?? notFound()
    const body = args.body as unknown as FollowUpCreate
    if (body.state === 'IMPROVED' && !atLeast(ctx.role(), 'engineer')) {
      forbidden()
    }
    return idempotent(
      ctx,
      `FOLLOW_UP:${deficiencyId}`,
      args,
      () => {
        if (sheet.status !== 'COMPLETED')
          fail(409, 'inspection_result.task_locked')
        if (!body.note?.trim()) return invalid('/note', 'field.required')
        const photos = body.photo_ids ?? []
        if (body.state === 'IMPROVED' && photos.length === 0) {
          fail(422, 'deficiency.photo_required', {
            fields: [{ path: '/photo_ids', code: 'field.required' }],
          })
        }
        const uploaded = ctx.uploads.get(deficiencyId) ?? new Set<string>()
        photos.forEach((id, index) => {
          if (!uploaded.has(id) || photos.indexOf(id) !== index)
            invalid(`/photo_ids/${index}`)
        })
        if (
          body.method &&
          !METHODS[sheet.inspection_type].includes(body.method)
        ) {
          fail(422, 'deficiency.method_not_allowed', {
            fields: [{ path: '/method', code: 'field.invalid' }],
          })
        }
        const followUp: FollowUpOut = {
          id: nextId(ctx.world, 'followUp'),
          state: body.state,
          method: body.method ?? null,
          note: body.note.trim(),
          photos,
          created_by: identityOf(ctx.me()),
          created_at: ctx.world.clock.now,
        }
        deficiency.follow_ups = [followUp, ...deficiency.follow_ups]
        deficiency.state = body.state
        // 只有新紀錄消耗未綁定照片；同鍵回放在進入此交易前已返回。
        photos.forEach((id) => uploaded.delete(id))
        emit(ctx, sheet.id, 'inspection_result.follow_up_registered', {
          state: body.state,
          photos: photos.length,
        })
        return { status: 201, data: followUp }
      },
      'deficiency.idempotency_conflict',
    )
  },

  'follow_ups.upload_photo': (ctx, args) => {
    requireRole(ctx, 'inspector')
    const sheet = findSheet(ctx, pathParam(args, 'id'))
    const deficiencyId = pathParam(args, 'deficiency_id')
    const deficiency = (ctx.world.deficiencies.get(sheet.id) ?? []).find(
      (item) => item.id === deficiencyId,
    )
    if (!deficiency) return notFound()
    if (!args.file) return invalid('/file', 'field.required')
    // 與後端相同：缺雜湊或不是 64 字小寫十六進位都是 422，不讓前端漏送。
    const hash = (args.body as unknown as FollowUpPhotoForm | undefined)
      ?.sha256
    if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash))
      return invalid(
        '/sha256',
        hash === undefined ? 'field.required' : 'field.invalid',
      )
    return idempotent(
      ctx,
      `PHOTO:${deficiencyId}`,
      args,
      () => {
        const id = nextId(ctx.world, 'evidence')
        ctx.uploads.set(
          deficiencyId,
          (ctx.uploads.get(deficiencyId) ?? new Set<string>()).add(id),
        )
        const form = args.body as unknown as FollowUpPhotoForm
        const me = ctx.me()
        const point = sheet.points.find(
          (item) => item.point_id === deficiency.point_id,
        )
        const variant = (width: number, height: number) => ({
          width,
          height,
          byte_size: args.file?.size ?? 0,
          sha256: 'f'.repeat(64),
        })
        const receipt: FollowUpPhotoReceipt = {
          id,
          task_id: sheet.id,
          item_id: sheet.checklist.id,
          is_overview: false,
          point_ids: [],
          caption: form.caption ?? null,
          captured_at: form.captured_at ?? null,
          uploaded_at: ctx.world.clock.now,
          image_version: null,
          capture_source: form.capture_source,
          label_timezone: 'Asia/Taipei',
          layer: {
            enabled: true,
            corner: 'bottom_left',
            offset_x: 0.02,
            offset_y: 0.02,
            size: 'medium',
            style: 'dark',
            border: false,
            overrides: {},
          },
          labels: {
            project_name: ctx.world.project.name,
            item_title: sheet.name,
            points: point
              ? [{ sequence: point.sequence, title: point.title }]
              : [],
            location: sheet.zone?.name ?? null,
            uploader_name: me.name_zh,
            uploaded_at: ctx.world.clock.now,
            captured_at: form.captured_at ?? null,
          },
          layer_render: { render_state: 'applied', effective_size: 'medium' },
          variants: { field: variant(1280, 960), office: variant(2048, 1536) },
        }
        return { status: 201, data: receipt }
      },
      'deficiency.idempotency_conflict',
    )
  },
} satisfies Record<string, Handler>
