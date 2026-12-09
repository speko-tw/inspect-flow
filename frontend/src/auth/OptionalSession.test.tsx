// 可選登入外殼（SUP-R02）的逾時、載入提示與登出分支。

import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import LogoutButton from './LogoutButton'
import OptionalSession, {
  LOADING_HINT_MS,
  SESSION_TIMEOUT_MS,
} from './OptionalSession'
import { useOptionalSession } from './sessionContext'
import { resetSessionMemory } from './sessionMemory'
import { currentUserFixture } from '../testing/contractFixtures'

function Who() {
  const session = useOptionalSession()
  return <p data-testid="who">{session.kind}</p>
}

function renderShell(children = <Who />) {
  return render(
    <MemoryRouter initialEntries={['/support']}>
      <Routes>
        <Route
          element={<OptionalSession>{children}</OptionalSession>}
          path="/support"
        />
        <Route element={<h1>登入頁</h1>} path="/login" />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.useFakeTimers()
  resetSessionMemory()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('OptionalSession 逾時與載入提示', () => {
  it('/auth/me 一直不回：先無提示，過 400ms 出現輕量載入提示，5 秒後當訪客', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {})),
    )
    renderShell()
    expect(screen.queryByRole('status')).toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LOADING_HINT_MS + 10)
    })
    expect(screen.getByRole('status')).toHaveTextContent('確認登入狀態中')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SESSION_TIMEOUT_MS)
    })
    expect(screen.getByTestId('who')).toHaveTextContent('guest')
    expect(screen.queryByText('確認登入狀態中…')).toBeNull()
  })

  it('快速回應時不閃載入提示', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 401 })),
    )
    renderShell()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(screen.getByTestId('who')).toHaveTextContent('guest')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LOADING_HINT_MS * 2)
    })
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('身分在提示計時器之前確定，之後不會再冒出載入提示', async () => {
    let resolve!: (response: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((r) => {
            resolve = r
          }),
      ),
    )
    const clear = vi.spyOn(globalThis, 'clearTimeout')
    renderShell()
    await act(async () => {
      resolve(new Response(null, { status: 401 }))
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(clear).toHaveBeenCalled()
    expect(screen.getByTestId('who')).toHaveTextContent('guest')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LOADING_HINT_MS * 3)
    })
    expect(screen.queryByText('確認登入狀態中…')).toBeNull()
  })

  it('逾時之後才回來的使用者回應不會覆蓋已定案的訪客身分', async () => {
    let resolve!: (response: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((r) => {
            resolve = r
          }),
      ),
    )
    renderShell()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SESSION_TIMEOUT_MS + 10)
    })
    await act(async () => {
      resolve(Response.json(currentUserFixture()))
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(screen.getByTestId('who')).toHaveTextContent('guest')
  })
})

describe('OptionalSession 登出（clear）', () => {
  it('在支援頁登出：導向登入頁', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).endsWith('/auth/logout')
          ? new Response(null, { status: 204 })
          : Response.json(currentUserFixture()),
      ),
    )
    renderShell(<LogoutButton />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '登出' }))
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(screen.getByRole('heading', { name: '登入頁' })).toBeInTheDocument()
  })
})
