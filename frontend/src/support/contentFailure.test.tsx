// 審查 A4：手冊內容有誤時（建置檢查被繞過），支援頁的窗口與回報
// 仍要能用（SUP-R14、R32），不可整頁壞掉。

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

import App from '../App'
import { resetSessionMemory } from '../auth/sessionMemory'
import { DataMemoryRouter } from '../testing/DataMemoryRouter'
import { preloadLazyRoutes } from '../testing/preloadRoutes'
import {
  FULL_PROFILE_BODY,
  stubSupportBackend,
} from '../testing/supportBackend'

vi.mock('./manual/validate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./manual/validate')>()),
  buildContent: () => ({
    content: { manual: [], faq: [] },
    errors: [{ file: 'manual/a-start/01-x.md', message: '故意弄壞' }],
    warnings: [],
  }),
}))

async function renderAt(path: string) {
  await act(async () => {
    render(
      <DataMemoryRouter initialEntries={[path]}>
        <App />
      </DataMemoryRouter>,
    )
  })
}

beforeAll(preloadLazyRoutes)
beforeEach(resetSessionMemory)
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('手冊內容載入失敗', () => {
  it('支援頁照常顯示窗口與回報，並把錯誤寫進 console', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    stubSupportBackend({ profile: FULL_PROFILE_BODY })
    await renderAt('/support')
    expect(
      await screen.findByText('先找你們公司的窗口', { exact: false }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: '回報給開發商', exact: true }),
    ).toBeInTheDocument()
    expect(logged).toHaveBeenCalledWith(
      expect.stringContaining('manual/a-start/01-x.md：故意弄壞'),
    )
  })

  it.each([
    ['/support/manual', '操作手冊'],
    ['/support/faq', '常見問題 Q&A'],
  ])('%s 不會丟錯，並說明暫時無法顯示、給出口', async (path, title) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    stubSupportBackend({ me: 'guest' })
    await renderAt(path)
    expect(
      await screen.findByRole('heading', { level: 1, name: title }),
    ).toBeInTheDocument()
    expect(
      screen.getByText('手冊暫時無法顯示，請先找聯絡窗口或回報問題。'),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: '找你們公司的窗口' }),
    ).toHaveAttribute('href', '/support#contact')
    expect(screen.getByRole('link', { name: '回報給開發商' })).toHaveAttribute(
      'href',
      '/support#report',
    )
  })
})
