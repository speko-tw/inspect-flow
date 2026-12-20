import { act, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'

import { canAccessRoute, ROUTES } from '../../routes'
import { memberNavItems } from '../../layout/AppHeader'
import { landingPath } from '../../auth/landing'
import { currentUserFixture } from '../../testing/contractFixtures'
import { SUGGESTIONS_CHANGED } from './suggestions/api'
import { TemplateTabs } from './TemplateTabs'

const CASES = [
  ['viewer', true, false, '/projects'],
  ['inspector', true, false, '/tasks'],
  ['engineer', true, true, '/tasks'],
  ['manager', true, true, '/projects'],
  ['admin', true, true, '/overview'],
  ['template-manager', true, true, '/templates'],
  ['newcomer', false, false, '/welcome'],
] as const

function person(role: string) {
  return currentUserFixture({
    is_admin: role === 'admin',
    project_roles: ['viewer', 'inspector', 'engineer', 'manager'].includes(
      role,
    )
      ? [role]
      : [],
    has_project_access: [
      'viewer',
      'inspector',
      'engineer',
      'manager',
    ].includes(role),
    can_inspect_tasks: ['inspector', 'engineer', 'manager'].includes(role),
    can_browse_templates: role !== 'newcomer',
    can_manage_template_library: role === 'template-manager',
  })
}

afterEach(() => vi.unstubAllGlobals())

it.each(CASES)(
  '%s：讀取、導覽與登入落點分別判斷',
  (role, read, nav, landing) => {
    const user = person(role)
    expect(canAccessRoute(user, ROUTES.adminTemplates)).toBe(read)
    expect(memberNavItems(user).some(({ to }) => to === '/templates')).toBe(
      nav,
    )
    expect(landingPath(user)).toBe(landing)
    expect(canAccessRoute(user, ROUTES.reviewSuggestions)).toBe(
      ['admin', 'template-manager'].includes(role),
    )
  },
)

it.each(CASES)('%s：子頁籤與報告樣板的可見性', async (role, read) => {
  const fetchMock = vi.fn(async () => Response.json({ pending_count: 3 }))
  vi.stubGlobal('fetch', fetchMock)
  render(
    <MemoryRouter initialEntries={['/templates']}>
      <TemplateTabs user={person(role)} />
    </MemoryRouter>,
  )
  if (!read) {
    expect(screen.queryByRole('navigation', { name: '範本頁籤' })).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
    return
  }
  const tabs = within(screen.getByRole('navigation', { name: '範本頁籤' }))
  expect(tabs.getByRole('link', { name: '查核項目範本' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  expect(tabs.queryByRole('link', { name: '報告樣板' })).toBeNull()
  if (['admin', 'template-manager'].includes(role)) {
    expect(
      await tabs.findByRole('link', { name: '範本建議（待審 3）' }),
    ).toHaveAttribute('href', '/templates/suggestions')
  } else {
    expect(tabs.getByRole('link', { name: '我的範本建議' })).toHaveAttribute(
      'href',
      '/settings/template-suggestions',
    )
    expect(fetchMock).not.toHaveBeenCalled()
  }
})

it('待審讀取失敗保留入口，寫入事件後重讀後端數量', async () => {
  const fetchMock = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(Response.json({ pending_count: 2 }))
  vi.stubGlobal('fetch', fetchMock)
  render(
    <MemoryRouter initialEntries={['/templates/suggestions']}>
      <TemplateTabs user={person('template-manager')} />
    </MemoryRouter>,
  )
  await act(async () => {})
  expect(screen.getByRole('link', { name: '範本建議' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  act(() => window.dispatchEvent(new Event(SUGGESTIONS_CHANGED)))
  expect(
    await screen.findByRole('link', { name: '範本建議（待審 2）' }),
  ).toBeVisible()
})

it('失去範本讀取權不在個人歷程頁顯示範本頁籤', () => {
  render(
    <MemoryRouter initialEntries={['/settings/template-suggestions']}>
      <TemplateTabs user={person('newcomer')} />
    </MemoryRouter>,
  )
  expect(screen.queryByRole('navigation')).toBeNull()
})
