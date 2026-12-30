import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { fetchCurrentUser } from '../../../auth/api'
import {
  draftsApi,
  fieldApi,
  resultsApi,
  type FieldSheetDetail,
} from '../../../sheets'
import { currentUserFixture } from '../../../testing/contractFixtures'
import { answerFrom } from './answer'
import { point, resultFor, sheet } from './testFixtures'
import { useSheetFlow } from './useSheetFlow'

vi.mock('../../../auth/api', () => ({ fetchCurrentUser: vi.fn() }))

let snapshot: FieldSheetDetail

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  snapshot = structuredClone({
    ...sheet,
    progress: { ...sheet.progress, judged_count: 1, draft_count: 1 },
    points: [
      {
        ...point,
        photo_count: 1,
        result: resultFor('10'),
        draft: {
          point_id: point.point_id,
          version: 1,
          outcome: 'FAIL' as const,
          severity: null,
          comment: 'DEMO 草稿',
          na_kind: null,
          na_reason: null,
          measurements: [{ field_id: 'length', value: '12', unit: 'mm' }],
          saved_by: { id: 'person-1', name_zh: 'DEMO' },
          updated_at: '2026-12-29T00:00:00Z',
        },
      },
    ],
  })
  vi.mocked(fetchCurrentUser).mockResolvedValue(
    currentUserFixture({ id: 'person-1' }),
  )
  vi.spyOn(fieldApi, 'get').mockImplementation(async () =>
    structuredClone(snapshot),
  )
  vi.spyOn(resultsApi, 'list').mockResolvedValue({
    items: [],
    has_defects: false,
  })
  vi.spyOn(draftsApi, 'remove').mockImplementation(async () => {
    snapshot.points[0]!.draft = null
    snapshot.progress.draft_count = 0
    snapshot.progress.complete_count = 1
  })
})

afterEach(() => vi.restoreAllMocks())

async function setup() {
  const hook = renderHook(() => useSheetFlow('sheet-1', 'person-1'))
  await waitFor(() => expect(hook.result.current.sheet).not.toBeNull())
  return hook
}

function originalAnswer() {
  return answerFrom({ ...snapshot.points[0]!, draft: null })
}

it('照片重讀晚於刪除草稿回來，不能把剩餘項數從零改回一', async () => {
  const { result } = await setup()
  const staleSnapshot = structuredClone(snapshot)
  const stale = deferred<FieldSheetDetail>()
  vi.mocked(fieldApi.get).mockImplementationOnce(() => stale.promise)
  act(() => result.current.reloadAfterPhoto())
  await waitFor(() => expect(fieldApi.get).toHaveBeenCalledTimes(2))

  let saving!: Promise<void>
  act(() => {
    result.current.update(point.point_id, originalAnswer())
    saving = result.current.run(async () => {
      await result.current.persist(point.point_id)
    })
  })
  await act(async () => saving)
  expect(draftsApi.remove).toHaveBeenCalledOnce()

  await act(async () => {
    stale.resolve(staleSnapshot)
    await stale.promise
  })
  const current = result.current.sheet!
  expect(current.points[0]!.draft).toBeNull()
  expect(current.progress.point_count - current.progress.complete_count).toBe(
    0,
  )
  expect(result.current.draftConflictPointId).toBeNull()
})

it('刪除草稿期間的新輸入保留，並依刪除後的最新內容接續', async () => {
  const gate = deferred<void>()
  const remove = vi.mocked(draftsApi.remove).getMockImplementation()!
  vi.mocked(draftsApi.remove).mockImplementationOnce(async (...args) => {
    await gate.promise
    await remove(...args)
  })
  const { result } = await setup()
  const original = originalAnswer()
  let saving!: Promise<void>
  let saved: boolean | undefined
  act(() => {
    result.current.update(point.point_id, original)
    saving = result.current.run(async () => {
      saved = await result.current.persist(point.point_id)
    })
  })
  await waitFor(() => expect(draftsApi.remove).toHaveBeenCalledOnce())
  act(() => {
    result.current.update(point.point_id, {
      ...original,
      comment: 'DEMO 後來的新輸入',
    })
  })
  await act(async () => {
    gate.resolve(undefined)
    await saving
  })

  expect(fieldApi.get).toHaveBeenCalledTimes(2)
  expect(saved).toBe(false)
  expect(result.current.edits[point.point_id]?.value.comment).toBe(
    'DEMO 後來的新輸入',
  )
  expect(result.current.edits[point.point_id]?.draftVersion).toBeNull()
  expect(result.current.notice).toContain('你後來的新輸入仍保留')
})

it('刪除後重讀失敗時提示內容未更新，不回報操作已完成', async () => {
  const { result } = await setup()
  vi.mocked(fieldApi.get).mockRejectedValueOnce(
    new Error('DEMO reload unavailable'),
  )
  let saved: boolean | undefined
  await act(async () => {
    result.current.update(point.point_id, originalAnswer())
    await result.current.run(async () => {
      saved = await result.current.persist(point.point_id)
    })
  })

  expect(draftsApi.remove).toHaveBeenCalledOnce()
  expect(fieldApi.get).toHaveBeenCalledTimes(2)
  expect(saved).toBe(false)
  expect(result.current.notice).toBe(
    '草稿已刪除，但目前內容讀不到。請重新載入。',
  )
})
