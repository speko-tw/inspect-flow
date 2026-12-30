import type {
  ReportDetail,
  ReportPreviewItem,
  ReportPreviewPhoto,
  ReportPreviewPoint,
  ReportSelectionEntry,
  SelectionIssue,
} from './api'

/**
 * RPT-R03／R22：收錄範圍分成兩層，畫面與送出內容都由這裡推導。
 *
 * 1. 使用者的選擇（`SelectionChoices`）：勾了哪些項目、個別取消了什麼。
 * 2. 實際是否收錄（`ItemScope`）：由選擇、上層狀態、共用照片與來源推導。
 *
 * 取消上層只會改變第 2 層，不改寫下層的選擇，所以勾回上層時下層恢復
 * 原本的樣子。摘要、提醒、檢查層級限制與送出的勾選都只讀第 2 層。
 */

type ContentType = Exclude<
  ReportSelectionEntry['selection_type'],
  'inspection_item'
>
type Judgment = NonNullable<ReportPreviewPoint['judgment']>

/** 使用者自己的選擇；`excluded` 沒列到的內容一律視為要收錄。 */
export interface SelectionChoices {
  items: ReadonlySet<string>
  /** 個別取消的內容，鍵為 `contentKey`。 */
  excluded: ReadonlySet<string>
}

/** 判定在上次確認挑選之後改變（重新查核）。 */
export interface JudgmentChange {
  before: Judgment
  after: Judgment
}

/** 報告已存的選擇，以及上次確認後來源多了或改了什麼。 */
export interface SavedSelection {
  choices: SelectionChoices
  /** 上次確認後才出現、還沒決定要不要收錄的內容。 */
  newSources: ReadonlySet<string>
  /** 檢查項目 id → 判定改變。 */
  judgmentChanges: ReadonlyMap<string, JudgmentChange>
}

/** 一個檢查項目實際收錄了什麼。 */
export interface PointScope {
  point: ReportPreviewPoint
  included: boolean
  judgmentIncluded: boolean
  measurementIds: ReadonlySet<string>
  /** 不符合沒有進報告的原因；有收錄或不是不符合時為 null。 */
  omittedNonconforming: 'point' | 'judgment' | null
}

/** 一張照片實際有沒有收錄。 */
export interface PhotoScope {
  photo: ReportPreviewPhoto
  /** 總覽照片或連到本項目檢查項目；其他照片（例如改善複查）不進報告。 */
  reportable: boolean
  /** 上層都有收錄，這張照片才能由使用者決定要不要收。 */
  available: boolean
  included: boolean
  captionIncluded: boolean
  /** 還有收錄的所屬檢查項目；報告只標這些（RPT-AC03）。 */
  pointIds: string[]
}

/** 一個檢查表推導後的收錄範圍。 */
export interface ItemScope {
  item: ReportPreviewItem
  /** 使用者勾了這個項目。 */
  chosen: boolean
  /** 真的會放進報告；檢查項目全部取消時勾了也不收。 */
  included: boolean
  /** 來源本來有檢查項目，但使用者逐一取消到一個都不剩。 */
  emptied: boolean
  points: PointScope[]
  photos: PhotoScope[]
  counts: { selected: number; total: number }
}

export const EMPTY_CHOICES: SelectionChoices = {
  items: new Set(),
  excluded: new Set(),
}

/** 個別內容的識別鍵。 */
export function contentKey(type: ContentType, id: string): string {
  return `${type}:${id}`
}

/** 一個檢查項目的判定與全部實測值；畫面上是同一個勾選。 */
export function judgmentKeys(point: ReportPreviewPoint): string[] {
  return point.result_id
    ? [
        contentKey('result', point.result_id),
        ...point.measurement_ids.map((id) => contentKey('measurement', id)),
      ]
    : []
}

/** 來源本來有檢查項目，但全部被個別取消。 */
function withoutPoints(
  item: ReportPreviewItem,
  excluded: ReadonlySet<string>,
): boolean {
  return (
    item.points.length > 0 &&
    item.points.every((point) =>
      excluded.has(contentKey('inspection_point', point.id)),
    )
  )
}

/** 依使用者的選擇推導一個項目實際收錄的內容。 */
export function deriveItem(
  item: ReportPreviewItem,
  choices: SelectionChoices,
): ItemScope {
  const wants = (type: ContentType, id: string) =>
    !choices.excluded.has(contentKey(type, id))
  const chosen = item.eligible && choices.items.has(item.id)
  const emptied = chosen && withoutPoints(item, choices.excluded)
  const included = chosen && !emptied

  const points = item.points.map((point): PointScope => {
    const pointIncluded = included && wants('inspection_point', point.id)
    const judgmentIncluded =
      pointIncluded &&
      point.result_id !== null &&
      wants('result', point.result_id)
    return {
      point,
      included: pointIncluded,
      judgmentIncluded,
      measurementIds: new Set(
        judgmentIncluded
          ? point.measurement_ids.filter((id) => wants('measurement', id))
          : [],
      ),
      omittedNonconforming:
        !chosen || point.judgment !== 'FAIL' || judgmentIncluded
          ? null
          : pointIncluded
            ? 'judgment'
            : 'point',
    }
  })
  const ownIds = new Set(item.points.map((point) => point.id))
  const includedIds = new Set(
    points.filter((entry) => entry.included).map((entry) => entry.point.id),
  )
  const photos = item.photos.map((photo): PhotoScope => {
    const pointIds = photo.point_ids.filter((id) => includedIds.has(id))
    const reportable =
      photo.overview || photo.point_ids.some((id) => ownIds.has(id))
    const available =
      included && reportable && (photo.overview || pointIds.length > 0)
    const photoIncluded = available && wants('evidence', photo.id)
    return {
      photo,
      reportable,
      available,
      included: photoIncluded,
      captionIncluded: photoIncluded && wants('evidence_caption', photo.id),
      pointIds,
    }
  })

  const states = [
    ...points.map((entry) => entry.included),
    ...points
      .filter((entry) => entry.point.result_id)
      .map((entry) => judgmentWhole(entry)),
    ...photos
      .filter((entry) => entry.reportable)
      .flatMap((entry) =>
        entry.photo.caption
          ? [entry.included, entry.captionIncluded]
          : [entry.included],
      ),
  ]
  return {
    item,
    chosen,
    included,
    emptied,
    points,
    photos,
    counts: { selected: states.filter(Boolean).length, total: states.length },
  }
}

/** 判定與全部實測值都有收錄。 */
export function judgmentWhole(entry: PointScope): boolean {
  return (
    entry.judgmentIncluded &&
    entry.measurementIds.size === entry.point.measurement_ids.length
  )
}

/** RPT-R22：目前選取摘要；照片依 ID 去重，只算會放進報告的。 */
export function summarize(scopes: ItemScope[]) {
  const included = scopes.filter((scope) => scope.included)
  const points = included.flatMap((scope) =>
    scope.points.filter((entry) => entry.included),
  )
  return {
    items: included.length,
    sheets: new Set(included.map((scope) => scope.item.task_id)).size,
    points: points.length,
    judgments: points.filter((entry) => entry.judgmentIncluded).length,
    photos: new Set(
      included.flatMap((scope) =>
        scope.photos
          .filter((entry) => entry.included)
          .map((entry) => entry.photo.id),
      ),
    ).size,
  }
}

/** 一個項目沒有收錄的不符合；只取消判定的另外寫明。 */
export function omittedPoints(scope: ItemScope): string[] {
  return scope.points
    .filter((entry) => entry.omittedNonconforming)
    .map(
      (entry) =>
        `檢查項目 ${entry.point.sequence}` +
        (entry.omittedNonconforming === 'judgment' ? ' 的判定' : ''),
    )
}

/**
 * 目前勾選下沒有收錄的不符合，格式與後端 `selection_issues` 相同，
 * 存檔前後看到的說明才會一致。
 */
export function omittedIssues(scopes: ItemScope[]): SelectionIssue[] {
  const titles = scopes.map((scope) => scope.item.title)
  return scopes.flatMap((scope) => {
    const points = omittedPoints(scope)
    if (!points.length) return []
    const { id, title, task_name } = scope.item
    const shared = titles.filter((entry) => entry === title).length > 1
    const label = `「${title}」${shared ? `（查驗單：${task_name}）` : ''}`
    return [
      {
        kind: 'nonconforming_omitted',
        item_id: id,
        item_title: title,
        count: points.length,
        blocking: false,
        message: `${label}有 ${points.length} 個不符合沒有收錄：${points.join('、')}。`,
      },
    ]
  })
}

/** 勾選或取消檢查表；下層的選擇不動。 */
export function chooseItem(
  item: ReportPreviewItem,
  choices: SelectionChoices,
  checked: boolean,
): SelectionChoices {
  const items = new Set(choices.items)
  if (!checked) {
    items.delete(item.id)
    return { ...choices, items }
  }
  items.add(item.id)
  const next = { ...choices, items }
  // 檢查項目全部取消時，恢復原本的選擇仍然收不到任何內容，勾選框會像壞掉；
  // 勾回項目表示要收這個項目，所以只恢復檢查項目，其他個別取消照舊。
  return withoutPoints(item, next.excluded)
    ? chooseContent(
        next,
        item.points.map((point) => contentKey('inspection_point', point.id)),
        true,
      )
    : next
}

/** 勾選或取消個別內容；只記下這些內容自己的選擇。 */
export function chooseContent(
  choices: SelectionChoices,
  keys: string[],
  checked: boolean,
): SelectionChoices {
  const excluded = new Set(choices.excluded)
  for (const key of keys) {
    if (checked) excluded.delete(key)
    else excluded.add(key)
  }
  return { ...choices, excluded }
}

/**
 * RPT-R04：這次操作會不會把另一種檢查層級帶進報告。勾選項目或勾回檢查項目
 * 都可能讓項目變成收錄，所以一律比對推導後的結果，不看按了哪個框。
 */
export function mixesLevels(
  items: ReportPreviewItem[],
  before: SelectionChoices,
  after: SelectionChoices,
): boolean {
  const levels = (choices: SelectionChoices) =>
    new Set(
      items
        .filter((item) => deriveItem(item, choices).included)
        .map((item) => item.inspection_level),
    ).size
  const next = levels(after)
  return next > 1 && next > levels(before)
}

/**
 * 把收錄範圍轉成後端的逐層勾選（RPT-R03）。
 *
 * - 有收錄：明列 `true`；註記不看目前有沒有文字，之後補上的才不會漏掉。
 * - 使用者個別取消：明列 `false`，重開或出新版才認得是刻意取消。
 * - 隨上層取消而不收：不列。寫成 `false` 會變成個別取消，勾回上層時
 *   就分不出使用者原本要不要收。
 *
 * 沒收的項目若有個別取消，也列出來保留；其他沒收的項目不送。
 */
export function buildSelections(
  items: ReportPreviewItem[],
  choices: SelectionChoices = {
    items: new Set(items.map((item) => item.id)),
    excluded: new Set(),
  },
): ReportSelectionEntry[] {
  const entries: ReportSelectionEntry[] = []
  for (const item of items) {
    const scope = deriveItem(item, choices)
    const rows: ReportSelectionEntry[] = []
    const add = (type: ContentType, id: string, included: boolean) => {
      if (included || choices.excluded.has(contentKey(type, id))) {
        rows.push({
          selection_type: type,
          source_record_id: id,
          selected: included,
        })
      }
    }
    for (const entry of scope.points) {
      const { point } = entry
      add('inspection_point', point.id, entry.included)
      if (!point.result_id) continue
      add('result', point.result_id, entry.judgmentIncluded)
      for (const id of point.measurement_ids) {
        add('measurement', id, entry.measurementIds.has(id))
      }
    }
    for (const entry of scope.photos) {
      if (!entry.reportable) continue
      add('evidence', entry.photo.id, entry.included)
      add('evidence_caption', entry.photo.id, entry.captionIncluded)
    }
    if (!scope.included && !rows.length) continue
    entries.push(
      {
        selection_type: 'inspection_item',
        source_record_id: item.id,
        selected: scope.included,
      },
      ...rows,
    )
  }
  return entries
}

/**
 * 由報告詳情還原使用者的選擇。識別已由後端對回目前來源（RPT-R12），
 * 重新查核後重開挑選與出新版才會得到相同結果。
 *
 * 檢查項目逐一取消到不剩的項目，存檔後是沒收；重開時仍當成勾著，才看得到
 * 「沒有勾選任何檢查項目」與沒有收錄的不符合，檢查項目也才勾得回來。
 */
export function savedSelection(
  report: Pick<ReportDetail, 'selections' | 'selection_review'> | null,
  sources: ReportPreviewItem[],
): SavedSelection {
  const keyOf = (entry: {
    selection_type: string
    source_record_id: string
  }) => `${entry.selection_type}:${entry.source_record_id}`
  const rows = report?.selections ?? []
  const review = report?.selection_review
  const excluded = new Set([
    ...rows
      .filter(
        (row) => row.selection_type !== 'inspection_item' && !row.selected,
      )
      .map(keyOf),
    ...(review?.not_collected ?? []).map(keyOf),
  ])
  return {
    choices: {
      items: new Set([
        ...rows
          .filter(
            (row) => row.selection_type === 'inspection_item' && row.selected,
          )
          .map((row) => row.source_record_id),
        ...sources
          .filter((item) => item.eligible && withoutPoints(item, excluded))
          .map((item) => item.id),
      ]),
      excluded,
    },
    newSources: new Set((review?.new_sources ?? []).map(keyOf)),
    judgmentChanges: new Map(
      (review?.judgment_changes ?? []).map((change) => [
        change.point_id,
        { before: change.before, after: change.after },
      ]),
    ),
  }
}
