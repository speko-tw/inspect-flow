// 開單相關的假資料處理器（端點 11～14）：展開位置、原子建立、冪等與復原。

import type {
  DispatchBatchRequest,
  DuplicateCheckRequest,
  OpenBatchRequest,
  OpenBatchResponse,
  UndoBatchRequest,
} from '../../types'
import type { HttpFieldError } from '../../../http'
import {
  emit,
  fail,
  idempotent,
  notFound,
  requireRole,
  view,
  type Ctx,
  type Handler,
} from '../support'
import { summarize as summary } from '../rules'
import { createSheet, nextId, personRef } from '../world'
import type { Person, World } from '../world'

const fold = (text: string) => text.trim().toLowerCase()
const OPEN_STATUSES = ['DRAFT', 'PENDING', 'IN_PROGRESS']

/** 指派人須是同專案、具查核人員以上角色的成員（SHT-R28）。 */
export function assignable(
  world: World,
  id: string | null | undefined,
): Person | null {
  const person = world.people.find((item) => item.id === id)
  return person && person.role !== 'viewer' && person.is_active !== false
    ? person
    : null
}

function checkQty(
  fields: HttpFieldError[],
  base: string,
  qty: string | null | undefined,
  unit: string | null | undefined,
  type: string,
): void {
  if (type !== 'INTAKE') {
    if (qty)
      fields.push({ path: base, code: 'inspection_task.field_not_allowed' })
    return
  }
  if (Boolean(qty) !== Boolean(unit)) {
    fields.push({ path: base, code: 'inspection_task.qty_invalid' })
  }
}

function validateRows(ctx: Ctx, body: OpenBatchRequest): HttpFieldError[] {
  const fields: HttpFieldError[] = []
  const { world } = ctx
  body.rows.forEach((row, r) => {
    const checklist = world.checklists.find(
      (item) => item.id === row.checklist_id,
    )
    if (checklist && !checklist.is_active)
      fail(409, 'project_inspection_item.inactive')
    if (!checklist || checklist.points.length === 0) {
      fields.push({
        path: `/rows/${r}/checklist_id`,
        code: 'inspection_task.invalid_project_item',
      })
    }
    if (body.mode === 'DISPATCH') {
      if (!row.assignee_id) {
        fields.push({ path: `/rows/${r}/assignee_id`, code: 'field.required' })
      } else if (!assignable(world, row.assignee_id)) {
        fields.push({
          path: `/rows/${r}/assignee_id`,
          code: 'inspection_task.invalid_assignee',
        })
      }
    }
    if (
      row.batch_id &&
      !world.batches.some((item) => item.id === row.batch_id)
    ) {
      fields.push({
        path: `/rows/${r}/batch_id`,
        code: 'inspection_task.invalid_batch',
      })
    }
    // 後端：來源單不存在（已刪除）回 /rows/N/from_task_id 欄位錯誤。
    if (
      row.from_task_id &&
      !world.sheets.some((item) => item.id === row.from_task_id)
    ) {
      fields.push({
        path: `/rows/${r}/from_task_id`,
        code: 'field.invalid',
      })
    }
    if (row.inspection_type === 'INTAKE' && row.phase) {
      fields.push({ path: `/rows/${r}/phase`, code: 'field.invalid' })
    }
    if (row.inspection_type !== 'INTAKE') {
      for (const key of [
        'arrival_date',
        'delivery_no',
        'storage_location',
      ] as const) {
        if (row[key]) {
          fields.push({
            path: `/rows/${r}/${key}`,
            code: 'inspection_task.field_not_allowed',
          })
        }
      }
    }
    if (row.inspection_type !== 'TEST') {
      for (const key of ['medium', 'test_pressure'] as const) {
        if (row[key]) {
          fields.push({
            path: `/rows/${r}/${key}`,
            code: 'inspection_task.field_not_allowed',
          })
        }
      }
    }
    row.locations.forEach((location, l) => {
      const base = `/rows/${r}/locations/${l}`
      if (location.zone_id === null) {
        if (row.inspection_type === 'BUILD') {
          fields.push({
            path: `${base}/zone_id`,
            code: 'inspection_task.zone_required',
          })
        }
        if (row.locations.length > 1) {
          fields.push({ path: `${base}/zone_id`, code: 'field.invalid' })
        }
      } else {
        const zone = world.zones.find((item) => item.id === location.zone_id)
        if (!zone || !zone.is_active) {
          fields.push({
            path: `${base}/zone_id`,
            code: 'inspection_task.invalid_zone',
          })
        }
        const repeated = row.locations.findIndex(
          (other) => other.zone_id === location.zone_id,
        )
        if (repeated !== l) {
          fields.push({ path: `${base}/zone_id`, code: 'field.invalid' })
        }
      }
      checkQty(
        fields,
        `${base}/received_qty`,
        location.received_qty,
        row.received_qty_unit,
        row.inspection_type,
      )
    })
  })
  return fields
}

export const open = {
  'sheets.create_batch': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const body = args.body as unknown as OpenBatchRequest
    return idempotent(
      ctx,
      'SHEET_OPEN',
      args,
      () => {
        const requested = body.rows.reduce(
          (sum, row) => sum + row.locations.length,
          0,
        )
        if (requested > 50) {
          fail(422, 'inspection_task.batch_too_large', {
            details: { limit: 50, requested },
          })
        }
        const fields = validateRows(ctx, body)
        if (fields.length > 0) {
          fail(422, 'request.validation_failed', { fields })
        }
        const groupId = nextId(ctx.world, 'group')
        const me = ctx.me()
        const items: OpenBatchResponse['items'] = []
        body.rows.forEach((row, r) => {
          const checklist = ctx.world.checklists.find(
            (item) => item.id === row.checklist_id,
          )!
          row.locations.forEach((location, l) => {
            const stored = createSheet(ctx.world, {
              name: row.name.trim(),
              type: row.inspection_type,
              system: {
                name: row.system.name.trim(),
                code: row.system.code ?? null,
              },
              checklist,
              zoneId: location.zone_id,
              status: body.mode === 'DISPATCH' ? 'PENDING' : 'DRAFT',
              assignee: assignable(ctx.world, row.assignee_id),
              phase: row.phase ?? undefined,
              dueOffsetDays: null,
              batchId: row.batch_id ?? null,
              locationText: row.location_text ?? null,
              intake:
                row.inspection_type === 'INTAKE'
                  ? {
                      arrival_date: row.arrival_date ?? null,
                      delivery_no: row.delivery_no ?? null,
                      storage_location: row.storage_location ?? null,
                      received_qty: location.received_qty ?? null,
                      received_qty_unit: row.received_qty_unit ?? null,
                    }
                  : undefined,
              test:
                row.inspection_type === 'TEST'
                  ? {
                      medium: row.medium ?? null,
                      test_pressure: row.test_pressure ?? null,
                    }
                  : undefined,
              creationGroupId: groupId,
              dispatchedBy: me,
            })
            if (row.due_date) stored.due_date = row.due_date
            stored.created_at = ctx.world.clock.now
            if (body.mode === 'DISPATCH') {
              stored.dispatched_at = ctx.world.clock.now
            }
            emit(ctx, stored.id, 'inspection_task.created', {
              creation_group_id: groupId,
              from_task_id: row.from_task_id ?? null,
            })
            if (body.mode === 'DISPATCH') {
              emit(ctx, stored.id, 'inspection_task.dispatched', {
                assignee: stored.assignee?.name_zh ?? null,
              })
            }
            items.push({
              row_index: r,
              location_index: l,
              sheet: summary(view(ctx, stored)),
            })
          })
        })
        const data: OpenBatchResponse = {
          creation_group_id: groupId,
          mode: body.mode,
          count: items.length,
          items,
        }
        return { status: 201, data }
      },
      'inspection_task.idempotency_conflict',
    )
  },

  'sheets.check_duplicates': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const body = args.body as unknown as DuplicateCheckRequest
    return {
      data: {
        items: body.items.map((probe, index) => ({
          index,
          matches: ctx.world.sheets
            .filter(
              (sheet) =>
                OPEN_STATUSES.includes(sheet.status) &&
                fold(sheet.name) === fold(probe.name) &&
                (sheet.zone?.id ?? null) === (probe.zone_id ?? null),
            )
            .map((sheet) => ({
              id: sheet.id,
              status: sheet.status,
              assignee_name: sheet.assignee?.name_zh ?? null,
              created_at: sheet.created_at,
            })),
        })),
      },
    }
  },

  'sheets.dispatch_batch': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const body = args.body as unknown as DispatchBatchRequest
    const assignee = assignable(ctx.world, body.assignee_id)
    if (!assignee) {
      fail(422, 'request.validation_failed', {
        fields: [
          { path: '/assignee_id', code: 'inspection_task.invalid_assignee' },
        ],
      })
    }
    const targets = body.task_ids.map((id) =>
      ctx.world.sheets.find((sheet) => sheet.id === id),
    )
    const blocked = body.task_ids.filter(
      (_, index) => targets[index]?.status !== 'DRAFT',
    )
    if (blocked.length > 0) {
      fail(409, 'inspection_task.invalid_transition', {
        details: { task_ids: blocked },
      })
    }
    const me = ctx.me()
    const items = targets.map((sheet) => {
      const stored = sheet!
      stored.status = 'PENDING'
      stored.assignee = personRef(assignee)
      stored.dispatched_at = ctx.world.clock.now
      stored.row_version += 1
      ctx.world.dispatchedBy.set(stored.id, me.id)
      emit(ctx, stored.id, 'inspection_task.dispatched', {
        assignee: assignee.name_zh,
      })
      return summary(view(ctx, stored))
    })
    return { data: { items } }
  },

  'sheets.undo_batch': (ctx, args) => {
    requireRole(ctx, 'engineer')
    const body = args.body as unknown as UndoBatchRequest
    const group = ctx.world.sheets.filter(
      (sheet) => sheet.creation_group_id === body.creation_group_id,
    )
    if (group.length === 0 && !ctx.world.undone.has(body.creation_group_id)) {
      return notFound()
    }
    const blocked = group.flatMap((sheet) => {
      const detail = view(ctx, sheet)
      if (sheet.status === 'COMPLETED') {
        return [{ task_id: sheet.id, reason: 'COMPLETED' }]
      }
      if (sheet.status === 'CANCELLED') {
        return [{ task_id: sheet.id, reason: 'CANCELLED' }]
      }
      if (detail.has_record) {
        return [{ task_id: sheet.id, reason: 'HAS_RECORD' }]
      }
      if (sheet.status === 'IN_PROGRESS') {
        return [{ task_id: sheet.id, reason: 'STARTED' }]
      }
      return []
    })
    if (blocked.length > 0) {
      fail(409, 'inspection_task.undo_blocked', { details: { blocked } })
    }
    ctx.world.sheets = ctx.world.sheets.filter(
      (sheet) => sheet.creation_group_id !== body.creation_group_id,
    )
    ctx.world.undone.add(body.creation_group_id)
    for (const sheet of group) {
      ctx.world.events.delete(sheet.id)
    }
    // 該次開單的冪等紀錄改標「已復原」，同鍵重送回 open_request_undone。
    for (const [scope, record] of ctx.world.idempotency) {
      const data = record.data as { creation_group_id?: string } | undefined
      if (data?.creation_group_id === body.creation_group_id) {
        ctx.world.idempotency.set(scope, {
          ...record,
          data: { undone: true, creation_group_id: body.creation_group_id },
        })
      }
    }
    return {}
  },
} satisfies Record<string, Handler>
