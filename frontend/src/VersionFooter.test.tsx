import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import VersionFooter, { VersionFooterDisplay } from './VersionFooter'

function renderFooter(commit = 'abc1234') {
  return render(
    <VersionFooterDisplay version={__INSPECTFLOW_VERSION__} commit={commit} />,
  )
}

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
    expect(brand?.textContent).toBe('Powered by')
    expect(brand?.textContent).not.toMatch(/思倍秀|平台開發/)
    // 輔助科技只會讀到可見的那張圖：整句是「Powered by SPEKO」。
    // 兩張圖都帶 alt；CSS 只顯示其中一張。
    const logos = screen.getAllByAltText('SPEKO')
    expect(logos).toHaveLength(2)
    expect(logos[0]?.className).toContain('site-footer__logo--light')
    expect(logos[1]?.className).toContain('site-footer__logo--dark')
  })

  it('has no report link, mailbox or company name (#963)', () => {
    renderFooter()

    const footer = screen.getByRole('contentinfo')
    expect(footer.querySelector('a')).toBeNull()
    expect(footer).not.toHaveTextContent(/回報問題|support@|思倍秀|平台開發/)
    expect(footer.textContent).toBe(
      `InspectFlow v${__INSPECTFLOW_VERSION__}·Powered by`,
    )
  })

  it('renders the injected version and commit without a router', () => {
    render(<VersionFooter />)

    expect(screen.getByRole('contentinfo')).toHaveTextContent(
      `InspectFlow v${__INSPECTFLOW_VERSION__}`,
    )
  })
})
