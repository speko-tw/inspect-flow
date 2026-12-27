import { newIdempotencyKey } from '../../../field/uploadQueue/idempotencyKey'
import type { ChecklistOut, InspectionType } from '../../../sheets'
import { filledPointRows } from '../../templates/batchRows'
import { createBlankPointRow } from '../../templates/pointRowIdentity'
import { fromPoint, reconcileRows, toPoints, type EditorRow } from './model'

/** 編輯頁上和儲存有關的全部內容；兩份內容（我的／對方的）用同一個形狀比對。 */
export interface FormState {
  title: string
  inspectionType: InspectionType | ''
  system: string
  instruction: string
  rows: EditorRow[]
}

export type Choice = 'mine' | 'theirs'

export interface ConflictItem {
  key: string
  label: string
  mine: string
  theirs: string
  /** 誰改過：只有對方、只有我、雙方都改（雙方都改一定要使用者自己選）。 */
  changedBy: 'theirs' | 'mine' | 'both'
}

const TYPE_LABELS: Record<string, string> = {
  INTAKE: '進料',
  BUILD: '施工',
  TEST: '測試',
}
const EMPTY = '（空白）'

/** 把資料層的檢查表還原成編輯頁的內容；載入與「用對方的」共用。 */
export function formFromRecord(record: ChecklistOut): FormState {
  return {
    title: record.title,
    inspectionType: record.inspection_type ?? '',
    system: record.default_system?.name ?? '',
    instruction: record.instruction ?? '',
    rows: reconcileRows(record.inspection_points?.map(fromPoint) ?? []),
  }
}

/** 內容快照：相同內容一定相同字串（項目用身分與內容比對，不受空白尾列影響）。 */
export function snapshotOf(form: FormState): string {
  return JSON.stringify([
    form.title,
    form.inspectionType,
    form.system,
    form.instruction,
    toPoints(form.rows),
  ])
}

const pointId = (row: EditorRow) => row.serverId ?? row.id
const pointKey = (row: EditorRow) => JSON.stringify(toPoints([row]))

/** 一個項目寫成一行白話：名稱、判定與標準、實測欄數、照片張數。 */
export function describePoint(row: EditorRow): string {
  const judgment =
    row.judgment === 'numeric'
      ? `數值標準 ${row.standard}`
      : row.judgment === 'text'
        ? `文字標準 ${row.standard}`
        : '不設標準'
  const fields = row.fields.length
    ? `實測 ${row.fields.map((field) => field.name || '未命名').join('、')}`
    : '沒有實測欄'
  return [
    row.title.trim() || '（未命名）',
    judgment,
    fields,
    `照片至少 ${row.photos || '1'} 張`,
  ].join('｜')
}

function fieldItems(
  base: FormState,
  mine: FormState,
  theirs: FormState,
): { items: ConflictItem[]; same: string[] } {
  const defs: Array<[string, string, (form: FormState) => string]> = [
    ['title', '檢查表名稱', (form) => form.title],
    [
      'type',
      '預設類型',
      (form) => TYPE_LABELS[form.inspectionType] ?? '尚未設定',
    ],
    ['system', '預設系統', (form) => form.system || '不限系統（通用）'],
    ['instruction', '說明', (form) => form.instruction],
  ]
  const items: ConflictItem[] = []
  const same: string[] = []
  for (const [key, label, read] of defs) {
    const [b, m, t] = [read(base), read(mine), read(theirs)]
    if (m === t) {
      same.push(label)
      continue
    }
    items.push({
      key: `field:${key}`,
      label,
      mine: m || EMPTY,
      theirs: t || EMPTY,
      changedBy: m === b ? 'theirs' : t === b ? 'mine' : 'both',
    })
  }
  return { items, same }
}

/**
 * 三方比對（開啟時的版本、我的、對方的）：兩份不一樣的欄位與項目逐項列出，
 * 並標示是誰改的；一樣的收成「其他都一樣」。
 */
export function diffForms(
  base: FormState,
  mine: FormState,
  theirs: FormState,
) {
  const { items, same } = fieldItems(base, mine, theirs)
  const baseRows = new Map(
    (filledPointRows(base.rows) as EditorRow[]).map((row) => [
      pointId(row),
      row,
    ]),
  )
  const mineRows = new Map(
    (filledPointRows(mine.rows) as EditorRow[]).map((row) => [
      pointId(row),
      row,
    ]),
  )
  const theirRows = new Map(
    (filledPointRows(theirs.rows) as EditorRow[]).map((row) => [
      pointId(row),
      row,
    ]),
  )
  const ids = [...new Set([...theirRows.keys(), ...mineRows.keys()])]
  let sameCount = 0
  for (const id of ids) {
    const [m, t, b] = [mineRows.get(id), theirRows.get(id), baseRows.get(id)]
    const mk = m ? pointKey(m) : null
    const tk = t ? pointKey(t) : null
    const bk = b ? pointKey(b) : null
    if (mk === tk) {
      sameCount += 1
      continue
    }
    items.push({
      key: `point:${id}`,
      label: `項目「${(t ?? m)!.title.trim() || '未命名'}」`,
      mine: m ? describePoint(m) : '（沒有這個項目）',
      theirs: t ? describePoint(t) : '（沒有這個項目）',
      changedBy: mk === bk ? 'theirs' : tk === bk ? 'mine' : 'both',
    })
  }
  if (sameCount) same.push(`${sameCount} 個檢查項目`)
  return { items, same }
}

/** 依逐項選擇合成要編輯的內容；對方刪掉而我保留的項目當成新項目，不沿用已不存在的身分。 */
export function mergeForms(
  mine: FormState,
  theirs: FormState,
  choices: Record<string, Choice>,
): FormState {
  const pick = <T>(key: string, a: T, b: T): T =>
    choices[key] === 'theirs' ? b : a
  const mineRows = new Map(
    (filledPointRows(mine.rows) as EditorRow[]).map((row) => [
      pointId(row),
      row,
    ]),
  )
  const theirRows = (filledPointRows(theirs.rows) as EditorRow[]).filter(
    (row) => row.title.trim(),
  )
  const merged: EditorRow[] = []
  const used = new Set<string>()
  for (const row of theirRows) {
    const id = pointId(row)
    used.add(id)
    const m = mineRows.get(id)
    if (!m) {
      // 對方有、我沒有（對方新增，或我刪掉）：選「保留我的」就是不要這項。
      if (choices[`point:${id}`] !== 'mine') merged.push(row)
      continue
    }
    merged.push(pick(`point:${id}`, m, row))
  }
  for (const [id, row] of mineRows) {
    if (used.has(id)) continue
    // 我有、對方沒有：選「用對方的」就是不要這項。
    if (choices[`point:${id}`] === 'theirs') continue
    merged.push(
      row.serverId
        ? {
            ...row,
            id: newIdempotencyKey(),
            serverId: undefined,
            fields: row.fields.map((field) => ({
              ...field,
              serverId: undefined,
              client_id: newIdempotencyKey(),
            })),
            boundField: undefined,
          }
        : row,
    )
  }
  return {
    title: pick('field:title', mine.title, theirs.title),
    inspectionType: pick(
      'field:type',
      mine.inspectionType,
      theirs.inspectionType,
    ),
    system: pick('field:system', mine.system, theirs.system),
    instruction: pick(
      'field:instruction',
      mine.instruction,
      theirs.instruction,
    ),
    rows: reconcileRows([...merged, createBlankPointRow()]),
  }
}
