// 現場上傳佇列的整合測試（SHT-R72、SHT-AC71、FEV-R08、FEV-AC11、
// FEV-AC22）：用真的 provider 與 hook，只替換網路層。

import { act, render, waitFor } from '@testing-library/react'
import { useEffect, useState } from 'react'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest'

import { CurrentUserProvider } from '../../auth/useCurrentUser'
import { currentUserFixture } from '../../testing/contractFixtures'
import { EvidenceApiError, uploadPhoto } from '../evidence/evidenceApi'
import { uploadedPhoto, uploadRequest } from '../evidence/testFixtures'
import { useUploadQueue } from '../evidence/useUploadQueue'
import {
  markSignedOut,
  rememberUser,
  resetSessionMemory,
} from '../../auth/sessionMemory'
import { SESSION_EXPIRED_EVENT } from '../../http'
import {
  checkHealth,
  enterMaintenance,
  resetMaintenance,
} from '../../maintenance/maintenanceState'
import {
  UploadQueueRoot,
  UploadQueueUser,
  useFailedUploads,
  useUploadCounts,
  useUploadQueueApi,
} from './UploadQueueProvider'
import type { UploadEntry } from './types'

vi.mock('../evidence/evidenceApi', async (original) => ({
  ...(await original<typeof import('../evidence/evidenceApi')>()),
  uploadPhoto: vi.fn(),
}))

const upload = uploadPhoto as Mock

type Queue = ReturnType<typeof useUploadQueue>
const views: Record<string, Queue> = {}
const uploaded: Array<{ taskId: string; localId: string }> = []
/** 送出前查到的「目前登入的人」；多分頁換人時由測試改掉。 */
const session = { id: 'user-1' as string | null }
const probe = { totals: { pending: 0, uploading: 0, failed: 0 } }

/** 某一張單的畫面：只讀自己的清單，成功時記下來。 */
function TaskView({ taskId }: { taskId: string }) {
  const queue = useUploadQueue(taskId, (localId, entry) => {
    uploaded.push({ taskId: entry.taskId, localId })
  })
  useEffect(() => {
    views[taskId] = queue
  })
  return (
    <ul data-testid={`list-${taskId}`}>
      {queue.uploads.map((entry) => (
        <li key={entry.localId}>{`${entry.localId}:${entry.status}`}</li>
      ))}
    </ul>
  )
}

function Totals() {
  const counts = useUploadCounts()
  useEffect(() => {
    probe.totals = counts
  })
  return null
}

/** 模擬現場路由：按鈕換到另一張單，provider 一直在外層。 */
function Field({ initial = 'task-a' }: { initial?: string }) {
  const [taskId, setTaskId] = useState<string | null>(initial)
  return (
    <>
      <Totals />
      <button onClick={() => setTaskId('task-a')} type="button">
        a
      </button>
      <button onClick={() => setTaskId('task-b')} type="button">
        b
      </button>
      <button onClick={() => setTaskId(null)} type="button">
        list
      </button>
      {taskId && <TaskView key={taskId} taskId={taskId} />}
    </>
  )
}

/** 清單頁的「傳不上去」入口（T31 的畫面會用同一個 hook）。 */
function Failed() {
  const failed = useFailedUploads()
  return (
    <div>
      <p data-testid="failed-total">{failed.total}</p>
      {failed.groups.map((group) => (
        <section aria-label={group.taskLabel} key={group.taskId}>
          {group.entries.map((entry) => (
            <span key={entry.localId}>
              <button
                onClick={() => failed.abandon(entry.localId)}
                type="button"
              >
                {`捨棄 ${entry.localId}`}
              </button>
              <button
                onClick={() => failed.resend(entry.localId)}
                type="button"
              >
                {`重送 ${entry.localId}`}
              </button>
            </span>
          ))}
        </section>
      ))}
    </div>
  )
}

/** 登入後的外殼：每個外殼各自有 `RequireAuth`，換外殼就整個重掛。 */
function Shell({
  userId,
  children,
}: {
  userId: string
  children: React.ReactNode
}) {
  return (
    <CurrentUserProvider
      value={{
        user: currentUserFixture({ id: userId, has_field_access: true }),
        clear: vi.fn(),
      }}
    >
      <UploadQueueUser>{children}</UploadQueueUser>
    </CurrentUserProvider>
  )
}

/** 根部的佇列在外殼之上；「管理端」按鈕模擬從現場切到管理端。 */
function Tree({ userId = 'user-1' }: { userId?: string }) {
  const [shell, setShell] = useState<'field' | 'admin'>('field')
  return (
    <UploadQueueRoot currentUserId={async () => session.id}>
      <Failed />
      <button onClick={() => setShell('admin')} type="button">
        to-admin
      </button>
      <button onClick={() => setShell('field')} type="button">
        to-field
      </button>
      {shell === 'field' ? (
        <Shell key="field" userId={userId}>
          <Field />
        </Shell>
      ) : (
        <Shell key="admin" userId={userId}>
          <Totals />
          <p>管理端</p>
        </Shell>
      )}
    </UploadQueueRoot>
  )
}

function draft(key: string, itemId = 'item-a') {
  return {
    request: uploadRequest({ key, itemId }),
    itemTitle: 'DEMO',
    targetText: '項次 1',
    previewUrl: `blob:${key}`,
  }
}

/** 讓某一次 `uploadPhoto` 停住，之後手動成功或失敗。 */
function deferred() {
  const calls: Array<{
    taskId: string
    key: string
    signal: AbortSignal | undefined
    resolve: () => void
    reject: (error: unknown) => void
  }> = []
  upload.mockImplementation(
    (taskId: string, request: { key: string }, signal?: AbortSignal) =>
      new Promise((resolve, reject) => {
        // 像真的 fetch：被中止就以 AbortError 結束，讓「中止→收尾→接下
        // 一張」走真實路徑。
        signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        )
        calls.push({
          taskId,
          key: request.key,
          signal,
          resolve: () => resolve(uploadedPhoto()),
          reject,
        })
      }),
  )
  return calls
}

const leave = () => {
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event)
  return event
}

let revoke: Mock
// 佇列第一次上傳才動態載入上傳模組；先載好，測試不必等模組轉譯。
beforeAll(async () => {
  await import('../evidence/messages')
})

beforeEach(() => {
  session.id = 'user-1'
  upload.mockReset()
  uploaded.length = 0
  for (const key of Object.keys(views)) delete views[key]
  revoke = vi.fn()
  vi.stubGlobal('URL', { revokeObjectURL: revoke })
})
afterEach(() => {
  resetSessionMemory()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function UnprovidedQueue() {
  useUploadQueueApi()
  return null
}

describe('離開填寫頁後繼續上傳（SHT-R72、SHT-AC71）', () => {
  it('缺少 UploadQueueRoot 時明確指出 provider 遺漏', () => {
    expect(() => render(<UnprovidedQueue />)).toThrow(
      'upload queue store is missing',
    )
  })
  it('換到另一張單後，前一張的照片仍傳完並記到正確的單', async () => {
    const calls = deferred()
    const page = render(<Tree />)
    act(() => views['task-a'].enqueue(draft('a-1')))
    await waitFor(() => expect(calls).toHaveLength(1))

    // 站內換頁：A 的畫面卸載，B 的畫面出現。
    act(() => page.getByText('b').click())
    expect(views['task-b'].uploads).toHaveLength(0)
    expect(probe.totals).toEqual({ pending: 0, uploading: 1, failed: 0 })
    expect(calls[0].signal?.aborted).toBe(false)

    await act(async () => calls[0].resolve())
    expect(calls[0].taskId).toBe('task-a')
    expect(probe.totals).toEqual({ pending: 0, uploading: 0, failed: 0 })
    // A 的畫面不在，不會收到成功通知；回來時清單已清空。
    expect(uploaded).toEqual([])
    act(() => page.getByText('a').click())
    expect(views['task-a'].uploads).toHaveLength(0)
    expect(revoke).toHaveBeenCalledWith('blob:a-1')
  })

  it('照片在 A 單的畫面還開著時傳完，會通知那個畫面（含歸屬）', async () => {
    const calls = deferred()
    render(<Tree />)
    act(() =>
      views['task-a'].enqueue({
        ...draft('a-1'),
        origin: { itemId: 'item-z', pointIds: [], overview: true },
      }),
    )
    await waitFor(() => expect(calls).toHaveLength(1))
    await act(async () => calls[0].resolve())
    expect(uploaded).toEqual([{ taskId: 'task-a', localId: 'a-1' }])
  })

  it('連續快速拍多張：同時至多兩張，依序送完，各用各的冪等鍵', async () => {
    const calls = deferred()
    render(<Tree />)
    act(() => {
      for (let index = 0; index < 6; index++) {
        views['task-a'].enqueue(draft(`k-${index}`))
      }
    })
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(probe.totals).toEqual({ pending: 4, uploading: 2, failed: 0 })
    for (let index = 0; index < 6; index++) {
      await waitFor(() => expect(calls).toHaveLength(Math.min(index + 2, 6)))
      expect(calls.filter((call) => !call.signal?.aborted).length).toBe(
        Math.min(index + 2, 6),
      )
      await act(async () => calls[index].resolve())
    }
    expect(calls.map((call) => call.key)).toEqual(
      Array.from({ length: 6 }, (_, index) => `k-${index}`),
    )
    expect(probe.totals).toEqual({ pending: 0, uploading: 0, failed: 0 })
  })

  it('兩張單同時有佇列：各自的清單與張數互不混', async () => {
    const calls = deferred()
    const page = render(<Tree />)
    act(() => {
      views['task-a'].enqueue(draft('a-1'))
      views['task-a'].enqueue(draft('a-2'))
    })
    act(() => page.getByText('b').click())
    act(() => views['task-b'].enqueue(draft('b-1')))
    // 全現場合計仍只有兩個名額：a-1、a-2 先送，b-1 排隊。
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(views['task-b'].counts).toEqual({
      pending: 1,
      uploading: 0,
      failed: 0,
    })
    expect(probe.totals).toEqual({ pending: 1, uploading: 2, failed: 0 })
    await act(async () => calls[0].resolve())
    await waitFor(() => expect(calls).toHaveLength(3))
    expect(calls[2].taskId).toBe('task-b')
    await act(async () => {
      calls[1].resolve()
      calls[2].resolve()
    })
    expect(calls.map((call) => call.taskId)).toEqual([
      'task-a',
      'task-a',
      'task-b',
    ])
    expect(probe.totals).toEqual({ pending: 0, uploading: 0, failed: 0 })
  })
})

describe('現場與管理端共用同一個佇列', () => {
  it('上傳中從現場切到管理端再回來：照片送到原單，沒有重複', async () => {
    const calls = deferred()
    const page = render(<Tree />)
    act(() => views['task-a'].enqueue(draft('a-1')))
    await waitFor(() => expect(calls).toHaveLength(1))

    act(() => page.getByText('to-admin').click())
    expect(page.getByText('管理端')).toBeInTheDocument()
    // 外殼卸載，請求沒被中止，張數仍在，關閉分頁仍會提醒。
    expect(calls[0].signal?.aborted).toBe(false)
    expect(probe.totals).toEqual({ pending: 0, uploading: 1, failed: 0 })
    expect(leave().defaultPrevented).toBe(true)

    act(() => page.getByText('to-field').click())
    expect(calls).toHaveLength(1)
    await act(async () => calls[0].resolve())
    expect(upload).toHaveBeenCalledTimes(1)
    expect(calls[0].taskId).toBe('task-a')
    expect(calls[0].key).toBe('a-1')
    expect(probe.totals).toEqual({ pending: 0, uploading: 0, failed: 0 })
    expect(leave().defaultPrevented).toBe(false)
  })

  it('在管理端傳完時，回到現場那張單的清單已清空，不重送', async () => {
    const calls = deferred()
    const page = render(<Tree />)
    act(() => views['task-a'].enqueue(draft('a-1')))
    await waitFor(() => expect(calls).toHaveLength(1))
    act(() => page.getByText('to-admin').click())
    await act(async () => calls[0].resolve())
    act(() => page.getByText('to-field').click())
    expect(views['task-a'].uploads).toHaveLength(0)
    expect(upload).toHaveBeenCalledTimes(1)
  })

  it('在管理端主動登出：中止並清空', async () => {
    const calls = deferred()
    const page = render(<Tree />)
    act(() => views['task-a'].enqueue(draft('a-1')))
    await waitFor(() => expect(calls).toHaveLength(1))
    act(() => page.getByText('to-admin').click())
    act(() => markSignedOut())
    expect(calls[0].signal?.aborted).toBe(true)
    expect(probe.totals).toEqual({ pending: 0, uploading: 0, failed: 0 })
    expect(revoke).toHaveBeenCalledWith('blob:a-1')
  })

  it('換成另一位使用者進管理端：舊使用者的照片中止並清空', async () => {
    const calls = deferred()
    const page = render(<Tree userId="user-1" />)
    act(() => views['task-a'].enqueue(draft('a-1')))
    await waitFor(() => expect(calls).toHaveLength(1))
    act(() => page.getByText('to-admin').click())
    session.id = 'user-2'
    page.rerender(<Tree userId="user-2" />)
    expect(calls[0].signal?.aborted).toBe(true)
    expect(probe.totals).toEqual({ pending: 0, uploading: 0, failed: 0 })
  })
})

describe('進不去那張單時仍看得到傳不上去的照片', () => {
  it('依單分組、帶單名，單的畫面不在也能從清單頁重送或捨棄', async () => {
    upload.mockRejectedValue(new EvidenceApiError(409, 'project.closed'))
    const page = render(<Tree />)
    act(() =>
      views['task-a'].enqueue({
        ...draft('a-1'),
        taskLabel: '示範工程甲・一樓',
      }),
    )
    act(() =>
      views['task-a'].enqueue({
        ...draft('a-2'),
        taskLabel: '示範工程甲・一樓',
      }),
    )
    await waitFor(() => expect(probe.totals.failed).toBe(2))
    // 清單頁：沒有任何單的畫面。
    act(() => page.getByText('list').click())
    expect(page.getByTestId('failed-total')).toHaveTextContent('2')
    const group = page.getByRole('region', { name: '示範工程甲・一樓' })
    expect(group).toHaveTextContent('捨棄 a-1')
    act(() => page.getByText('捨棄 a-1').click())
    expect(page.getByTestId('failed-total')).toHaveTextContent('1')
    expect(revoke).toHaveBeenCalledWith('blob:a-1')
    // 重送也走同一個入口，仍送到原來那張單。
    upload.mockResolvedValue(uploadedPhoto())
    act(() => page.getByText('重送 a-2').click())
    await waitFor(() =>
      expect(page.getByTestId('failed-total')).toHaveTextContent('0'),
    )
    expect(upload.mock.calls.at(-1)?.[0]).toBe('task-a')
    expect(upload.mock.calls.at(-1)?.[1].key).toBe('a-2')
  })
})

describe('失敗後仍看得到並可重送（FEV-R08）', () => {
  it('自動重試 3 次用同一把冪等鍵；清單頁看得到失敗，回來可重送', async () => {
    vi.useFakeTimers()
    upload.mockRejectedValue(new TypeError('Failed to fetch'))
    const page = render(<Tree />)
    act(() => views['task-a'].enqueue(draft('a-1')))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000)
    })
    expect(upload).toHaveBeenCalledTimes(4)
    const keys = upload.mock.calls.map(([, request]) => request.key)
    expect(new Set(keys)).toEqual(new Set(['a-1']))
    expect(probe.totals).toEqual({ pending: 0, uploading: 0, failed: 1 })

    // 回到清單頁（沒有任何單的畫面）、再進另一張單：失敗仍在全現場張數。
    act(() => page.getByText('list').click())
    expect(probe.totals.failed).toBe(1)
    act(() => page.getByText('b').click())
    act(() => page.getByText('a').click())
    expect(views['task-a'].uploads.map((entry) => entry.status)).toEqual([
      'failed',
    ])

    upload.mockResolvedValue(uploadedPhoto())
    await act(async () => {
      views['task-a'].resend('a-1')
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(upload).toHaveBeenCalledTimes(5)
    expect(upload.mock.calls[4][0]).toBe('task-a')
    expect(upload.mock.calls[4][1].key).toBe('a-1')
    expect(probe.totals).toEqual({ pending: 0, uploading: 0, failed: 0 })
  })

  it('不會變好的錯誤（失去權限、單被作廢）留在清單，不再重送', async () => {
    upload.mockRejectedValueOnce(
      new EvidenceApiError(403, 'permission.denied'),
    )
    upload.mockRejectedValueOnce(new EvidenceApiError(404))
    render(<Tree />)
    act(() => {
      views['task-a'].enqueue(draft('a-1'))
      views['task-a'].enqueue(draft('a-2'))
    })
    await waitFor(() => expect(probe.totals.failed).toBe(2))
    expect(upload).toHaveBeenCalledTimes(2)
    expect(views['task-a'].uploads.map((entry) => entry.status)).toEqual([
      'rejected',
      'rejected',
    ])
    // 使用者看過說明後自己捨棄，預覽網址跟著釋放。
    act(() => views['task-a'].abandon('a-1'))
    expect(revoke).toHaveBeenCalledWith('blob:a-1')
    expect(probe.totals.failed).toBe(1)
  })

  it('專案結案：照片留著標為失敗，專案恢復後同鍵重送', async () => {
    upload.mockRejectedValueOnce(new EvidenceApiError(409, 'project.closed'))
    upload.mockResolvedValue(uploadedPhoto())
    render(<Tree />)
    act(() => views['task-a'].enqueue(draft('a-1')))
    await waitFor(() => expect(probe.totals.failed).toBe(1))
    expect(views['task-a'].uploads[0].status).toBe('failed')
    act(() => views['task-a'].resend('a-1'))
    await waitFor(() => expect(probe.totals.failed).toBe(0))
    expect(upload).toHaveBeenCalledTimes(2)
    expect(upload.mock.calls[1][1].key).toBe('a-1')
  })

  it('409 需求變更：保留照片，改選項目後換新冪等鍵重送', async () => {
    upload.mockRejectedValueOnce(
      new EvidenceApiError(409, 'evidence.requirement_changed'),
    )
    upload.mockResolvedValue(uploadedPhoto())
    render(<Tree />)
    act(() => views['task-a'].enqueue(draft('a-1', 'item-old')))
    await waitFor(() => expect(probe.totals.failed).toBe(1))
    expect(views['task-a'].uploads[0].status).toBe('rejected')

    let accepted = false
    act(() => {
      accepted = views['task-a'].retarget('a-1', {
        itemId: 'item-new',
        isOverview: false,
        pointIds: ['p-9'],
        itemTitle: '新項目',
        targetText: '項次 9',
      })
    })
    expect(accepted).toBe(true)
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2))
    const [taskId, request] = upload.mock.calls[1]
    expect(taskId).toBe('task-a')
    expect(request.itemId).toBe('item-new')
    expect(request.pointIds).toEqual(['p-9'])
    expect(request.key).not.toBe('a-1')
    // 檔案、雜湊、註記、來源原樣帶著。
    expect(request.sha256).toBe(upload.mock.calls[0][1].sha256)
    expect(request.captureSource).toBe('camera')
    await waitFor(() => expect(probe.totals.failed).toBe(0))
    expect(uploaded).toEqual([{ taskId: 'task-a', localId: 'a-1' }])
  })

  it('failed 的照片不能改選項目（可能已在伺服器建立，換鍵會重複）', async () => {
    upload.mockRejectedValueOnce(new EvidenceApiError(409, 'project.closed'))
    render(<Tree />)
    act(() => views['task-a'].enqueue(draft('a-1')))
    await waitFor(() => expect(probe.totals.failed).toBe(1))
    let accepted = true
    act(() => {
      accepted = views['task-a'].retarget('a-1', {
        itemId: 'x',
        isOverview: true,
        pointIds: [],
        itemTitle: 'x',
        targetText: 'x',
      })
    })
    expect(accepted).toBe(false)
    expect(views['task-a'].uploads[0].status).toBe('failed')
  })

  it('還在上傳或排隊的照片不能改選項目', async () => {
    deferred()
    render(<Tree />)
    act(() => views['task-a'].enqueue(draft('a-1')))
    let accepted = true
    act(() => {
      accepted = views['task-a'].retarget('a-1', {
        itemId: 'x',
        isOverview: true,
        pointIds: [],
        itemTitle: 'x',
        targetText: 'x',
      })
    })
    expect(accepted).toBe(false)
  })
})

describe('登入逾時與換人（401、多分頁）', () => {
  it('401：整個佇列暫停；同一人重新登入後沿用原冪等鍵續傳', async () => {
    const calls = deferred()
    const page = render(<Tree />)
    act(() => {
      views['task-a'].enqueue(draft('a-1'))
      views['task-a'].enqueue(draft('a-2'))
      views['task-a'].enqueue(draft('a-3'))
    })
    await waitFor(() => expect(calls).toHaveLength(2))
    await act(async () => calls[0].reject(new EvidenceApiError(401)))
    // 沒有補位：後面的照片不會一張張去撞 401。
    await act(async () => {
      await Promise.resolve()
    })
    expect(calls).toHaveLength(2)
    const [first] = views['task-a'].uploads
    expect(first.status).toBe('failed')
    expect(first.message).toContain('重新登入')

    // 同一人重新登入（外殼重新掛載並回報同一個 id）：續傳。
    act(() => page.getByText('to-admin').click())
    await waitFor(() => expect(calls).toHaveLength(3))
    expect(calls[2].key).toBe('a-1')
    await act(async () => {
      calls[1].resolve()
      calls[2].resolve()
    })
    await waitFor(() => expect(calls).toHaveLength(4))
    expect(calls[3].key).toBe('a-3')
    await act(async () => calls[3].resolve())
    expect(probe.totals).toEqual({ pending: 0, uploading: 0, failed: 0 })
  })

  it('401 之後使用者手動重送：解除暫停再試一次', async () => {
    const calls = deferred()
    render(<Tree />)
    act(() => views['task-a'].enqueue(draft('a-1')))
    await waitFor(() => expect(calls).toHaveLength(1))
    await act(async () => calls[0].reject(new EvidenceApiError(401)))
    act(() => views['task-a'].resend('a-1'))
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1].key).toBe('a-1')
  })

  it('401 之後換另一個人登入：舊照片清空，不續傳', async () => {
    const calls = deferred()
    const page = render(<Tree userId="user-1" />)
    act(() => {
      views['task-a'].enqueue(draft('a-1'))
      views['task-a'].enqueue(draft('a-2'))
      views['task-a'].enqueue(draft('a-3'))
    })
    await waitFor(() => expect(calls).toHaveLength(2))
    await act(async () => calls[0].reject(new EvidenceApiError(401)))
    session.id = 'user-2'
    act(() => rememberUser('user-2'))
    expect(probe.totals).toEqual({ pending: 0, uploading: 0, failed: 0 })
    expect(calls[1].signal?.aborted).toBe(true)
    page.rerender(<Tree userId="user-2" />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(calls).toHaveLength(2)
  })

  it('驗證到不同使用者的當下就同步清空，不等畫面重繪', async () => {
    const calls = deferred()
    render(<Tree />)
    act(() => views['task-a'].enqueue(draft('a-1')))
    await waitFor(() => expect(calls).toHaveLength(1))
    rememberUser('user-2')
    expect(calls[0].signal?.aborted).toBe(true)
    expect(revoke).toHaveBeenCalledWith('blob:a-1')
  })

  it('多分頁換人：送出前發現登入者不同，不送出並說明，改回原人後可重送', async () => {
    const calls = deferred()
    render(<Tree />)
    session.id = 'user-2'
    act(() => {
      views['task-a'].enqueue(draft('a-1'))
      views['task-a'].enqueue(draft('a-2'))
    })
    await waitFor(() => expect(probe.totals.failed).toBe(2))
    await act(async () => {
      await Promise.resolve()
    })
    expect(calls).toHaveLength(0)
    expect(upload).not.toHaveBeenCalled()
    expect(views['task-a'].uploads[0].message).toContain('帳號')
    expect(leave().defaultPrevented).toBe(true)

    session.id = 'user-1'
    act(() => views['task-a'].resend('a-1'))
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls.map((call) => call.key).sort()).toEqual(['a-1', 'a-2'])
  })

  it('送出前查到已登出：同 401，暫停且照片可重送', async () => {
    const calls = deferred()
    render(<Tree />)
    session.id = null
    act(() => views['task-a'].enqueue(draft('a-1')))
    await waitFor(() => expect(probe.totals.failed).toBe(1))
    expect(calls).toHaveLength(0)
    expect(views['task-a'].uploads[0].message).toContain('重新登入')
  })
})

describe('每一次實際送出前都重驗帳號', () => {
  it('自動重試的退避期間換人：不再送出，照片留著可重送', async () => {
    vi.useFakeTimers()
    upload.mockRejectedValue(new TypeError('Failed to fetch'))
    render(<Tree />)
    act(() => views['task-a'].enqueue(draft('a-1')))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })
    expect(upload).toHaveBeenCalledTimes(1)
    // 第一次失敗後正在退避；此時另一分頁換了人。
    session.id = 'user-2'
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000)
    })
    expect(upload).toHaveBeenCalledTimes(1)
    const [entry] = views['task-a'].uploads
    expect(entry.status).toBe('failed')
    expect(entry.message).toContain('帳號')
  })

  it('維護期間換人：恢復後不送出', async () => {
    const fetchMock = vi.fn(async () => Response.json({}))
    vi.stubGlobal('fetch', fetchMock)
    enterMaintenance('maintenance', 30)
    upload.mockResolvedValue(uploadedPhoto())
    render(<Tree />)
    act(() => views['task-a'].enqueue(draft('a-1')))
    await waitFor(() =>
      expect(views['task-a'].uploads[0].status).toBe('paused'),
    )
    session.id = 'user-2'
    try {
      await act(() => checkHealth())
      await waitFor(() =>
        expect(views['task-a'].uploads[0].status).toBe('failed'),
      )
      expect(upload).not.toHaveBeenCalled()
      expect(views['task-a'].uploads[0].message).toContain('帳號')
    } finally {
      resetMaintenance()
    }
  })

  it('別處收到 401（登入逾時事件）：沒開始的照片先停，同一人重登續傳', async () => {
    const calls = deferred()
    const page = render(<Tree />)
    act(() => {
      views['task-a'].enqueue(draft('a-1'))
      views['task-a'].enqueue(draft('a-2'))
      views['task-a'].enqueue(draft('a-3'))
    })
    await waitFor(() => expect(calls).toHaveLength(2))
    act(() => {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT))
    })
    expect(views['task-a'].uploads.map((e) => e.status)).toEqual([
      'sending',
      'sending',
      'failed',
    ])
    act(() => page.getByText('to-admin').click())
    await act(async () => calls[0].resolve())
    await waitFor(() => expect(calls).toHaveLength(3))
    expect(calls[2].key).toBe('a-3')
  })
})

describe('關閉分頁或重新整理才提醒（FEV-R08、FEV-AC11）', () => {
  it('清單裡有照片才註冊；傳完或捨棄後不再攔', async () => {
    const calls = deferred()
    render(<Tree />)
    expect(leave().defaultPrevented).toBe(false)
    act(() => views['task-a'].enqueue(draft('a-1')))
    expect(leave().defaultPrevented).toBe(true)
    await waitFor(() => expect(calls).toHaveLength(1))
    await act(async () => calls[0].resolve())
    expect(leave().defaultPrevented).toBe(false)

    act(() => views['task-a'].enqueue(draft('a-2')))
    expect(leave().defaultPrevented).toBe(true)
    act(() => views['task-a'].abandon('a-2'))
    expect(leave().defaultPrevented).toBe(false)
  })

  it('離開填寫頁（單的畫面卸載）後提醒仍在', async () => {
    deferred()
    const page = render(<Tree />)
    act(() => views['task-a'].enqueue(draft('a-1')))
    act(() => page.getByText('list').click())
    expect(leave().defaultPrevented).toBe(true)
  })
})

describe('登出、換使用者與卸載', () => {
  it('換使用者：舊使用者的照片中止、清空，不會以新身分送出', async () => {
    const calls = deferred()
    const page = render(<Tree userId="user-1" />)
    act(() => {
      views['task-a'].enqueue(draft('a-1'))
      views['task-a'].enqueue(draft('a-2'))
      views['task-a'].enqueue(draft('a-3'))
    })
    await waitFor(() => expect(calls).toHaveLength(2))

    session.id = 'user-2'
    page.rerender(<Tree userId="user-2" />)
    expect(calls[0].signal?.aborted).toBe(true)
    expect(calls[1].signal?.aborted).toBe(true)
    expect(probe.totals).toEqual({ pending: 0, uploading: 0, failed: 0 })
    for (const key of ['a-1', 'a-2', 'a-3']) {
      expect(revoke).toHaveBeenCalledWith(`blob:${key}`)
    }
    // 排隊中的第三張沒有補位送出。
    await act(async () => {
      await Promise.resolve()
    })
    expect(calls).toHaveLength(2)
    expect(leave().defaultPrevented).toBe(false)
  })

  it('主動登出：中止、清空並釋放預覽', async () => {
    const calls = deferred()
    render(<Tree />)
    act(() => views['task-a'].enqueue(draft('a-1')))
    await waitFor(() => expect(calls).toHaveLength(1))
    act(() => markSignedOut())
    expect(calls[0].signal?.aborted).toBe(true)
    expect(revoke).toHaveBeenCalledWith('blob:a-1')
    expect(probe.totals).toEqual({ pending: 0, uploading: 0, failed: 0 })
    expect(leave().defaultPrevented).toBe(false)
  })

  it('應用程式卸載：中止並釋放預覽', async () => {
    const calls = deferred()
    const page = render(<Tree />)
    act(() => views['task-a'].enqueue(draft('a-1')))
    await waitFor(() => expect(calls).toHaveLength(1))
    page.unmount()
    expect(calls[0].signal?.aborted).toBe(true)
    expect(revoke).toHaveBeenCalledWith('blob:a-1')
    expect(leave().defaultPrevented).toBe(false)
  })

  it('卸載後沒有殘留計時器，也沒有任何警告', async () => {
    vi.useFakeTimers()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    upload.mockRejectedValue(new TypeError('Failed to fetch'))
    const page = render(<Tree />)
    act(() => views['task-a'].enqueue(draft('a-1')))
    // 第一次失敗後正在等退避計時器。
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    page.unmount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000)
    })
    expect(vi.getTimerCount()).toBe(0)
    expect(upload).toHaveBeenCalledTimes(1)
    expect(warn).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })
})

describe('每一筆自足', () => {
  it('清單帶著單、歸屬與起點，離開畫面後仍可用', async () => {
    deferred()
    render(<Tree />)
    act(() =>
      views['task-a'].enqueue({
        ...draft('a-1', 'item-a'),
        origin: { itemId: 'item-o', pointIds: ['p-1'], overview: false },
      }),
    )
    const [entry] = views['task-a'].uploads as UploadEntry[]
    expect(entry.taskId).toBe('task-a')
    expect(entry.target).toEqual({
      itemId: 'item-a',
      pointIds: ['point-1'],
      overview: false,
    })
    expect(entry.origin).toEqual({
      itemId: 'item-o',
      pointIds: ['p-1'],
      overview: false,
    })
  })
})
