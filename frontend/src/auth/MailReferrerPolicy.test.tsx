import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Link } from 'react-router'
import { afterEach, expect, it } from 'vitest'

import MailReferrerPolicy from './MailReferrerPolicy'

afterEach(() => {
  document.querySelectorAll('meta[name="referrer"]').forEach((m) => m.remove())
})

it.each(['', '/inspectflow'])('連結頁與離開後的政策（base=%s）', (base) => {
  render(
    <MemoryRouter basename={base || '/'} initialEntries={[`${base}/login`]}>
      <MailReferrerPolicy />
      <Link to="/accept-invitation">邀請</Link>
      <Link to="/login">登入</Link>
    </MemoryRouter>,
  )
  expect(document.querySelector('meta[name="referrer"]')).toBeNull()
  fireEvent.click(screen.getByText('邀請'))
  expect(document.querySelector('meta[name="referrer"]')).toHaveAttribute(
    'content',
    'no-referrer',
  )
  fireEvent.click(screen.getByText('登入'))
  expect(document.querySelector('meta[name="referrer"]')).toBeNull()
})

it('直接開連結的 HTML 政策不會留在 SPA 的一般頁面', () => {
  const meta = document.createElement('meta')
  meta.name = 'referrer'
  meta.content = 'no-referrer'
  document.head.append(meta)
  render(
    <MemoryRouter initialEntries={['/accept-invitation']}>
      <MailReferrerPolicy />
      <Link to="/login">登入</Link>
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByText('登入'))
  expect(meta.content).toBe('strict-origin-when-cross-origin')
})
