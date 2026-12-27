// 概況、進貨統計、現場清單與管理台逾期單的假資料處理器（端點 40～44）。

import type {
  FieldSheetDetail,
  FieldSheet,
  FieldView,
  InspectionType,
  NextStep,
  SheetDetail,
} from '../../types'
import {
  atLeast,
  compareFloors,
  liveReports,
  matchesFilters,
  visibleTo,
} from '../rules'
import {
  findSheet,
  forbidden,
  fromMilli,
  paginate,
  pathParam,
  requireRole,
  toMilli,
  view,
  type Ctx,
  type Handler,
} from '../support'

const TYPES: InspectionType[] = ['INTAKE', 'BUILD', 'TEST']
const PERMISSIONS: Record<string, string[]> = {
  viewer: [
    'inspection_task.read',
    'inspection_result.read',
    'project_zone.read',
  ],
  inspector: ['inspection_task.inspect'],
  engineer: [
    'inspection_task.create',
    'inspection_task.manage',
    'inspection_task.delete',
    'project_zone.manage',
  ],
  manager: [
    'inspection_task.delete_started',
    'inspection_task.void_completed',
  ],
}

function visible(ctx: Ctx): SheetDetail[] {
  return ctx.world.sheets
    .filter((sheet) => visibleTo(ctx.role(), sheet))
    .map((sheet) => view(ctx, sheet))
}

const alive = (list: SheetDetail[]) =>
  list.filter((sheet) => sheet.status !== 'CANCELLED')

function cell(list: SheetDetail[], engineer: boolean) {
  const open = alive(list)
  if (open.length === 0) return null
  const counted = open.filter((sheet) => sheet.status !== 'DRAFT')
  return {
    done: counted.filter(
      (sheet) => sheet.status === 'COMPLETED' && sheet.deficiency.open === 0,
    ).length,
    total: counted.length,
    draft: engineer ? open.length - counted.length : null,
    deficiency_open: counted.filter(
      (sheet) => sheet.status === 'COMPLETED' && sheet.deficiency.open > 0,
    ).length,
  }
}

function total(list: SheetDetail[]) {
  const counted = alive(list).filter((sheet) => sheet.status !== 'DRAFT')
  if (counted.length === 0) return null
  return {
    done: counted.filter(
      (sheet) => sheet.status === 'COMPLETED' && sheet.deficiency.open === 0,
    ).length,
    total: counted.length,
    deficiency_open: counted.filter(
      (sheet) => sheet.status === 'COMPLETED' && sheet.deficiency.open > 0,
    ).length,
  }
}

function fieldRow(
  ctx: Ctx,
  sheet: SheetDetail,
  projectName: string,
  lifecycle: string,
): FieldSheet {
  return {
    id: sheet.id,
    project_id: sheet.project_id,
    project_name: projectName,
    project_lifecycle_state: lifecycle,
    name: sheet.name,
    status: sheet.status,
    inspection_type: sheet.inspection_type,
    system: sheet.system,
    zone: sheet.zone,
    location_text: sheet.location_text,
    assignee: sheet.assignee,
    suggested_assignee: sheet.assignee
      ? {
          name_zh: sheet.assignee.name_zh,
          is_me: sheet.assignee.id === ctx.me().id,
          is_active: Boolean(
            ctx.world.people.find(
              (person) =>
                person.id === sheet.assignee?.id && person.is_active !== false,
            ),
          ),
        }
      : null,
    started_by: sheet.started_by_user
      ? {
          name_zh: sheet.started_by_user.name_zh,
          is_me: sheet.started_by_user.id === ctx.me().id,
        }
      : null,
    dispatched_at: sheet.dispatched_at,
    completed_at: sheet.completed_at,
    due_date: sheet.due_date,
    overdue: sheet.overdue,
    progress: sheet.progress,
    deficiency: sheet.deficiency,
    photo_count: sheet.photo_count,
  }
}

export const views = {
  'lifecycle.get': (ctx) => {
    requireRole(ctx, 'manager')
    const world = ctx.world
    const reports = new Set<string>()
    const sheets = world.sheets.filter(
      (s) => s.project_id === world.project.id,
    )
    for (const sheet of sheets) {
      for (const ref of world.reports.get(sheet.id) ?? []) {
        if (ref.state === 'PENDING_ISSUE') reports.add(ref.id)
      }
    }
    return {
      data: {
        state: world.project.lifecycle,
        revision: world.project.lifecycle_revision ?? 0,
        archived_at:
          world.project.lifecycle === 'ARCHIVED' ? world.clock.now : null,
        unfinished_task_count: sheets.filter((s) =>
          ['DRAFT', 'PENDING', 'IN_PROGRESS'].includes(s.status),
        ).length,
        member_count: world.people.filter((p) => p.is_active !== false).length,
        completed_unreported_task_count: sheets.filter(
          (s) =>
            s.status === 'COMPLETED' &&
            !(world.reports.get(s.id) ?? []).length,
        ).length,
        pending_issue_report_count: reports.size,
      },
    }
  },
  'summary.get': (ctx) => {
    const { world } = ctx
    const role = ctx.role()
    const activeMembers = world.people.filter((p) => p.is_active !== false)
    const engineer = atLeast(role, 'engineer')
    const all = visible(ctx)
    const live = alive(all)
    const me = ctx.me().id
    const reports = new Map<
      string,
      { id: string; number: string; state: string }
    >()
    for (const sheet of live) {
      for (const ref of liveReports(world.reports.get(sheet.id))) {
        reports.set(ref.id, ref)
      }
    }
    const issued = [...reports.values()].filter(
      (ref) => ref.state === 'ISSUED',
    )
    const systems = [...new Set(live.map((sheet) => sheet.system.name))].sort(
      (a, b) => a.localeCompare(b, 'zh-Hant'),
    )
    const codes = Object.entries(PERMISSIONS)
      .filter(([name]) => atLeast(role, name as typeof role))
      .flatMap(([, list]) => list)
      .filter(
        (code) =>
          world.project.lifecycle === 'ACTIVE' ||
          code.endsWith('.read') ||
          code.endsWith('.read_history'),
      )
    const reinspect = live.filter(
      (sheet) =>
        (sheet.status === 'PENDING' || sheet.status === 'IN_PROGRESS') &&
        sheet.points.some((point) => point.needs_refill),
    ).length
    const activeChecklists = world.checklists.filter((item) => item.is_active)
    const drafts = live.filter((sheet) => sheet.status === 'DRAFT').length
    const reportable = live.filter(
      (sheet) =>
        sheet.status === 'COMPLETED' &&
        liveReports(world.reports.get(sheet.id)).length === 0,
    ).length
    // ADM-R89：六個下一步依序列出；create_tasks 只在專案還沒有任何單時。
    const allSheets = world.sheets.filter(
      (sheet) => sheet.status !== 'CANCELLED',
    )
    const nextSteps: NextStep[] = [
      {
        code: 'add_members',
        count: activeMembers.length,
        pending: activeMembers.length === 0,
      },
      {
        code: 'add_inspection_items',
        count: activeChecklists.length,
        pending: activeChecklists.length === 0,
      },
      {
        code: 'create_tasks',
        count: engineer ? allSheets.length : 0,
        pending:
          engineer && activeChecklists.length > 0 && allSheets.length === 0,
      },
      {
        code: 'dispatch_draft_tasks',
        count: drafts,
        pending: drafts > 0,
      },
      {
        code: 'complete_reinspection',
        count: reinspect,
        pending: reinspect > 0,
      },
      { code: 'create_report', count: reportable, pending: reportable > 0 },
    ]
    return {
      data: {
        project: {
          id: world.project.id,
          lifecycle_state: world.project.lifecycle,
          project_code: world.project.code,
          name: world.project.name,
          company_role: 'GENERAL_CONTRACTOR',
        },
        can_update_companies: engineer,
        can_manage_lifecycle: atLeast(role, 'manager'),
        can_apply_templates: engineer,
        // SHT-R105：明確角色清單（經理、查閱人員），Admin 放行。
        can_view_intake_quantities:
          ctx.isAdmin() || role === 'manager' || role === 'viewer',
        viewer_project_role: role,
        viewer_permission_codes: codes,
        member_count: activeMembers.length,
        inspection_item_count: activeChecklists.length,
        zone_count: world.zones.length,
        task_counts: {
          DRAFT: engineer ? drafts : 0,
          PENDING: all.filter((sheet) => sheet.status === 'PENDING').length,
          IN_PROGRESS: all.filter((sheet) => sheet.status === 'IN_PROGRESS')
            .length,
          COMPLETED: all.filter((sheet) => sheet.status === 'COMPLETED')
            .length,
          CANCELLED: all.filter((sheet) => sheet.status === 'CANCELLED')
            .length,
        },
        task_counts_visible: true,
        pending_reinspection_task_count: reinspect,
        draft_tasks_missing_assignee: engineer
          ? live.filter((sheet) => sheet.status === 'DRAFT' && !sheet.assignee)
              .length
          : 0,
        cards: {
          waiting: live.filter((sheet) => sheet.status === 'PENDING').length,
          deficiency_open: live.filter(
            (sheet) =>
              sheet.status === 'COMPLETED' && sheet.deficiency.open > 0,
          ).length,
          reportable: live.filter(
            (sheet) =>
              sheet.status === 'COMPLETED' &&
              liveReports(world.reports.get(sheet.id)).length === 0,
          ).length,
          dispatched_by_me_open: live.filter(
            (sheet) =>
              (sheet.status === 'PENDING' || sheet.status === 'IN_PROGRESS') &&
              world.dispatchedBy.get(sheet.id) === me,
          ).length,
          overdue: live.filter((sheet) => sheet.overdue.is_overdue).length,
        },
        matrix: {
          types: TYPES,
          rows: systems.map((system) => {
            const mine = (type: InspectionType) =>
              cell(
                all.filter(
                  (sheet) =>
                    sheet.system.name === system &&
                    sheet.inspection_type === type,
                ),
                engineer,
              )
            return {
              system,
              cells: {
                INTAKE: mine('INTAKE'),
                BUILD: mine('BUILD'),
                TEST: mine('TEST'),
              },
            }
          }),
          totals: {
            INTAKE: total(all.filter((s) => s.inspection_type === 'INTAKE')),
            BUILD: total(all.filter((s) => s.inspection_type === 'BUILD')),
            TEST: total(all.filter((s) => s.inspection_type === 'TEST')),
            all: total(all) ?? { done: 0, total: 0, deficiency_open: 0 },
          },
        },
        draft_count: engineer
          ? live.filter((sheet) => sheet.status === 'DRAFT').length
          : null,
        reports: {
          print_ready: 0,
          pending_issue: atLeast(role, 'inspector')
            ? [...reports.values()].filter(
                (ref) => ref.state === 'PENDING_ISSUE',
              ).length
            : null,
          issued: issued.length,
          latest: issued[0]
            ? {
                id: issued[0].id,
                number: issued[0].number,
                issued_at: world.clock.now,
              }
            : null,
        },
        next_steps: nextSteps,
        primary_step: nextSteps.find((step) => step.pending)?.code ?? null,
        onboarding: {
          has_members: activeMembers.length > 1,
          has_checklists: world.checklists.length > 0,
          has_sheets: all.length > 0,
        },
      },
    }
  },

  'intake_quantities.get': (ctx, args) => {
    const role = ctx.role()
    // 明確角色清單；Admin 放行（SHT-R105）。
    if (!ctx.isAdmin() && role !== 'manager' && role !== 'viewer') forbidden()
    const query = args.query ?? {}
    const rows = new Map<
      string,
      {
        name: string
        unit: string
        total: bigint
        unfinished: bigint
        count: number
        exchange: number
      }
    >()
    const missing: Array<{ id: string; name: string }> = []
    for (const sheet of visible(ctx)) {
      if (sheet.inspection_type !== 'INTAKE') continue
      if (sheet.status === 'DRAFT' || sheet.status === 'CANCELLED') continue
      const intake = sheet.intake
      if (
        query.q &&
        !sheet.name.toLowerCase().includes(String(query.q).toLowerCase())
      )
        continue
      const arrival = intake?.arrival_date ?? null
      if (
        query.arrival_from &&
        (!arrival || arrival < String(query.arrival_from))
      )
        continue
      if (query.arrival_to && (!arrival || arrival > String(query.arrival_to)))
        continue
      if (!intake?.received_qty || !intake.received_qty_unit) {
        missing.push({ id: sheet.id, name: sheet.name })
        continue
      }
      const nameKey = sheet.name.trim().toLowerCase()
      const key = `${nameKey}|${intake.received_qty_unit}`
      const row = rows.get(key) ?? {
        name: sheet.name,
        unit: intake.received_qty_unit,
        total: 0n,
        unfinished: 0n,
        count: 0,
        exchange: 0,
      }
      const qty = toMilli(intake.received_qty)
      row.total += qty
      if (sheet.status !== 'COMPLETED') row.unfinished += qty
      row.count += 1
      const disposed = (ctx.world.deficiencies.get(sheet.id) ?? []).some(
        (item) =>
          item.follow_ups.some(
            (f) => f.method === 'RETURN' || f.method === 'EXCHANGE',
          ),
      )
      if (disposed) row.exchange += 1
      rows.set(key, row)
    }
    return {
      data: {
        rows: [...rows.values()]
          .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'))
          .map((row) => ({
            name: row.name,
            unit: row.unit,
            total_qty: fromMilli(row.total),
            sheet_count: row.count,
            unfinished_qty: fromMilli(row.unfinished),
            return_or_exchange_count: row.exchange,
          })),
        missing_qty_sheets: missing,
        note: 'NOT_INVENTORY',
      },
    }
  },

  'field.sheets.list': (ctx, args) => {
    requireRole(ctx, 'inspector')
    const query = args.query ?? {}
    const mine = query.assigned_to_me !== false
    const me = ctx.me().id
    const base = visible(ctx).filter(
      (sheet) =>
        sheet.status !== 'DRAFT' &&
        sheet.status !== 'CANCELLED' &&
        (!mine || sheet.assignee?.id === me) &&
        (!query.project_id || sheet.project_id === query.project_id) &&
        matchesFilters(ctx.world, me, sheet, {
          q: query.q as string | undefined,
        }),
    )
    const floorOf = (sheet: SheetDetail) => sheet.zone?.floor ?? null
    const byFloor = (sheet: SheetDetail) =>
      query.floor === undefined || query.floor === null
        ? true
        : query.floor === 'NONE'
          ? floorOf(sheet) === null
          : floorOf(sheet) === query.floor
    const chip = (sheet: SheetDetail, name: FieldView) =>
      name === 'WAITING'
        ? sheet.status === 'PENDING'
        : name === 'INCOMPLETE'
          ? sheet.status === 'IN_PROGRESS'
          : sheet.status === 'COMPLETED'
    const shown = base
      .filter(byFloor)
      .filter((sheet) => !query.view || chip(sheet, query.view as FieldView))
    const floors = new Map<string | null, number>()
    for (const sheet of base.filter(
      (item) => !query.view || chip(item, query.view as FieldView),
    )) {
      floors.set(floorOf(sheet), (floors.get(floorOf(sheet)) ?? 0) + 1)
    }
    const perChip = base.filter(byFloor)
    const page = paginate(
      shown
        .sort(
          (a, b) =>
            (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') ||
            a.id.localeCompare(b.id),
        )
        .map((sheet) =>
          fieldRow(
            ctx,
            sheet,
            ctx.world.project.name,
            ctx.world.project.lifecycle,
          ),
        ),
      args.query,
    )
    // 範圍＝「我的／全部」加專案與搜尋，不受狀態晶片與樓層影響（規格沒定，
    // 這是協調者待裁定的建議）。
    const improving = base
      .flatMap((sheet) => ctx.world.deficiencies.get(sheet.id) ?? [])
      .filter(
        (item) =>
          item.state === 'IMPROVING' &&
          item.follow_ups[0]?.photos.length === 0,
      )
    return {
      data: {
        ...page,
        header: {
          counts: {
            WAITING: perChip.filter((s) => chip(s, 'WAITING')).length,
            INCOMPLETE: perChip.filter((s) => chip(s, 'INCOMPLETE')).length,
            DONE: perChip.filter((s) => chip(s, 'DONE')).length,
          },
          floors: [...floors.entries()]
            .sort(([a], [b]) => compareFloors(a, b))
            .map(([floor, count]) => ({ floor, count })),
          needs_after_photos: improving.length,
        },
      },
    }
  },

  'field.sheets.get': (ctx, args) => {
    requireRole(ctx, 'inspector')
    const sheet = view(ctx, findSheet(ctx, pathParam(args, 'id')))
    const detail: FieldSheetDetail = {
      ...fieldRow(
        ctx,
        sheet,
        ctx.world.project.name,
        ctx.world.project.lifecycle,
      ),
      checklist: sheet.checklist,
      points: sheet.points,
      started_at: sheet.started_at,
      inspection_date: sheet.inspection_date,
      cancelled: sheet.cancelled,
      actual_inspector: sheet.actual_inspector,
      proxy_entry: sheet.proxy_entry,
      allowed_actions: sheet.allowed_actions,
      row_version: sheet.row_version,
      last_photo: sheet.last_photo,
    }
    return { data: detail }
  },

  'overdue_sheets.list': (ctx, args) => {
    requireRole(ctx, 'manager')
    const rows = visible(ctx)
      .filter((sheet) => sheet.overdue.is_overdue)
      .sort(
        (a, b) => b.overdue.days - a.overdue.days || a.id.localeCompare(b.id),
      )
      .map((sheet) => ({
        project_id: sheet.project_id,
        project_name: ctx.world.project.name,
        sheet_id: sheet.id,
        name: sheet.name,
        due_date: sheet.due_date!,
        overdue_days: sheet.overdue.days,
        status: sheet.status,
        assignee_name: sheet.assignee?.name_zh ?? null,
      }))
    return { data: paginate(rows, args.query) }
  },
} satisfies Record<string, Handler>
