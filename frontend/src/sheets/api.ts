// 查驗單（SHT）API client。
//
// 每個端點的方法、路徑、成功碼與是否需要冪等鍵都來自端點表（由後端
// schema 產生），這裡不手寫路徑；畫面與任務只呼叫文末的具名函式。
//
// 傳輸可換：預設走 HTTP；開發時可換成記憶體內的假資料（見 index.ts），
// 兩者共用 `Transport` 介面，所以畫面不需要知道背後是誰。

import { withBasePath } from '../basePath'
import { API_BASE, HttpError, SESSION_EXPIRED_EVENT } from '../http'
import type { HttpFieldError } from '../http'
import { noteOutage } from '../maintenance/maintenanceState'
import { ContractError, contractProblems } from './contract'
import { endpoints } from './contract.generated'
import type {
  AppliedChecklistList,
  ApplyTemplateBody,
  AssignBody,
  BatchItem,
  BatchList,
  BatchWrite,
  BulkNaBody,
  BulkNaResult,
  CallArgs,
  CallResult,
  CancelBody,
  ChecklistCreate,
  ChecklistListQuery,
  ChecklistOut,
  ChecklistPage,
  ChecklistPatch,
  ChecklistPreview,
  ChecklistPreviewBody,
  ChecklistSheetPage,
  CompleteBody,
  CompletionCheck,
  CorrectBasicsBody,
  DeficiencyCreate,
  DeficiencyList,
  DeficiencyOut,
  DispatchBatchRequest,
  DispatchBody,
  DraftList,
  DraftOut,
  DraftPut,
  DraftDelete,
  DuplicateCheckRequest,
  DuplicateCheckResponse,
  EndpointId,
  FieldSheetDetail,
  FieldSheetPage,
  FieldSheetQuery,
  FollowUpCreate,
  FollowUpOut,
  FollowUpPhotoForm,
  FollowUpPhotoReceipt,
  IntakeQuantities,
  IntakeQuantityQuery,
  OpenBatchRequest,
  OpenBatchResponse,
  OverdueSheetPage,
  PageQuery,
  ResultOut,
  ResultPut,
  ResultSheetOut,
  Sheet,
  SheetDetail,
  SheetEventPage,
  SheetList,
  SheetListQuery,
  SheetPage,
  SheetPatch,
  SheetStats,
  SheetStatsQuery,
  SystemList,
  TemplateListQuery,
  TemplateOptionPage,
  Transport,
  UndoBatchRequest,
  WorkflowSummary,
  ZoneBatchCreate,
  ZoneCreate,
  ZoneItem,
  ZoneList,
  ZoneListQuery,
  ZonePatch,
} from './types'

/**
 * 查驗單 API 的錯誤。`code`、`details`、`fields` 與其他功能區一致；
 * 409 版本衝突另帶 `current`（目前伺服器上的內容，SHT「慣例」）。
 */
export class SheetsApiError extends HttpError {
  /**
   * 409 衝突時的伺服器內容；草稿已消失時為 null，須保留本機輸入。
   * 其他錯誤為 undefined。
   */
  declare current?: unknown

  constructor(status: number, code?: string, details?: unknown) {
    super(status, code, details)
    this.name = 'SheetsApiError'
  }
}

/** 一般請求的時限；超過就中止，不讓確認框一直忙碌。 */
export const SHEETS_REQUEST_TIMEOUT_MS = 30_000
/** 含檔案的請求（照片）給久一點，手機網路差時仍要能被判定為逾時。 */
export const SHEETS_UPLOAD_TIMEOUT_MS = 120_000

/**
 * 請求超過時限沒有回應。寫入類請求這時**不知道有沒有成功**，
 * 畫面不能說成功也不能說失敗，只能請使用者重新載入核對。
 * 不是 `SheetsApiError`（沒有 HTTP 狀態），呼叫端沿用「連線不穩、可重送」的處理。
 */
export class SheetsTimeoutError extends Error {
  readonly method: string

  constructor(method: string) {
    super('Sheets request timed out')
    this.name = 'SheetsTimeoutError'
    this.method = method
  }

  /** 寫入類請求逾時：結果未知。 */
  get uncertain(): boolean {
    return this.method !== 'GET'
  }
}

function isJsonPointer(path: string): boolean {
  if (path === '') return true
  return path.startsWith('/') && !/(?:~(?![01]))/.test(path)
}

function readFieldErrors(value: unknown): HttpFieldError[] | undefined {
  if (!Array.isArray(value) || value.length > 100) return undefined
  const fields: HttpFieldError[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) return undefined
    const { path, code } = entry as Record<string, unknown>
    if (
      typeof path !== 'string' ||
      !isJsonPointer(path) ||
      typeof code !== 'string' ||
      !code.trim()
    ) {
      return undefined
    }
    fields.push({ path, code })
  }
  return fields
}

/**
 * 開發與測試：每個回應都精確比對契約（多一個鍵也算錯），讓前後端漂移立刻現形。
 * 正式版：只對「讀取」（GET）檢查缺欄位、型別不對，容忍後端多出來的鍵；
 * 後端回舊形狀或缺欄位時，畫面拿到的是可辨識的 `SheetsShapeError`，
 * 各頁顯示「讀不到，請重新載入」，不會讀到 undefined 而整頁當掉。
 * 寫入不在正式版檢查：動作已經成功，不能因為回應形狀而告訴使用者失敗。
 */
const strictContract = () => import.meta.env.DEV

/**
 * 回應的形狀和契約不符（缺欄位、型別不對，開發時連多出的鍵也算）。
 * 是「資料格式不符」，不是連不上：請使用者重新整理，仍然一樣就回報。
 */
export class SheetsShapeError extends ContractError {
  readonly endpoint: string

  constructor(endpoint: string, model: string, problems: string[]) {
    super(model, problems)
    this.name = 'SheetsShapeError'
    this.endpoint = endpoint
  }
}

function expand(
  template: string,
  params: Record<string, string> | undefined,
): string {
  return template.replace(/{(\w+)}/g, (_, name: string) => {
    const value = params?.[name]
    if (value === undefined) throw new Error(`缺少路徑參數 ${name}`)
    return encodeURIComponent(value)
  })
}

function queryString(query: object | undefined): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null) continue
    search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

function multipartBody(body: object | undefined, file: Blob): FormData {
  const form = new FormData()
  for (const [key, value] of Object.entries(body ?? {})) {
    if (value !== undefined && value !== null) form.set(key, String(value))
  }
  form.set('file', file)
  return form
}

async function failure(response: Response): Promise<SheetsApiError> {
  let code: string | undefined
  let details: unknown
  let fields: HttpFieldError[] | undefined
  let current: unknown
  try {
    const body = (await response.json()) as {
      error?: { code?: string; details?: unknown; fields?: unknown }
      current?: unknown
    }
    code = body.error?.code
    details = body.error?.details
    current = body.current
    if (response.status === 422) fields = readFieldErrors(body.error?.fields)
  } catch {
    // 非 JSON 錯誤回應以狀態碼處理。
  }
  const retryAfter = response.headers?.get?.('Retry-After')
  noteOutage(response.status, code, details, retryAfter)
  const error = new SheetsApiError(response.status, code, details)
  if (fields !== undefined) error.fields = fields
  if (current !== undefined) error.current = current
  if (retryAfter && /^\d{1,6}$/.test(retryAfter.trim())) {
    error.retryAfterSeconds = Number(retryAfter.trim())
  }
  return error
}

/** 真實的 HTTP 傳輸。 */
export const httpTransport: Transport = async <K extends EndpointId>(
  id: K,
  args: CallArgs<K>,
): Promise<CallResult<K>> => {
  const spec = endpoints[id]
  const url =
    API_BASE +
    expand(spec.path, args.path as Record<string, string> | undefined) +
    queryString(args.query)
  const headers: Record<string, string> = {}
  if (args.idempotencyKey) headers['Idempotency-Key'] = args.idempotencyKey
  let body: BodyInit | undefined
  if (spec.multipart) {
    body = multipartBody(args.body, args.file as Blob)
  } else if (args.body !== undefined) {
    body = JSON.stringify(args.body)
    headers['Content-Type'] = 'application/json'
  }
  // 沒有回應就不能讓確認框永遠忙碌：逾時就中止請求，並明說「還不確定」。
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(
    () => {
      timedOut = true
      controller.abort()
    },
    spec.multipart ? SHEETS_UPLOAD_TIMEOUT_MS : SHEETS_REQUEST_TIMEOUT_MS,
  )
  const relay = () => controller.abort(args.signal?.reason)
  if (args.signal?.aborted) relay()
  else args.signal?.addEventListener('abort', relay)
  try {
    const response = await fetch(withBasePath(url), {
      method: spec.method,
      credentials: 'same-origin',
      headers,
      body,
      signal: controller.signal,
    })
    if (!response.ok) {
      if (response.status === 401) {
        window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT))
      }
      throw await failure(response)
    }
    const replayed = response.headers.get('Idempotent-Replay') === 'true'
    if (response.status === 204) {
      return { status: 204, replayed, data: undefined } as CallResult<K>
    }
    let data: unknown
    try {
      data = await response.json()
    } catch (error) {
      if (timedOut) throw error
      // 成功狀態碼但本文不是 JSON：是伺服器回應異常，不是連不上。
      throw new SheetsApiError(response.status)
    }
    if (spec.response && (strictContract() || spec.method === 'GET')) {
      const found = contractProblems(spec.response, data)
      const blocking = strictContract()
        ? found
        : found.filter((problem) => !problem.endsWith(': unknown key'))
      if (blocking.length > 0)
        throw new SheetsShapeError(String(id), spec.response, blocking)
    }
    return { status: response.status, replayed, data } as CallResult<K>
  } catch (error) {
    if (timedOut) throw new SheetsTimeoutError(spec.method)
    throw error
  } finally {
    clearTimeout(timer)
    args.signal?.removeEventListener('abort', relay)
  }
}

let active: Transport = httpTransport

/** 換掉目前的傳輸（假資料、測試）；回傳還原函式。 */
export function setSheetsTransport(next: Transport): () => void {
  const previous = active
  active = next
  return () => {
    active = previous
  }
}

/** 目前使用的傳輸。 */
export function currentSheetsTransport(): Transport {
  return active
}

async function data<K extends EndpointId>(
  id: K,
  args: CallArgs<K>,
): Promise<CallResult<K>['data']> {
  return (await active(id, args)).data
}

/** 冪等請求的結果：`replayed` 為真代表是先前同一把鍵的回放。 */
export interface Idempotent<T> {
  data: T
  replayed: boolean
}

/** 寫入「建立或取代」的結果：`created` 為真是 201。 */
export interface Written<T> {
  data: T
  created: boolean
}

// ---- 位置、批次、系統 ----

export const zonesApi = {
  list: (pid: string, query?: ZoneListQuery): Promise<ZoneList> =>
    data('zones.list', { path: { pid }, query }),
  create: (pid: string, body: ZoneCreate): Promise<ZoneItem> =>
    data('zones.create', { path: { pid }, body }),
  batchCreate: (pid: string, body: ZoneBatchCreate): Promise<ZoneList> =>
    data('zones.batch_create', { path: { pid }, body }),
  update: (pid: string, zoneId: string, body: ZonePatch): Promise<ZoneItem> =>
    data('zones.update', { path: { pid, zone_id: zoneId }, body }),
  remove: (pid: string, zoneId: string): Promise<undefined> =>
    data('zones.delete', { path: { pid, zone_id: zoneId } }),
}

export const batchesApi = {
  list: (pid: string): Promise<BatchList> =>
    data('batches.list', { path: { pid } }),
  create: (pid: string, body: BatchWrite): Promise<BatchItem> =>
    data('batches.create', { path: { pid }, body }),
  rename: (
    pid: string,
    batchId: string,
    body: BatchWrite,
  ): Promise<BatchItem> =>
    data('batches.rename', { path: { pid, batch_id: batchId }, body }),
  remove: (pid: string, batchId: string): Promise<undefined> =>
    data('batches.delete', { path: { pid, batch_id: batchId } }),
}

export const systemsApi = {
  list: (pid: string): Promise<SystemList> =>
    data('systems.list', { path: { pid } }),
}

// ---- 開單與查驗單 ----

export const sheetsApi = {
  /** 開單（單張與批次共用）；`idempotencyKey` 重試時沿用同一把。 */
  async createBatch(
    pid: string,
    body: OpenBatchRequest,
    idempotencyKey: string,
  ): Promise<Idempotent<OpenBatchResponse>> {
    const result = await active('sheets.create_batch', {
      path: { pid },
      body,
      idempotencyKey,
    })
    return { data: result.data, replayed: result.replayed }
  },
  checkDuplicates: (
    pid: string,
    body: DuplicateCheckRequest,
  ): Promise<DuplicateCheckResponse> =>
    data('sheets.check_duplicates', { path: { pid }, body }),
  dispatchBatch: (
    pid: string,
    body: DispatchBatchRequest,
  ): Promise<SheetList> =>
    data('sheets.dispatch_batch', { path: { pid }, body }),
  undoBatch: (pid: string, body: UndoBatchRequest): Promise<undefined> =>
    data('sheets.undo_batch', { path: { pid }, body }),
  list: (pid: string, query?: SheetListQuery): Promise<SheetPage> =>
    data('sheets.list', { path: { pid }, query }),
  stats: (pid: string, query?: SheetStatsQuery): Promise<SheetStats> =>
    data('sheets.stats', { path: { pid }, query }),
  get: (id: string): Promise<SheetDetail> =>
    data('sheets.get', { path: { id } }),
  update: (id: string, body: SheetPatch): Promise<Sheet> =>
    data('sheets.update', { path: { id }, body }),
  dispatch: (id: string, body: DispatchBody = {}): Promise<Sheet> =>
    data('sheets.dispatch', { path: { id }, body }),
  assign: (id: string, body: AssignBody): Promise<Sheet> =>
    data('sheets.assign', { path: { id }, body }),
  start: (id: string): Promise<Sheet> =>
    data('sheets.start', { path: { id } }),
  complete: (id: string, body: CompleteBody = {}): Promise<Sheet> =>
    data('sheets.complete', { path: { id }, body }),
  cancel: (id: string, body: CancelBody): Promise<Sheet> =>
    data('sheets.cancel', { path: { id }, body }),
  restore: (id: string): Promise<Sheet> =>
    data('sheets.restore', { path: { id } }),
  remove: (id: string): Promise<undefined> =>
    data('sheets.delete', { path: { id } }),
  correctBasics: (id: string, body: CorrectBasicsBody): Promise<Sheet> =>
    data('sheets.correct_basics', { path: { id }, body }),
  events: (id: string, query?: PageQuery): Promise<SheetEventPage> =>
    data('sheets.events', { path: { id }, query }),
}

// ---- 現場填寫、缺失與改善 ----

export const resultsApi = {
  list: (id: string): Promise<ResultSheetOut> =>
    data('results.list', { path: { id } }),
  /** 完整替換一項結果；201＝新增、200＝取代。 */
  async put(
    id: string,
    pointId: string,
    body: ResultPut,
  ): Promise<Written<ResultOut>> {
    const result = await active('results.put', {
      path: { id, point_id: pointId },
      body,
    })
    return { data: result.data, created: result.status === 201 }
  },
  bulkNa: (id: string, body: BulkNaBody): Promise<BulkNaResult> =>
    data('results.bulk_na', { path: { id }, body }),
  completionCheck: (id: string): Promise<CompletionCheck> =>
    data('completion_check.get', { path: { id } }),
}

export const draftsApi = {
  list: (id: string): Promise<DraftList> =>
    data('drafts.list', { path: { id } }),
  /** 存暫存；201＝新建、200＝更新；版本一律沿用伺服器回應。 */
  async put(
    id: string,
    pointId: string,
    body: DraftPut,
  ): Promise<Written<DraftOut>> {
    const result = await active('drafts.put', {
      path: { id, point_id: pointId },
      body,
    })
    return { data: result.data, created: result.status === 201 }
  },
  remove: (
    id: string,
    pointId: string,
    body: DraftDelete,
  ): Promise<undefined> =>
    data('drafts.delete', { path: { id, point_id: pointId }, body }),
}

export const deficienciesApi = {
  list: (id: string): Promise<DeficiencyList> =>
    data('deficiencies.list', { path: { id } }),
  create: (
    id: string,
    pointId: string,
    body: DeficiencyCreate,
    idempotencyKey: string,
  ): Promise<DeficiencyOut> =>
    data('deficiencies.create', {
      path: { id, point_id: pointId },
      body,
      idempotencyKey,
    }),
  async registerFollowUp(
    id: string,
    deficiencyId: string,
    body: FollowUpCreate,
    idempotencyKey: string,
  ): Promise<Idempotent<FollowUpOut>> {
    const result = await active('follow_ups.create', {
      path: { id, deficiency_id: deficiencyId },
      body,
      idempotencyKey,
    })
    return { data: result.data, replayed: result.replayed }
  },
  async uploadPhoto(
    id: string,
    deficiencyId: string,
    form: FollowUpPhotoForm,
    file: Blob,
    idempotencyKey: string,
  ): Promise<Idempotent<FollowUpPhotoReceipt>> {
    const result = await active('follow_ups.upload_photo', {
      path: { id, deficiency_id: deficiencyId },
      body: form,
      file,
      idempotencyKey,
    })
    return { data: result.data, replayed: result.replayed }
  },
}

// ---- 檢查表與範本 ----

export const checklistsApi = {
  list: (pid: string, query?: ChecklistListQuery): Promise<ChecklistPage> =>
    data('checklists.list', { path: { pid }, query }),
  create: (pid: string, body: ChecklistCreate): Promise<ChecklistOut> =>
    data('checklists.create', { path: { pid }, body }),
  update: (
    pid: string,
    itemId: string,
    body: ChecklistPatch,
  ): Promise<ChecklistOut> =>
    data('checklists.update', { path: { pid, item_id: itemId }, body }),
  previewChange: (
    pid: string,
    itemId: string,
    body: ChecklistPreviewBody,
  ): Promise<ChecklistPreview> =>
    data('checklists.preview_change', {
      path: { pid, item_id: itemId },
      body,
    }),
  deactivate: (pid: string, itemId: string): Promise<ChecklistOut> =>
    data('checklists.deactivate', { path: { pid, item_id: itemId } }),
  activate: (pid: string, itemId: string): Promise<ChecklistOut> =>
    data('checklists.activate', { path: { pid, item_id: itemId } }),
  remove: (pid: string, itemId: string): Promise<undefined> =>
    data('checklists.delete', { path: { pid, item_id: itemId } }),
  sheets: (
    pid: string,
    itemId: string,
    query?: PageQuery,
  ): Promise<ChecklistSheetPage> =>
    data('checklists.sheets', { path: { pid, item_id: itemId }, query }),
  applyTemplate: (
    pid: string,
    body: ApplyTemplateBody,
  ): Promise<AppliedChecklistList> =>
    data('checklists.apply_template', { path: { pid }, body }),
  templates: (
    pid: string,
    query?: TemplateListQuery,
  ): Promise<TemplateOptionPage> =>
    data('templates.list', { path: { pid }, query }),
}

// ---- 概況、統計、現場與管理台 ----

/** 結案前的影響計數；沿用既有生命週期讀取端點。 */
export const lifecycleApi = {
  get: (pid: string) => data('lifecycle.get', { path: { pid } }),
}

export const summaryApi = {
  get: (pid: string): Promise<WorkflowSummary> =>
    data('summary.get', { path: { pid } }),
  intakeQuantities: (
    pid: string,
    query?: IntakeQuantityQuery,
  ): Promise<IntakeQuantities> =>
    data('intake_quantities.get', { path: { pid }, query }),
}

export const fieldApi = {
  list: (query?: FieldSheetQuery): Promise<FieldSheetPage> =>
    data('field.sheets.list', { query }),
  get: (id: string): Promise<FieldSheetDetail> =>
    data('field.sheets.get', { path: { id } }),
}

export const overdueApi = {
  list: (query?: PageQuery): Promise<OverdueSheetPage> =>
    data('overdue_sheets.list', { query }),
}
