import { TYPE_LABELS } from '../sheetFacts'
import type {
  ChecklistOut,
  InspectionType,
  OpenRow,
  SheetDetail,
} from '../../../sheets'

/** 單張表單沿用開單契約；數量依位置分開，避免重複加總（R27）。 */
export type OpenForm = OpenRow & { later: boolean }

/** 未知預設不自行填值；最近使用的類型與系統由資料層提供。 */
export function emptyForm(): OpenForm {
  return {
    name: '',
    inspection_type: 'INTAKE',
    checklist_id: '',
    system: { name: '' },
    arrival_date: new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Taipei',
    }).format(new Date()),
    locations: [],
    later: false,
  }
}

/** R31：只複製基本資料，絕不攜帶指派、查核結果或照片。 */
export function fromSheet(sheet: SheetDetail): OpenForm {
  return {
    ...emptyForm(),
    name: sheet.name,
    inspection_type: sheet.inspection_type,
    checklist_id: sheet.checklist.id,
    system: sheet.system,
    phase: sheet.phase,
    due_date: sheet.due_date,
    batch_id: sheet.batch?.id,
    location_text: sheet.location_text,
    arrival_date: sheet.intake?.arrival_date,
    delivery_no: sheet.intake?.delivery_no,
    storage_location: sheet.intake?.storage_location,
    received_qty_unit: sheet.intake?.received_qty_unit,
    ...sheet.test,
    locations: [
      {
        zone_id: sheet.zone?.id ?? null,
        received_qty: sheet.intake?.received_qty,
      },
    ],
    from_task_id: sheet.id,
  }
}

/** R97：切類型不撤回既有選擇，只替尚未選表者帶入預設。 */
export function selectType(
  form: OpenForm,
  type: InspectionType,
  checklists: ChecklistOut[],
): OpenForm {
  const next = {
    ...form,
    inspection_type: type,
    phase:
      type === 'BUILD' && form.phase === undefined
        ? ('DURING' as const)
        : form.phase,
  }
  return form.checklist_id
    ? next
    : selectChecklist(
        next,
        checklists.find((item) => item.inspection_type === type),
      )
}

/** AC94：只補未選的系統，手選值不隨檢查表預設改變。 */
export function selectChecklist(
  form: OpenForm,
  checklist?: ChecklistOut,
): OpenForm {
  return {
    ...form,
    checklist_id: checklist?.id ?? '',
    system: form.system.name.trim()
      ? form.system
      : (checklist?.default_system ?? checklist?.last_system ?? { name: '' }),
  }
}

/** 類型不同仍顯示已選的表，由使用者決定是否改選。 */
export function checklistTypeHint(
  form: OpenForm,
  checklists: ChecklistOut[],
): string | undefined {
  const selected = checklists.find((item) => item.id === form.checklist_id)
  return selected?.inspection_type &&
    selected.inspection_type !== form.inspection_type
    ? `這份表是「${TYPE_LABELS[selected.inspection_type]}」，請確認類型。`
    : undefined
}

/** 不送隱藏類型的資料，切換回來時仍保留使用者原輸入。 */
export function openRow(form: OpenForm): OpenRow {
  const { later, ...row } = form
  return {
    ...row,
    name: form.name.trim(),
    system: { ...form.system, name: form.system.name.trim() },
    due_date: form.due_date || null,
    phase: form.inspection_type === 'INTAKE' ? null : form.phase,
    assignee_id: later ? null : form.assignee_id || null,
    locations: form.locations.length
      ? form.locations.map((location) => ({
          zone_id: location.zone_id,
          received_qty:
            form.inspection_type === 'INTAKE'
              ? location.received_qty || null
              : null,
        }))
      : [{ zone_id: null }],
    arrival_date:
      row.inspection_type === 'INTAKE' ? row.arrival_date || null : null,
    delivery_no: row.inspection_type === 'INTAKE' ? row.delivery_no : null,
    batch_id: row.inspection_type === 'INTAKE' ? null : row.batch_id,
    storage_location:
      row.inspection_type === 'INTAKE' ? row.storage_location : null,
    received_qty_unit:
      row.inspection_type === 'INTAKE'
        ? row.received_qty_unit?.trim() || null
        : null,
    medium: row.inspection_type === 'TEST' ? row.medium : null,
    test_pressure: row.inspection_type === 'TEST' ? row.test_pressure : null,
  }
}

/** 指向可操作欄位的驗證訊息；伺服器仍會覆核全部規則。 */
export function validate(form: OpenForm, dispatch: boolean) {
  const errors: Record<string, string> = {}
  if (!form.checklist_id) errors.checklist_id = '請選檢查表。'
  if (!form.system.name.trim()) errors.system = '請填系統。'
  if (!form.name.trim()) errors.name = '請填分項名稱。'
  if (
    form.inspection_type === 'BUILD' &&
    !form.locations.some((location) => location.zone_id)
  ) {
    errors.locations = '施工查驗至少要選一個位置。'
  }
  if (form.locations.length > 50) {
    errors.locations = '一次最多建立 50 張，請減少位置。'
  }
  if (dispatch && !form.assignee_id) errors.assignee_id = '請選誰去查。'
  if (form.inspection_type === 'INTAKE') {
    const locations = form.locations.length
      ? form.locations
      : [{ received_qty: null }]
    locations.forEach((location, index) => {
      const qty = location.received_qty
      if (qty && (!/^\d{1,9}(\.\d{1,3})?$/.test(qty) || Number(qty) <= 0)) {
        errors[`qty-${index}`] = '數量須大於 0，整數最多 9 位、小數最多 3 位。'
      }
      if (Boolean(qty) !== Boolean(form.received_qty_unit?.trim())) {
        errors[`qty-${index}`] = '數量與單位要一起填寫或一起留空。'
        errors.received_qty_unit = '數量與單位要一起填寫或一起留空。'
      }
    })
  }
  return errors
}
