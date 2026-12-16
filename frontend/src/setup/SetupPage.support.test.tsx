// 首次設定頁的求助與使用單位識別（SUP-AC13、AC15）。

import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  FULL_PROFILE_BODY,
  stubSupportBackend,
} from '../testing/supportBackend'
import SetupPage from './SetupPage'

function SupportProbe() {
  const location = useLocation()
  return <p data-testid="support-probe">{JSON.stringify(location.state)}</p>
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('SUP-AC13：首次設定頁的「需要協助？」', () => {
  it('在設定碼欄位下方，連到 /support 並帶 from=/setup', async () => {
    stubSupportBackend({ setupRequired: true })
    render(
      <MemoryRouter initialEntries={['/setup']}>
        <Routes>
          <Route element={<SetupPage />} path="/setup" />
          <Route element={<SupportProbe />} path="/support" />
        </Routes>
      </MemoryRouter>,
    )
    const code = await screen.findByLabelText(/首次登入碼/)
    const help = screen.getByText(
      '設定碼或首次設定有問題？請聯絡部署這個系統的人員或開發商',
    )
    expect(
      code.compareDocumentPosition(help) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('link', { name: '需要協助？' }))
    const probe = await screen.findByTestId('support-probe')
    expect(JSON.parse(probe.textContent!)).toEqual({ from: '/setup' })
  })

  it('顯示使用單位識別，但沒有環境標籤徽章（徽章只在登入與支援頁）', async () => {
    stubSupportBackend({ setupRequired: true, profile: FULL_PROFILE_BODY })
    render(
      <MemoryRouter initialEntries={['/setup']}>
        <SetupPage />
      </MemoryRouter>,
    )
    await screen.findByLabelText(/首次登入碼/)
    expect(await screen.findByText('示範公司')).toBeVisible()
    expect(document.querySelector('.deployment-env-badge')).toBeNull()
  })
})
