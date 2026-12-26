// 登出前的照片提醒（本任務的「不得讓照片在使用者不知情下消失」）：
// 還有沒傳完或失敗的照片時，先說明再問；張數為 0 維持原行為。

import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'

import LogoutButton from '../../auth/LogoutButton'
import { resetSessionMemory } from '../../auth/sessionMemory'
import { CurrentUserProvider } from '../../auth/useCurrentUser'
import { currentUserFixture } from '../../testing/contractFixtures'
import { uploadPhoto } from '../evidence/evidenceApi'
import { uploadRequest } from '../evidence/testFixtures'
import { useUploadQueue } from '../evidence/useUploadQueue'
import { UploadQueueRoot, UploadQueueUser } from './UploadQueueProvider'

vi.mock('../evidence/evidenceApi', async (original) => ({
  ...(await original<typeof import('../evidence/evidenceApi')>()),
  uploadPhoto: vi.fn(),
}))

let enqueue: ReturnType<typeof useUploadQueue>['enqueue']
const clear = vi.fn()

function Taker() {
  const queue = useUploadQueue('task-a')
  useEffect(() => {
    enqueue = queue.enqueue
  })
  return null
}

function renderPage() {
  return render(
    <UploadQueueRoot currentUserId={async () => 'user-1'}>
      <CurrentUserProvider
        value={{ user: currentUserFixture({ id: 'user-1' }), clear }}
      >
        <UploadQueueUser>
          <Taker />
          <LogoutButton />
        </UploadQueueUser>
      </CurrentUserProvider>
    </UploadQueueRoot>,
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

beforeAll(async () => {
  await import('../evidence/messages')
})
beforeEach(() => {
  clear.mockReset()
  vi.mocked(uploadPhoto).mockReset()
  vi.mocked(uploadPhoto).mockImplementation(
    (_task, _request, signal) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        )
      }),
  )
  vi.stubGlobal('URL', { revokeObjectURL: vi.fn() })
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 204 })),
  )
})
afterEach(() => {
  resetSessionMemory()
  vi.unstubAllGlobals()
})

it('沒有未傳完的照片：按登出直接登出，不出現確認框', async () => {
  renderPage()
  fireEvent.click(screen.getByRole('button', { name: '登出' }))
  expect(screen.queryByRole('group')).toBeNull()
  await vi.waitFor(() => expect(clear).toHaveBeenCalledTimes(1))
})

it('還有照片：先說明張數與後果，留下繼續傳就不登出', async () => {
  renderPage()
  act(() => {
    enqueue(photo('a-1'))
    enqueue(photo('a-2'))
    enqueue(photo('a-3'))
  })
  fireEvent.click(screen.getByRole('button', { name: '登出' }))
  const box = screen.getByRole('group', { name: '還有 3 張照片沒傳完' })
  expect(box).toHaveTextContent('登出後，這些照片會消失')
  fireEvent.click(within(box).getByRole('button', { name: '留下繼續傳' }))
  expect(screen.queryByRole('group')).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
  expect(clear).not.toHaveBeenCalled()
})

it('仍要登出：才真的登出', async () => {
  renderPage()
  act(() => {
    enqueue(photo('a-1'))
  })
  fireEvent.click(screen.getByRole('button', { name: '登出' }))
  const box = screen.getByRole('group', { name: '還有 1 張照片沒傳完' })
  fireEvent.click(within(box).getByRole('button', { name: '仍要登出' }))
  await vi.waitFor(() => expect(clear).toHaveBeenCalledTimes(1))
})
