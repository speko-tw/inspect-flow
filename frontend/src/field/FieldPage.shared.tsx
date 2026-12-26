import { Badge } from '../ui/Badge'
import { SHEET_STATUS_BADGES, overdueLabel } from '../ui/statusBadge'
import type { FieldSheet, FieldSheetQuery } from '../sheets'
import { ROUTES, routePath } from '../routes'

/** 查驗單清單和單頁共用的白話類型。 */
export const SHEET_TYPES = {
  INTAKE: '進料',
  BUILD: '施工',
  TEST: '試驗',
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
  function key(value: string | null): [number, number] {
    if (value === null) return [4, 0]
    const text = value.trim().toUpperCase()
    const basement = /^B(\d+)F?$/.exec(text)
    if (basement) return [0, -Number(basement[1])]
    const level = /^(\d+)F?$/.exec(text)
    if (level) return [1, Number(level[1])]
    if (/^(RF|R|屋頂|PH)$/.test(text)) return [2, 0]
    return [3, 0]
  }
  const [groupA, levelA] = key(a)
  const [groupB, levelB] = key(b)
  return (
    groupA - groupB ||
    levelA - levelB ||
    (a ?? '').localeCompare(b ?? '', 'zh-Hant', { numeric: true })
  )
}
