// 假資料的「世界」：記憶體內的專案、位置、檢查表與查驗單，以及建立它們
// 的共用函式。全部是虛構的 DEMO 資料（示範廠、虛構人名），措辭是為這個
// 契約另寫的，不取自任何現場或客戶文件。

import { taiwanToday } from '../../field/fieldTime'

import type {
  ChecklistOut,
  ChecklistPointOut,
  DeficiencyOut,
  DraftOut,
  FollowUpOut,
  Identity,
  InspectionType,
  PersonRef,
  PointMeasurementField,
  ReportRef,
  ResultOut,
  SheetDetail,
  SheetEvent,
  SheetPoint,
  SheetRole,
  SheetStatus,
  SystemRef,
  TemplateOption,
  ZoneItem,
} from '../types'

/** 這個字串只存在於假資料；正式打包不得出現（見 index.test.ts）。 */
export const MOCK_PROJECT_CODE = 'DEMO-SHEETS-MOCK'

export interface Person {
  id: string
  name_zh: string
  role: SheetRole
  is_active?: boolean
}

export type ZoneRecord = Omit<ZoneItem, 'sheet_count'>
export type BatchRecord = { id: string; name: string }

export interface EvidencePointLink {
  id: string
  sheet_id: string
  point_id: string
  photo_id: string
  voided_at: string | null
}

export type ChecklistRecord = Omit<
  ChecklistOut,
  | 'content_version'
  | 'used_sheet_count'
  | 'open_sheet_count'
  | 'last_used_at'
  | 'last_system'
> & {
  points: ChecklistPointOut[]
  updated_at: string
  last_updated_by?: PersonRef | null
}

/** 複製範本內容並重建識別，數值標準同步指向複製後的實測欄。 */
export function copyChecklistPoints(
  world: World,
  points: ChecklistPointOut[],
): ChecklistPointOut[] {
  return points.map((source) => {
    const point = structuredClone(source)
    point.id = nextId(world, 'point')
    const ids = new Map<string, string>()
    point.measurement_fields.forEach((field) => {
      const id = nextId(world, 'field')
      ids.set(field.id, id)
      field.id = id
    })
    if (point.numeric_standard?.measurement_field_id) {
      point.numeric_standard.measurement_field_id =
        ids.get(point.numeric_standard.measurement_field_id) ?? null
    }
    point.evidence_requirements.forEach((evidence) => {
      evidence.id = nextId(world, 'evidence')
    })
    return point
  })
}

export interface IdempotentRecord {
  fingerprint: string
  status: number
  data: unknown
}

export interface World {
  clock: { now: string; today: string }
  project: {
    id: string
    code: string
    name: string
    lifecycle: 'ACTIVE' | 'CLOSED' | 'ARCHIVED'
    lifecycle_revision?: number
  }
  people: Person[]
  zones: ZoneRecord[]
  batches: BatchRecord[]
  checklists: ChecklistRecord[]
  templates: TemplateOption[]
  /** 儲存的詳情；進度、動作與逾期在讀取時重算。 */
  sheets: SheetDetail[]
  results: Map<string, ResultOut[]>
  /** 檢查表套用後標為歷史的舊結果（舊結果，標準已變更）。 */
  voided: Map<string, ResultOut[]>
  /** 同上：被標為歷史的暫存草稿。 */
  voidedDrafts: Map<string, DraftOut[]>
  /** 同上：被標為歷史的照片連結張數（檔案保留，不計覆蓋）。 */
  voidedPhotos: Map<string, number>
  /** 點位照片連結的 mock 內部狀態，供檢查表預覽辨識有效連結。 */
  evidencePointLinks: EvidencePointLink[]
  photoLinkSequence: number
  drafts: Map<string, DraftOut[]>
  deficiencies: Map<string, DeficiencyOut[]>
  reports: Map<string, ReportRef[]>
  dispatchedBy: Map<string, string>
  events: Map<string, SheetEvent[]>
  idempotency: Map<string, IdempotentRecord>
  undone: Set<string>
  sequence: number
}

export type Scenario = 'demo' | 'empty' | 'large'

export interface WorldOptions {
  scenario?: Scenario
  /** 所有名稱改成很長，測版面斷行與截斷。 */
  longNames?: boolean
  /** 固定的現在時間（UTC）；預設 2026-12-25 02:00。 */
  now?: string
}

/** 目前使用者（假資料裡固定是這位；角色由 controls 切換）。 */
export const ME = '王小明'

export function makeId(kind: number, n: number): string {
  const head = kind.toString(16).padStart(4, '0')
  return `6c1f0e0a-${head}-4000-8000-${n.toString(16).padStart(12, '0')}`
}

export const PROJECT_ID = makeId(1, 1)
const KIND = {
  person: 0x10,
  zone: 0x20,
  checklist: 0x30,
  point: 0x31,
  field: 0x32,
  evidence: 0x33,
  batch: 0x40,
  sheet: 0x50,
  group: 0x51,
  template: 0x60,
  result: 0x70,
  deficiency: 0x80,
  followUp: 0x81,
  report: 0x90,
  event: 0xa0,
  misc: 0xf0,
}

export function nextId(world: World, kind: keyof typeof KIND): string {
  world.sequence += 1
  return makeId(KIND[kind], 100000 + world.sequence)
}

function createPointPhotoLink(
  world: World,
  sheetId: string,
  pointId: string,
  photoId: string,
  voidedAt: string | null,
): EvidencePointLink {
  world.photoLinkSequence += 1
  return {
    id: makeId(KIND.misc, 1_000_000_000 + world.photoLinkSequence),
    sheet_id: sheetId,
    point_id: pointId,
    photo_id: photoId,
    voided_at: voidedAt,
  }
}

/** 讓點位照片張數與 mock 中的有效照片連結保持一致。 */
export function setPointPhotoCount(
  world: World,
  sheetId: string,
  pointId: string,
  count: number,
): void {
  const point = world.sheets
    .find((sheet) => sheet.id === sheetId)
    ?.points.find((item) => item.point_id === pointId)
  if (!point) throw new Error('找不到要更新照片數的查驗單項目')

  const active = world.evidencePointLinks.filter(
    (link) =>
      link.sheet_id === sheetId &&
      link.point_id === pointId &&
      link.voided_at === null,
  )
  if (count < active.length) {
    active.slice(count).forEach((link) => {
      link.voided_at = world.clock.now
    })
  } else {
    for (let index = active.length; index < count; index += 1) {
      world.evidencePointLinks.push(
        createPointPhotoLink(
          world,
          sheetId,
          pointId,
          makeId(KIND.evidence, 1_000_000_000 + world.photoLinkSequence + 1),
          null,
        ),
      )
    }
  }
  point.photo_count = count
}

/** 替換點位的有效照片連結，用於 mock 場景中的外部換綁變動。 */
export function replacePointPhotoLinks(
  world: World,
  sheetId: string,
  pointId: string,
  photoIds: readonly string[],
): void {
  const point = world.sheets
    .find((sheet) => sheet.id === sheetId)
    ?.points.find((item) => item.point_id === pointId)
  if (!point) throw new Error('找不到要替換照片連結的查驗單項目')

  world.evidencePointLinks
    .filter(
      (link) =>
        link.sheet_id === sheetId &&
        link.point_id === pointId &&
        link.voided_at === null,
    )
    .forEach((link) => {
      link.voided_at = world.clock.now
    })
  photoIds.forEach((photoId) => {
    world.evidencePointLinks.push(
      createPointPhotoLink(world, sheetId, pointId, photoId, null),
    )
  })
  point.photo_count = photoIds.length
}

/** 加入不計入有效照片數的歷史連結，供 mock 契約測試使用。 */
export function addVoidedPointPhotoLink(
  world: World,
  sheetId: string,
  pointId: string,
  photoId: string,
): void {
  world.evidencePointLinks.push(
    createPointPhotoLink(world, sheetId, pointId, photoId, world.clock.now),
  )
}

export function identityOf(person: Person): Identity {
  return {
    name_zh: person.name_zh,
    company_name: '示範機電工程有限公司',
    department: person.role === 'manager' ? '工務部' : '品管部',
    is_external_collaborator: false,
  }
}

export function personRef(person: Person): PersonRef {
  return { id: person.id, name_zh: person.name_zh }
}

// ---- 檢查表範本 ----

interface FieldSpec {
  name: string
  type: 'text' | 'number' | 'datetime'
  unit?: string
  required?: boolean
  role?: 'START' | 'END'
}

interface PointSpec {
  title: string
  instruction: string
  text?: string
  numeric?: { condition: '<=' | '>=' | '='; value: string; unit: string }
  fields?: FieldSpec[]
  minPhotos?: number
}

interface ChecklistSpec {
  title: string
  instruction: string
  type: InspectionType | null
  system: SystemRef | null
  active: boolean
  points: PointSpec[]
}

const HVAC: SystemRef = { code: 'HVAC', name: '空調系統' }
const FIRE: SystemRef = { code: 'FP', name: '消防系統' }
const PLUMB: SystemRef = { code: null, name: '給排水系統' }
const SYSTEMS = [HVAC, FIRE, PLUMB]

const CHECKLISTS: ChecklistSpec[] = [
  {
    title: '材料進場檢查表',
    instruction: '材料到場時逐項檢查，附照片。',
    type: 'INTAKE',
    system: HVAC,
    active: true,
    points: [
      {
        title: '外觀無變形、損傷',
        instruction: '目視四個面。',
      },
      {
        title: '規格與送貨單相符',
        instruction: '核對型號與批號。',
        text: '與送貨單相符',
        fields: [{ name: '批號', type: 'text' }],
      },
      {
        title: '板厚',
        instruction: '以卡尺量三點取平均。',
        numeric: { condition: '>=', value: '2', unit: 'mm' },
        fields: [{ name: '平均板厚', type: 'number', unit: 'mm' }],
      },
      {
        title: '到貨時間',
        instruction: '記錄卸貨時間。',
        fields: [{ name: '卸貨時間', type: 'datetime', required: false }],
      },
      {
        title: '合格證明文件',
        instruction: '拍下證明文件全頁。',
        minPhotos: 2,
      },
    ],
  },
  {
    title: '空調設備防振安裝檢查表',
    instruction: '吊架安裝完成後逐項檢查。',
    type: 'BUILD',
    system: HVAC,
    active: true,
    points: [
      {
        title: '吊架間距',
        instruction: '以捲尺量相鄰兩支吊架。',
        numeric: { condition: '<=', value: '3', unit: 'm' },
        fields: [{ name: '間距', type: 'number', unit: 'm' }],
      },
      {
        title: '鎖固扭力',
        instruction: '以扭力板手抽驗。',
        numeric: { condition: '>=', value: '40', unit: 'N·m' },
        fields: [{ name: '扭力', type: 'number', unit: 'N·m' }],
      },
      {
        title: '防鏽處理',
        instruction: '目視焊接處。',
        text: '無鏽蝕、漆膜完整',
      },
      { title: '整體外觀', instruction: '拍整體照。' },
    ],
  },
  {
    title: '管路水壓測試表',
    instruction: '管路試壓：記錄起訖時間與壓力。',
    type: 'TEST',
    system: FIRE,
    active: true,
    points: [
      {
        title: '試驗開始',
        instruction: '加壓到位後記錄時間。',
        fields: [
          { name: '開始時間', type: 'datetime', role: 'START' },
          { name: '試驗壓力', type: 'number', unit: 'kgf/cm2' },
        ],
      },
      {
        title: '試驗結束',
        instruction: '持壓結束後記錄時間。',
        fields: [{ name: '結束時間', type: 'datetime', role: 'END' }],
      },
      {
        title: '壓力降',
        instruction: '讀取結束時壓力。',
        numeric: { condition: '<=', value: '0.5', unit: 'kgf/cm2' },
        fields: [{ name: '壓降', type: 'number', unit: 'kgf/cm2' }],
      },
    ],
  },
  {
    title: '通用目視檢查表',
    instruction: '還沒設定類型的舊表，開單時各類型都選得到。',
    type: null,
    system: null,
    active: true,
    points: [
      { title: '現場整潔', instruction: '目視。' },
      { title: '標示清楚', instruction: '目視。' },
    ],
  },
  {
    title: '舊版進場檢查表（停用）',
    instruction: '已停用，只留紀錄。',
    type: 'INTAKE',
    system: PLUMB,
    active: false,
    points: [{ title: '外觀', instruction: '目視。' }],
  },
]

function buildChecklist(
  spec: ChecklistSpec,
  index: number,
  updatedAt: string,
): ChecklistRecord {
  const id = makeId(KIND.checklist, index + 1)
  const points = spec.points.map((point, p) => buildPoint(index, p + 1, point))
  return {
    id,
    title: spec.title,
    instruction: spec.instruction,
    inspection_type: spec.type,
    default_system: spec.system,
    is_active: spec.active,
    standard_revision: 1,
    updated_at: updatedAt,
    point_count: points.length,
    source: null,
    inspection_points: null,
    points,
  }
}

function buildPoint(
  checklist: number,
  sequence: number,
  spec: PointSpec,
): ChecklistPointOut {
  const base = checklist * 1000 + sequence * 10
  const fields = (spec.fields ?? []).map((field, f) => ({
    id: makeId(KIND.field, base + f + 1),
    name: field.name,
    field_type: field.type,
    unit: field.unit ?? null,
    required: field.required ?? true,
    time_role: field.role ?? null,
  }))
  const numericField = fields.find((field) => field.field_type === 'number')
  return {
    id: makeId(KIND.point, base),
    sequence,
    title: spec.title,
    instruction: spec.instruction,
    text_standard: spec.text ? { text: spec.text } : null,
    numeric_standard:
      spec.numeric && numericField
        ? {
            value: spec.numeric.value,
            condition: spec.numeric.condition,
            unit: spec.numeric.unit,
            tolerance: null,
            range_form: null,
            lower_bound: null,
            upper_bound: null,
            measurement_field_id: numericField.id,
          }
        : null,
    measurement_fields: fields,
    evidence_requirements: [
      {
        id: makeId(KIND.evidence, base),
        evidence_type: 'PHOTO',
        required: true,
        min_count: spec.minPhotos ?? 1,
        max_count: null,
      },
    ],
  }
}

/** 檢查表的點（含實測欄）轉成查驗單快照上的一個檢查項目。 */
export function snapshotPoint(point: ChecklistPointOut): SheetPoint {
  const fields: PointMeasurementField[] = point.measurement_fields.map(
    (field) => ({
      field_id: field.id,
      name: field.name,
      field_type: field.field_type,
      unit: field.unit,
      required: field.required,
      time_role: field.time_role,
    }),
  )
  return {
    point_id: point.id,
    sequence: point.sequence,
    title: point.title,
    instruction: point.instruction,
    text_standard: point.text_standard,
    numeric_standard: point.numeric_standard,
    measurement_fields: fields,
    min_photos: point.evidence_requirements[0]?.min_count ?? 1,
    result: null,
    draft: null,
    needs_refill: false,
    photo_count: 0,
  }
}

// ---- 一張單的建立與填寫 ----

export interface NewSheet {
  name: string
  type: InspectionType
  system: SystemRef
  checklist: ChecklistRecord
  zoneId: string | null
  status: SheetStatus
  assignee: Person | null
  phase?: SheetDetail['phase']
  dueOffsetDays?: number | null
  batchId?: string | null
  locationText?: string | null
  intake?: SheetDetail['intake']
  test?: SheetDetail['test']
  creationGroupId?: string
  createdBy?: Person
  dispatchedBy?: Person
}

function dayOffset(world: World, days: number): string {
  const base = new Date(`${world.clock.today}T00:00:00Z`)
  base.setUTCDate(base.getUTCDate() + days)
  return base.toISOString().slice(0, 10)
}

export function isoOffset(world: World, hours: number): string {
  const base = new Date(world.clock.now)
  base.setUTCHours(base.getUTCHours() + hours)
  return `${base.toISOString().slice(0, 19)}Z`
}

export function createSheet(world: World, input: NewSheet): SheetDetail {
  const id = nextId(world, 'sheet')
  const zone = world.zones.find((candidate) => candidate.id === input.zoneId)
  const batch = world.batches.find(
    (candidate) => candidate.id === input.batchId,
  )
  const dispatched = input.status !== 'DRAFT'
  const started =
    input.status === 'IN_PROGRESS' || input.status === 'COMPLETED'
  const record: SheetDetail = {
    id,
    project_id: world.project.id,
    name: input.name,
    inspection_type: input.type,
    system: input.system,
    phase:
      input.phase !== undefined
        ? input.phase
        : input.type === 'BUILD'
          ? 'DURING'
          : null,
    due_date:
      input.dueOffsetDays === undefined || input.dueOffsetDays === null
        ? null
        : dayOffset(world, input.dueOffsetDays),
    batch: batch ? { id: batch.id, name: batch.name } : null,
    checklist: { id: input.checklist.id, title: input.checklist.title },
    zone: zone ? { ...zone } : null,
    location_text: input.locationText ?? null,
    intake: input.type === 'INTAKE' ? (input.intake ?? emptyIntake()) : null,
    test: input.type === 'TEST' ? (input.test ?? emptyTest()) : null,
    status: input.status,
    assignee: input.assignee ? personRef(input.assignee) : null,
    dispatched_at: dispatched ? isoOffset(world, -48) : null,
    started_at: started ? isoOffset(world, -30) : null,
    completed_at: input.status === 'COMPLETED' ? isoOffset(world, -6) : null,
    inspection_date: input.status === 'COMPLETED' ? world.clock.today : null,
    cancelled: null,
    progress: {
      point_count: input.checklist.points.length,
      judged_count: 0,
      complete_count: 0,
      draft_count: 0,
      fail_count: 0,
      na_count: 0,
    },
    deficiency: { total: 0, open: 0 },
    photo_count: 0,
    has_record: false,
    overdue: { is_overdue: false, days: 0 },
    report_refs: [],
    allowed_actions: [],
    creation_group_id: input.creationGroupId ?? nextId(world, 'group'),
    row_version: 1,
    created_at: isoOffset(world, -72),
    points: input.checklist.points.map(snapshotPoint),
    actual_inspector: null,
    proxy_entry: false,
    started_by_user:
      started && input.assignee ? personRef(input.assignee) : null,
    completed_by_user:
      input.status === 'COMPLETED' && input.assignee
        ? personRef(input.assignee)
        : null,
    last_photo: null,
  }
  world.sheets.push(record)
  if (input.dispatchedBy) {
    world.dispatchedBy.set(id, input.dispatchedBy.id)
  }
  return record
}

function emptyIntake(): NonNullable<SheetDetail['intake']> {
  return {
    arrival_date: null,
    delivery_no: null,
    storage_location: null,
    received_qty: null,
    received_qty_unit: null,
  }
}

function emptyTest(): NonNullable<SheetDetail['test']> {
  return { medium: null, test_pressure: null }
}

function sampleValue(
  field: PointMeasurementField,
  pass: boolean,
  sequence: number,
): string {
  if (field.field_type === 'datetime') {
    return field.time_role === 'END'
      ? '2026-12-24T11:30'
      : `2026-12-24T09:${String(10 + sequence).padStart(2, '0')}`
  }
  if (field.field_type === 'number') return pass ? '2.5' : '5.5'
  return `A-${1200 + sequence}`
}

export interface FillPlan {
  /** 填到第幾項（從 1 起算的項數）。 */
  judged: number
  fail?: number[]
  na?: number[]
  /** 暫存（未判定）的項目序號。 */
  drafts?: number[]
  by?: Person
}

/** 依計畫替單寫入結果、暫存與照片張數。 */
export function fillSheet(
  world: World,
  sheet: SheetDetail,
  plan: FillPlan,
  filledBy: Person,
): void {
  const results: ResultOut[] = []
  const drafts: DraftOut[] = []
  const who = identityOf(plan.by ?? filledBy)
  sheet.points.forEach((point, index) => {
    const position = index + 1
    if (position <= plan.judged) {
      const fail = plan.fail?.includes(position) ?? false
      const na = plan.na?.includes(position) ?? false
      const filledByMe = (plan.by ?? filledBy).id === world.people[0].id
      const result: ResultOut = {
        point_id: point.point_id,
        outcome: na ? 'NA' : fail ? 'FAIL' : 'PASS',
        severity: fail ? 'MODERATE' : null,
        comment: fail ? '實測值不符標準，需改善。' : null,
        na_kind: na ? 'NONE' : null,
        na_reason: null,
        recorded_by: { name_zh: who.name_zh, is_me: filledByMe },
        measurements: na
          ? []
          : point.measurement_fields.map((field) => ({
              field_id: field.field_id,
              value: sampleValue(field, !fail, position),
              unit: field.unit,
            })),
        revision: 1,
        filled_by: who,
        judged_by: who,
        filled_by_me: filledByMe,
        updated_at: isoOffset(world, -8),
        voided_at: null,
        void_reason: null,
      }
      results.push(result)
      point.result = result
      setPointPhotoCount(
        world,
        sheet.id,
        point.point_id,
        na ? 0 : point.min_photos,
      )
    } else if (plan.drafts?.includes(position)) {
      const draft: DraftOut = {
        point_id: point.point_id,
        version: 1,
        comment: '先記下來，等廠商補件。',
        outcome: null,
        severity: null,
        na_kind: null,
        na_reason: null,
        measurements: point.measurement_fields
          .filter((field) => field.field_type === 'number')
          .map((field) => ({ field_id: field.field_id, value: '2.4' })),
        saved_by: personRef(plan.by ?? filledBy),
        updated_at: isoOffset(world, -2),
      }
      drafts.push(draft)
      point.draft = draft
      setPointPhotoCount(
        world,
        sheet.id,
        point.point_id,
        Math.max(0, point.min_photos - 1),
      )
    }
  })
  world.results.set(sheet.id, results)
  world.drafts.set(sheet.id, drafts)
  sheet.has_record = results.length > 0 || drafts.length > 0
}

/** 為完成單的每個不符合結果建立缺失，狀態由 `states` 依序指定。 */
export function registerDeficiencies(
  world: World,
  sheet: SheetDetail,
  states: Array<'OPEN' | 'IMPROVING' | 'IMPROVED'>,
  by: Person,
): void {
  const list: DeficiencyOut[] = []
  const fails = (world.results.get(sheet.id) ?? []).filter(
    (result) => result.outcome === 'FAIL',
  )
  fails.forEach((result, index) => {
    const state = states[index] ?? 'OPEN'
    const followUps: FollowUpOut[] = []
    if (state !== 'OPEN') {
      followUps.push({
        id: nextId(world, 'followUp'),
        state: state === 'IMPROVED' ? 'IMPROVED' : 'IMPROVING',
        method: sheet.inspection_type === 'INTAKE' ? 'EXCHANGE' : 'REPAIR',
        note: state === 'IMPROVED' ? '已改善並複查。' : '已排定處理。',
        photos: [],
        created_by: identityOf(by),
        created_at: isoOffset(world, -3),
      })
    }
    list.push({
      id: nextId(world, 'deficiency'),
      result_id: nextId(world, 'result'),
      point_id: result.point_id,
      seq: 1,
      place_note: index === 0 ? '東側第 2 跨' : null,
      description: result.comment ?? '不符合標準。',
      severity: result.severity ?? 'MODERATE',
      origin: 'AUTO',
      state,
      follow_ups: followUps,
      allowed_actions: [],
    })
  })
  world.deficiencies.set(sheet.id, list)
}

// ---- 場景 ----

const PEOPLE: Person[] = [
  { id: makeId(KIND.person, 1), name_zh: ME, role: 'inspector' },
  { id: makeId(KIND.person, 2), name_zh: '李大華', role: 'engineer' },
  { id: makeId(KIND.person, 3), name_zh: '陳美玲', role: 'manager' },
  { id: makeId(KIND.person, 4), name_zh: '林志豪', role: 'inspector' },
  { id: makeId(KIND.person, 5), name_zh: '張雅婷', role: 'viewer' },
]

const NAMES = [
  '避震器',
  '水管 200A',
  '吊架',
  '防火門',
  '排煙風管',
  '電纜架',
  '消防泵浦',
  '冷卻水塔',
  '風機盤管',
  '閥類',
  '保溫材',
  '灑水頭',
]

const LONG_NAME =
  '東側機房北牆第二層樓板下方吊掛式空調送風管含保溫披覆與防火填塞之整體安裝'

const FLOORS = ['B2', 'B1', '1F', '2F', '3F', '4F', '5F', '6F', 'RF']

function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

export function buildWorld(options: WorldOptions = {}): World {
  const scenario = options.scenario ?? 'demo'
  const now = options.now ?? '2026-12-25T02:00:00Z'
  const world: World = {
    clock: { now, today: taiwanToday(new Date(now)) },
    project: {
      id: PROJECT_ID,
      code: MOCK_PROJECT_CODE,
      name: '示範廠機電工程',
      lifecycle: 'ACTIVE',
    },
    people: PEOPLE.map((person) => ({ ...person, is_active: true })),
    zones: [],
    batches: [],
    checklists: [],
    templates: [],
    sheets: [],
    results: new Map(),
    voided: new Map(),
    voidedDrafts: new Map(),
    voidedPhotos: new Map(),
    evidencePointLinks: [],
    photoLinkSequence: 0,
    drafts: new Map(),
    deficiencies: new Map(),
    reports: new Map(),
    dispatchedBy: new Map(),
    events: new Map(),
    idempotency: new Map(),
    undone: new Set(),
    sequence: 0,
  }
  world.zones.push({
    id: makeId(KIND.zone, 1),
    name: '跨區／整棟',
    floor: null,
    kind: 'WHOLE',
    is_active: true,
  })
  if (scenario === 'empty') return world

  FLOORS.forEach((floor, index) => {
    world.zones.push({
      id: makeId(KIND.zone, 10 + index * 2),
      name: options.longNames ? `${floor} ${LONG_NAME}` : `${floor} 東區`,
      floor,
      kind: 'ZONE',
      is_active: true,
    })
    world.zones.push({
      id: makeId(KIND.zone, 11 + index * 2),
      name: options.longNames
        ? `${floor} ${LONG_NAME}（西）`
        : `${floor} 西區`,
      floor,
      kind: 'ZONE',
      is_active: true,
    })
  })
  world.zones.push(
    {
      id: makeId(KIND.zone, 60),
      name: '工地入口',
      floor: null,
      kind: 'ZONE',
      is_active: true,
    },
    {
      id: makeId(KIND.zone, 61),
      name: '舊倉庫',
      floor: null,
      kind: 'ZONE',
      is_active: false,
    },
  )
  world.batches.push(
    { id: makeId(KIND.batch, 1), name: '第二批進場' },
    { id: makeId(KIND.batch, 2), name: '第三批' },
  )
  CHECKLISTS.forEach((spec, index) => {
    const record = buildChecklist(spec, index, now)
    if (options.longNames && index < 2) {
      record.title = `${spec.title}（${LONG_NAME}專用版）`
    }
    world.checklists.push(record)
  })
  world.templates = [
    {
      id: makeId(KIND.template, 1),
      name: '材料進場',
      category_name: '機電',
      system: HVAC,
      inspection_type: 'INTAKE',
      point_count: 5,
    },
    {
      id: makeId(KIND.template, 2),
      name: '管路試壓',
      category_name: '消防',
      system: FIRE,
      inspection_type: 'TEST',
      point_count: 3,
    },
    {
      id: makeId(KIND.template, 3),
      name: '通用目視',
      category_name: null,
      system: null,
      inspection_type: null,
      point_count: 2,
    },
  ]
  world.templates.forEach((template, index) => {
    const source = world.checklists[index]
    template.instruction = source.instruction || 'DEMO：依各項指引查核。'
    template.inspection_points = copyChecklistPoints(
      world,
      Array.from({ length: template.point_count }, (_, i) => ({
        ...source.points[i % source.points.length],
        sequence: i + 1,
      })),
    )
  })
  seedSheets(world, scenario === 'large' ? 130 : 60, options)
  return world
}

function seedSheets(world: World, count: number, options: WorldOptions): void {
  const random = seeded(20261225)
  const [me, engineer, manager, other] = world.people
  const activeZones = world.zones.filter(
    (zone) => zone.is_active && zone.kind === 'ZONE',
  )
  const active = world.checklists.filter((c) => c.is_active)
  const byType = {
    INTAKE: world.checklists[0],
    BUILD: world.checklists[1],
    TEST: world.checklists[2],
  }
  const plan: Array<{
    status: SheetStatus
    weight: number
  }> = [
    { status: 'DRAFT', weight: 6 },
    { status: 'PENDING', weight: 14 },
    { status: 'IN_PROGRESS', weight: 12 },
    { status: 'COMPLETED', weight: 24 },
    { status: 'CANCELLED', weight: 4 },
  ]
  const statuses: SheetStatus[] = []
  for (const entry of plan) {
    for (let i = 0; i < entry.weight; i += 1) statuses.push(entry.status)
  }
  const types: InspectionType[] = ['INTAKE', 'BUILD', 'BUILD', 'TEST']
  for (let n = 0; n < count; n += 1) {
    const status = statuses[n % statuses.length]
    const type = types[n % types.length]
    const checklist = n % 17 === 5 ? active[3] : byType[type]
    const system = checklist.default_system ?? SYSTEMS[n % SYSTEMS.length]
    const zone =
      type === 'BUILD' || n % 3 === 0
        ? activeZones[Math.floor(random() * activeZones.length)]
        : null
    const baseName = NAMES[n % NAMES.length]
    const name =
      options.longNames || n === 7
        ? `${baseName} ${LONG_NAME}`
        : n % 4 === 0
          ? baseName
          : `${baseName} ${Math.floor(n / NAMES.length) + 1}`
    const assignee =
      status === 'DRAFT'
        ? n % 2 === 0
          ? null
          : other
        : n % 3 === 0
          ? other
          : me
    const overdue = status === 'PENDING' || status === 'IN_PROGRESS'
    const sheet = createSheet(world, {
      name,
      type,
      system,
      checklist,
      zoneId: zone?.id ?? null,
      status,
      assignee,
      dueOffsetDays: overdue
        ? n % 5 === 0
          ? -(1 + (n % 4))
          : 3 + (n % 10)
        : n % 2 === 0
          ? -2
          : null,
      batchId: n % 4 === 1 ? world.batches[n % 2].id : null,
      locationText: n % 5 === 2 ? '機房北側' : null,
      intake:
        type === 'INTAKE'
          ? {
              arrival_date: '2026-12-20',
              delivery_no: `D-${2300 + n}`,
              storage_location: 'B1 倉庫',
              received_qty: n % 6 === 0 ? null : String(6 + (n % 5) * 6),
              received_qty_unit:
                n % 6 === 0 ? null : n % 2 === 0 ? '組' : '支',
            }
          : undefined,
      test:
        type === 'TEST'
          ? { medium: '水', test_pressure: '10 kgf/cm2' }
          : undefined,
      dispatchedBy: n % 2 === 0 ? me : engineer,
      createdBy: engineer,
    })
    const total = sheet.points.length
    if (status === 'IN_PROGRESS' && n % 6 === 4) {
      // 只按過「開始」、還沒有任何紀錄：經理可以刪除這張。
    } else if (status === 'IN_PROGRESS') {
      // 未填齊：有的只填一半，有的只剩暫存。
      fillSheet(
        world,
        sheet,
        {
          judged: Math.max(1, Math.floor(total / 2) - (n % 2)),
          fail: n % 4 === 3 ? [1] : [],
          drafts: n % 2 === 0 ? [total - 1] : [],
        },
        me,
      )
    } else if (status === 'COMPLETED') {
      const fails =
        n % 3 === 0 ? [1] : n % 7 === 0 ? [1, Math.min(2, total)] : []
      fillSheet(
        world,
        sheet,
        { judged: total, fail: fails, na: n % 5 === 0 ? [total] : [] },
        me,
      )
      registerDeficiencies(
        world,
        sheet,
        n % 6 === 0 ? ['IMPROVING', 'OPEN'] : n % 3 === 0 ? ['IMPROVED'] : [],
        engineer,
      )
      if (n % 5 === 1) {
        world.reports.set(sheet.id, [
          {
            id: makeId(KIND.report, 1 + (n % 3)),
            number: `DEMO-RPT-00${1 + (n % 3)}`,
            state: n % 10 === 1 ? 'PENDING_ISSUE' : 'ISSUED',
          },
        ])
      }
    } else if (status === 'CANCELLED') {
      sheet.cancelled = {
        reason: '派錯位置，改開新單',
        from_status: n % 2 === 0 ? 'PENDING' : 'COMPLETED',
        at: isoOffset(world, -20),
        by: personRef(manager),
      }
      if (n % 2 !== 0) {
        fillSheet(world, sheet, { judged: total }, me)
      }
    }
  }
}
