import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import VersionFooter, { VersionFooterDisplay } from './VersionFooter'

function renderFooter(commit = 'abc1234', year = 2026) {
  return render(
    <VersionFooterDisplay
      version={__INSPECTFLOW_VERSION__}
      commit={commit}
      year={year}
    />,
  )
}

afterEach(() => vi.useRealTimers())

describe('VersionFooter', () => {
  it('is a single footer landmark holding meta, brand and copyright', () => {
    renderFooter()

    const footers = screen.getAllByRole('contentinfo')
    expect(footers).toHaveLength(1)
    expect(footers[0]?.querySelectorAll('.site-footer__meta')).toHaveLength(1)
    expect(footers[0]?.querySelectorAll('.site-footer__brand')).toHaveLength(1)
    expect(
      footers[0]?.querySelectorAll('.site-footer__copyright'),
    ).toHaveLength(1)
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

  it('has no report link or mailbox, and no company name in the credit', () => {
    renderFooter()

    const footer = screen.getByRole('contentinfo')
    expect(footer.querySelector('a')).toBeNull()
    expect(footer).not.toHaveTextContent(/回報問題|support@|平台開發/)
    // 公司名稱只出現在版權行，Powered by 那一行仍只有品牌。
    const main = footer.querySelector('.site-footer__main')
    expect(main?.textContent).toBe(
      `InspectFlow v${__INSPECTFLOW_VERSION__}·Powered by`,
    )
    expect(main?.textContent).not.toMatch(/思倍秀/)
  })

  it('shows the legal name in a second line, in the original wording', () => {
    renderFooter()

    const line = screen
      .getByRole('contentinfo')
      .querySelector('.site-footer__copyright')
    expect(line?.textContent).toBe(
      '© 2026 思倍秀有限公司 · Special Kingdom Co. Ltd.',
    )
    // 分隔號跟著後段，窄螢幕換行時不會孤立在行尾。
    const parts = line?.querySelectorAll('.site-footer__copyright-part')
    expect(parts).toHaveLength(2)
    expect(parts?.[0]?.textContent).toBe('© 2026 思倍秀有限公司')
    expect(parts?.[1]?.textContent).toBe('· Special Kingdom Co. Ltd.')
    // 不寫 All rights reserved，名稱照原文（不是 Co., Ltd.）。
    expect(line).not.toHaveTextContent(/all rights reserved|Co\., Ltd/i)
  })

  it('shows only the start year in 2026 (including a clock set earlier)', () => {
    const { unmount } = renderFooter('abc1234', 2026)
    expect(screen.getByRole('contentinfo')).toHaveTextContent(
      /© 2026 思倍秀有限公司/,
    )
    unmount()

    renderFooter('abc1234', 2025)
    expect(screen.getByRole('contentinfo')).toHaveTextContent(
      /© 2026 思倍秀有限公司/,
    )
  })

  it('shows a start–current year range with an en dash after 2026', () => {
    renderFooter('abc1234', 2028)

    const line = screen
      .getByRole('contentinfo')
      .querySelector('.site-footer__copyright')
    expect(line?.textContent).toBe(
      '© 2026\u20132028 思倍秀有限公司 · Special Kingdom Co. Ltd.',
    )
  })

  it.each([
    ['2026-12-31T23:59:59', '© 2026 '],
    ['2028-06-15T12:00:00', '© 2026\u20132028 '],
  ])('takes the browser year from the clock (%s)', (now, expected) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(now))
    render(<VersionFooter />)

    expect(screen.getByRole('contentinfo')).toHaveTextContent(expected)
  })

  it('renders the injected version and commit without a router', () => {
    render(<VersionFooter />)

    expect(screen.getByRole('contentinfo')).toHaveTextContent(
      `InspectFlow v${__INSPECTFLOW_VERSION__}`,
    )
  })
})
