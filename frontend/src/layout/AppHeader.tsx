import { Notice } from '../ui/Notice'
// 登入後各頁共用的頁首（#494）：Admin 與 Field 都用同一個外殼。
//
// 品牌列：左邊是系統名稱（連到這個帳號的落點）與可選的標籤，右邊是
// 帳號區（「登入者：名字」加登出鈕，兩者包成一組，窄螢幕不會被拆開）。
// 桌機導覽同列，手機另列：分頁式導覽，目前所在的頁面用同一種 selected 樣式。導覽永遠是
// 單列，放不下時在列內橫向滑動，目前的分頁會被捲進可見範圍。
// 登出失敗的錯誤顯示在頁首下方，不擠進按鈕列。
//
// `locked` 是保留的元件狀態，目前正式頁面沒有傳入 true：系統名稱
// 不連結、導覽弱化且不可操作、沒有個人選單；不代表已接上鎖定流程。

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, matchPath, NavLink, useLocation } from 'react-router'

import type { CurrentUser } from '../auth/api'
import { landingPath } from '../auth/landing'
import LogoutButton from '../auth/LogoutButton'
import '../styles/g7-shell.css'
import './AppHeader.css'
import EmailVerificationBanner from './EmailVerificationBanner'
import { canAccessRoute, ROUTES, showTemplatesNavigation } from '../routes'
import { onProjectMembershipChanged } from '../projects/membershipEvents'
import { listMyProjects } from '../projects/myProjects'
import { isResourceId } from '../resourceId'
import { highestRoleLabel, NAV_LABELS, ROLE_LABELS } from '../terms'

export const SYSTEM_NAME = 'InspectFlow 工程查核系統'

/** 專案網址中的專案 id；`new`、`manage` 是專案清單的子頁，不是專案。 */
function projectIdOf(pathname: string): string | null {
  const id = matchPath({ path: '/projects/:projectId', end: false }, pathname)
    ?.params.projectId
  return id && id !== 'new' && id !== 'manage' ? id : null
}

/**
 * SHT-R90：在專案內顯示「這個專案」的角色，專案外才顯示所有專案中最高的角色，
 * 避免在只當查閱人員的專案裡看到「專案經理」。專案內的角色由 `GET /me/projects`
 * 取得，以專案 id 為鍵：每次進入專案頁都重讀（換專案、上次沒讀到、清單裡沒有
 * 這個專案都因此重試），成員頁改角色或轉移經理成功後也會重讀。讀取中、讀取失敗
 * 或不是成員時角色留空，不退回最高角色，也不沿用舊的值（失敗時清掉）。
 */
function useHeaderRoleLabel(
  user: HeaderUser,
  pathname: string,
  enabled: boolean,
): string | null {
  const projectId = projectIdOf(pathname)
  // 特製網址的專案 id 不拿去發請求，也不顯示角色（ADM-R25）。
  const needProjects =
    enabled && !user.is_admin && projectId !== null && isResourceId(projectId)
  // 最近一次讀到的角色，帶著它屬於哪個專案；換專案時對不上就不顯示，
  // 讀取失敗或不是成員時 role 為 null。
  const [loaded, setLoaded] = useState<{
    projectId: string
    role: string | null
  } | null>(null)
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    if (!needProjects || projectId === null) return
    let active = true
    listMyProjects()
      .then((items) => {
        const found = Array.isArray(items)
          ? items.find((project) => project.id === projectId)
          : undefined
        if (active) setLoaded({ projectId, role: found?.role_id ?? null })
      })
      .catch(() => {
        if (active) setLoaded({ projectId, role: null })
      })
    return () => {
      active = false
    }
  }, [needProjects, projectId, refresh])
  useEffect(
    () =>
      onProjectMembershipChanged((changed) => {
        // 先清掉舊值，重讀完成前不顯示可能已經不對的角色。
        setLoaded((prev) => (prev?.projectId === changed ? null : prev))
        setRefresh((value) => value + 1)
      }),
    [],
  )
  if (!enabled || user.is_admin) return null
  if (projectId === null) return highestRoleLabel(user.project_roles)
  if (!isResourceId(projectId)) return null
  const role = loaded?.projectId === projectId ? loaded.role : null
  return role && role in ROLE_LABELS
    ? ROLE_LABELS[role as keyof typeof ROLE_LABELS]
    : null
}

export type HeaderNavItem = {
  to: string
  label: string
  /** 同一導覽分頁涵蓋的其他管理路徑。 */
  activePaths?: string[]
  /** 導覽時帶的 location state（例如變更密碼的返回位置）。 */
  state?: unknown
}

type HeaderUser = Pick<
  CurrentUser,
  | 'name_zh'
  | 'username'
  | 'is_admin'
  | 'can_inspect_tasks'
  | 'can_create_project'
  | 'has_project_access'
  | 'can_manage_template_library'
  | 'project_roles'
  | 'must_change_password'
  | 'id'
  | 'email_verification_prompt'
> &
  Partial<Pick<CurrentUser, 'management_rights'>>

/**
 * 非系統管理者（內業、現場、範本管理、混合）共用的導覽項目：只列後端
 * 存取摘要確認有權限的項目，不出現點了才 403 的入口（#480）。
 */
export function memberNavItems(user: HeaderUser): HeaderNavItem[] {
  const items: HeaderNavItem[] = []
  if (canAccessRoute(user, ROUTES.dashboardIndex)) {
    items.push({ to: ROUTES.dashboardIndex.path, label: NAV_LABELS.overview })
  }
  if (canAccessRoute(user, ROUTES.fieldTasks)) {
    items.push({ to: ROUTES.fieldTasks.path, label: NAV_LABELS.tasks })
  }
  if (canAccessRoute(user, ROUTES.adminProjects)) {
    items.push({ to: ROUTES.adminProjects.path, label: NAV_LABELS.projects })
  }
  if (showTemplatesNavigation(user)) {
    items.push({
      to: ROUTES.adminTemplates.path,
      label: NAV_LABELS.templates,
      // 「我的範本建議」在 /settings 之下，但屬於範本頁籤，導覽要維持選取。
      activePaths: [ROUTES.mySuggestions.path.replace(/\/\*$/, '')],
    })
  }
  if (canAccessRoute(user, ROUTES.adminPeople)) {
    items.push({
      to: ROUTES.adminPeople.path.replace('/:personId?', ''),
      label: NAV_LABELS.people,
      activePaths: [ROUTES.adminCompanies.path],
    })
  }
  if (canAccessRoute(user, ROUTES.adminAuditLogs)) {
    items.push({
      to: ROUTES.adminAuditLogs.path,
      label: NAV_LABELS.records,
    })
  }
  return items
}

/** 依目前捲動位置設定兩端的漸層提示（`data-more-start`／`data-more-end`）。 */
function updateScrollHints(el: HTMLElement) {
  const wrap = el.closest('.app-header-nav-wrap')
  const active = document.activeElement
  const focusedArrow =
    active instanceof HTMLButtonElement &&
    active.parentElement === wrap &&
    active.hasAttribute('data-nav-scroll')
      ? active
      : null
  const arrows = wrap?.querySelectorAll<HTMLButtonElement>('[data-nav-scroll]')
  // 先收起方向鈕再量；手機可收回占位，桌機仍依原樣保留方向鈕空間。
  arrows?.forEach((button) => {
    button.hidden = true
  })
  const overflow = el.scrollWidth > el.clientWidth + 1
  arrows?.forEach((button) => {
    button.hidden = !overflow
  })
  const max = el.scrollWidth - el.clientWidth
  el.toggleAttribute('data-more-start', el.scrollLeft > 1)
  el.toggleAttribute('data-more-end', el.scrollLeft < max - 1)
  for (const direction of ['start', 'end']) {
    const button = wrap?.querySelector<HTMLButtonElement>(
      `[data-nav-scroll="${direction}"]`,
    )
    if (!button) continue
    button.disabled =
      direction === 'start' ? el.scrollLeft <= 1 : el.scrollLeft >= max - 1
  }
  // 原生聚焦頁籤的捲動可能先於 scroll 事件；禁用已聚焦方向時需保住焦點。
  if (focusedArrow && (focusedArrow.disabled || focusedArrow.hidden)) {
    const next = wrap?.querySelector<HTMLButtonElement>(
      '.app-header-nav-scroll:not(:disabled):not([hidden])',
    )
    const target =
      next ??
      el.querySelector<HTMLElement>('[aria-current="page"]') ??
      el.querySelector<HTMLAnchorElement>('a[href]')
    target?.focus({ preventScroll: true })
  }
}

export default function AppHeader({
  user,
  navLabel,
  navItems,
  managementItems = [],
  badge,
  locked = false,
  lockedNote,
  onNavigate,
}: {
  user: HeaderUser
  /** 導覽區的無障礙名稱（例如「管理功能」）。 */
  navLabel: string
  navItems: HeaderNavItem[]
  managementItems?: HeaderNavItem[]
  /** 系統名稱旁的標籤（例如 Admin）；由呼叫端決定語意（h1 或 p）。 */
  badge?: ReactNode
  locked?: boolean
  /** locked 時顯示在導覽位置的一句說明。 */
  lockedNote?: string
  onNavigate?: () => void
}) {
  const [logoutError, setLogoutError] = useState<string | null>(null)
  const [personalMenuOpen, setPersonalMenuOpen] = useState(false)
  const [managementMenuOpen, setManagementMenuOpen] = useState(false)
  const [managementMenuPosition, setManagementMenuPosition] = useState({
    top: 0,
    left: 0,
    position: 'fixed' as const,
  })
  const personalMenuRef = useRef<HTMLDivElement>(null)
  const personalMenuButtonRef = useRef<HTMLButtonElement>(null)
  const managementMenuRef = useRef<HTMLDivElement>(null)
  const managementMenuButtonRef = useRef<HTMLButtonElement>(null)
  // 可橫向滑動的那一列：一般模式是 <nav>，鎖定模式是弱化分頁那一列。
  const scrollerRef = useRef<HTMLElement>(null)
  const location = useLocation()
  const { pathname } = location
  // 在支援頁（含手冊、Q&A）再按「支援」：沿用原本的來源頁，不把來源
  // 換成支援頁自己（SUP-R05）；其他頁面傳目前的 pathname。
  const onSupportPage =
    pathname === ROUTES.support.path ||
    pathname.startsWith(`${ROUTES.support.path}/`)
  const supportLinkState = onSupportPage
    ? location.state
    : { from: location.pathname }
  // 方向鈕顯示後會縮小導覽寬度，必須先更新方向鈕再量目前頁籤。
  // 只改導覽列自己的 scrollLeft，不移動焦點、不加入動畫（含減少動態）。
  useEffect(() => {
    const nav = scrollerRef.current
    if (!nav) return
    let measuredWidth = nav.clientWidth
    const revealCurrent = () => {
      updateScrollHints(nav)
      const tab = nav.querySelector<HTMLElement>('[aria-current="page"]')
      if (!tab) return
      const margin = 8
      const left = tab.offsetLeft
      const right = left + tab.offsetWidth
      if (left < nav.scrollLeft + margin) {
        nav.scrollLeft = Math.max(0, left - margin)
      } else if (right > nav.scrollLeft + nav.clientWidth - margin) {
        nav.scrollLeft = right - nav.clientWidth + margin
      }
      updateScrollHints(nav)
      measuredWidth = nav.clientWidth
    }
    const resize = () => {
      if (nav.clientWidth !== measuredWidth) revealCurrent()
      else updateScrollHints(nav)
    }
    revealCurrent()
    window.addEventListener('resize', resize)
    // 字型載入、方向鈕或帳號內容也可能改變寬度，不只有視窗 resize。
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(revealCurrent)
    observer?.observe(nav)
    for (const tab of nav.children) observer?.observe(tab)
    return () => {
      window.removeEventListener('resize', resize)
      observer?.disconnect()
    }
  }, [pathname, locked, navItems.length, user.must_change_password])
  // 手動滑動只更新方向提示，讓使用者能自由瀏覽其他導覽項目。
  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const update = () => updateScrollHints(scroller)
    update()
    scroller.addEventListener('scroll', update, { passive: true })
    return () => scroller.removeEventListener('scroll', update)
  }, [locked, navItems.length, user.must_change_password])
  useEffect(() => {
    if (!personalMenuOpen) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setPersonalMenuOpen(false)
      personalMenuButtonRef.current?.focus()
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [personalMenuOpen])
  useEffect(() => {
    if (!managementMenuOpen) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setManagementMenuOpen(false)
      managementMenuButtonRef.current?.focus()
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [managementMenuOpen])
  useEffect(() => {
    if (!managementMenuOpen) return
    managementMenuRef.current?.querySelector<HTMLElement>('a')?.focus()
  }, [managementMenuOpen])
  const orderedNavItems = [...navItems].sort((a, b) => {
    const order: string[] = [
      NAV_LABELS.overview,
      NAV_LABELS.tasks,
      NAV_LABELS.projects,
      NAV_LABELS.templates,
      NAV_LABELS.people,
      NAV_LABELS.records,
    ]
    return order.indexOf(a.label) - order.indexOf(b.label)
  })
  function openManagementMenu() {
    const rect = managementMenuButtonRef.current?.getBoundingClientRect()
    if (rect) {
      setManagementMenuPosition({
        top: rect.bottom,
        left: Math.max(8, Math.min(rect.left, window.innerWidth - 160)),
        position: 'fixed',
      })
    }
    setManagementMenuOpen(true)
  }
  useEffect(() => {
    if (!personalMenuOpen) return
    personalMenuRef.current?.querySelector<HTMLElement>('a, button')?.focus()
  }, [personalMenuOpen])
  const navigation = user.must_change_password ? null : locked ? (
    <div className="app-header-nav app-header-nav-locked">
      <span aria-hidden="true" className="app-header-tabs" ref={scrollerRef}>
        {orderedNavItems.map((item) => (
          <span className="app-header-tab" key={item.to}>
            {item.label}
          </span>
        ))}
      </span>
      {lockedNote && (
        <span className="app-header-locked-note" title={lockedNote}>
          {lockedNote}
        </span>
      )}
    </div>
  ) : (
    <nav aria-label={navLabel} className="app-header-nav" ref={scrollerRef}>
      {orderedNavItems.map((item) =>
        item.activePaths ? (
          <Link
            aria-current={
              [item.to, ...item.activePaths].some(
                (path) => pathname === path || pathname.startsWith(`${path}/`),
              )
                ? 'page'
                : undefined
            }
            className="app-header-tab"
            key={item.to}
            onClick={onNavigate}
            state={item.state}
            to={item.to}
          >
            {item.label}
          </Link>
        ) : (
          <NavLink
            className="app-header-tab"
            key={item.to}
            onClick={onNavigate}
            state={item.state}
            to={item.to}
          >
            {item.label}
          </NavLink>
        ),
      )}
      {!locked && managementItems.length === 1 && (
        <NavLink
          className="app-header-tab"
          onClick={onNavigate}
          to={managementItems[0].to}
        >
          {managementItems[0].label}
        </NavLink>
      )}
      {!locked && managementItems.length > 1 && (
        <div className="app-header-management">
          <button
            aria-controls="app-header-management-menu"
            aria-current={
              managementItems.some(
                (item) =>
                  pathname === item.to || pathname.startsWith(`${item.to}/`),
              )
                ? 'page'
                : undefined
            }
            aria-expanded={managementMenuOpen}
            className="app-header-tab app-header-management-trigger"
            onClick={() => {
              if (managementMenuOpen) {
                setManagementMenuOpen(false)
              } else {
                openManagementMenu()
              }
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' && !managementMenuOpen) {
                event.preventDefault()
                openManagementMenu()
              }
            }}
            ref={managementMenuButtonRef}
            type="button"
          >
            {NAV_LABELS.management} ▾
          </button>
          {managementMenuOpen && (
            <div
              aria-label={NAV_LABELS.management}
              className="app-header-management-menu"
              id="app-header-management-menu"
              ref={managementMenuRef}
              role="group"
              style={managementMenuPosition}
            >
              {managementItems.map((item) => (
                <NavLink
                  key={item.to}
                  onClick={() => {
                    setManagementMenuOpen(false)
                    onNavigate?.()
                  }}
                  state={item.state}
                  to={item.to}
                >
                  {item.label}
                </NavLink>
              ))}
            </div>
          )}
        </div>
      )}
    </nav>
  )
  /** 聚焦方向鈕時即更新真實邊界，避免延遲 scroll 事件使按鍵擊到 body。 */
  function syncNavigationFocus() {
    const nav = scrollerRef.current
    if (nav) updateScrollHints(nav)
  }
  /** 每次移動一段可視寬度，保留重疊內容方便辨認所在位置（#1156）。 */
  function scrollNavigation(direction: number) {
    const nav = scrollerRef.current
    if (!nav) return
    const max = Math.max(0, nav.scrollWidth - nav.clientWidth)
    // 不加捲動動畫，同時保留減少動態效果偏好與原生觸控操作。
    nav.scrollLeft = Math.max(
      0,
      Math.min(
        max,
        nav.scrollLeft + direction * Math.max(44, nav.clientWidth * 0.75),
      ),
    )
    updateScrollHints(nav)
  }
  const name = user.name_zh ?? user.username
  // Admin 沒有專案角色，只有 Admin 標記；其餘人見 useHeaderRoleLabel。
  const roleLabel = useHeaderRoleLabel(user, pathname, !locked)
  return (
    <>
      <header className="app-header">
        <div className="app-header-bar">
          <div className="app-header-brand-group">
            {locked ? (
              <span className="topbar-brand">{SYSTEM_NAME}</span>
            ) : (
              <Link className="topbar-brand" to={landingPath(user)}>
                {SYSTEM_NAME}
              </Link>
            )}
            {badge ??
              (user.is_admin ? <p className="topbar-badge">Admin</p> : null)}
          </div>
          <div className="app-header-nav-wrap">
            {navigation}
            {navigation && !locked && (
              <>
                <button
                  aria-label="向左捲動導覽列"
                  className="app-header-nav-scroll"
                  data-nav-scroll="start"
                  hidden
                  onClick={() => scrollNavigation(-1)}
                  onFocus={syncNavigationFocus}
                  type="button"
                >
                  <span aria-hidden="true">‹</span>
                </button>
                <button
                  aria-label="向右捲動導覽列"
                  className="app-header-nav-scroll"
                  data-nav-scroll="end"
                  hidden
                  onClick={() => scrollNavigation(1)}
                  onFocus={syncNavigationFocus}
                  type="button"
                >
                  <span aria-hidden="true">›</span>
                </button>
              </>
            )}
          </div>
          <div
            className="app-header-account"
            data-has-role={roleLabel ? '' : undefined}
          >
            {!locked && roleLabel && (
              <span className="app-header-role">{roleLabel}</span>
            )}
            {locked ? (
              <span className="topbar-user">登入者：{name}</span>
            ) : (
              <>
                <button
                  aria-controls="app-header-personal-menu"
                  aria-expanded={personalMenuOpen}
                  aria-haspopup="true"
                  className="topbar-user app-header-personal-trigger"
                  onClick={() => setPersonalMenuOpen((open) => !open)}
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowDown' && !personalMenuOpen) {
                      event.preventDefault()
                      setPersonalMenuOpen(true)
                    }
                  }}
                  ref={personalMenuButtonRef}
                  type="button"
                >
                  {/* 姓名刻意以省略號呈現；量測略過不可見的完整文字框，
                      帳號按鈕本身仍納入重疊檢查。 */}
                  <span
                    className="app-header-user-name"
                    data-audit-ignore
                    title={name}
                  >
                    {name}
                  </span>{' '}
                  ▾
                </button>
                {personalMenuOpen && (
                  <div
                    aria-label="個人選單"
                    className="app-header-personal-menu"
                    id="app-header-personal-menu"
                    ref={personalMenuRef}
                    role="group"
                  >
                    {/* 手機與平板的頁首放不下角色，改放在選單頂端（AC88）。 */}
                    {roleLabel && (
                      <p className="app-header-menu-role">{roleLabel}</p>
                    )}
                    <Link
                      onClick={() => setPersonalMenuOpen(false)}
                      state={{
                        from: `${location.pathname}${location.search}${location.hash}`,
                      }}
                      to={ROUTES.settings.path}
                    >
                      {NAV_LABELS.settings}
                    </Link>
                    {/* SUP-R04、R05：帶進入前的頁面，只存 pathname（不含
                        query 與 hash）。必須改密碼的鎖定狀態下也有。 */}
                    <Link
                      onClick={() => setPersonalMenuOpen(false)}
                      state={supportLinkState}
                      to={ROUTES.support.path}
                    >
                      {NAV_LABELS.support}
                    </Link>
                    <LogoutButton onErrorChange={setLogoutError} />
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </header>
      <EmailVerificationBanner
        prompt={user.email_verification_prompt}
        userId={user.id}
      />
      {logoutError && (
        <Notice variant="error" className="app-header-error">
          {logoutError}
        </Notice>
      )}
    </>
  )
}
