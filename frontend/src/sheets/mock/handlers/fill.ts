// 現場填寫、暫存、缺失與改善的假資料處理器（端點 27～37）。
// 假資料把照片視為已由（沒有模擬的）照片 API 上傳：寫入結果時，該項照片
// 張數補到下限，這樣畫面可以完整走完填寫流程。

import type {
  BulkNaBody,
  CompletionProblem,
  DeficiencyCreate,
  DeficiencyOut,
  DraftOut,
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
import { atLeast, isComplete } from '../rules'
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
const METHODS: Record<string, Method[]> = {
  INTAKE: ['RETURN', 'EXCHANGE', 'RECHECK', 'OTHER'],
  BUILD: ['REPAIR', 'REWORK', 'OTHER'],
  TEST: ['RETEST', 'OTHER'],
}

function pointOf(sheet: SheetDetail, id: string) {
  return sheet.points.find((point) => point.point_id === id) ?? notFound()
}

function requireInProgress(sheet: SheetDetail): void {
  if (sheet.status !== 'IN_PROGRESS')
    fail(409, 'inspection_result.task_locked')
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
    body.measurements?.forEach((value, index) => {
      const field = point.measurement_fields.find(
        (f) => f.field_id === value.field_id,
      )
      if (!field) {
        fields.push({
          path: `/measurements/${index}/field_id`,
          code: 'field.invalid',
        })
      } else if (
        field.field_type === 'datetime' &&
        value.value &&
        !DATETIME.test(value.value)
      ) {
        fields.push({
          path: `/measurements/${index}/value`,
          code: 'field.invalid',
        })
      } else if (
        field.field_type === 'number' &&
        value.value &&
        Number.isNaN(Number(value.value))
      ) {
        fields.push({
          path: `/measurements/${index}/value`,
          code: 'field.invalid',
        })
      }
    })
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
  // 判定成功寫入的同交易刪除該項暫存（SHT-R61）。
  ctx.world.drafts.set(
    sheet.id,
    (ctx.world.drafts.get(sheet.id) ?? []).filter(
      (d) => d.point_id !== pointId,
    ),
  )
  if (result.outcome !== 'NA') {
    point.photo_count = Math.max(point.photo_count, point.min_photos)
  }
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
    const items = body.point_ids.map(
      (id) =>
        saveResult(ctx, sheet, id, {
          outcome: 'NA',
          na_kind: 'NONE',
          na_reason: body.na_reason ?? null,
          measurements: [],
        }).result,
    )
    return { data: { items } }
  },

  'completion_check.get': (ctx, args) => {
    requireRole(ctx, 'inspector')
    const sheet = view(ctx, findSheet(ctx, pathParam(args, 'id')))
    const problems = sheet.points.flatMap((point): CompletionProblem[] => {
      const base = {
        item_id: sheet.checklist.id,
        point_id: point.point_id,
        field: null,
        reason: null,
        measurement_field_id: null,
      }
      if (point.draft) return [{ kind: 'draft_pending' as const, ...base }]
      if (!point.result) return [{ kind: 'result_missing' as const, ...base }]
      if (isComplete(point, point.result, undefined)) return []
      return point.photo_count < point.min_photos &&
        point.result.outcome !== 'NA'
        ? [{ kind: 'photos_insufficient' as const, ...base }]
        : [{ kind: 'result_incomplete' as const, ...base }]
    })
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
    const fields: HttpFieldError[] = []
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
    const draft: DraftOut = {
      point_id: pointId,
      version: (existing?.version ?? 0) + 1,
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
    return { data: { items: ctx.world.deficiencies.get(sheet.id) ?? [] } }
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
    const list = ctx.world.deficiencies.get(sheet.id) ?? []
    const deficiency: DeficiencyOut = {
      id: nextId(ctx.world, 'deficiency'),
      result_id: nextId(ctx.world, 'result'),
      point_id: pointId,
      seq: list.filter((item) => item.point_id === pointId).length + 1,
      place_note: body.place_note?.trim() || null,
      description: body.description.trim(),
      severity: result.severity ?? 'MODERATE',
      origin: 'MANUAL',
      state: 'OPEN',
      follow_ups: [],
    }
    ctx.world.deficiencies.set(sheet.id, [...list, deficiency])
    emit(ctx, sheet.id, 'inspection_result.deficiency_registered', {
      place_note: deficiency.place_note,
    })
    return { data: deficiency }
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
            fields: [
              { path: '/photo_ids', code: 'deficiency.photo_required' },
            ],
          })
        }
        const uploaded = ctx.uploads.get(deficiencyId) ?? new Set<string>()
        photos.forEach((id, index) => {
          if (!uploaded.has(id)) invalid(`/photo_ids/${index}`)
        })
        if (
          body.method &&
          !METHODS[sheet.inspection_type].includes(body.method)
        ) {
          fail(422, 'deficiency.method_not_allowed', {
            fields: [
              { path: '/method', code: 'deficiency.method_not_allowed' },
            ],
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
            item_title: point?.title ?? null,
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
