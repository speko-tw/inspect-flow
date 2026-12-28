import { HttpError } from '../../http'
import { projectLockLabel } from '../../projects/lifecycle'
import type { FieldInspectionResult } from '../api'
import type { Point } from './resultTypes'

/** 無障礙動作名稱：帶上檢查項目號與標題，讓讀屏使用者分得出是哪一項。 */
export function pointActionLabel(
  action: string,
  point: Point | undefined,
): string {
  return `${action}，檢查項目 ${point?.sequence}：${point?.title}`
}

/** CMV-R22：完成端點依 Unicode 字元數驗證代登姓名長度。 */
export const ACTUAL_INSPECTOR_MAX_CHARACTERS = 100
/** 代登下拉中「外部人員」的選項值；其餘選項值是 ProjectMember id。 */
export const EXTERNAL_CHOICE = '__external__'

/** 頁面開著時專案被結案或封存：內容沒存，說明原因與下一步（DOM-R94）。 */
export function lockedMessage(cause: unknown): string | null {
  const label = projectLockLabel(cause instanceof HttpError && cause.code)
  return label
    ? `${label}，這次沒有儲存，你填寫的內容仍保留在畫面上。請聯絡專案經理恢復專案後再送出。`
    : null
}

/** 把長句拆成多段書寫，維持單行不超過行寬。 */
function joinCopy(...parts: string[]) {
  return parts.join('')
}

/** 結果區共用的固定文案。 */
export const resultCopy = {
  loadError: joinCopy('無法載入查核結果，', '請重新整理後再試。'),
  conflictError: joinCopy(
    '這個檢查項目已被其他人修改，',
    '請重新載入後再作答。',
  ),
  saveError: joinCopy(
    '無法儲存，請稍後再試；',
    '你填寫的內容仍保留在畫面上。',
  ),
  completionNotice: '查驗已完成。',
  oldTask: joinCopy(
    '這張舊查驗單在逐項結果功能上線前已完成，',
    '沒有逐項結果可供查看。',
  ),
  unsavedError: joinCopy(
    '本項有未儲存的修改。請先儲存，',
    '或重新載入後捨棄。',
  ),
  // T25-1：一句講完，細節留給更正頁。
  confirmation: '完成後不能重開，之後只能逐項更正，並會留下紀錄。',
} as const

/** 判定的白話名稱。 */
export function resultLabel(outcome: FieldInspectionResult['outcome']) {
  return { PASS: '符合', FAIL: '不符合', NA: '不適用' }[outcome]
}

/** UDS-R31：判定徽章必有 ✓／✗／– 前綴，不單靠顏色。 */
export function resultBadgeText(outcome: FieldInspectionResult['outcome']) {
  return `${{ PASS: '✓', FAIL: '✗', NA: '–' }[outcome]} ${resultLabel(outcome)}`
}

/** 嚴重度的白話名稱；沒有嚴重度時回空字串。 */
export function severityLabel(severity: FieldInspectionResult['severity']) {
  if (!severity) return ''
  return { MINOR: '輕微', MODERATE: '一般', SEVERE: '嚴重' }[severity]
}
