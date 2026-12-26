// 登入逾時不是登出：`/auth/me` 回 401 時走「登入逾時」路徑（暫停、可續傳），
// 只有使用者主動登出才清空佇列；同一人重登續傳、換人登入才清空。

import { act, render, screen, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { Link, Route, Routes } from 'react-router'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'

import { PersonalContactsSettings } from '../../auth/PersonalContactsSettings'
import RequireAuth from '../../auth/RequireAuth'
import { resetSessionMemory } from '../../auth/sessionMemory'
import { currentUserFixture } from '../../testing/contractFixtures'
import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import { uploadPhoto } from '../evidence/evidenceApi'
import { uploadRequest } from '../evidence/testFixtures'
import { useUploadQueue } from '../evidence/useUploadQueue'
import { UploadQueueRoot, UploadQueueUser } from './UploadQueueProvider'

vi.mock('../evidence/evidenceApi', async (original) => ({
  ...(await original<typeof import('../evidence/evidenceApi')>()),
  uploadPhoto: vi.fn(),
}))

type Queue = ReturnType<typeof useUploadQueue>
const probe: { queue: Queue | null } = { queue: null }
const calls: Array<{
  key: string
  signal?: AbortSignal
  resolve: () => void
}> = []

function Taker() {
  const queue = useUploadQueue('task-a')
  useEffect(() => {
    probe.queue = queue
  })
  return null
}

function Rows() {
  const queue = useUploadQueue('task-a')
  return (
    <ul>
      {queue.uploads.map((entry) => (
        <li key={entry.localId}>{`${entry.localId}:${entry.status}`}</li>
      ))}
    </ul>
  )
}

function photo(key: string) {
  return {
    request: uploadRequest({ key }),
    itemTitle: 'DEMO',
    targetText: '項次 1',
    previewUrl: `blob:${key}`,
  }
}

/** `/auth/me` 的回應：第 2 次卡住等測試放行並回 401，之後回指定使用者。 */
const me = {
  calls: 0,
  secondUser: 'user-1',
  release: () => {},
}

beforeAll(async () => {
  await import('../evidence/messages')
})

beforeEach(() => {
  calls.length = 0
  probe.queue = null
  me.calls = 0
  me.secondUser = 'user-1'
  vi.mocked(uploadPhoto).mockReset()
  vi.mocked(uploadPhoto).mockImplementation(
    (_task, request, signal) =>
      new Promise((resolve, reject) => {
        signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        )
        calls.push({
          key: request.key,
          signal,
          resolve: () => resolve({} as never),
        })
      }),
  )
  Object.assign(URL, { revokeObjectURL: vi.fn() })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      if (!String(input).endsWith('/auth/me')) return new Response(null)
      me.calls += 1
      if (me.calls === 2) {
        await new Promise<void>((resolve) => (me.release = resolve))
        return new Response(null, { status: 401 })
      }
      const id = me.calls === 1 ? 'user-1' : me.secondUser
      return Response.json(currentUserFixture({ id, has_field_access: true }))
    }),
  )
})
afterEach(() => {
  resetSessionMemory()
  vi.unstubAllGlobals()
})

function renderApp() {
  return render(
    <UploadQueueRoot currentUserId={async () => 'user-1'}>
      <DataMemoryRouter initialEntries={['/settings']}>
        <Routes>
          <Route
            element={
              <RequireAuth>
                <UploadQueueUser>
                  <Taker />
                  <PersonalContactsSettings onDirtyChange={() => {}} />
                </UploadQueueUser>
              </RequireAuth>
            }
            path="/settings"
          />
          <Route
            element={
              <>
                <h1>登入頁</h1>
                <Link to="/settings">回設定</Link>
                <Rows />
              </>
            }
            path="/login"
          />
        </Routes>
      </DataMemoryRouter>
    </UploadQueueRoot>,
  )
}

/** 進設定頁、排三張照片（兩張進行中、一張排隊），再讓 `/auth/me` 回 401。 */
async function expireWithThreePhotos() {
  renderApp()
  await waitFor(() => expect(probe.queue).not.toBeNull())
  act(() => {
    probe.queue!.enqueue(photo('a-1'))
    probe.queue!.enqueue(photo('a-2'))
    probe.queue!.enqueue(photo('a-3'))
  })
  await waitFor(() => expect(calls).toHaveLength(2))
  await waitFor(() => expect(me.calls).toBe(2))
  await act(async () => me.release())
  await screen.findByRole('heading', { name: '登入頁' })
}

it('設定頁的 /auth/me 回 401：不清空佇列；沒開始的照片標成可重送', async () => {
  await expireWithThreePhotos()
  // 進行中的兩張沒被中止；排隊的第三張暫停並說明。
  expect(calls.every((call) => !call.signal?.aborted)).toBe(true)
  expect(screen.getByText('a-1:sending')).toBeInTheDocument()
  expect(screen.getByText('a-3:failed')).toBeInTheDocument()
  expect(calls).toHaveLength(2)
})

it('同一人重新登入：自動續傳，沿用原冪等鍵', async () => {
  await expireWithThreePhotos()
  await act(async () => calls[0].resolve())
  expect(calls).toHaveLength(2)
  act(() => screen.getByText('回設定').click())
  await waitFor(() => expect(calls).toHaveLength(3))
  expect(calls[2].key).toBe('a-3')
})

it('換另一個人登入：舊使用者的照片中止並清空', async () => {
  await expireWithThreePhotos()
  me.secondUser = 'user-2'
  act(() => screen.getByText('回設定').click())
  await waitFor(() => expect(calls[0].signal?.aborted).toBe(true))
  expect(calls[1].signal?.aborted).toBe(true)
  expect(calls).toHaveLength(2)
})
