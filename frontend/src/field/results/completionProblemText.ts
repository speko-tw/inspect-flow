import type { CheckProblem, Point } from './resultTypes'

/**
 * CMV-R09：整理完成前檢查要顯示的缺項。
 *
 * SHT completion-check 以歷史結果推導 `needs_refill`；舊 CMV API 的
 * `needs_reinspection` 仍可安全顯示。兩者遇到同檢查項目缺項時都合併，
 * 避免重複列出沒有額外操作的項目層級提示。
 */
export function visibleCompletionProblems(
  problems: CheckProblem[],
): CheckProblem[] {
  const isNeedsRefill = (kind: string) =>
    kind === 'needs_refill' || kind === 'needs_reinspection'
  const itemsWithPointProblems = new Set(
    problems.filter((p) => p.point_id).map((p) => p.item_id),
  )
  return problems.filter(
    (p) =>
      p.point_id ||
      !isNeedsRefill(p.kind) ||
      !itemsWithPointProblems.has(p.item_id),
  )
}

/** 沒有檢查項目的項目層級缺項，改用白話說明，不再借用檢查項目欄位。 */
export function itemProblemText(
  problem: CheckProblem,
  itemTitle: string,
): string {
  return problem.kind === 'needs_refill' ||
    problem.kind === 'needs_reinspection'
    ? `檢查表「${itemTitle}」因標準變更需要重新查核，請聯絡內業人員。`
    : `檢查表「${itemTitle}」的資料有誤，請聯絡內業人員處理。`
}

/** CMV-R18：完成前檢查不把後端 JSON Pointer 當畫面文案。 */
export function completionProblemFieldName(
  problem: CheckProblem,
  fields: Point['fields'],
): string {
  const path = problem.field ?? ''
  if (/^\/measurements(?:\/|$)/.test(path)) {
    return (
      fields.find((field) => field.id === problem.measurement_field_id)
        ?.name ?? '實測值'
    )
  }
  if (path === '/comment') return '註解'
  if (path === '/severity') return '嚴重度'
  if (path === '/na_reason') return '不適用原因'
  if (path === '/outcome') return '查核結果'
  return '資料'
}

/** 預檢靠穩定 id 對應輸入框；舊回應或已消失的欄位才退回群組。 */
export function completionProblemFocusPath(
  problem: CheckProblem,
  fields: Point['fields'],
): string {
  if (!problem.field?.startsWith('/measurements'))
    return problem.field || '/outcome'
  const index = fields.findIndex(
    (field) => field.id === problem.measurement_field_id,
  )
  return index >= 0 ? `/measurements/${index}/value` : '/measurements'
}
