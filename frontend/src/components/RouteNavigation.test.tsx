import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { waitForFocus } from '../testing/focus'

import { NavigationDisclosure, RouteLink, RouteTabs } from './RouteNavigation'

function Location() {
  const location = useLocation()
  return (
    <output aria-label="目前路由">
      {JSON.stringify({ path: location.pathname, state: location.state })}
    </output>
  )
}

describe('路由與手冊目錄共用外框', () => {
  it('保留原生 anchor、路由 state 與 Enter，選中保留原標籤', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <RouteTabs label="說明分頁">
          <RouteLink
            to="/demo"
            state={{ from: '/source' }}
            aria-current="page"
          >
            手冊
          </RouteLink>
          <RouteLink to="/other">Q&amp;A</RouteLink>
        </RouteTabs>
        <Location />
      </MemoryRouter>,
    )
    const link = screen.getByRole('link', { name: '手冊' })
    expect(link.tagName).toBe('A')
    expect(link).toHaveAttribute('href', '/demo')
    expect(link).toHaveAttribute('aria-current', 'page')
    expect(
      screen.getByRole('navigation', { name: '說明分頁' }),
    ).toContainElement(link)
    expect(screen.queryByRole('tab')).toBeNull()
    expect(link.textContent).toBe('手冊')
    expect(link.querySelector('[aria-hidden]')).toBeEmptyDOMElement()
    expect(
      screen.getByRole('link', { name: 'Q&A' }).querySelector('[aria-hidden]'),
    ).toBeEmptyDOMElement()
    await user.tab()
    await waitForFocus(link)
    await user.keyboard('{Enter}')
    expect(screen.getByLabelText('目前路由')).toHaveTextContent(
      '"path":"/demo","state":{"from":"/source"}',
    )
  })
  it('保留原生目錄節點與呼叫端開合狀態', () => {
    const onToggle = vi.fn()
    const view = render(
      <NavigationDisclosure
        summary="章節目錄"
        hint="點選展開"
        open={false}
        onToggle={onToggle}
      >
        <nav>章節</nav>
      </NavigationDisclosure>,
    )
    const details = screen.getByText('章節目錄').closest('details')!
    expect(details.open).toBe(false)
    fireEvent(details, new Event('toggle'))
    expect(onToggle).toHaveBeenCalled()
    view.rerender(
      <NavigationDisclosure
        summary="章節目錄"
        hint="點選收合"
        open
        onToggle={onToggle}
      >
        <nav>章節</nav>
      </NavigationDisclosure>,
    )
    expect(screen.getByText('章節目錄').closest('details')).toBe(details)
    expect(details.open).toBe(true)
    expect(screen.getByText('點選收合')).toHaveAttribute('aria-hidden', 'true')
  })
})
