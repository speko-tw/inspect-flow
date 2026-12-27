import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { act, render, screen, within } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

// preload-exempt: 下方 beforeAll 已自行載入這個檔案會走到的頁面。
import AdminPage from '../../AdminPage'
import type { CurrentUser } from '../../../auth/api'
import { CurrentUserProvider } from '../../../auth/useCurrentUser'
import { memberNavItems } from '../../../layout/AppHeader'
import { canAccessRoute, routeForPath, ROUTES } from '../../../routes'
import { currentUserFixture } from '../../../testing/contractFixtures'
import { DataMemoryRouter } from '../../../testing/DataMemoryRouter'
import { IDS } from './fixtures'

beforeAll(async () => {
  await Promise.all([
    import('../../AdminPage'),
    import('./SuggestionRoutes'),
    import('../TemplatesPage'),
  ])
})

afterEach(() => vi.unstubAllGlobals())

const NO_ACCESS = currentUserFixture({
  has_project_access: false,
  can_inspect_tasks: false,
})

describe('路由權限（TPL-R34、ADM-R50）', () => {
  it('個人清單只要登入就能進入，不要求 template.use 或來源專案權限', () => {
    for (const path of [
      '/settings/template-suggestions',
      `/settings/template-suggestions/${IDS.suggestion}`,
      `/settings/template-suggestions/${IDS.suggestion}/edit`,
    ]) {
      const route = routeForPath(path)
      expect(route, path).toBe(ROUTES.mySuggestions)
      expect(canAccessRoute(NO_ACCESS, route!)).toBe(true)
    }
  })

  it('審核清單、詳情、修改與比較都需要 template.manage（Admin 放行）', () => {
    const manager = currentUserFixture({
      can_manage_template_library: true,
    })
    const onlyUse = currentUserFixture({
      can_browse_templates: true,
    })
    for (const path of [
      '/templates/suggestions',
      `/templates/suggestions/${IDS.suggestion}`,
      `/templates/suggestions/${IDS.suggestion}/edit`,
      `/templates/suggestions/${IDS.suggestion}/compare`,
    ]) {
      const route = routeForPath(path)
      expect(route, path).toBe(ROUTES.reviewSuggestions)
      expect(canAccessRoute(manager, route!)).toBe(true)
      expect(
        canAccessRoute(currentUserFixture({ is_admin: true }), route!),
      ).toBe(true)
      expect(canAccessRoute(onlyUse, route!)).toBe(false)
      expect(canAccessRoute(NO_ACCESS, route!)).toBe(false)
    }
  })
})

describe('TPL-AC40 沒有新增全域入口', () => {
  it('主導覽在任何權限組合下都不列範本建議', () => {
    const everything = currentUserFixture({
      is_admin: true,
      has_project_access: true,
      can_inspect_tasks: true,
      can_create_project: true,
      can_manage_template_library: true,
    })
    const links = memberNavItems(everything).map((item) => item.to)
    expect(links.join(' ')).not.toMatch(/suggestion/)
  })

  it('Field 與全域外殼的原始碼沒有範本建議連結', () => {
    const roots = ['src/field', 'src/layout']
    const offenders: string[] = []
    const visit = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) visit(path)
        else if (/\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name)) {
          if (
            /template-suggestions|templates\/suggestions/.test(
              readFileSync(path, 'utf8'),
            )
          ) {
            offenders.push(path)
          }
        }
      }
    }
    roots.forEach(visit)
    expect(offenders).toEqual([])
  })
})

describe('管理外殼註冊', () => {
  const admin: CurrentUser = currentUserFixture({
    is_admin: true,
    has_template_access: true,
    can_manage_template_library: true,
    can_browse_templates: true,
  })

  function renderAt(path: string, user: CurrentUser) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          items: [],
          next_cursor: null,
          total_count: 0,
          pending_count: 0,
        }),
      ),
    )
    return render(
      <CurrentUserProvider value={{ user, clear: vi.fn() }}>
        <DataMemoryRouter initialEntries={[path]}>
          {/* App.tsx 把 /settings 與其他管理頁分兩個入口掛同一個 AdminPage。 */}
          <Routes>
            <Route element={<AdminPage />} path="/settings/*" />
            <Route element={<AdminPage />} path="/*" />
          </Routes>
        </DataMemoryRouter>
      </CurrentUserProvider>,
    )
  }

  it('管理者可開審核清單', async () => {
    // 匯入模組只會暖快取；lazy 元件首次提交仍須等 React 完成載入。
    await act(async () => {
      renderAt('/templates/suggestions', admin)
    })
    // 等待 act 收完 lazy 與 effect 工作後，才同步檢查可見標題。
    expect(screen.getByRole('heading', { name: '範本建議審核' })).toBeVisible()
  })

  it('非管理者但有 template.manage 也可開審核清單', async () => {
    renderAt(
      '/templates/suggestions',
      currentUserFixture({
        can_manage_template_library: true,
        has_template_access: true,
      }),
    )
    expect(
      await screen.findByRole('heading', { name: '範本建議審核' }),
    ).toBeVisible()
  })

  it('沒有 template.manage 的人開審核網址看到無權限，不載入任何建議', async () => {
    renderAt('/templates/suggestions', NO_ACCESS)
    expect(
      await screen.findByRole('heading', { name: '無權限' }),
    ).toBeVisible()
    expect(fetch).not.toHaveBeenCalledWith(
      expect.stringContaining('/template-suggestions'),
      expect.anything(),
    )
  })

  it('任何登入者（含只有現場權限者）可開個人清單', async () => {
    renderAt(
      '/settings/template-suggestions',
      currentUserFixture({ can_inspect_tasks: true, has_field_access: true }),
    )
    expect(
      await screen.findByRole('heading', { name: '我的範本建議' }),
    ).toBeVisible()
  })

  it('個人清單沒有根路徑別名，也不提供比較頁', async () => {
    const { unmount } = renderAt('/template-suggestions', admin)
    expect(await screen.findByText(/找不到/, undefined)).toBeVisible()
    unmount()
    renderAt(`/settings/template-suggestions/${IDS.suggestion}/compare`, admin)
    expect(await screen.findByText(/找不到/, undefined)).toBeVisible()
  })

  it('怪異的建議識別不會拼進 API 路徑', async () => {
    renderAt('/settings/template-suggestions/..%2Fcompanies', admin)
    expect(await screen.findByText(/找不到/, undefined)).toBeVisible()
    expect(fetch).not.toHaveBeenCalledWith(
      expect.stringContaining('companies'),
      expect.anything(),
    )
  })
  it.each([
    ['viewer', false, true],
    ['inspector', false, true],
    ['engineer', true, true],
    ['manager', true, true],
    ['admin', true, true],
    ['template-manager', true, true],
    ['newcomer', false, false],
  ] as const)('%s 的實際範本頁與全站入口', async (role, nav, read) => {
    const isMember = ['viewer', 'inspector', 'engineer', 'manager'].includes(
      role,
    )
    renderAt(
      '/templates',
      currentUserFixture({
        is_admin: role === 'admin',
        project_roles: isMember ? [role] : [],
        has_project_access: isMember,
        can_browse_templates: read,
        can_manage_template_library: role === 'template-manager',
      }),
    )
    if (!read) {
      expect(
        await screen.findByRole('heading', { name: '無權限' }),
      ).toBeVisible()
      return
    }
    expect(
      await screen.findByRole('heading', { name: '檢查表範本' }),
    ).toBeVisible()
    // 子頁籤也叫「檢查表範本」，所以只看全站導覽那一個。
    const globalNav = screen.queryByRole('navigation', {
      name: /全站導覽|管理功能/,
    })
    expect(
      Boolean(
        globalNav &&
        within(globalNav).queryByRole('link', { name: '檢查表範本' }),
      ),
    ).toBe(nav)
    expect(screen.getByRole('navigation', { name: '範本頁籤' })).toBeVisible()
    expect(screen.queryByRole('link', { name: '從專案存為範本' })).toBeNull()
    expect(
      screen.queryByRole('button', { name: '新增工程類別' }) !== null,
    ).toBe(['admin', 'template-manager'].includes(role))
  })

  it.each([
    ['admin', admin],
    ['newcomer', NO_ACCESS],
    [
      'viewer',
      currentUserFixture({
        project_roles: ['viewer'],
        has_project_access: true,
        can_browse_templates: true,
      }),
    ],
  ])('%s：移除的跨專案存範本網址回 404', async (_role, user) => {
    renderAt('/templates/from-project', user)
    expect(await screen.findByText(/找不到/)).toBeVisible()
    expect(fetch).not.toHaveBeenCalled()
  })
})
