import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import VersionFooter, { VersionFooterDisplay } from './VersionFooter'
import { DataMemoryRouter } from './testing/DataMemoryRouter'

function renderFooter(commit = 'abc1234', routePattern = '/login') {
  return render(
    <VersionFooterDisplay
      version={__INSPECTFLOW_VERSION__}
      commit={commit}
      routePattern={routePattern}
    />,
  )
}

function mailLink() {
  return screen.getByRole('link', { name: 'support@speko.tw' })
}

function bodyOf(href: string) {
  return (
    new URLSearchParams(href.slice(href.indexOf('?') + 1)).get('body') ?? ''
  )
}

// jsdom 不實作換頁；擋掉 mailto 的預設動作，避免測試輸出雜訊。
const blockNavigation = (event: Event) => event.preventDefault()

beforeEach(() => {
  document.addEventListener('click', blockNavigation)
})

afterEach(() => {
  document.removeEventListener('click', blockNavigation)
  vi.useRealTimers()
})

describe('VersionFooter', () => {
  it('is a single footer landmark holding meta and brand groups', () => {
    renderFooter()

    const footers = screen.getAllByRole('contentinfo')
    expect(footers).toHaveLength(1)
    expect(footers[0]?.querySelectorAll('.site-footer__meta')).toHaveLength(1)
    expect(footers[0]?.querySelectorAll('.site-footer__brand')).toHaveLength(1)
  })

  it('shows the release version and injected commit tooltip', () => {
    renderFooter('abc1234')

    const version = screen.getByText(`InspectFlow v${__INSPECTFLOW_VERSION__}`)
    expect(version.getAttribute('title')).toBe('Commit abc1234')
  })

  it('shows only the release version when no commit is available', () => {
    renderFooter('')

    const version = screen.getByText(`InspectFlow v${__INSPECTFLOW_VERSION__}`)
    expect(version.hasAttribute('title')).toBe(false)
  })

  it('reads out the credit once as one sentence', () => {
    renderFooter()

    const brand = screen
      .getByRole('contentinfo')
      .querySelector('.site-footer__brand')
    expect(brand?.textContent).toBe('平台開發及維護：思倍秀有限公司')
    // 兩張圖都帶 alt；CSS 只顯示其中一張。
    const logos = screen.getAllByAltText('SPEKO')
    expect(logos).toHaveLength(2)
    expect(logos[0]?.className).toContain('site-footer__logo--light')
    expect(logos[1]?.className).toContain('site-footer__logo--dark')
  })

  it('offers a plain mailto link whose text is the selectable address', () => {
    renderFooter()

    const link = mailLink()
    expect(link.getAttribute('href')).toMatch(
      /^mailto:support@speko\.tw\?subject=/,
    )
    expect(link.hasAttribute('target')).toBe(false)
    expect(link.textContent).toBe('support@speko.tw')
  })

  it('fills in the click time only when the link is used', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-08T03:04:05.999Z'))
    renderFooter('abc1234', '/projects/:projectId')

    const link = mailLink()
    expect(bodyOf(link.getAttribute('href') ?? '')).not.toContain(
      '時間（UTC）：',
    )

    fireEvent.click(link)
    const body = bodyOf(link.getAttribute('href') ?? '')
    expect(body).toContain('時間（UTC）：2026-12-08T03:04:05Z')
    expect(body).toContain('頁面：/projects/:projectId')
    expect(body).toContain(`網站：${window.location.host}`)

    vi.setSystemTime(new Date('2026-12-08T03:10:00.000Z'))
    fireEvent.focus(link)
    expect(bodyOf(link.getAttribute('href') ?? '')).toContain(
      '時間（UTC）：2026-12-08T03:10:00Z',
    )
  })

  it('never puts the current query, hash, or ids into the mail', () => {
    window.history.replaceState(
      null,
      '',
      '/projects/2f9c6d7e-aaaa?token=secret#frag',
    )
    renderFooter('abc1234', '/projects/:projectId')
    fireEvent.click(mailLink())

    const href = mailLink().getAttribute('href') ?? ''
    expect(decodeURIComponent(href)).not.toMatch(/secret|frag|2f9c6d7e/)
    window.history.replaceState(null, '', '/')
  })

  it('derives the route pattern from the router location', () => {
    render(
      <DataMemoryRouter initialEntries={['/projects/abc-123-id?x=1#h']}>
        <VersionFooter />
      </DataMemoryRouter>,
    )
    fireEvent.click(mailLink())

    const body = bodyOf(mailLink().getAttribute('href') ?? '')
    expect(body).toContain('頁面：/projects/:projectId')
    expect(body).not.toContain('abc-123-id')
  })

  it('names an unknown route as unmatched', () => {
    render(
      <DataMemoryRouter initialEntries={['/no/such/page']}>
        <VersionFooter />
      </DataMemoryRouter>,
    )
    fireEvent.click(mailLink())

    expect(bodyOf(mailLink().getAttribute('href') ?? '')).toContain(
      '頁面：未對應頁面',
    )
  })
})
