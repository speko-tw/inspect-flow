// 查驗單清單、統計、詳情與單張動作的假資料處理器（端點 15～26、45）。

import type {
  AssignBody,
  CancelBody,
  CompleteBody,
  CorrectBasicsBody,
  DispatchBody,
  ListView,
  SheetDetail,
  SheetListQuery,
  SheetPatch,
} from '../../types'
import type { HttpFieldError } from '../../../http'
import {
  type ListFilters,
  atLeast,
  liveReports,
  listOrder,
  matchesFilters,
  summarize,
  visibleTo,
} from '../rules'
import {
  bump,
  emit,
  fail,
  findSheet,
  invalid,
  paginate,
  pathParam,
  requireRole,
  view,
  type Ctx,
  type Handler,
} from '../support'
import { nextId, personRef } from '../world'
import { assignable } from './open'

const FILTER_KEYS: Array<keyof ListFilters> = [
  'inspection_type',
  'system_name',
  'assignee_id',
  'dispatched_by_me',
  'in_report',
  'batch_id',
  'zone_id',
  'q',
  'name_exact',
]

function visibleSheets(ctx: Ctx): SheetDetail[] {
  return ctx.world.sheets
    .filter((sheet) => visibleTo(ctx.role(), sheet))
    .map((sheet) => view(ctx, sheet))
}

function viewMatches(sheet: SheetDetail, chip: ListView): boolean {
  switch (chip) {
    case 'ALL':
      return sheet.status !== 'CANCELLED'
    case 'DRAFT':
    case 'PENDING':
    case 'IN_PROGRESS':
      return sheet.status === chip
    case 'DEFICIENCY_OPEN':
      return sheet.status === 'COMPLETED' && sheet.deficiency.open > 0
    case 'OVERDUE':
      return sheet.overdue.is_overdue
    case 'COMPLETED':
      return sheet.status === 'COMPLETED'
    case 'COMPLETED_CLEAN':
      return sheet.status === 'COMPLETED' && sheet.deficiency.open === 0
    case 'VOIDED':
      return sheet.status === 'CANCELLED'
  }
}

function filtersOf(query: Record<string, unknown> | undefined): ListFilters {
  const filters: Record<string, unknown> = {}
  for (const key of FILTER_KEYS) {
    if (query?.[key] !== undefined && query[key] !== null) {
      filters[key] = query[key]
    }
  }
  return filters as ListFilters
}

function transition(
  sheet: SheetDetail,
  allowed: SheetDetail['status'][],
): void {
  if (!allowed.includes(sheet.status)) {
    fail(409, 'inspection_task.invalid_transition')
  }
}

function currentOf(ctx: Ctx, sheet: SheetDetail) {
  return summarize(view(ctx, sheet))
}

export const sheets = {
  'sheets.list': (ctx, args) => {
    const query = (args.query ?? {}) as Partial<SheetListQuery>
    const chip = query.view ?? 'ALL'
    const filters = filtersOf(args.query)
    const rows = visibleSheets(ctx)
      .filter((sheet) => viewMatches(sheet, chip))
      .filter((sheet) =>
        matchesFilters(ctx.world, ctx.me().id, sheet, filters),
      )
      .sort(listOrder(query.sort === 'BY_SYSTEM'))
    const page = paginate(rows.map(summarize), args.query)
    return { data: page }
  },

  'sheets.stats': (ctx, args) => {
    const filters = filtersOf(args.query)
    const engineer = atLeast(ctx.role(), 'engineer')
    const all = visibleSheets(ctx)
    const matching = (skip: Array<keyof ListFilters> = []) =>
      all.filter((sheet) =>
        matchesFilters(ctx.world, ctx.me().id, sheet, filters, skip),
      )
    const live = (list: SheetDetail[]) =>
      list.filter((sheet) => sheet.status !== 'CANCELLED')
    const counted = (list: SheetDetail[], type: string) =>
      live(list).filter((sheet) => sheet.inspection_type === type).length
    const base = matching(['inspection_type'])
    const systems = new Map<string, SheetDetail[]>()
    for (const sheet of live(matching(['system_name']))) {
      const key = sheet.system.name
      systems.set(key, [...(systems.get(key) ?? []), sheet])
    }
    const assignees = new Map<string | null, SheetDetail[]>()
    for (const sheet of live(matching(['assignee_id']))) {
      const key = sheet.assignee?.id ?? null
      assignees.set(key, [...(assignees.get(key) ?? []), sheet])
    }
    const forView = matching()
    const chip = (name: ListView) =>
      forView.filter((sheet) => viewMatches(sheet, name)).length
    return {
      data: {
        total: live(matching()).length,
        by_type: {
          INTAKE: counted(base, 'INTAKE'),
          BUILD: counted(base, 'BUILD'),
          TEST: counted(base, 'TEST'),
        },
        by_system: [...systems.entries()]
          .sort(([a], [b]) => a.localeCompare(b, 'zh-Hant'))
          .map(([name, list]) => ({
            name,
            count: list.length,
            done: list.filter(
              (sheet) =>
                sheet.status === 'COMPLETED' && sheet.deficiency.open === 0,
            ).length,
            total: list.filter((sheet) => sheet.status !== 'DRAFT').length,
            draft: engineer
              ? list.filter((sheet) => sheet.status === 'DRAFT').length
              : null,
          })),
        by_assignee: [...assignees.entries()].map(([id, list]) => ({
          id,
          name_zh: list[0].assignee?.name_zh ?? null,
          count: list.length,
        })),
        by_view: {
          DRAFT: engineer ? chip('DRAFT') : null,
          PENDING: chip('PENDING'),
          IN_PROGRESS: chip('IN_PROGRESS'),
          DEFICIENCY_OPEN: chip('DEFICIENCY_OPEN'),
          OVERDUE: chip('OVERDUE'),
          COMPLETED_CLEAN: chip('COMPLETED_CLEAN'),
        },
        voided_count: forView.filter((sheet) => sheet.status === 'CANCELLED')
          .length,
      },
    }
  },

  'sheets.get': (ctx, args) => ({
    data: view(ctx, findSheet(ctx, pathParam(args, 'id'))),
  }),

  'sheets.update': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const sheet = findSheet(ctx, pathParam(args, 'id'))
    const body = args.body as unknown as SheetPatch
    if (body.expected_row_version !== sheet.row_version) {
      fail(409, 'inspection_task.version_conflict', {
        current: currentOf(ctx, sheet),
      })
    }
    transition(sheet, ['DRAFT', 'PENDING', 'IN_PROGRESS'])
    const fields: HttpFieldError[] = []
    const intakeKeys = [
      'arrival_date',
      'delivery_no',
      'storage_location',
      'received_qty',
      'received_qty_unit',
    ] as const
    const testKeys = ['medium', 'test_pressure'] as const
    for (const key of intakeKeys) {
      if (body[key] != null && sheet.inspection_type !== 'INTAKE') {
        fields.push({
          path: `/${key}`,
          code: 'inspection_task.field_not_allowed',
        })
      }
    }
    for (const key of testKeys) {
      if (body[key] != null && sheet.inspection_type !== 'TEST') {
        fields.push({
          path: `/${key}`,
          code: 'inspection_task.field_not_allowed',
        })
      }
    }
    if (body.zone_id !== undefined) {
      const zone = ctx.world.zones.find((item) => item.id === body.zone_id)
      if (body.zone_id === null && sheet.inspection_type === 'BUILD') {
        fields.push({
          path: '/zone_id',
          code: 'inspection_task.zone_required',
        })
      } else if (body.zone_id !== null && (!zone || !zone.is_active)) {
        fields.push({ path: '/zone_id', code: 'inspection_task.invalid_zone' })
      }
    }
    if (fields.length > 0) fail(422, 'request.validation_failed', { fields })
    if (body.name != null) sheet.name = body.name.trim()
    if (body.system) {
      sheet.system = { name: body.system.name, code: body.system.code ?? null }
    }
    if (body.phase !== undefined) sheet.phase = body.phase
    if (body.due_date !== undefined) sheet.due_date = body.due_date
    if (body.batch_id !== undefined) {
      const batch = ctx.world.batches.find((item) => item.id === body.batch_id)
      sheet.batch = batch ? { ...batch } : null
    }
    if (body.location_text !== undefined)
      sheet.location_text = body.location_text
    if (body.zone_id !== undefined) {
      const zone = ctx.world.zones.find((item) => item.id === body.zone_id)
      sheet.zone = zone ? { ...zone } : null
    }
    if (sheet.intake) {
      for (const key of intakeKeys) {
        if (body[key] !== undefined) {
          Object.assign(sheet.intake, { [key]: body[key] })
        }
      }
    }
    if (sheet.test) {
      for (const key of testKeys) {
        if (body[key] !== undefined) {
          Object.assign(sheet.test, { [key]: body[key] })
        }
      }
    }
    bump(sheet)
    emit(ctx, sheet.id, 'inspection_task.updated')
    return { data: currentOf(ctx, sheet) }
  },

  'sheets.dispatch': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const sheet = findSheet(ctx, pathParam(args, 'id'))
    transition(sheet, ['DRAFT'])
    const body = (args.body ?? {}) as DispatchBody
    const assignee = body.assignee_id
      ? assignable(ctx.world, body.assignee_id)
      : sheet.assignee
        ? assignable(ctx.world, sheet.assignee.id)
        : null
    if (!assignee) {
      return invalid('/assignee_id', 'inspection_task.invalid_assignee')
    }
    sheet.assignee = personRef(assignee)
    sheet.status = 'PENDING'
    sheet.dispatched_at = ctx.world.clock.now
    ctx.world.dispatchedBy.set(sheet.id, ctx.me().id)
    bump(sheet)
    emit(ctx, sheet.id, 'inspection_task.dispatched', {
      assignee: assignee.name_zh,
    })
    return { data: currentOf(ctx, sheet) }
  },

  'sheets.assign': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const sheet = findSheet(ctx, pathParam(args, 'id'))
    transition(sheet, ['DRAFT', 'PENDING', 'IN_PROGRESS'])
    const { assignee_id: id } = args.body as unknown as AssignBody
    if (id === null) {
      if (sheet.status !== 'DRAFT') {
        fail(409, 'inspection_task.invalid_transition')
      }
      sheet.assignee = null
    } else {
      const assignee = assignable(ctx.world, id)
      if (!assignee) {
        return invalid('/assignee_id', 'inspection_task.invalid_assignee')
      }
      sheet.assignee = personRef(assignee)
    }
    bump(sheet)
    emit(ctx, sheet.id, 'inspection_task.assigned', {
      assignee: sheet.assignee?.name_zh ?? null,
    })
    return { data: currentOf(ctx, sheet) }
  },

  'sheets.start': (ctx, args) => {
    requireRole(ctx, 'inspector')
    const sheet = findSheet(ctx, pathParam(args, 'id'))
    if (sheet.status === 'IN_PROGRESS') return { data: currentOf(ctx, sheet) }
    transition(sheet, ['PENDING'])
    sheet.status = 'IN_PROGRESS'
    sheet.started_at = ctx.world.clock.now
    sheet.started_by_user = personRef(ctx.me())
    bump(sheet)
    return { data: currentOf(ctx, sheet) }
  },

  'sheets.complete': (ctx, args) => {
    requireRole(ctx, 'inspector')
    const sheet = findSheet(ctx, pathParam(args, 'id'))
    transition(sheet, ['IN_PROGRESS'])
    const body = (args.body ?? {}) as CompleteBody
    const today = ctx.world.clock.today
    if (body.inspection_date && body.inspection_date > today) {
      return invalid('/inspection_date')
    }
    const detail = view(ctx, sheet)
    const incomplete = detail.points.filter(
      (point) => !isPointComplete(detail, point.point_id),
    )
    if (incomplete.length > 0) {
      fail(409, 'inspection_task.items_incomplete', {
        details: {
          problems: incomplete.map((point) => ({
            kind: point.draft
              ? 'draft_pending'
              : point.result
                ? 'result_incomplete'
                : 'result_missing',
            point_id: point.point_id,
          })),
        },
      })
    }
    sheet.status = 'COMPLETED'
    sheet.completed_at = ctx.world.clock.now
    sheet.completed_by_user = personRef(ctx.me())
    sheet.inspection_date = body.inspection_date ?? today
    sheet.proxy_entry = body.proxy_entry === true
    sheet.actual_inspector = body.actual_inspector ?? null
    // 完成時伺服器替每個有效的不符合結果自動建立第一筆缺失（SHT-R74）。
    const results = ctx.world.results.get(sheet.id) ?? []
    ctx.world.deficiencies.set(
      sheet.id,
      results
        .filter((result) => result.outcome === 'FAIL')
        .map((result) => ({
          id: nextId(ctx.world, 'deficiency'),
          result_id: nextId(ctx.world, 'result'),
          point_id: result.point_id,
          seq: 1,
          place_note: null,
          description: result.comment ?? '不符合標準。',
          severity: result.severity ?? 'MODERATE',
          origin: 'AUTO' as const,
          state: 'OPEN' as const,
          follow_ups: [],
        })),
    )
    bump(sheet)
    return { data: currentOf(ctx, sheet) }
  },

  'sheets.cancel': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const sheet = findSheet(ctx, pathParam(args, 'id'))
    if (sheet.status === 'DRAFT') {
      fail(409, 'inspection_task.invalid_transition')
    }
    transition(sheet, ['PENDING', 'IN_PROGRESS', 'COMPLETED'])
    if (sheet.status === 'COMPLETED') requireRole(ctx, 'manager')
    const refs = ctx.world.reports.get(sheet.id) ?? []
    const issued = liveReports(refs).find((ref) => ref.state === 'ISSUED')
    if (issued) {
      fail(409, 'inspection_task.in_issued_report', {
        details: { report_id: issued.id, report_number: issued.number },
      })
    }
    // 只被草稿或待核發報告收錄時，同交易移出收錄（RPT-R42）。
    ctx.world.reports.set(sheet.id, [])
    const body = args.body as unknown as CancelBody
    sheet.cancelled = {
      reason: body.reason.trim(),
      from_status: sheet.status,
      at: ctx.world.clock.now,
      by: personRef(ctx.me()),
    }
    sheet.status = 'CANCELLED'
    bump(sheet)
    emit(ctx, sheet.id, 'inspection_task.cancelled', {
      reason: sheet.cancelled.reason,
      from_status: sheet.cancelled.from_status,
    })
    return { data: currentOf(ctx, sheet) }
  },

  'sheets.restore': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const sheet = findSheet(ctx, pathParam(args, 'id'))
    transition(sheet, ['CANCELLED'])
    const from = sheet.cancelled!.from_status
    if (from === 'COMPLETED') requireRole(ctx, 'manager')
    sheet.status = from
    sheet.cancelled = null
    bump(sheet)
    emit(ctx, sheet.id, 'inspection_task.restored', { status: from })
    return { data: currentOf(ctx, sheet) }
  },

  'sheets.delete': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const sheet = findSheet(ctx, pathParam(args, 'id'))
    const detail = view(ctx, sheet)
    if (!detail.allowed_actions.includes('delete')) {
      const results = ctx.world.results.get(sheet.id)?.length ?? 0
      const drafts = ctx.world.drafts.get(sheet.id)?.length ?? 0
      const photos = sheet.points.reduce((sum, p) => sum + p.photo_count, 0)
      if (detail.has_record) {
        fail(409, 'inspection_task.has_record', {
          details: {
            results,
            drafts,
            photos,
            deficiencies: ctx.world.deficiencies.get(sheet.id)?.length ?? 0,
            corrections: 0,
          },
        })
      }
      requireRole(ctx, 'manager')
      fail(409, 'inspection_task.invalid_transition')
    }
    ctx.world.sheets = ctx.world.sheets.filter((item) => item.id !== sheet.id)
    ctx.world.events.delete(sheet.id)
    return {}
  },

  'sheets.correct_basics': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const sheet = findSheet(ctx, pathParam(args, 'id'))
    const body = args.body as unknown as CorrectBasicsBody
    if (body.expected_row_version !== sheet.row_version) {
      fail(409, 'inspection_task.version_conflict', {
        current: currentOf(ctx, sheet),
      })
    }
    transition(sheet, ['COMPLETED'])
    const changes = body.changes
    if (
      changes.inspection_date &&
      changes.inspection_date > ctx.world.clock.today
    ) {
      return invalid('/changes/inspection_date')
    }
    const before = {
      name: sheet.name,
      location_text: sheet.location_text,
      zone_id: sheet.zone?.id ?? null,
      inspection_date: sheet.inspection_date,
      ...sheet.intake,
    } as Record<string, unknown>
    const next: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(changes)) {
      if (value !== undefined && value !== before[key]) next[key] = value
    }
    if (Object.keys(next).length === 0) {
      fail(422, 'inspection_task.correction_unchanged')
    }
    if (typeof next.name === 'string') sheet.name = next.name.trim()
    if ('location_text' in next)
      sheet.location_text = next.location_text as string | null
    if ('inspection_date' in next)
      sheet.inspection_date = next.inspection_date as string
    if ('zone_id' in next) {
      const zone = ctx.world.zones.find((item) => item.id === next.zone_id)
      sheet.zone = zone ? { ...zone } : null
    }
    if (sheet.intake) {
      for (const key of [
        'arrival_date',
        'delivery_no',
        'received_qty',
        'received_qty_unit',
      ] as const) {
        if (key in next) {
          Object.assign(sheet.intake, { [key]: next[key] })
        }
      }
    }
    bump(sheet)
    emit(ctx, sheet.id, 'inspection_task.basics_corrected', {
      reason: body.reason,
      fields: Object.keys(next),
    })
    return { data: currentOf(ctx, sheet) }
  },

  'sheets.events': (ctx, args) => {
    requireRole(ctx, 'inspector')
    const sheet = findSheet(ctx, pathParam(args, 'id'))
    return {
      data: paginate(ctx.world.events.get(sheet.id) ?? [], args.query),
    }
  },
} satisfies Record<string, Handler>

function isPointComplete(detail: SheetDetail, pointId: string): boolean {
  const point = detail.points.find((item) => item.point_id === pointId)
  if (!point || !point.result || point.draft) return false
  if (point.result.outcome === 'NA') return true
  const requiredOk = point.measurement_fields
    .filter((field) => field.required)
    .every((field) =>
      point.result!.measurements.some((m) => m.field_id === field.field_id),
    )
  return requiredOk && point.photo_count >= point.min_photos
}
