import { HttpError, request } from '../../../http'

/** 查驗單類型；與後端 `inspection_type` 一致。 */
export type SheetType = 'INTAKE' | 'BUILD' | 'TEST'

/** 一張查驗單在「挑查驗單」裡的一列（一張單一列，RPT-R01）。 */
export interface ReportSheetRow {
  id: string
  task_id: string
  name: string
  checklist_name: string
  inspection_type: SheetType
  system: { name: string; code: string | null }
  batch: { id: string; name: string } | null
  location: {
    zone_id: string | null
    name: string | null
    floor: string | null
    text: string | null
  }
  /** 1＝自主檢查，2＝抽查（驗）；同一份報告不能混。 */
  inspection_level: 1 | 2
  inspection_date: string | null
  eligible: boolean
  /** 不能選的原因代碼：作廢或還沒完成。 */
  ineligible_reason: 'VOIDED' | 'NOT_COMPLETED' | null
  result_summary: {
    conforming: number
    nonconforming: number
    not_applicable: number
  }
  open_defects: number
  /** 已收進哪些報告（含還沒核發的草稿）。 */
  report_refs: { id: string; number: string; state: string }[]
  /** 這張單含的內部項目；取消個別項次與照片以項目為單位。 */
  items?: {
    id: string
    title: string
    eligible: boolean
    ineligible_reason: string | null
    point_ids: string[]
    photo_ids: string[]
  }[]
}

/** 篩選條件；空值不送。 */
export interface SheetFilters {
  inspection_type?: SheetType
  system_name?: string
  zone_id?: string
  batch_id?: string
  inspection_date_from?: string
  inspection_date_to?: string
  /** NONE＝還沒收進報告的；不給＝全部。 */
  in_report?: 'NONE' | 'ANY'
}

/** 展開或建立時後端附的提醒（只提醒、不阻擋）。 */
export type SourceWarning =
  | { code: 'mixed_types'; types: SheetType[] }
  | { code: 'already_in_report'; task_id: string; document_numbers: string[] }
  | { code: 'open_defects'; count: number }
  | { code: 'default_template_unavailable'; message?: string }

/** 預設樣板失效時，後端回的提示碼。 */
export const DEFAULT_TEMPLATE_FALLBACK = 'default_template_unavailable'

/** 批次分組（先預覽，再建立）。 */
export interface BatchGroup {
  system: { name: string; code: string | null }
  inspection_type: SheetType
  task_ids: string[]
  /** 預覽時為 null；建立後才有。 */
  report_id: string | null
  document_number: string | null
}

export interface BatchResult {
  groups: BatchGroup[]
  warnings: SourceWarning[]
}

/** 讀取專案的可挑查驗單；此 API 只查詢，不建立任何報告資料。 */
export async function getReportSheets(
  projectId: string,
  filters: SheetFilters,
  signal?: AbortSignal,
): Promise<{ items: ReportSheetRow[] }> {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value) query.set(key, value)
  }
  const suffix = query.size ? `?${query.toString()}` : ''
  return request(`/projects/${projectId}/report-preview/sources${suffix}`, {
    signal,
  })
}

/** 先試算：依系統與類型分成幾組，不建立任何東西。 */
export function previewBatch(
  projectId: string,
  taskIds: string[],
  groupBy: ('system' | 'type')[],
  signal?: AbortSignal,
): Promise<BatchResult> {
  return request(`/projects/${projectId}/reports:batch-create`, {
    method: 'POST',
    body: JSON.stringify({
      task_ids: taskIds,
      group_by: groupBy,
      dry_run: true,
    }),
    signal,
  })
}

/**
 * 連線中斷或逾時：請求可能已經送到伺服器，不知道有沒有建立。
 * 畫面要照「還不確定」處理：用同一把冪等鍵再試，不會重複建立。
 */
export class CreateUncertainError extends Error {
  constructor(readonly reason: 'timeout' | 'network') {
    super(reason === 'timeout' ? '建立逾時' : '連線中斷')
    this.name = 'CreateUncertainError'
  }
}

/** 建立逾時的預設秒數；寫入類請求要等得比查詢久。 */
export const CREATE_TIMEOUT_MS = 30_000

/**
 * 批次建立草稿；`idempotencyKey` 由呼叫端依「同一組選取」保管，
 * 重試時沿用同一把，後端就回同一份結果（全成或全敗，不重複建立）。
 */
export async function createReportBatch(
  projectId: string,
  body: {
    taskIds: string[]
    groupBy: ('system' | 'type')[]
    templateVersionId?: string
  },
  idempotencyKey: string,
  timeoutMs: number = CREATE_TIMEOUT_MS,
): Promise<BatchResult & { replayed: boolean }> {
  const controller = new AbortController()
  let timedOut = false
  const timer = window.setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  try {
    const result = await request<BatchResult>(
      `/projects/${projectId}/reports:batch-create`,
      {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
          task_ids: body.taskIds,
          group_by: body.groupBy,
          ...(body.templateVersionId
            ? { template_version_id: body.templateVersionId }
            : {}),
        }),
        signal: controller.signal,
      },
    )
    return { ...result, replayed: false }
  } catch (caught) {
    if (caught instanceof HttpError) throw caught
    if (timedOut) throw new CreateUncertainError('timeout')
    if (caught instanceof DOMException && caught.name === 'AbortError')
      throw caught
    throw new CreateUncertainError('network')
  } finally {
    window.clearTimeout(timer)
  }
}

/** 每一組選取一把冪等鍵；選取、分組方式一變就換新的。 */
export function createKeyKeeper(
  makeKey: () => string = () => crypto.randomUUID(),
) {
  let fingerprint = ''
  let key = ''
  return {
    /** 同一組（依排序後的 id 與分組方式）永遠拿到同一把。 */
    keyFor(taskIds: string[], groupBy: string[]): string {
      const next = `${[...taskIds].sort().join(',')}|${groupBy.join('+')}`
      if (next !== fingerprint) {
        fingerprint = next
        key = makeKey()
      }
      return key
    },
    /** 成功後清掉，下一次（即使選一樣的單）是新的一件事。 */
    done() {
      fingerprint = ''
      key = ''
    },
  }
}

/** 把整張查驗單展開成報告收錄的內部節點（唯讀，不建立任何東西）。 */
export function expandSheets(
  projectId: string,
  taskIds: string[],
): Promise<{
  selections: {
    selection_type: string
    source_record_id: string
    selected: boolean
  }[]
  warnings: SourceWarning[]
}> {
  return request(`/projects/${projectId}/reports:expand`, {
    method: 'POST',
    body: JSON.stringify({ task_ids: taskIds }),
  })
}
