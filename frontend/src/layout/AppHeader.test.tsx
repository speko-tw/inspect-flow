// 共用頁首（#494）：系統名稱連到各身分自己的落點、導覽的選取樣式、
// 登出鈕固定在帳號區、登出失敗的錯誤在頁首下方，以及元件鎖定狀態
// 的系統名稱與分頁不能操作（目前沒有正式呼叫端）。

import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { CurrentUser } from '../auth/api'
import { CurrentUserProvider } from '../auth/useCurrentUser'
import { currentUserFixture } from '../testing/contractFixtures'
import AppHeader, { memberNavItems } from './AppHeader'
import { NAV_LABELS } from './navigationLabels'

const ADMIN = currentUserFixture({
  is_admin: true,
  has_office_access: true,
  has_field_access: true,
  can_inspect_tasks: true,
  has_template_access: true,
})
const OFFICE = currentUserFixture({ has_project_access: true })
const FIELD = currentUserFixture({
  has_field_access: true,
  can_inspect_tasks: true,
})
const FIELD_PROJECT = currentUserFixture({
  has_field_access: true,
  can_inspect_tasks: true,
  has_project_access: true,
})
const MIXED = currentUserFixture({
  has_project_access: true,
  project_roles: ['manager'],
  has_field_access: true,
  can_inspect_tasks: true,
})
const TEMPLATE_USE_ONLY = currentUserFixture({
  can_browse_templates: true,
  can_manage_template_library: false,
})
const TEMPLATE_MANAGER = currentUserFixture({
  can_manage_template_library: true,
})
const SUPERVISOR = currentUserFixture({
  has_project_access: true,
  management_rights: { people: false, all_projects: true, templates: false },
})
const DELEGATE = currentUserFixture()
const PEOPLE_MANAGER = currentUserFixture({
  management_rights: { people: true, all_projects: false, templates: false },
})
const EXTERNAL = currentUserFixture({
  has_project_access: true,
})
const ORIGINAL_INNER_WIDTH = window.innerWidth

function renderHeader(
  user: CurrentUser,
  props: Partial<React.ComponentProps<typeof AppHeader>> = {},
  path = '/accounts',
) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <CurrentUserProvider value={{ user, clear: vi.fn() }}>
        <AppHeader
          navItems={memberNavItems(user)}
          navLabel="管理功能"
          user={user}
          {...props}
        />
      </CurrentUserProvider>
    </MemoryRouter>,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    value: ORIGINAL_INNER_WIDTH,
  })
})

describe('範本瀏覽導覽（TPL-R09）', () => {
  it('template.use-only 使用者不會看到範本管理導覽', () => {
    renderHeader(TEMPLATE_USE_ONLY)
    expect(screen.queryByRole('link', { name: '檢查表範本' })).toBeNull()
  })

  it('我的範本建議在 /settings 之下，頂部「範本」仍保持選取', () => {
    renderHeader(TEMPLATE_MANAGER, {}, '/settings/template-suggestions')
    expect(screen.getByRole('link', { name: '檢查表範本' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(screen.getByRole('link', { name: '檢查表範本' })).toHaveAttribute(
      'href',
      '/templates',
    )
  })

  it('其他設定頁不會誤選「範本」', () => {
    renderHeader(TEMPLATE_MANAGER, {}, '/settings')
    expect(
      screen.getByRole('link', { name: '檢查表範本' }),
    ).not.toHaveAttribute('aria-current')
  })
})

it('強制改密碼時隱藏主導覽但保留登出', () => {
  const user = currentUserFixture({ must_change_password: true })
  renderHeader(user)

  expect(screen.queryByRole('navigation', { name: '管理功能' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /示範使用者/ }))
  expect(screen.getByRole('button', { name: '登出' })).toBeVisible()
  // SUP-R04：鎖定狀態下選單仍有「支援」。
  expect(screen.getByRole('link', { name: '支援' })).toHaveAttribute(
    'href',
    '/support',
  )
})

describe('AppHeader 窄螢幕導覽（#500）', () => {
  it('導覽是單列可滑動的一個 nav，目前的分頁被捲進可見範圍', () => {
    // jsdom 不做版面：用假的尺寸模擬「目前分頁在可視範圍右側之外」。
    const offsetLeft = vi
      .spyOn(HTMLElement.prototype, 'offsetLeft', 'get')
      .mockReturnValue(500)
    const offsetWidth = vi
      .spyOn(HTMLElement.prototype, 'offsetWidth', 'get')
      .mockReturnValue(80)
    const clientWidth = vi
      .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
      .mockReturnValue(328)
    try {
      renderHeader(ADMIN, {}, '/projects')
      const nav = screen.getByRole('navigation', { name: '管理功能' })
      expect(nav).toHaveClass('app-header-nav')
      expect(
        within(nav).getByRole('link', { name: '我的專案' }),
      ).toHaveAttribute('aria-current', 'page')
      // 方向鈕位於捲動區外；目前分頁右緣另保留 8px 間距。
      expect(nav.scrollLeft).toBe(580 - 328 + 8)
    } finally {
      offsetLeft.mockRestore()
      offsetWidth.mockRestore()
      clientWidth.mockRestore()
    }
  })
})

it('方向鈕顯示後以縮小的導覽寬度捲入目前項目，不搶焦點', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockReturnValue(200)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100)
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(700)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(
    function (this: HTMLElement) {
      const arrow = this.parentElement?.querySelector<HTMLButtonElement>(
        '[data-nav-scroll="end"]',
      )
      return arrow?.hidden === false ? 240 : 328
    },
  )
  renderHeader(ADMIN, {}, '/projects')
  const nav = screen.getByRole('navigation', { name: '管理功能' })
  expect(nav.scrollLeft).toBe(300 - 240 + 8)
  expect(document.body).toHaveFocus()
})

describe('AppHeader 導覽的「還有更多」提示（#500）', () => {
  // jsdom 不做版面：用假的尺寸模擬一條放不下的導覽列。
  function withLayout(scrollWidth: number, clientWidth: number) {
    const proto = HTMLElement.prototype
    Object.defineProperty(proto, 'scrollWidth', {
      configurable: true,
      get: () => scrollWidth,
    })
    Object.defineProperty(proto, 'clientWidth', {
      configurable: true,
      get: () => clientWidth,
    })
    return () => {
      Reflect.deleteProperty(proto, 'scrollWidth')
      Reflect.deleteProperty(proto, 'clientWidth')
    }
  }

  it('放不下且在最左：只有右緣提示；捲到底後只剩左緣提示', () => {
    const restore = withLayout(700, 328)
    try {
      renderHeader(ADMIN, {}, '/projects')
      const nav = screen.getByRole('navigation', { name: '管理功能' })
      expect(nav).toHaveAttribute('data-more-end')
      expect(nav).not.toHaveAttribute('data-more-start')
      nav.scrollLeft = 700 - 328
      fireEvent.scroll(nav)
      expect(nav).toHaveAttribute('data-more-start')
      expect(nav).not.toHaveAttribute('data-more-end')
    } finally {
      restore()
    }
  })

  it('放得下：沒有任何提示', () => {
    const restore = withLayout(300, 328)
    try {
      renderHeader(ADMIN)
      const nav = screen.getByRole('navigation', { name: '管理功能' })
      expect(nav).not.toHaveAttribute('data-more-start')
      expect(nav).not.toHaveAttribute('data-more-end')
    } finally {
      restore()
    }
  })

  it('方向鈕捲動一段，端點停用；原生滑動及 resize 仍同步方向', () => {
    const restore = withLayout(700, 328)
    try {
      renderHeader(ADMIN)
      const nav = screen.getByRole('navigation', { name: '管理功能' })
      const left = screen.getByLabelText('向左捲動導覽列')
      const right = screen.getByLabelText('向右捲動導覽列')
      expect(left).toBeDisabled()
      expect(right).toBeEnabled()
      fireEvent.click(right)
      expect(nav.scrollLeft).toBe(246)
      expect(left).toBeEnabled()
      fireEvent.click(right)
      expect(nav.scrollLeft).toBe(372)
      expect(right).toBeDisabled()
      fireEvent.click(left)
      expect(nav.scrollLeft).toBe(126)
      nav.scrollLeft = 0
      fireEvent.scroll(nav)
      expect(left).toBeDisabled()
      nav.scrollLeft = 372
      fireEvent(window, new Event('resize'))
      expect(right).toBeDisabled()
    } finally {
      restore()
    }
  })

  it('沒有溢出時隱藏方向鈕，鎖定時不新增可操作控制項', () => {
    const restore = withLayout(300, 328)
    try {
      const { unmount } = renderHeader(ADMIN)
      expect(screen.getByLabelText('向左捲動導覽列')).not.toBeVisible()
      expect(screen.getByLabelText('向右捲動導覽列')).not.toBeVisible()
      unmount()
      renderHeader(ADMIN, { locked: true })
      expect(screen.queryByLabelText('向左捲動導覽列')).toBeNull()
      expect(screen.queryByLabelText('向右捲動導覽列')).toBeNull()
    } finally {
      restore()
    }
  })

  it('未送出 scroll 事件就聚焦過期方向時，先同步邊界並保住焦點', () => {
    const restore = withLayout(700, 328)
    try {
      renderHeader(ADMIN)
      const nav = screen.getByRole('navigation', { name: '管理功能' })
      const left = screen.getByLabelText('向左捲動導覽列')
      const right = screen.getByLabelText('向右捲動導覽列')
      nav.scrollLeft = 372
      // 模擬原生 Tab 已捲動頁籤，但 scroll 回呼尚未更新 disabled。
      expect(right).toBeEnabled()
      right.focus()
      expect(right).toBeDisabled()
      expect(left).toHaveFocus()
    } finally {
      restore()
    }
  })

  it('捲動到端點使原聚焦方向停用時，焦點轉往另一有效方向', () => {
    const restore = withLayout(700, 328)
    try {
      renderHeader(ADMIN)
      const nav = screen.getByRole('navigation', { name: '管理功能' })
      const left = screen.getByLabelText('向左捲動導覽列')
      const right = screen.getByLabelText('向右捲動導覽列')
      right.focus()
      expect(right).toHaveFocus()
      nav.scrollLeft = 372
      fireEvent.scroll(nav)
      expect(left).toHaveFocus()
      nav.scrollLeft = 0
      fireEvent.scroll(nav)
      expect(right).toHaveFocus()
    } finally {
      restore()
    }
  })

  it('失去溢出時將已聚焦方向的焦點移回目前頁籤', () => {
    const restore = withLayout(700, 328)
    try {
      renderHeader(ADMIN, {}, '/overview')
      const nav = screen.getByRole('navigation', { name: '管理功能' })
      const right = screen.getByLabelText('向右捲動導覽列')
      right.focus()
      Object.defineProperty(nav, 'scrollWidth', { value: 300 })
      nav.scrollLeft = 0
      fireEvent(window, new Event('resize'))
      expect(right).not.toBeVisible()
      expect(within(nav).getByRole('link', { name: '全部專案' })).toHaveFocus()
    } finally {
      restore()
    }
  })

  it('無目前導覽頁籤時，失去溢出的焦點退回第一個原生連結', () => {
    const restore = withLayout(700, 328)
    try {
      renderHeader(ADMIN, {}, '/settings')
      const nav = screen.getByRole('navigation', { name: '管理功能' })
      expect(nav.querySelector('[aria-current="page"]')).toBeNull()
      screen.getByLabelText('向右捲動導覽列').focus()
      Object.defineProperty(nav, 'scrollWidth', { value: 300 })
      nav.scrollLeft = 0
      fireEvent(window, new Event('resize'))
      expect(within(nav).getByRole('link', { name: '全部專案' })).toHaveFocus()
    } finally {
      restore()
    }
  })

  it('邊界更新不會改變不相關帳號控制項或輸入欄的焦點', () => {
    const restore = withLayout(700, 328)
    try {
      renderHeader(ADMIN)
      const nav = screen.getByRole('navigation', { name: '管理功能' })
      const account = screen.getByRole('button', { name: /示範使用者/ })
      account.focus()
      nav.scrollLeft = 372
      fireEvent.scroll(nav)
      expect(account).toHaveFocus()
      const input = document.createElement('input')
      document.body.append(input)
      try {
        input.focus()
        nav.scrollLeft = 0
        fireEvent.scroll(nav)
        expect(input).toHaveFocus()
      } finally {
        input.remove()
      }
    } finally {
      restore()
    }
  })

  it('鎖定模式（臨時密碼頁）灰色分頁那一列同樣有提示', () => {
    const restore = withLayout(700, 328)
    try {
      renderHeader(ADMIN, { locked: true, lockedNote: '請先抄下臨時密碼' })
      const tabs = document.querySelector('.app-header-tabs')
      expect(tabs).toHaveAttribute('data-more-end')
    } finally {
      restore()
    }
  })
})

describe('SHT-R90 頁首角色名稱', () => {
  it.each([
    [['viewer'], '專案查閱人員'],
    [['inspector', 'viewer'], '專案查核人員'],
    [['engineer'], '專案工程師'],
    [['inspector', 'manager'], '專案經理（工地經理）'],
  ])('專案角色 %j 顯示 %s', (roles, label) => {
    const user = currentUserFixture({
      has_project_access: true,
      project_roles: roles,
    })
    const { container } = renderHeader(user)
    expect(container.querySelector('.app-header-role')).toHaveTextContent(
      label,
    )
  })

  it('Admin 與沒有專案角色的人不顯示角色', () => {
    const { container, unmount } = renderHeader(ADMIN)
    expect(container.querySelector('.app-header-role')).toBeNull()
    unmount()
    const none = renderHeader(TEMPLATE_MANAGER)
    expect(none.container.querySelector('.app-header-role')).toBeNull()
  })
})

describe('AppHeader', () => {
  it.each([
    [
      'Admin',
      ADMIN,
      [
        '全部專案',
        '我的查驗單',
        '我的專案',
        '檢查表範本',
        '人員與公司',
        '操作紀錄',
      ],
    ],
    ['全專案進度主管', SUPERVISOR, ['全部專案', '我的專案']],
    ['內業工程師', OFFICE, ['我的專案']],
    ['現場工程師', FIELD, ['我的查驗單']],
    ['範本管理者', TEMPLATE_MANAGER, ['檢查表範本']],
    ['舊帳號委派者', DELEGATE, []],
    ['人員管理者', PEOPLE_MANAGER, ['人員與公司']],
    ['外部協作', EXTERNAL, ['我的專案']],
    ['全無權限', currentUserFixture(), []],
  ])('%s 只看到符合權限的固定順序導覽', (_role, user, labels) => {
    expect(memberNavItems(user).map((item) => item.label)).toEqual(labels)
  })

  it('管理下拉僅有可見子項，支援鍵盤、Esc、目前頁狀態與空清單隱藏', async () => {
    renderHeader(
      OFFICE,
      {
        navItems: [
          { to: '/sheets', label: NAV_LABELS.tasks },
          { to: '/projects', label: NAV_LABELS.projects },
          { to: '/overview', label: NAV_LABELS.overview },
          { to: '/templates', label: NAV_LABELS.templates },
        ],
        managementItems: [
          { to: '/companies', label: NAV_LABELS.company },
          { to: '/logs', label: NAV_LABELS.records },
        ],
      },
      '/logs',
    )
    const trigger = screen.getByRole('button', { name: /管理/ })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(trigger).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByRole('link', { name: '公司' })).toBeNull()
    trigger.focus()
    fireEvent.keyDown(trigger, { key: 'ArrowDown' })
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    await waitFor(() =>
      expect(screen.getByRole('link', { name: '公司' })).toHaveFocus(),
    )
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(trigger).toHaveFocus()
  })

  it('委派者只可見帳號時直接顯示帳號連結，不顯示管理下拉', () => {
    renderHeader(OFFICE, {
      managementItems: [{ to: '/accounts', label: NAV_LABELS.account }],
    })
    expect(screen.getByRole('link', { name: '人員' })).toHaveAttribute(
      'href',
      '/accounts',
    )
    expect(screen.queryByRole('button', { name: /管理/ })).toBeNull()
  })

  it('窄螢幕下拉固定在視窗內，不受可捲動導覽列裁切', () => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 360,
    })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 320,
      y: 24,
      top: 24,
      right: 360,
      bottom: 68,
      left: 320,
      width: 40,
      height: 44,
      toJSON: () => ({}),
    })
    renderHeader(ADMIN, {
      managementItems: [
        { to: '/accounts', label: NAV_LABELS.account },
        { to: '/companies', label: NAV_LABELS.company },
      ],
    })
    fireEvent.click(screen.getByRole('button', { name: /管理/ }))
    const menu = screen.getByRole('group', { name: '管理' })
    expect(menu.getAttribute('style')).toBe(
      'top: 68px; left: 200px; position: fixed;',
    )
  })

  it('360px 下管理者可開啟全部管理項目且選單留在視窗內', () => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 360,
    })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 320,
      y: 24,
      top: 24,
      right: 360,
      bottom: 68,
      left: 320,
      width: 40,
      height: 44,
      toJSON: () => ({}),
    })
    renderHeader(ADMIN, {
      managementItems: [
        { to: '/accounts', label: NAV_LABELS.account },
        { to: '/companies', label: NAV_LABELS.company },
        { to: '/logs', label: NAV_LABELS.records },
      ],
    })
    fireEvent.click(screen.getByRole('button', { name: /管理/ }))

    const menu = screen.getByRole('group', { name: '管理' })
    const { left, right } = menu.getBoundingClientRect()
    expect(left).toBeGreaterThanOrEqual(0)
    expect(right).toBeLessThanOrEqual(window.innerWidth)
    expect(
      within(menu)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['人員', '公司', '操作紀錄'])
  })

  it('系統管理員的全站頁籤依新固定順序呈現', () => {
    renderHeader(ADMIN)
    expect(
      within(screen.getByRole('navigation'))
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual([
      '全部專案',
      '我的查驗單',
      '我的專案',
      '檢查表範本',
      '人員與公司',
      '操作紀錄',
    ])
  })

  it('管理項目為空時不顯示管理入口，主導覽依固定順序呈現', () => {
    renderHeader(ADMIN, {
      navItems: [
        { to: '/templates', label: NAV_LABELS.templates },
        { to: '/overview', label: NAV_LABELS.overview },
        { to: '/sheets', label: NAV_LABELS.tasks },
        { to: '/projects', label: NAV_LABELS.projects },
      ],
      managementItems: [],
    })
    expect(screen.queryByRole('button', { name: '管理' })).toBeNull()
    expect(
      within(screen.getByRole('navigation'))
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['全部專案', '我的查驗單', '我的專案', '檢查表範本'])
  })

  it.each([
    ['系統管理者', ADMIN, '/overview'],
    ['內業', OFFICE, '/projects'],
    ['現場', FIELD, '/sheets'],
    ['有專案管理與現場權限', MIXED, '/projects'],
  ])('%s：點系統名稱回到自己的落點', (_label, user, target) => {
    renderHeader(user)
    expect(
      screen.getByRole('link', { name: 'InspectFlow 工程查核系統' }),
    ).toHaveAttribute('href', target)
  })

  it('登入者按鈕可開啟個人選單，密碼與登出不在導覽列', () => {
    renderHeader(FIELD)
    const account = screen.getByRole('button', {
      name: '示範使用者 ▾',
    }).parentElement
    expect(account).toHaveClass('app-header-account')
    const trigger = within(account as HTMLElement).getByRole('button', {
      name: '示範使用者 ▾',
    })
    expect(trigger).toHaveClass('app-header-personal-trigger')
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(trigger).toHaveAttribute('aria-haspopup', 'true')
    expect(screen.queryByRole('link', { name: '設定' })).toBeNull()
    expect(screen.queryByRole('button', { name: '登出' })).toBeNull()
    fireEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('link', { name: '設定' })).toHaveAttribute(
      'href',
      '/settings',
    )
    expect(screen.getByRole('button', { name: '登出' })).toBeVisible()
  })

  // #713：總覽頁頁首樣式只套在 .app-header-personal-trigger；選單項目
  // 若也帶這個 class（或落進 .app-header-account button），會變成白字白底。
  it('選單項目不帶觸發按鈕的 class，不會吃到深色頁首的白字樣式', () => {
    renderHeader(OFFICE)
    fireEvent.click(screen.getByRole('button', { name: '示範使用者 ▾' }))

    const menu = screen.getByRole('group', { name: '個人選單' })
    for (const item of [
      within(menu).getByRole('link', { name: '設定' }),
      within(menu).getByRole('button', { name: '登出' }),
    ]) {
      expect(item).not.toHaveClass('app-header-personal-trigger')
      expect(item.closest('.app-header-personal-menu')).not.toBeNull()
    }
  })

  it.each([
    ['系統管理者', ADMIN],
    ['主管', OFFICE],
    ['現場人員', FIELD],
    ['混合權限', MIXED],
  ])('%s 看得到清楚的個人選單按鈕', (_label, user) => {
    renderHeader(user)
    const trigger = screen.getByRole('button', {
      name: '示範使用者 ▾',
    })
    expect(trigger).toHaveAttribute('aria-haspopup', 'true')
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('link', { name: '設定' })).toBeVisible()
    expect(screen.getByRole('button', { name: '登出' })).toBeVisible()
  })

  it('混合帳號的導覽同時有專案與現場，現場帳號只有任務', () => {
    const view = renderHeader(MIXED)
    const names = (container: HTMLElement) =>
      within(container)
        .getAllByRole('link')
        .map((link) => link.textContent)
    expect(names(screen.getByRole('navigation'))).toEqual([
      '我的查驗單',
      '我的專案',
      '檢查表範本',
    ])
    view.unmount()
    renderHeader(FIELD)
    expect(names(screen.getByRole('navigation'))).toEqual(['我的查驗單'])
  })

  it('選單依序是「設定」「支援」「登出」，支援帶進入前的 pathname', () => {
    function Probe() {
      const location = useLocation()
      return (
        <p data-testid="probe">
          {location.pathname}|{JSON.stringify(location.state)}
        </p>
      )
    }
    render(
      <MemoryRouter initialEntries={['/projects/p1/members?x=1#h']}>
        <CurrentUserProvider value={{ user: OFFICE, clear: vi.fn() }}>
          <AppHeader
            navItems={memberNavItems(OFFICE)}
            navLabel="管理功能"
            user={OFFICE}
          />
          <Probe />
        </CurrentUserProvider>
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: '示範使用者 ▾' }))
    const menu = screen.getByRole('group', { name: '個人選單' })
    expect(
      Array.from(menu.querySelectorAll('a, button')).map(
        (item) => item.textContent,
      ),
    ).toEqual([NAV_LABELS.settings, NAV_LABELS.support, NAV_LABELS.logout])
    fireEvent.click(within(menu).getByRole('link', { name: '支援' }))
    // 只存 pathname，不含 query 與 hash（SUP-R05）。
    expect(screen.getByTestId('probe')).toHaveTextContent(
      '/support|{"from":"/projects/p1/members"}',
    )
  })

  it('已在支援頁時再按「支援」，沿用原本的來源頁 state', () => {
    function Probe() {
      const location = useLocation()
      return (
        <p data-testid="probe">
          {location.pathname}|{JSON.stringify(location.state)}
        </p>
      )
    }
    render(
      <MemoryRouter
        initialEntries={[
          { pathname: '/support/manual', state: { from: '/sheets' } },
        ]}
      >
        <CurrentUserProvider value={{ user: OFFICE, clear: vi.fn() }}>
          <AppHeader
            navItems={memberNavItems(OFFICE)}
            navLabel="管理功能"
            user={OFFICE}
          />
          <Probe />
        </CurrentUserProvider>
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: '示範使用者 ▾' }))
    fireEvent.click(screen.getByRole('link', { name: '支援' }))
    expect(screen.getByTestId('probe')).toHaveTextContent(
      '/support|{"from":"/sheets"}',
    )
  })

  it('個人選單可用鍵盤開啟，Esc 關閉並把焦點還給登入者按鈕', async () => {
    renderHeader(FIELD)
    const trigger = screen.getByRole('button', {
      name: '示範使用者 ▾',
    })
    trigger.focus()
    fireEvent.keyDown(trigger, { key: 'ArrowDown' })

    const passwordLink = screen.getByRole('link', { name: '設定' })
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    await waitFor(() => expect(passwordLink).toHaveFocus())
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('link', { name: '設定' })).toBeNull()
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(trigger).toHaveFocus()
  })

  it('現場加唯讀專案權限可由頁首進入專案清單', () => {
    renderHeader(FIELD_PROJECT)
    const nav = screen.getByRole('navigation', { name: '管理功能' })
    expect(
      within(nav).getByRole('link', { name: '我的專案' }),
    ).toHaveAttribute('href', '/projects')
    expect(within(nav).getByRole('link', { name: '我的查驗單' })).toBeVisible()
  })

  it('目前所在的頁面用 aria-current 標示，其他不標', () => {
    renderHeader(MIXED, {}, '/projects/p1/members')
    expect(screen.getByRole('link', { name: '我的專案' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(
      screen.getByRole('link', { name: '我的查驗單' }),
    ).not.toHaveAttribute('aria-current')
  })

  it.each(['/accounts/user-1', '/accounts/new', '/companies/1'])(
    '人員與公司分頁在所屬管理路徑 %s 標示目前頁面',
    (path) => {
      renderHeader(ADMIN, {}, path)
      const tab = screen.getByRole('link', { name: '人員與公司' })
      expect(tab).toHaveAttribute('href', '/accounts')
      expect(tab).toHaveAttribute('aria-current', 'page')
    },
  )

  it('顯示呼叫端給的標籤', () => {
    renderHeader(ADMIN, { badge: <h1 className="topbar-badge">Admin</h1> })
    expect(screen.getByRole('heading', { name: 'Admin' })).toHaveClass(
      'topbar-badge',
    )
  })

  it('登出失敗：錯誤在頁首下方，不在帳號區裡', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 500 })),
    )
    const { container } = renderHeader(FIELD)
    fireEvent.click(screen.getByRole('button', { name: '示範使用者 ▾' }))
    fireEvent.click(screen.getByRole('button', { name: '登出' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('登出失敗，請再試一次。')
    expect(container.querySelector('header')).not.toContainElement(alert)
    expect(alert.previousElementSibling).toBe(
      container.querySelector('header'),
    )
  })

  it('鎖定模式：系統名稱不是連結、導覽不能點、沒有登出鈕，並有提示', () => {
    renderHeader(ADMIN, {
      locked: true,
      lockedNote: '請先抄下臨時密碼',
    })
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(screen.queryByRole('button', { name: '登出' })).toBeNull()
    expect(screen.getByText('InspectFlow 工程查核系統')).toBeVisible()
    expect(screen.getByText(/登入者：示範使用者/)).toBeVisible()
    expect(screen.getByText('請先抄下臨時密碼')).toBeVisible()
    // 灰字的導覽項目只是外觀，不進無障礙樹。
    expect(screen.getByText('我的專案').closest('[aria-hidden]')).not.toBe(
      null,
    )
  })
})

it('三項導覽放得下整列時，不因方向鈕占位而持續裁切', () => {
  renderHeader(MIXED)
  const nav = screen.getByRole('navigation', { name: '管理功能' })
  const wrap = nav.closest('.app-header-nav-wrap')!
  Object.defineProperties(nav, {
    scrollWidth: { configurable: true, value: 312 },
    clientWidth: {
      configurable: true,
      get: () =>
        [...wrap.querySelectorAll('button')].every((b) => b.hidden)
          ? 328
          : 240,
    },
  })
  Object.defineProperty(wrap, 'clientWidth', {
    configurable: true,
    value: 328,
  })
  for (const button of wrap.querySelectorAll('button')) button.hidden = false
  fireEvent.resize(window)
  expect(screen.getByLabelText('向左捲動導覽列')).toHaveAttribute('hidden')
  expect(screen.getByLabelText('向右捲動導覽列')).toHaveAttribute('hidden')
})

it('桌機保留方向鈕空間時，溢出的導覽仍顯示方向鈕', () => {
  renderHeader(MIXED)
  const nav = screen.getByRole('navigation', { name: '管理功能' })
  const wrap = nav.closest('.app-header-nav-wrap')!
  Object.defineProperties(nav, {
    scrollWidth: { configurable: true, value: 312 },
    clientWidth: { configurable: true, value: 240 },
  })
  Object.defineProperty(wrap, 'clientWidth', {
    configurable: true,
    value: 328,
  })
  fireEvent.resize(window)
  expect(screen.getByLabelText('向右捲動導覽列')).not.toHaveAttribute('hidden')
})
