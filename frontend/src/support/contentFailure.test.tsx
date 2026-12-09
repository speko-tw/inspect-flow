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
      screen.getByText('回報問題給開發商', { exact: false }),
    ).toBeInTheDocument()
    expect(logged).toHaveBeenCalledWith(
      expect.stringContaining('manual/a-start/01-x.md：故意弄壞'),
    )
  })

  it('手冊首頁不會丟錯', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    stubSupportBackend({ me: 'guest' })
    await renderAt('/support/manual')
    expect(
      await screen.findByRole('heading', { level: 1, name: '操作手冊' }),
    ).toBeInTheDocument()
  })
})
