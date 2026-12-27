// 假資料傳輸：在記憶體內回答全部 54 個端點，行為照規格的狀態機、權限與
// 錯誤碼。與真後端共用 `Transport` 介面，所以畫面可以直接換用。

import { endpoints } from '../contract.generated'
import type {
  CallArgs,
  CallResult,
  EndpointId,
  SheetRole,
  Transport,
} from '../types'
import { checklists } from './handlers/checklists'
import { fill } from './handlers/fill'
import { batches, systems, zones } from './handlers/layout'
import { open } from './handlers/open'
import { sheets } from './handlers/sheets'
import { views } from './handlers/views'
import { atLeast } from './rules'
import {
  failure,
  fail,
  invalid,
  forbidden,
  type Args,
  type Ctx,
  type Handler,
  type MockFailure,
} from './support'
import { validateInput } from './validation'
import { buildWorld } from './world'
import type { Person, Scenario, World, WorldOptions } from './world'

const handlers = {
  ...zones,
  ...batches,
  ...systems,
  ...open,
  ...sheets,
  ...fill,
  ...checklists,
  ...views,
} satisfies Record<EndpointId, Handler>

export interface MockOptions extends WorldOptions {
  role?: SheetRole
  /** 以系統管理員身分操作（預設否）。 */
  admin?: boolean
  /** 每次呼叫的人工延遲（毫秒），測載入中狀態。 */
  latencyMs?: number
}

export interface MockCall {
  id: EndpointId
  args: Args
}

export interface MockControls {
  /** 目前的角色；換角色後 `allowed_actions` 與可見範圍立即跟著變。 */
  role: SheetRole
  setRole(role: SheetRole): void
  /** 切換系統管理員身分；管理員在進貨統計的角色清單內（SHT-R105）。 */
  admin: boolean
  setLatency(ms: number): void
  /** 專案結案或封存：查驗資料唯讀，`allowed_actions` 跟著變（SHT-R55）。 */
  setLifecycle(state: 'ACTIVE' | 'CLOSED' | 'ARCHIVED'): void
  /**
   * 讓下一次（或指定端點的下一次）呼叫失敗，用來測錯誤與 409。
   * `'*'` 對任何端點生效；失敗一次就用掉。
   */
  failNext(id: EndpointId | '*', info: MockFailure): void
  /** 以同一組選項重建世界（可換場景）。 */
  reset(next?: { scenario?: Scenario; longNames?: boolean }): void
  /** 目前的世界（唯讀用途：測試與除錯）。 */
  world(): World
  /** 到目前為止收到的呼叫。 */
  calls: MockCall[]
}

/** 各端點最低角色（對應端點表的權限碼）；特例由處理器自己再檢查。 */
function minimumRole(permission: string): SheetRole | 'special' {
  if (permission === 'project_member.manage') return 'manager'
  if (permission.startsWith('role:')) return 'special'
  if (permission === 'inspection_result.read_history') return 'inspector'
  if (permission === 'inspection_task.inspect') return 'inspector'
  if (permission === 'admin_dashboard.read') return 'manager'
  if (permission.endsWith('.read')) return 'viewer'
  return 'engineer'
}

const PERMISSION_FIELDS: Record<string, SheetRole> = {}

/** 建立一個假資料傳輸與它的控制面板。 */
export function createMockSheets(options: MockOptions = {}): {
  transport: Transport
  controls: MockControls
} {
  const state = {
    world: buildWorld(options),
    role: options.role ?? 'engineer',
    admin: options.admin ?? false,
    latency: options.latencyMs ?? 0,
    queue: new Map<string, MockFailure[]>(),
    scenario: options as WorldOptions,
  }
  const uploads = new Map<string, Set<string>>()
  const calls: MockCall[] = []

  const ctx: Ctx = {
    get world() {
      return state.world
    },
    role: () => state.role,
    isAdmin: () => state.admin,
    me: (): Person => {
      const first = state.world.people[0]
      return { ...first, role: state.role }
    },
    uploads,
  }

  const controls: MockControls = {
    get role() {
      return state.role
    },
    set role(role: SheetRole) {
      state.role = role
    },
    setRole(role) {
      state.role = role
    },
    get admin() {
      return state.admin
    },
    set admin(value: boolean) {
      state.admin = value
    },
    setLatency(ms) {
      state.latency = ms
    },
    setLifecycle(next) {
      if (state.world.project.lifecycle !== next)
        state.world.project.lifecycle_revision =
          (state.world.project.lifecycle_revision ?? 0) + 1
      state.world.project.lifecycle = next
    },
    failNext(id, info) {
      state.queue.set(id, [...(state.queue.get(id) ?? []), info])
    },
    reset(next) {
      state.scenario = { ...state.scenario, ...next }
      state.world = buildWorld(state.scenario)
      uploads.clear()
      state.queue.clear()
      calls.length = 0
    },
    world: () => state.world,
    calls,
  }

  const transport: Transport = async <K extends EndpointId>(
    id: K,
    args: CallArgs<K>,
  ): Promise<CallResult<K>> => {
    const loose = args as unknown as Args
    // 與真實 fetch 一樣：已中止就丟 AbortError，等待中被中止也立刻丟。
    const { signal } = loose
    signal?.throwIfAborted()
    if (state.latency > 0) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, state.latency)
        signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer)
            reject(signal.reason)
          },
          { once: true },
        )
      })
    }
    calls.push({ id, args: loose })
    const queued =
      state.queue.get(id)?.shift() ?? state.queue.get('*')?.shift()
    if (queued) throw failure(queued)
    const spec = endpoints[id]
    const minimum = minimumRole(spec.permission)
    if (minimum === 'special') {
      if (!state.admin && state.role !== 'manager' && state.role !== 'viewer')
        forbidden()
    } else if (!atLeast(state.role, minimum)) {
      forbidden()
    }
    // SHT-R55：不能只靠 allowed_actions 隱藏操作來模擬唯讀。
    if (spec.method !== 'GET' && state.world.project.lifecycle !== 'ACTIVE') {
      fail(409, `project.${state.world.project.lifecycle.toLowerCase()}`)
    }
    const validated = { ...loose }
    if (spec.request) {
      validated.body = validateInput(spec.request, loose.body) as Args['body']
    }
    if (spec.query) {
      validated.query = validateInput(
        spec.query,
        loose.query ?? {},
      ) as Args['query']
    }
    if (validated.query?.dispatched_by_me === false)
      invalid('/dispatched_by_me')
    const handler = handlers[id] as Handler
    const reply = handler(ctx, validated)
    const status = reply.status ?? spec.statuses[0]
    return {
      status,
      replayed: reply.replayed ?? false,
      data: reply.data,
    } as CallResult<K>
  }

  void PERMISSION_FIELDS
  return { transport, controls }
}
