import { useLocation } from 'react-router'

import { useCurrentUser } from '../../auth/useCurrentUser'
import { ROUTES } from '../../routes'
import { consoleReturnSearch } from '../dashboard/consoleState'

/**
 * 專案頁的「進入來源」：從全部專案（含篩選）、專案管理清單或我的專案進來。
 * 按專案記在瀏覽器分頁的暫存，專案內任何深度的頁面返回時都取用同一份，
 * 不必每個連結各自帶 state。
 */
export interface ProjectOrigin {
  returnTo: string
  /** 全部專案的篩選網址參數（已驗證）。 */
  consoleSearch?: string
  /** 專案管理清單的搜尋字。 */
  returnQuery?: string
}

const STORAGE_KEY = 'inspectflow.projectOrigin'
const ORIGIN_PATHS: string[] = [
  ROUTES.dashboardIndex.path,
  ROUTES.projectListManage.path,
  ROUTES.adminProjects.path,
]

interface Stored {
  userId: string
  origins: Record<string, ProjectOrigin>
}

// sessionStorage 不可用（隱私模式等）時退回記憶體，行為相同但重新整理會遺失。
let memory: Stored | null = null
let activeUserId = ''
let lastKey = ''
// undefined：本次頁面載入還沒處理過任何路由；null：目前不在專案頁。
let previousProject: string | null | undefined
let loadType: string | undefined

function read(): Stored | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as Stored) : null
  } catch {
    return memory
  }
}

function write(value: Stored) {
  memory = value
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(value))
  } catch {
    // 用記憶體備份即可。
  }
}

/** 只接受三種清單入口；其他 returnTo（例如專案首頁）不是進入來源。 */
export function originFromState(state: unknown): ProjectOrigin | null {
  if (typeof state !== 'object' || state === null) return null
  const raw = state as Record<string, unknown>
  const returnTo =
    typeof raw.returnTo === 'string' && ORIGIN_PATHS.includes(raw.returnTo)
      ? raw.returnTo
      : raw.projectListReturnTo === ROUTES.projectListManage.path
        ? ROUTES.projectListManage.path
        : null
  if (!returnTo) return null
  const origin: ProjectOrigin = { returnTo }
  if (returnTo === ROUTES.dashboardIndex.path) {
    const search = consoleReturnSearch(raw.consoleSearch)
    if (search) origin.consoleSearch = search
  } else if (
    returnTo === ROUTES.projectListManage.path &&
    typeof raw.returnQuery === 'string'
  )
    origin.returnQuery = raw.returnQuery
  return origin
}

/** 路徑屬於哪個專案頁（排除新增與管理清單）。 */
export function projectIdOfPath(pathname: string): string | null {
  const match = /^\/projects\/([^/]+)(?:\/|$)/.exec(pathname)
  if (!match || match[1] === 'new' || match[1] === 'manage') return null
  return match[1]
}

function navigationLoadType(): string {
  try {
    const entry = performance.getEntriesByType('navigation')[0] as
      PerformanceNavigationTiming | undefined
    return entry?.type ?? 'navigate'
  } catch {
    return 'navigate'
  }
}

/**
 * 路由每換一次呼叫一次（同一個 location.key 只處理一次）。
 * 從專案外（我的專案、全部專案、直接開網址等）進入專案時，用該次的來源
 * 取代記住的值，沒有來源就清掉；專案內換頁不動它。重新整理與瀏覽器
 * 前進後退不算重新進入，沿用記住的來源。
 */
export function trackProjectOrigin(
  userId: string,
  key: string,
  pathname: string,
  state: unknown,
) {
  if (key === lastKey && userId === activeUserId) return
  const userChanged = userId !== activeUserId
  lastKey = key
  activeUserId = userId
  if (userChanged) previousProject = undefined
  const current = projectIdOfPath(pathname)
  const first = previousProject === undefined
  loadType ??= navigationLoadType()
  const keepStored =
    first && (loadType === 'reload' || loadType === 'back_forward')
  const entering = current !== null && (first || previousProject !== current)
  previousProject = current
  if (!entering || !current || keepStored) return
  const stored = read()
  const base: Stored =
    stored?.userId === userId ? stored : { userId, origins: {} }
  const origins = { ...base.origins }
  const origin = originFromState(state)
  if (origin) origins[current] = origin
  else delete origins[current]
  write({ userId, origins })
}

/** 目前使用者在這個專案記住的進入來源。 */
export function storedProjectOrigin(projectId: string): ProjectOrigin | null {
  const stored = read() ?? memory
  if (!stored || stored.userId !== activeUserId) return null
  return stored.origins[projectId] ?? null
}

/** 掛在路由外層：每次換頁先記錄來源，專案頁外框之後才讀取。 */
export function useProjectOriginTracking() {
  const location = useLocation()
  const { user } = useCurrentUser()
  trackProjectOrigin(user.id, location.key, location.pathname, location.state)
}

/** 測試用：重設模組內的追蹤狀態與暫存。 */
export function resetProjectOriginForTests(
  type?: string,
  keepStorage = false,
) {
  activeUserId = ''
  lastKey = ''
  previousProject = undefined
  loadType = type
  if (keepStorage) return
  memory = null
  try {
    window.sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    // 忽略。
  }
}
