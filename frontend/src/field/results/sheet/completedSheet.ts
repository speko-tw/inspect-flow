import { resultsApi, type FieldSheetDetail } from '../../../sheets'
import type { FieldResultTable, FieldTaskDetail } from '../../api'
import type { NumericCondition } from '../../../ui/inspectionStandard'
import { NUMERIC_CONDITIONS } from '../../../ui/inspectionStandard'

/** 將新契約的欄位識別轉成既有更正表單的 view model，保留所有原始輸入。 */
function fieldsFor(
  fields: FieldSheetDetail['points'][number]['measurement_fields'],
) {
  return fields.map((field) => ({
    id: field.field_id,
    name: field.name,
    unit: field.unit,
    field_type:
      field.field_type === 'number' ? ('number' as const) : ('text' as const),
  }))
}

/** 完成後沿用受測的更正畫面，資料仍一律來自 SHT client。 */
export async function completedResults(id: string): Promise<FieldResultTable> {
  const table = await resultsApi.list(id)
  return {
    has_defects: table.has_defects,
    items: table.items.map((group) => ({
      item_id: group.item_id,
      title: group.title,
      item_status: 'COMPLETED',
      needs_reinspection: false,
      points: group.points.map((point) => ({
        ...point,
        measurement_fields: fieldsFor(point.measurement_fields),
        result: point.result
          ? {
              ...point.result,
              recorded_by: {
                name_zh: point.result.filled_by.name_zh,
                is_me: point.result.filled_by_me,
              },
            }
          : null,
      })),
    })),
  }
}

/** 已完成單的唯讀快照只提供更正頁會用到的欄位，沒有重新開放填寫。 */
export function completedTask(sheet: FieldSheetDetail): FieldTaskDetail {
  return {
    id: sheet.id,
    name: sheet.name,
    project_id: sheet.project_id,
    project_name: sheet.project_name,
    status: 'COMPLETED',
    dispatched_at: sheet.dispatched_at ?? '',
    project_lifecycle_state:
      sheet.project_lifecycle_state === 'ACTIVE'
        ? 'ACTIVE'
        : sheet.project_lifecycle_state === 'CLOSED'
          ? 'CLOSED'
          : 'ARCHIVED',
    location: {
      zone_name: sheet.zone?.name ?? null,
      location_text: sheet.location_text,
    },
    suggested_assignee: null,
    started_by: null,
    cancellation_reason: null,
    actual_inspector: sheet.actual_inspector,
    proxy_entry: sheet.proxy_entry,
    has_defects: sheet.progress.fail_count > 0,
    items: [
      {
        title: sheet.name,
        instruction: null,
        inspection_points: sheet.points.map((point) => ({
          sequence: point.sequence,
          title: point.title,
          instruction: point.instruction,
          text_standard: point.text_standard,
          numeric_standard:
            point.numeric_standard &&
            NUMERIC_CONDITIONS.includes(point.numeric_standard.condition)
              ? {
                  ...point.numeric_standard,
                  condition: point.numeric_standard
                    .condition as NumericCondition,
                  range_form:
                    point.numeric_standard.range_form === 'interval'
                      ? 'interval'
                      : 'tolerance',
                }
              : null,
          measurement_fields: fieldsFor(point.measurement_fields),
          evidence_requirements: [
            {
              evidence_type: 'photo',
              required: true,
              min_count: Math.max(1, point.min_photos),
              max_count: null,
            },
          ],
        })),
      },
    ],
  }
}
