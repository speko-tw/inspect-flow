// 全站頁尾要出現在登入頁、首次設定頁與找不到頁面（UDS-R21、AC20）。

import { act, render, screen } from '@testing-library/react'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import App from './App'
import { resetSessionMemory } from './auth/sessionMemory'
import { DataMemoryRouter } from './testing/DataMemoryRouter'
import { preloadLazyRoutes } from './testing/preloadRoutes'

function stubBackend(setupRequired: boolean) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const { pathname } = new URL(String(input), 'http://testserver')
      if (pathname.endsWith('/setup/status')) {
        return Response.json({ setup_required: setupRequired })
      }
      if (pathname.endsWith('/auth/me')) {
        return new Response(null, { status: 401 })
      }
      return Response.json([])
    }),
  )
}

async function renderApp(path: string) {
  await act(async () => {
    render(
      <DataMemoryRouter initialEntries={[path]}>
        <App />
      </DataMemoryRouter>,
    )
  })
}

function expectFooter() {
  const footer = screen.getByRole('contentinfo')
  expect(footer).toHaveTextContent('Powered by')
  expect(footer).not.toHaveTextContent(/回報問題|平台開發及維護|support@/)
  // 版權行（UDS-R21）：法定名稱與年份，所有頁面一致。
  expect(footer).toHaveTextContent(
    /© 2026(–\d{4})? 思倍秀有限公司 · Special Kingdom Co\. Ltd\./,
  )
  expect(footer).toHaveTextContent(`InspectFlow v${__INSPECTFLOW_VERSION__}`)
  expect(footer.querySelector('a')).toBeNull()
  expect(screen.getAllByRole('contentinfo')).toHaveLength(1)
}

beforeAll(preloadLazyRoutes)
beforeEach(resetSessionMemory)
afterEach(() => vi.unstubAllGlobals())

describe('site footer on every kind of page', () => {
  it('shows on the login page', async () => {
    stubBackend(false)
    await renderApp('/login')
    expect(
      await screen.findByRole('button', { name: /登入/ }),
    ).toBeInTheDocument()
    expectFooter()
  })

  it('shows on the first-time setup page', async () => {
    stubBackend(true)
    await renderApp('/setup')
    expect(
      await screen.findByRole('heading', { name: /設定|初始/ }),
    ).toBeInTheDocument()
    expectFooter()
  })

  it('shows on the not-found page', async () => {
    stubBackend(false)
    await renderApp('/admin/no-such-page')
    expect(
      await screen.findByRole('heading', { name: /找不到/ }),
    ).toBeInTheDocument()
    expectFooter()
  })

  it('shows on the update-reload page after a preload failure', async () => {
    stubBackend(false)
    await renderApp('/login')
    await act(async () => {
      window.dispatchEvent(
        new Event('vite:preloadError', { cancelable: true }),
      )
    })
    expect(
      screen.getByRole('heading', { name: '系統內容已更新' }),
    ).toBeInTheDocument()
    expectFooter()
  })
})
