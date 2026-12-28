import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchCurrentUser } from '../../../auth/api'
import { currentUserFixture } from '../../../testing/contractFixtures'
import {
  draftsApi,
  fieldApi,
  resultsApi,
  type FieldSheetDetail,
} from '../../../sheets'
import { answerFrom } from './answer'
import { point, resultFor, sheet } from './testFixtures'
import { useSheetFlow } from './useSheetFlow'

vi.mock('../../../auth/api', () => ({ fetchCurrentUser: vi.fn() }))
let snapshot: FieldSheetDetail
const pause = (ms = 700) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  snapshot = structuredClone({ ...sheet, points: [{ ...point }] })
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
  vi.spyOn(draftsApi, 'put').mockImplementation(async (_id, pointId, body) => {
    const row = snapshot.points.find((item) => item.point_id === pointId)!
    const draft = {
      point_id: pointId,
      version: (row.draft?.version ?? 0) + 1,
      outcome: body.outcome ?? null,
      severity: body.severity ?? null,
      comment: body.comment ?? null,
      na_kind: body.na_kind ?? null,
      na_reason: body.na_reason ?? null,
      measurements: body.measurements ?? [],
      saved_by: { id: 'person-1', name_zh: 'DEMO' },
      updated_at: '2026-12-29T00:00:00Z',
    }
    row.draft = draft
    return { data: draft, created: draft.version === 1 }
  })
})
afterEach(() => vi.restoreAllMocks())
async function setup() {
  const hook = renderHook(() => useSheetFlow('sheet-1', 'person-1'))
  await waitFor(() => expect(hook.result.current.sheet).not.toBeNull())
  return hook
}
function acceptWrites() {
  return vi
    .spyOn(resultsApi, 'put')
    .mockImplementation(async (_id, _p, body) => {
      const result = {
        ...resultFor(body.measurements?.[0]?.value ?? ''),
        outcome: body.outcome,
        comment: body.comment ?? null,
        severity: body.severity ?? null,
      }
      snapshot.points[0]!.result = result
      snapshot.points[0]!.draft = null
      snapshot.progress.complete_count = 1
      snapshot.progress.judged_count = 1
      return { data: result, created: true }
    })
}
const ready = () => ({
  ...answerFrom(point),
  outcome: 'PASS' as const,
  measurements: { length: '10' },
})

describe('F32 填齊自動保存，不必離開最後一項', () => {
  it('照片先傳，最後填判定，留在原項即更新正式進度且只寫一次', async () => {
    snapshot.points[0]!.photo_count = 1
    const put = acceptWrites()
    const { result } = await setup()
    act(() => result.current.update('point-1', ready(), 'confirm'))
    await waitFor(() => expect(put).toHaveBeenCalledOnce(), { timeout: 2000 })
    await waitFor(() =>
      expect(result.current.sheet?.progress.complete_count).toBe(1),
    )
    await pause()
    expect(put).toHaveBeenCalledOnce()
    expect(result.current.hasEdits()).toBe(false)
  })
  it('判定先填，未成功的照片不算；照片完成重讀後自動保存', async () => {
    const put = acceptWrites()
    const { result } = await setup()
    act(() => result.current.update('point-1', ready(), 'confirm'))
    await pause()
    expect(put).not.toHaveBeenCalled()
    expect(result.current.sheet?.progress.complete_count).toBe(0)
    snapshot.points[0]!.photo_count = 1
    await act(async () => {
      await result.current.reload()
    })
    await waitFor(() => expect(put).toHaveBeenCalledOnce(), { timeout: 2000 })
    await waitFor(() =>
      expect(result.current.sheet?.progress.complete_count).toBe(1),
    )
  })
  it('改判到一半、缺必填值不會自動變成結果', async () => {
    snapshot.points[0]!.photo_count = 1
    const put = acceptWrites()
    const { result } = await setup()
    act(() =>
      result.current.update('point-1', { ...ready(), outcome: 'FAIL' }),
    )
    await pause()
    expect(put).not.toHaveBeenCalled()
    act(() =>
      result.current.update('point-1', { ...ready(), measurements: {} }),
    )
    await pause()
    expect(put).not.toHaveBeenCalled()
  })
  it('備註持續輸入時合併儲存並保留最後一版', async () => {
    snapshot.points[0]!.photo_count = 1
    const put = acceptWrites()
    const { result } = await setup()
    for (const comment of ['D', 'DE', 'DEMO']) {
      act(() => result.current.update('point-1', { ...ready(), comment }))
      await pause(100)
    }
    act(() => result.current.confirmPoint('point-1'))
    await waitFor(() => expect(put).toHaveBeenCalledOnce(), { timeout: 2000 })
    expect(put.mock.calls[0]?.[2].comment).toBe('DEMO')
  })
  it('慢回應期間改判半填，保留新輸入且不重複送同一版', async () => {
    snapshot.points[0]!.photo_count = 1
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const put = acceptWrites()
    const accept = put.getMockImplementation()!
    put.mockImplementationOnce(async (...args) => {
      await gate
      return accept(...args)
    })
    const { result } = await setup()
    act(() => result.current.update('point-1', ready(), 'confirm'))
    await waitFor(() => expect(put).toHaveBeenCalledOnce(), { timeout: 2000 })
    act(() =>
      result.current.update('point-1', {
        ...ready(),
        outcome: 'FAIL',
        measurements: { length: '12' },
      }),
    )
    await act(async () => {
      release()
      await gate
    })
    await waitFor(() => expect(result.current.saving).toBe(false))
    expect(result.current.edits['point-1']?.value.outcome).toBe('FAIL')
    expect(result.current.edits['point-1']?.value.measurements.length).toBe(
      '12',
    )
    await pause()
    expect(put).toHaveBeenCalledOnce()
  })
})

it('F32 自動寫入失敗保留輸入，不自動重送；明確重試才再寫一次', async () => {
  snapshot.points[0]!.photo_count = 1
  const put = acceptWrites()
  put.mockRejectedValueOnce(new Error('DEMO connection unavailable'))
  const { result } = await setup()
  act(() => result.current.update('point-1', ready(), 'confirm'))
  await waitFor(() => expect(result.current.error).toContain('無法儲存'), {
    timeout: 2000,
  })
  expect(result.current.edits['point-1']?.value.measurements.length).toBe('10')
  expect(result.current.sheet?.progress.complete_count).toBe(0)
  await pause()
  expect(put).toHaveBeenCalledOnce()
  await act(async () => {
    await result.current.run(async () => {
      await result.current.persist('point-1')
    })
  })
  expect(put).toHaveBeenCalledTimes(2)
  expect(result.current.sheet?.progress.complete_count).toBe(1)
})

it('F32 慢回應期間輸入新的完整備註，舊回應後接續保存新一版，各版只寫一次', async () => {
  snapshot.points[0]!.photo_count = 1
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const put = acceptWrites()
  const accept = put.getMockImplementation()!
  put.mockImplementationOnce(async (...args) => {
    await gate
    return accept(...args)
  })
  const { result } = await setup()
  act(() =>
    result.current.update(
      'point-1',
      { ...ready(), comment: 'DEMO A' },
      'confirm',
    ),
  )
  await waitFor(() => expect(put).toHaveBeenCalledOnce(), { timeout: 2000 })
  act(() =>
    result.current.update(
      'point-1',
      { ...ready(), comment: 'DEMO AB' },
      'confirm',
    ),
  )
  await act(async () => {
    release()
    await gate
  })
  await waitFor(() => expect(put).toHaveBeenCalledTimes(2), { timeout: 2000 })
  await waitFor(() => expect(result.current.hasEdits()).toBe(false))
  expect(put.mock.calls[0]?.[2].comment).toBe('DEMO A')
  expect(put.mock.calls[1]?.[2].comment).toBe('DEMO AB')
  await pause()
  expect(put).toHaveBeenCalledTimes(2)
})
