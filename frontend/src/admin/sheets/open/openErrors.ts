import { SheetsApiError } from '../../../sheets'

/**
 * 開單失敗的分類：欄位錯誤標在欄位上，對不到欄位的錯誤列在送出鈕上方，
 * 來源單已刪除另外處理，斷線與伺服器錯誤要說「還不確定」。
 * 後端可能回的錯誤路徑見 `inspection_planning_open.py`；這裡每一種都有出口，
 * 不得靜默（介面原則 12）。
 */
export type OpenFailure = {
  /** 欄位名稱（`errors[key]`）→ 欄位旁的說明。 */
  fields: Record<string, string>
  /**
   * 依列分的欄位錯誤（列號 0 起算；一次多張指到「第幾列、哪一欄」）。
   * 單張頁只有第 0 列，仍看 `fields`。
   */
  rowFields: Record<number, Record<string, string>>
  /** 對不到欄位的錯誤，列在送出鈕上方。 */
  unplaced: string[]
  /** 來源單已刪除：指到哪一列（0 起算），沒有就是 null。 */
  sourceGone: number | null
  /** 沒有明確被拒絕（斷線、逾時、伺服器錯誤）：單可能已建立。 */
  uncertain: boolean
  /**
   * 換新的冪等鍵再送才行（舊鍵已被別的內容或已復原的那批佔用）。
   * 這種情況舊鍵底下沒有這次內容建立的單，換鍵不會重複建立。
   */
  newKey: boolean
}

/** 頁面上有對應輸入控制項的欄位名稱（路徑第 4 段）。 */
const PLACED = new Set([
  'name',
  'checklist_id',
  'system',
  'assignee_id',
  'batch_id',
  'locations',
  'phase',
  'medium',
  'test_pressure',
  'arrival_date',
  'delivery_no',
  'storage_location',
  'received_qty_unit',
  'location_text',
  'due_date',
])

const FIELD_TEXT: Record<string, string> = {
  'field.required': '這欄必填。',
  'field.too_long': '字數太多，請縮短。',
  'inspection_task.invalid_project_item': '這份檢查表不能用，請重選。',
  'inspection_task.item_without_points': '這份檢查表沒有檢查項目。',
  'inspection_task.invalid_zone': '這個位置不能用，請重選。',
  'inspection_task.zone_required': '施工要選位置。',
  'inspection_task.invalid_batch': '這個批次不能用，請重選。',
  'inspection_task.invalid_assignee': '這個人不能被指派，請重選。',
  'inspection_task.field_not_allowed': '這個類型不用填這欄。',
  'inspection_task.qty_invalid': '數量與單位要一起填。',
}

/** 欄位旁的說明；沒有專用字就用通用句。 */
export const GENERIC_FIELD_TEXT = '請檢查這個欄位後再試一次。'

/** 先請再送一次；還是不行才要重新整理，而重新整理會清掉填好的內容。 */
const RETRY_THEN_REFRESH = (what: string) =>
  `${what}，請再送一次；還是不行，請先記下填的內容再重新整理頁面（填的內容會清掉）。`

const REASON_TEXT: Record<string, string> = {
  'project_inspection_item.inactive': '這份檢查表已停用，請改選別的檢查表。',
  'inspection_task.idempotency_conflict':
    '這次送出的內容和上次不同，請再送一次。',
  'inspection_task.open_request_undone':
    '上一批已經復原，請再送一次，會開成新的一批。',
  'inspection_task.batch_too_large': '一次最多 50 張，請減少位置。',
  'field.invalid': RETRY_THEN_REFRESH('送出的內容有誤'),
  'field.required': RETRY_THEN_REFRESH('送出的內容不完整'),
}

/** 沒有欄位可標時，依代碼與狀態寫成一句人話。 */
function reasonFor(code: string | undefined, status: number): string {
  if (code && REASON_TEXT[code]) return REASON_TEXT[code]
  if (status === 403) return '你沒有開單的權限，或專案已結案。'
  if (status === 404) return '找不到這個專案或資料，請回清單重新進入。'
  if (status === 409) return '資料剛被改過，請再送一次。'
  return '送出的內容有問題，請檢查後再試。'
}

export function classifyOpenFailure(
  caught: unknown,
  options: { multi?: boolean } = {},
): OpenFailure {
  const result: OpenFailure = {
    fields: {},
    rowFields: {},
    unplaced: [],
    sourceGone: null,
    uncertain: false,
    newKey: false,
  }
  if (!(caught instanceof SheetsApiError)) {
    // 斷線、逾時（含 SheetsTimeoutError）：不知道有沒有建立。
    result.uncertain = true
    return result
  }
  // 只有對「這次送出」有結論的 4xx（400、403、404、409、422…）算明確被拒絕。
  // 401（登入逾時，請求可能沒處理也可能已處理）、408、429 與 5xx、201 但
  // 本文讀不出來，一律當結果未知：保留暫存與冪等鍵，重新登入後仍可核對。
  if (
    caught.status < 400 ||
    caught.status >= 500 ||
    [401, 408, 429].includes(caught.status)
  ) {
    result.uncertain = true
    return result
  }
  result.newKey =
    caught.code === 'inspection_task.idempotency_conflict' ||
    caught.code === 'inspection_task.open_request_undone'
  const unplaced = new Set<string>()
  for (const field of caught.fields ?? []) {
    const segments = field.path.split('/')
    const name = segments[3]
    const row = Number(segments[2])
    if (name === 'from_task_id' && Number.isInteger(row)) {
      result.sourceGone = row
    } else if (name && PLACED.has(name)) {
      const key =
        name === 'locations' && segments[5] === 'received_qty'
          ? `qty-${segments[4]}`
          : name
      const text =
        name === 'system' &&
        caught.code === 'inspection_task.system_code_conflict'
          ? '這個系統代碼已經有別的系統在用，請改一個。'
          : (FIELD_TEXT[field.code] ?? GENERIC_FIELD_TEXT)
      result.fields[key] = text
      if (Number.isInteger(row)) (result.rowFields[row] ??= {})[key] = text
    } else {
      // 一次多張時指到「第幾列」，單張不加列號。
      const where =
        options.multi && Number.isInteger(row) ? `第 ${row + 1} 列：` : ''
      unplaced.add(where + reasonFor(field.code, caught.status))
    }
  }
  if (!caught.fields?.length)
    unplaced.add(reasonFor(caught.code, caught.status))
  result.unplaced = [...unplaced]
  return result
}
