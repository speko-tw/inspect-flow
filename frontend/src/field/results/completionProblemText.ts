import type { CheckProblem, Point } from './resultTypes'

/**
 * CMV-R09：整理完成前檢查要顯示的缺項。
 *
 * 後端會替「待重查」的查核項目另列一筆沒有檢查項目的缺項
 * （`needs_reinspection`）。該旗標在項目內每個檢查項目都有新結果時
 * 才由伺服器清除，所以只要同一項目還有檢查項目缺項，這一筆就與下方
 * 各檢查項目的缺項重複，且沒有對應動作，合併掉不顯示。
 */
export function visibleCompletionProblems(
  problems: CheckProblem[],
): CheckProblem[] {
  const itemsWithPointProblems = new Set(
    problems.filter((p) => p.point_id).map((p) => p.item_id),
  )
  return problems.filter(
    (p) =>
      p.point_id ||
      p.kind !== 'needs_reinspection' ||
      !itemsWithPointProblems.has(p.item_id),
  )
}

/** 沒有檢查項目的項目層級缺項，改用白話說明，不再借用檢查項目欄位。 */
export function itemProblemText(
  problem: CheckProblem,
  itemTitle: string,
): string {
  return problem.kind === 'needs_reinspection'
    ? `查核項目「${itemTitle}」因標準變更需要重新查核，請聯絡內業人員。`
    : `查核項目「${itemTitle}」的資料有誤，請聯絡內業人員處理。`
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
