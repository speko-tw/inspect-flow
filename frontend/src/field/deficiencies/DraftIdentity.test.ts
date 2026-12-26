import { afterEach, describe, expect, it, vi } from 'vitest'
import * as authApi from '../../auth/api'
import { markSignedOut } from '../../auth/sessionMemory'
import { disableSheetsMock } from '../../sheets'
import { currentUserFixture } from '../../testing/contractFixtures'
import {
  bindDraftOwner,
  draftKey,
  editDraft,
  readDraft,
  registerDraft,
} from './drafts'
import { setupDeficiencies } from './testSupport'

afterEach(() => {
  markSignedOut()
  disableSheetsMock()
  vi.restoreAllMocks()
})

async function start() {
  const context = await setupDeficiencies()
  bindDraftOwner('demo')
  const key = draftKey('demo', context.sheet.id, context.items[0].id)
  editDraft(key, { state: 'IMPROVING', note: 'DEMO 修復中' })
  const send = () =>
    registerDraft(key, context.sheet.id, context.items[0].id, [])
  const writes = () =>
    context.controls.calls.filter((call) => call.id === 'follow_ups.create')
  return { ...context, key, send, writes }
}

describe('登記處置送出前身分重驗', () => {
  it.each(['mismatch', 'expired', 'offline'] as const)(
    '%s 不送出且保留輸入；恢復原帳號後可登記',
    async (kind) => {
      const { key, send, writes } = await start()
      const lookup = vi.mocked(authApi.fetchCurrentUser)
      if (kind === 'offline')
        lookup.mockRejectedValueOnce(new TypeError('DEMO offline'))
      else
        lookup.mockResolvedValueOnce(
          kind === 'expired'
            ? null
            : currentUserFixture({ id: 'another-demo' }),
        )
      expect(await send()).toBeNull()
      expect(writes()).toHaveLength(0)
      expect(readDraft(key)).toMatchObject({
        note: 'DEMO 修復中',
        pending: false,
      })
      expect(readDraft(key).error).toMatch(/登入|帳號|身分/)
      expect(await send()).not.toBeNull()
      expect(writes()).toHaveLength(1)
      expect(lookup).toHaveBeenCalledTimes(2)
    },
  )

  it('身分查詢期間登出，不把舊草稿寫入或還原', async () => {
    const { key, send, writes } = await start()
    let finish!: (user: authApi.CurrentUser) => void
    vi.mocked(authApi.fetchCurrentUser).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    const pending = send()
    expect(readDraft(key).pending).toBe(true)
    markSignedOut()
    finish(currentUserFixture({ id: 'demo' }))
    expect(await pending).toBeNull()
    expect(writes()).toHaveLength(0)
    expect(readDraft(key).note).toBe('')
  })
})
