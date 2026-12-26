// PATCH 與完成後更正共用類型、位置及數量規則；先驗完整候選值才寫入。
import type { HttpFieldError } from '../../../http'
import type { SheetDetail, SheetPatch } from '../../types'
import type { Ctx } from '../support'
import { fail } from '../support'

/** 省略保留原值；null 只清可空欄位（SHT-R07、R54）。 */
export function validateBasics(
  ctx: Ctx,
  sheet: SheetDetail,
  body: Partial<SheetPatch>,
  prefix = '',
): void {
  const fields: HttpFieldError[] = []
  const bad = (key: string, code = 'field.invalid') =>
    fields.push({ path: `${prefix}/${key}`, code })
  for (const key of ['name', 'system'] as const) {
    if (body[key] === null) bad(key, 'field.required')
  }
  for (const key of [
    'arrival_date',
    'delivery_no',
    'storage_location',
    'received_qty',
    'received_qty_unit',
  ] as const) {
    if (body[key] != null && sheet.inspection_type !== 'INTAKE')
      bad(key, 'inspection_task.field_not_allowed')
  }
  for (const key of ['medium', 'test_pressure'] as const) {
    if (body[key] != null && sheet.inspection_type !== 'TEST')
      bad(key, 'inspection_task.field_not_allowed')
  }
  if (body.phase != null && sheet.inspection_type === 'INTAKE')
    bad('phase', 'inspection_task.field_not_allowed')
  if (body.zone_id !== undefined) {
    const zone = ctx.world.zones.find((z) => z.id === body.zone_id)
    if (body.zone_id === null && sheet.inspection_type === 'BUILD')
      bad('zone_id', 'inspection_task.zone_required')
    else if (body.zone_id !== null && (!zone || !zone.is_active))
      bad('zone_id', 'inspection_task.invalid_zone')
  }
  if (
    body.batch_id != null &&
    !ctx.world.batches.some((b) => b.id === body.batch_id)
  )
    bad('batch_id', 'inspection_task.invalid_batch')
  if (sheet.intake) {
    const qty =
      body.received_qty === undefined
        ? sheet.intake.received_qty
        : body.received_qty
    const unit =
      body.received_qty_unit === undefined
        ? sheet.intake.received_qty_unit
        : body.received_qty_unit
    if ((qty !== null) !== (unit !== null))
      bad(
        body.received_qty !== undefined ? 'received_qty' : 'received_qty_unit',
        'inspection_task.qty_invalid',
      )
  }
  if (fields.length) fail(422, 'request.validation_failed', { fields })
}
