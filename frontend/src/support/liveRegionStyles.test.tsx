/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { expect, it, vi } from 'vitest'
import { DataMemoryRouter } from '../testing/DataMemoryRouter'
import { FULL_PROFILE_BODY } from '../testing/supportBackend'
import ContactSection from './ContactSection'
import ReportSection from './ReportSection'

vi.mock('./clipboard', () => ({
  copyText: vi.fn(async () => true),
  selectElementText: vi.fn(),
}))

// 從產品規則取選擇器套到真實節點，避免只有 CSS 字串存在卻未命中元件。
function emptySelector() {
  const css = readFileSync('src/styles.css', 'utf8')
  const selectors = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(
      ([, selector, body]) =>
        selector.includes(':empty::before') && body.includes('content: none;'),
    )
    .map(([, selector]) => selector.trim().replace(/::before/g, ''))
  expect(selectors.length, '空 status 必須抑制前綴').toBeGreaterThan(0)
  return selectors.join(',')
}

it('ContactSection 保留空 live region；有複製結果後離開空節點規則', async () => {
  render(
    <MemoryRouter>
      <ContactSection
        hasAdminManual={false}
        isAdmin={false}
        onReport={vi.fn()}
        onRetry={vi.fn()}
        state={{ profile: FULL_PROFILE_BODY, status: 'ready' }}
      />
    </MemoryRouter>,
  )
  const statuses = screen.getAllByRole('status')
  expect(statuses.length).toBeGreaterThan(0)
  for (const status of statuses) {
    expect(status).toBeEmptyDOMElement()
    expect(status.matches(emptySelector())).toBe(true)
    expect(status).toHaveAttribute('role', 'status')
  }
  fireEvent.click(screen.getAllByRole('button', { name: '複製' })[0]!)
  await waitFor(() => expect(statuses[0]).toHaveTextContent('已複製'))
  expect(statuses[0]!.matches(emptySelector())).toBe(false)
  expect(statuses[0]).toHaveClass('notice-success')
})

it('ReportSection 保留空結果節點，欄位錯誤在表單內顯示', async () => {
  const { container } = render(
    <DataMemoryRouter>
      <ReportSection from="/sheets" />
    </DataMemoryRouter>,
  )
  const result = container.querySelector('#report > [role="status"]')!
  expect(result).toBeEmptyDOMElement()
  fireEvent.click(screen.getByRole('button', { name: '送出回報' }))
  await screen.findByText('請選擇一種問題。')
  expect(container.querySelector('#report > [role="status"]')).toBe(result)
  expect(result).toHaveAttribute('role', 'status')
})
