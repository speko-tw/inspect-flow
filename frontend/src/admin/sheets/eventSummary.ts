import type { SheetEvent } from '../../sheets'
import {
  METHOD_LABELS,
  SEVERITY_LABELS,
  STATE_LABELS,
} from '../../deficiencies/copy'
import { resultLabel } from '../../field/results/resultCopy'
import { STATUS_LABELS, TYPE_LABELS } from './sheetFacts'

type Summary = SheetEvent['summary']
type Formatter = (summary: Summary) => string

const FIELD_LABELS: Record<string, string> = {
  name: '分項名稱',
  system: '系統',
  phase: '時機',
  due_date: '預定完成日',
  batch_id: '批次',
  zone_id: '位置',
  location_text: '位置補充',
  arrival_date: '進場日',
  delivery_no: '送貨單號',
  received_qty: '進貨數量',
  received_qty_unit: '單位',
  storage_location: '存放地點',
  medium: '測試介質',
  test_pressure: '測試壓力',
  inspection_date: '實際檢查日',
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

/** 自由輸入不翻譯；純識別碼或空值沒有可讀意義，不當成名稱。 */
function text(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return ''
  return /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value.trim())
    ? ''
    : value
}

/** 列舉僅接受用語表自己的鍵，未知代碼與原型屬性都不回退原字串。 */
function label(labels: Readonly<Record<string, string>>, value: unknown) {
  return typeof value === 'string' && Object.hasOwn(labels, value)
    ? labels[value]
    : ''
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : null
}

function atPoint(action: string, summary: Summary) {
  const point = text(summary.point_title)
  return point ? `${action}：${point}` : action
}

function withReason(action: string, summary: Summary) {
  const reason = text(summary.reason)
  return reason ? `${action}，原因：${reason}` : action
}

function changed(action: string, summary: Summary) {
  const names = Object.entries(record(summary.changed)).flatMap(
    ([key, value]) => {
      const name = label(FIELD_LABELS, key)
      const pair = record(value)
      return name && JSON.stringify(pair.from) !== JSON.stringify(pair.to)
        ? [name]
        : []
    },
  )
  return names.length ? `${action}：${names.join('、')}` : action
}

function rename(subject: string, summary: Summary) {
  const from = text(summary.from)
  const to = text(summary.to)
  if (from && to && from !== to) return `${subject}從「${from}」改為「${to}」`
  return to ? `修改${subject}：${to}` : `修改${subject}`
}

function overwritten(summary: Summary) {
  const previous = record(summary.previous)
  const fields: string[] = []
  const outcome = previous.outcome
  if (outcome === 'PASS' || outcome === 'FAIL' || outcome === 'NA')
    fields.push(resultLabel(outcome))
  else if (Object.hasOwn(previous, 'outcome')) fields.push('判定')
  const severity = label(SEVERITY_LABELS, previous.severity)
  if (severity) fields.push(severity)
  else if (Object.hasOwn(previous, 'severity')) fields.push('嚴重度')
  for (const [key, name] of [
    ['measurements', '實測值'],
    ['comment', '備註'],
    ['na_kind', '不適用種類'],
    ['na_reason', '不適用原因'],
  ]) {
    if (Object.hasOwn(previous, key)) fields.push(name)
  }
  const action = atPoint('修改檢查結果', summary)
  return fields.length ? `${action}（前一版：${fields.join('、')}）` : action
}

const CORRECTIONS: Record<string, string> = {
  TASK_META: '更正基本資料',
  RESULT: '更正檢查結果',
  PHOTO_CAPTION: '更正照片說明',
  PHOTO_FIELD_VERSION: '更正現場照片',
}

// SHT-R52：與後端摘要白名單逐項對照，只讀各事件有意義的欄位。
const FORMATTERS: Record<string, Formatter> = {
  'inspection_task.created': (s) => {
    const details = [label(TYPE_LABELS, s.inspection_type), text(s.system)]
      .filter(Boolean)
      .join('・')
    return details ? `開查驗單（${details}）` : '開查驗單'
  },
  'inspection_task.dispatched': (s) =>
    text(s.assignee) ? `派給 ${text(s.assignee)}` : '派出查驗單',
  'inspection_task.assigned': (s) => {
    const from = text(s.from)
    const to = text(s.to)
    if (from && to && from !== to) return `從 ${from} 改派給 ${to}`
    return to ? `派給 ${to}` : '調整指派'
  },
  'inspection_task.cancelled': (s) => {
    const status = label(STATUS_LABELS, s.from_status)
    return withReason(status ? `作廢查驗單（原為${status}）` : '作廢查驗單', s)
  },
  'inspection_task.restored': (s) => {
    const status = label(STATUS_LABELS, s.status)
    return status ? `恢復查驗單（${status}）` : '恢復查驗單'
  },
  'inspection_task.deleted': (s) => {
    const status = label(STATUS_LABELS, s.status)
    return status ? `刪除查驗單（${status}）` : '刪除查驗單'
  },
  'inspection_task.renamed': (s) => rename('分項名稱', s),
  'inspection_task.location_updated': (s) => rename('位置補充', s),
  'inspection_task.corrected': (s) =>
    withReason(label(CORRECTIONS, s.target_type) || '更正查驗單', s),
  'inspection_task.updated': (s) => changed('修改基本資料', s),
  'inspection_task.basics_corrected': (s) =>
    withReason(changed('更正基本資料', s), s),
  'inspection_task.bulk_na': (s) => {
    const total = count(s.point_count)
    const discarded = count(s.discarded_draft_count)
    return (
      '批次設為不適用' +
      (total === null ? '' : `：${total} 項`) +
      (discarded ? `，清除 ${discarded} 項暫存` : '')
    )
  },
  'inspection_task.checklist_applied': (s) => {
    const total = count(s.changed_point_count)
    return (
      '更新檢查表' +
      (total === null ? '' : `：${total} 項異動`) +
      (s.reinspect === true ? '，重新查核' : '')
    )
  },
  'inspection_result.overwritten': overwritten,
  'inspection_result.deficiency_registered': (s) => {
    const severity = label(SEVERITY_LABELS, s.severity)
    const description = text(s.description)
    return (
      atPoint('新增缺失', s) +
      (severity ? `（${severity}）` : '') +
      (description && !text(s.point_title) && !severity ? '：' : '') +
      description
    )
  },
  'inspection_result.follow_up_registered': (s) => {
    const state = label(STATE_LABELS, s.state)
    const method = label(METHOD_LABELS, s.method)
    const photos = count(s.photo_count)
    return (
      atPoint('處理缺失', s) +
      (state ? `，${state}` : '') +
      (method ? `（${method}）` : '') +
      (photos ? `，照片 ${photos}\u00a0張` : '')
    )
  },
}

/** 摘要契約完整清單；測試與後端對照，新增事件時不能默默漏譯。 */
export const SHEET_EVENT_SUMMARY_TYPES = Object.keys(FORMATTERS)

const ACTIONS: Record<string, string> = {
  'inspection_task.started': '開始填寫',
  'inspection_task.completed': '完成查驗',
  'inspection_result.corrected': '更正檢查結果',
  'evidence.field_replaced': '替換現場照片',
}

/** 內業與現場共用白話摘要；未知事件不顯示任意內容或英文代碼。 */
export function sheetEventSummary(
  event: Pick<SheetEvent, 'event_type' | 'summary'>,
): string {
  if (Object.hasOwn(FORMATTERS, event.event_type))
    return FORMATTERS[event.event_type](record(event.summary))
  return label(ACTIONS, event.event_type) || '更新查驗單'
}
