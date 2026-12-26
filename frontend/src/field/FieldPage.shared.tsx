import { Badge } from '../ui/Badge'
import { compareFloors } from '../components/ChipFilter'
import { SHEET_STATUS_BADGES, overdueLabel } from '../ui/statusBadge'
import type { FieldSheet, FieldSheetQuery } from '../sheets'
import { ROUTES, routePath } from '../routes'

/** 查驗單清單和單頁共用的白話類型。 */
export const SHEET_TYPES = {
  INTAKE: '進料',
  BUILD: '施工',
  TEST: '測試',
} as const

/** 查詢只採用契約定義的條件，網址另外保留展開與返回位置。 */
export function fieldQuery(params: URLSearchParams): FieldSheetQuery {
  const view = params.get('view')
  return {
    assigned_to_me: params.get('scope') !== 'all',
    view:
      view === 'WAITING' || view === 'INCOMPLETE' || view === 'DONE'
        ? view
        : null,
    floor: params.get('floor') || null,
    q: params.get('q')?.trim() || null,
    project_id: params.get('project_id') || null,
    limit: 20,
  }
}

/** 單頁與填寫入口沿用清單條件，返回時不遺失篩選。 */
export function sheetPath(sheetId: string, search = ''): string {
  return routePath(ROUTES.fieldTask, { id: sheetId }) + search
}

/** 卡片與單頁沿用同一張狀態詞表與顏色。 */
export function SheetBadges({ sheet }: { sheet: FieldSheet }) {
  const key =
    sheet.status === 'CANCELLED'
      ? 'VOIDED'
      : sheet.status === 'COMPLETED' && sheet.deficiency.open > 0
        ? 'DEFICIENCY_OPEN'
        : sheet.status
  const status = SHEET_STATUS_BADGES[key]
  return (
    <>
      <Badge variant={status.variant}>{status.label}</Badge>
      {sheet.overdue.is_overdue && (
        <Badge variant="danger">{overdueLabel(sheet.overdue.days)}</Badge>
      )}
      {sheet.project_lifecycle_state !== 'ACTIVE' && (
        <Badge>
          {sheet.project_lifecycle_state === 'ARCHIVED'
            ? '專案已封存'
            : '專案已結案'}
        </Badge>
      )}
    </>
  )
}

/** 地下、地上、屋頂（含 PH）、自然序字串、無樓層的共同排序。 */
export function orderFloors(a: string | null, b: string | null): number {
  if (a === null) return b === null ? 0 : 1
  if (b === null) return -1
  return compareFloors(a, b)
}
