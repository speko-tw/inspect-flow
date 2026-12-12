// 維護狀態：偵測反向代理的維護頁與上游中斷（UDS-R40）；照片上傳在維護
// 中暫停、恢復後續傳。
//
// 反向代理在維護時對 API 路徑回 503、`Retry-After`、
// `error.code=server.temporarily_unavailable`、`details.reason=maintenance`；
// 連不上 app 時回 502／504、`reason=upstream_unavailable`。app 自己回的
// 錯誤（例如 SQLite 寫鎖忙碌的 503）沒有這些 reason，一律不當成維護。
//
// 這個模組不依賴 http.ts（http.ts 會呼叫這裡），所以健康檢查直接用
// fetch；狀態放在模組層級的 store，讓 API 客戶端與畫面共用同一份。

import { useSyncExternalStore } from 'react'

import { withBasePath } from '../basePath'

/** 代理沒給或給了看不懂的 `Retry-After` 時的輪詢間隔（秒）。 */
export const DEFAULT_RETRY_SECONDS = 30
/** 輪詢間隔下限（秒），避免代理回很小的值時打爆健康檢查。 */
export const MIN_RETRY_SECONDS = 5
/** 輪詢間隔上限（秒）；代理給再大的值也不讓使用者等更久。 */
export const MAX_RETRY_SECONDS = 120

const TEMPORARILY_UNAVAILABLE = 'server.temporarily_unavailable'
const HEALTH_PATH = '/api/v1/health'

/** `maintenance`：代理維護頁；`upstream`：代理連不上 app（502／504）。 */
export type OutageKind = 'maintenance' | 'upstream'

export interface MaintenanceState {
  active: boolean
  kind: OutageKind | null
  /** 下一次自動檢查前的等待秒數；只在 `active` 時有意義。 */
  retryAfterSeconds: number
  /** 每次需要重排下一次輪詢時遞增；畫面用它當計時器的依賴。 */
  generation: number
  /** 健康檢查進行中。 */
  checking: boolean
  /** 剛從維護恢復，等使用者看過提示。 */
  recovered: boolean
}

const IDLE: MaintenanceState = {
  active: false,
  kind: null,
  retryAfterSeconds: DEFAULT_RETRY_SECONDS,
  generation: 0,
  checking: false,
  recovered: false,
}

let state: MaintenanceState = IDLE
const listeners = new Set<() => void>()

function update(next: Partial<MaintenanceState>) {
  state = { ...state, ...next }
  for (const listener of [...listeners]) listener()
}

export function getMaintenanceState(): MaintenanceState {
  return state
}

export function subscribeMaintenance(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 把狀態與訂閱清空；只給測試在每個案例後還原用。 */
export function resetMaintenance() {
  state = IDLE
  listeners.clear()
}

/** 畫面用：訂閱維護狀態。 */
export function useMaintenance(): MaintenanceState {
  return useSyncExternalStore(
    subscribeMaintenance,
    getMaintenanceState,
    getMaintenanceState,
  )
}

/**
 * 解析 `Retry-After`（只認整數秒；HTTP 日期格式代理不會送，當作沒給），
 * 並限制在 5～120 秒。沒給或不合法回預設 30 秒。
 */
export function parseRetryAfter(value: string | null | undefined): number {
  const text = value?.trim() ?? ''
  if (!/^\d+$/.test(text)) return DEFAULT_RETRY_SECONDS
  const seconds = Number(text)
  return Math.min(MAX_RETRY_SECONDS, Math.max(MIN_RETRY_SECONDS, seconds))
}

function reasonOf(details: unknown): string | undefined {
  if (details && typeof details === 'object' && 'reason' in details) {
    const { reason } = details as { reason: unknown }
    return typeof reason === 'string' ? reason : undefined
  }
  return undefined
}

/**
 * 判斷一個失敗回應是不是代理造成的維護或上游中斷；不是就回 `null`。
 * 503 必須同時帶 `server.temporarily_unavailable` 與 `reason=maintenance`
 * 才算維護，app 自己的 503 不誤判；502／504 只認 `upstream_unavailable`
 * （代理的 API 路徑一律帶 reason，沒有 reason 的不猜）。
 */
export function classifyOutage(
  status: number,
  code: string | undefined,
  details: unknown,
): OutageKind | null {
  const reason = reasonOf(details)
  if (status === 503) {
    return code === TEMPORARILY_UNAVAILABLE && reason === 'maintenance'
      ? 'maintenance'
      : null
  }
  if (status === 502 || status === 504) {
    return reason === 'upstream_unavailable' ? 'upstream' : null
  }
  return null
}

/** 已拋出的 API 錯誤是不是代理維護或上游中斷。 */
export function outageKindOf(error: unknown): OutageKind | null {
  if (!(error instanceof Error)) return null
  const { status, code, details } = error as {
    status?: unknown
    code?: unknown
    details?: unknown
  }
  if (typeof status !== 'number') return null
  return classifyOutage(
    status,
    typeof code === 'string' ? code : undefined,
    details,
  )
}

/**
 * 進入維護狀態。已在維護中就維持原本的輪詢排程：持續失敗的其他請求
 * 不能一直把下一次健康檢查往後推。
 */
export function enterMaintenance(kind: OutageKind, retryAfterSeconds: number) {
  if (state.active) return
  update({
    active: true,
    kind,
    retryAfterSeconds,
    generation: state.generation + 1,
    recovered: false,
  })
}

/** 若這個失敗回應屬於維護或上游中斷，就進入維護狀態。 */
export function noteOutage(
  status: number,
  code: string | undefined,
  details: unknown,
  retryAfterHeader?: string | null,
) {
  const kind = classifyOutage(status, code, details)
  if (kind) enterMaintenance(kind, parseRetryAfter(retryAfterHeader))
}

/**
 * 給不經 `request()` 的 fetch 呼叫（認證、`me`）用：
 * 只看 502／503／504，讀 clone 的本文判斷，絕不影響原本的回應。
 */
export function observeResponse(response: Response) {
  const status = response?.status
  if (status !== 502 && status !== 503 && status !== 504) return
  const retryAfter = response.headers?.get?.('Retry-After')
  void (async () => {
    let code: string | undefined
    let details: unknown
    try {
      const body = (await response.clone().json()) as {
        error?: { code?: string; details?: unknown }
      }
      code = body.error?.code
      details = body.error?.details
    } catch {
      // 非 JSON 回應沒有 reason，classifyOutage 會判為非維護。
    }
    noteOutage(status, code, details, retryAfter)
  })()
}

function abortError() {
  return new DOMException('Aborted', 'AbortError')
}

/**
 * 等到不在維護中才 resolve（沒在維護就立刻 resolve）。照片上傳用它暫停
 * 自動送出，恢復後續傳；`signal` 中止時以 `AbortError` 結束。
 */
export function waitForRecovery(signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError())
    if (!state.active) return resolve()
    const finish = (settle: () => void) => {
      unsubscribe()
      signal?.removeEventListener('abort', onAbort)
      settle()
    }
    const unsubscribe = subscribeMaintenance(() => {
      if (!state.active) finish(resolve)
    })
    const onAbort = () => finish(() => reject(abortError()))
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * 可被維護打斷的等待：計時到或開始維護就 resolve（並清掉計時器），
 * 讓退避中的重試不會跨過維護後又自己送出；`signal` 中止時以
 * `AbortError` 結束。
 */
export function sleepUnlessMaintenance(
  ms: number,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError())
    if (state.active) return resolve()
    const finish = (settle: () => void) => {
      clearTimeout(timer)
      unsubscribe()
      signal?.removeEventListener('abort', onAbort)
      settle()
    }
    const timer = setTimeout(() => finish(resolve), ms)
    const unsubscribe = subscribeMaintenance(() => {
      if (state.active) finish(resolve)
    })
    const onAbort = () => finish(() => reject(abortError()))
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * 打一次健康檢查端點。成功就離開維護狀態並標記「剛恢復」；
 * 仍是 502／503／504 或連不上就依回應的 `Retry-After` 重排下一次。
 * 已有檢查進行中時直接略過。
 */
export async function checkHealth(): Promise<boolean> {
  if (!state.active || state.checking) return false
  update({ checking: true })
  try {
    const response = await fetch(withBasePath(HEALTH_PATH), {
      credentials: 'same-origin',
      cache: 'no-store',
    })
    if (response.ok) {
      update({
        active: false,
        kind: null,
        checking: false,
        recovered: true,
      })
      return true
    }
    update({
      checking: false,
      generation: state.generation + 1,
      retryAfterSeconds: parseRetryAfter(response.headers.get('Retry-After')),
    })
  } catch {
    update({ checking: false, generation: state.generation + 1 })
  }
  return false
}

/** 使用者看過「已恢復」提示後收起。 */
export function dismissRecovered() {
  if (state.recovered) update({ recovered: false })
}
