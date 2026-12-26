import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, useLocation, useNavigate } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'

import { canAccessRoute, ROUTES } from '../../routes'
import { memberNavItems } from '../../layout/AppHeader'
import { landingPath } from '../../auth/landing'
import { currentUserFixture } from '../../testing/contractFixtures'
import { SUGGESTIONS_CHANGED } from './suggestions/api'
import { TemplateTabs } from './TemplateTabs'

const CASES = [
  ['viewer', true, false, '/projects'],
  ['inspector', true, false, '/sheets'],
  ['engineer', true, true, '/sheets'],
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

function LocationProbe() {
  const location = useLocation()
  return (
    <output aria-label="導覽狀態">{JSON.stringify(location.state)}</output>
  )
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
  expect(tabs.getByRole('link', { name: '檢查表範本' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  expect(tabs.getByRole('link', { name: '報告樣板' })).toHaveAttribute(
    'href',
    '/templates/report',
  )
  if (['admin', 'template-manager'].includes(role)) {
    expect(
      await tabs.findByRole('link', { name: '範本建議（待審 3）' }),
    ).toHaveAttribute('href', '/templates/suggestions')
  } else {
    expect(tabs.getByRole('link', { name: '範本建議' })).toHaveAttribute(
      'href',
      '/settings/template-suggestions',
    )
    expect(fetchMock).not.toHaveBeenCalled()
  }
})

it('非審核者從頁籤進入個人清單時帶「範本」來源，清單不顯示返回個人設定', () => {
  render(
    <MemoryRouter initialEntries={['/templates']}>
      <TemplateTabs user={person('viewer')} />
      <LocationProbe />
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('link', { name: '範本建議' }))
  expect(screen.getByLabelText('導覽狀態')).toHaveTextContent(
    '{"origin":"templates"}',
  )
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

it('非審核者開審核網址不高亮個人建議頁籤', () => {
  const fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  render(
    <MemoryRouter initialEntries={['/templates/suggestions']}>
      <TemplateTabs user={person('viewer')} />
    </MemoryRouter>,
  )
  expect(screen.getByRole('link', { name: '範本建議' })).not.toHaveAttribute(
    'aria-current',
  )
  expect(fetchMock).not.toHaveBeenCalled()
})

it('範本庫尾斜線仍顯示並高亮頁籤', () => {
  render(
    <MemoryRouter initialEntries={['/templates/']}>
      <TemplateTabs user={person('viewer')} />
    </MemoryRouter>,
  )
  expect(screen.getByRole('link', { name: '檢查表範本' })).toHaveAttribute(
    'aria-current',
    'page',
  )
})

function NavigateReview() {
  const navigate = useNavigate()
  return (
    <button onClick={() => navigate('/templates/suggestions')}>
      前往審核
    </button>
  )
}

it('換頁等待新待審數時保留上次數量，回應後更新', async () => {
  let resolveCount!: (response: Response) => void
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ pending_count: 3 }))
    .mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveCount = resolve
        }),
    )
  vi.stubGlobal('fetch', fetchMock)
  render(
    <MemoryRouter initialEntries={['/templates']}>
      <NavigateReview />
      <TemplateTabs user={person('template-manager')} />
    </MemoryRouter>,
  )
  await screen.findByRole('link', { name: '範本建議（待審 3）' })
  fireEvent.click(screen.getByRole('button', { name: '前往審核' }))
  expect(fetchMock).toHaveBeenCalledTimes(2)
  expect(
    screen.getByRole('link', { name: '範本建議（待審 3）' }),
  ).toHaveAttribute('aria-current', 'page')
  await act(async () => resolveCount(Response.json({ pending_count: 2 })))
  expect(
    screen.getByRole('link', { name: '範本建議（待審 2）' }),
  ).toBeVisible()
})
