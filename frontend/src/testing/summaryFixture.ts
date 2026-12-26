import fixture from '../sheets/fixtures/summary.get.response.json'

/**
 * 契約形狀的專案摘要回應（`/projects/{id}/workflow-summary`）。
 *
 * sheets 資料層在開發與測試會檢查回應形狀；各測試只要換專案與權限，
 * 其餘欄位（計數卡、矩陣、報告等）沿用契約 fixture。契約要求專案 id 是
 * uuid，所以 id 一律用 fixture 的，畫面上的路徑仍以路由參數為準。
 */
export function summaryResponse(
  overrides: Record<string, unknown> & {
    project?: Record<string, unknown>
  } = {},
): Record<string, unknown> {
  const base = structuredClone(fixture) as Record<string, unknown> & {
    project: Record<string, unknown>
  }
  // 舊測試還帶著已移除的欄位（計畫數、下一步…）；契約不認得的鍵直接丟掉。
  const known = Object.fromEntries(
    Object.entries(overrides).filter(([key]) => key in base),
  )
  return {
    ...base,
    ...known,
    project: {
      ...base.project,
      ...Object.fromEntries(
        Object.entries(overrides.project ?? {}).filter(
          ([key]) => key in base.project,
        ),
      ),
      id: base.project.id,
    },
  }
}
