import { HttpError, httpErrorMessage } from '../../../http'

/** 從查驗單清單或概況帶入時，網址最多帶幾張。 */
export const MAX_PRESET = 200

/** 網址帶入的單 id；超過上限的部分不收。 */
export function parsePreset(value: string | null): string[] {
  if (!value) return []
  return [...new Set(value.split(',').map((id) => id.trim()))]
    .filter(Boolean)
    .slice(0, MAX_PRESET)
}

/** `return` 只接受站內路徑，其他一律忽略（避免被帶去別的網站）。 */
export function safeReturn(value: string | null): string | null {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return null
  if (value.includes('\\')) return null
  return value
}

/** 建立失敗的白話說明；不認得的錯誤退回通用文案。 */
export function createErrorMessage(error: unknown): {
  message: string
  reload: boolean
} {
  if (error instanceof HttpError) {
    switch (error.code) {
      case 'report.level_mixed':
        return {
          message: '一份報告不能同時有自主檢查和抽查（驗），請改選。',
          reload: false,
        }
      case 'report.sheet_not_available':
        return {
          message:
            '有查驗單現在不能做報告（剛被作廢、或還沒完成）。請重新載入清單再選，這次沒有建立任何報告。',
          reload: true,
        }
      case 'report.batch_too_large':
        return {
          message: '一次最多做成 20 份報告，請分幾次選。',
          reload: false,
        }
      case 'report.template_unavailable':
        return {
          message: '報告樣板暫時不能用，請稍後再試或請管理者確認樣板。',
          reload: false,
        }
      case 'report.idempotency_conflict':
        return {
          message: '這組選取剛用不同的設定送出過。請重新載入清單再按一次。',
          reload: true,
        }
      case 'project.archived':
      case 'project.closed':
        return {
          message: '專案已結案或封存，不能再做新報告。',
          reload: false,
        }
    }
  }
  return { message: httpErrorMessage(error), reload: false }
}
