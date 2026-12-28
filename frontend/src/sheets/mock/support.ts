// 假資料處理器共用的輔助：錯誤、角色檢查、查詢單、操作紀錄、分頁與冪等。

import { SheetsApiError } from '../api'
import type { HttpFieldError } from '../../http'
import type { SheetDetail, SheetRole } from '../types'
import { atLeast, presentSheet, visibleTo } from './rules'
import type { Person, World } from './world'
import { nextId } from './world'

export interface MockFailure {
  status: number
  code?: string
  details?: unknown
  fields?: HttpFieldError[]
  /** 409 衝突時伺服器回的目前內容。 */
  current?: unknown
  retryAfterSeconds?: number
}

export interface Ctx {
  world: World
  role(): SheetRole
  /** 系統管理員：不是專案角色；進貨統計等「明確角色清單」端點對他放行（SHT-R105）。 */
  isAdmin(): boolean
  me(): Person
  /** 改善照片上傳後的識別，依缺失分組。 */
  uploads: Map<string, Set<string>>
}

export interface Args {
  path?: Record<string, string>
  query?: Record<string, unknown>
  body?: Record<string, unknown> & object
  idempotencyKey?: string
  file?: Blob
  signal?: AbortSignal
}

export interface Reply {
  status?: number
  data?: unknown
  replayed?: boolean
}

export type Handler = (ctx: Ctx, args: Args) => Reply

export function failure(info: MockFailure): SheetsApiError {
  const error = new SheetsApiError(info.status, info.code, info.details)
  if (info.fields) error.fields = info.fields
  if (info.current !== undefined) error.current = info.current
  if (info.retryAfterSeconds !== undefined) {
    error.retryAfterSeconds = info.retryAfterSeconds
  }
  return error
}

export function fail(
  status: number,
  code: string,
  extra: Partial<MockFailure> = {},
): never {
  throw failure({ status, code, ...extra })
}

export const notFound = (): never => fail(404, 'resource.not_found')
export const forbidden = (): never => fail(403, 'permission.denied')

/** 欄位錯誤：422 加 JSON Pointer 路徑與欄位碼。 */
export function invalid(path: string, code = 'field.invalid'): never {
  return fail(422, 'request.validation_failed', {
    fields: [{ path, code }],
  })
}

export function requireRole(ctx: Ctx, minimum: SheetRole): void {
  if (!atLeast(ctx.role(), minimum)) forbidden()
}

export function pathParam(args: Args, name: string): string {
  const value = args.path?.[name]
  if (value === undefined) throw new Error(`mock: 缺少路徑參數 ${name}`)
  return value
}

/** 取一張單；不存在或角色看不到（草稿）都回 404。 */
export function findSheet(ctx: Ctx, id: string): SheetDetail {
  const stored = ctx.world.sheets.find((sheet) => sheet.id === id)
  if (!stored || !visibleTo(ctx.role(), stored)) return notFound()
  return stored
}

export function view(ctx: Ctx, stored: SheetDetail): SheetDetail {
  return presentSheet(ctx.world, ctx.role(), stored)
}

export function bump(sheet: SheetDetail): void {
  sheet.row_version += 1
}

export function emit(
  ctx: Ctx,
  sheetId: string,
  type: string,
  summary: Record<string, unknown> = {},
): void {
  const list = ctx.world.events.get(sheetId) ?? []
  const me = ctx.me()
  list.unshift({
    id: nextId(ctx.world, 'event'),
    event_type: type,
    occurred_at: ctx.world.clock.now,
    actor: { id: me.id, name_zh: me.name_zh },
    summary,
  })
  ctx.world.events.set(sheetId, list)
}

// ---- cursor 分頁（API-R08）----

export function paginate<T>(
  items: T[],
  query: Record<string, unknown> | undefined,
): { items: T[]; next_cursor: string | null } {
  const { cursor, limit, ...rest } = query ?? {}
  const size = typeof limit === 'number' ? limit : 50
  if (size < 1 || size > 100) invalid('/limit', 'field.out_of_range')
  const signature = JSON.stringify(rest)
  let offset = 0
  if (typeof cursor === 'string' && cursor) {
    try {
      const decoded = JSON.parse(atob(cursor)) as { o: number; f: string }
      if (decoded.f !== signature) throw new Error('filters changed')
      offset = decoded.o
    } catch {
      // 換篩選拿舊 cursor，或 cursor 無法解讀：422（API-R08）。
      return invalid('/cursor')
    }
  }
  const page = items.slice(offset, offset + size)
  const end = offset + size
  return {
    items: page,
    next_cursor:
      end < items.length
        ? btoa(JSON.stringify({ o: end, f: signature }))
        : null,
  }
}

// ---- 冪等（SHT-R22）----

export function idempotent(
  ctx: Ctx,
  purpose: string,
  args: Args,
  run: () => Reply,
  conflictCode: string,
): Reply {
  const key = args.idempotencyKey
  if (!key) {
    return invalid('/Idempotency-Key', 'field.required')
  }
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(key))
    return invalid('/Idempotency-Key')
  const scope = `${ctx.world.project.id}|${ctx.me().id}|${purpose}|${key}`
  const fingerprint = JSON.stringify([args.path, args.body])
  const known = ctx.world.idempotency.get(scope)
  if (known) {
    const marker = known.data as { undone?: boolean } | undefined
    if (marker?.undone) fail(409, 'inspection_task.open_request_undone')
    if (known.fingerprint !== fingerprint) fail(409, conflictCode)
    return { status: 200, data: known.data, replayed: true }
  }
  const reply = run()
  ctx.world.idempotency.set(scope, {
    fingerprint,
    status: reply.status ?? 201,
    data: reply.data,
  })
  return reply
}

// ---- 十進位字串（進貨數量以 1/1000 為單位的整數加總）----

export function toMilli(text: string): bigint {
  const [whole, fraction = ''] = text.split('.')
  return BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'))
}

export function fromMilli(value: bigint): string {
  const whole = value / 1000n
  const fraction = (value % 1000n).toString().padStart(3, '0')
  const trimmed = fraction.replace(/0+$/, '')
  return trimmed ? `${whole}.${trimmed}` : `${whole}`
}
