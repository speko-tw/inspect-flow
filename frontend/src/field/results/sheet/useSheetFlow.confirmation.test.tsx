import { act, fireEvent, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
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
let host: HTMLDivElement
const pause = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
const value = (text = '10.5') => ({
  ...answerFrom(point),
  outcome: 'PASS' as const,
  measurements: { length: text },
})
beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  snapshot = structuredClone({
    ...sheet,
    points: [{ ...point, photo_count: 1 }],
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
  vi.spyOn(draftsApi, 'put').mockImplementation(async (_id, pointId, body) => {
    const row = snapshot.points.find((p) => p.point_id === pointId)!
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
  vi.spyOn(draftsApi, 'remove').mockImplementation(async (_id, pointId) => {
    snapshot.points.find((p) => p.point_id === pointId)!.draft = null
  })
  vi.spyOn(resultsApi, 'put').mockImplementation(
    async (_id, pointId, body) => {
      const row = snapshot.points.find((p) => p.point_id === pointId)!
      const result = {
        ...resultFor(body.measurements?.[0]?.value ?? ''),
        point_id: pointId,
        outcome: body.outcome,
        na_kind: body.na_kind ?? null,
        na_reason: body.na_reason ?? null,
        measurements:
          body.outcome === 'NA'
            ? []
            : (body.measurements ?? []).map((m) => ({ ...m, unit: 'mm' })),
        revision: (row.result?.revision ?? 0) + 1,
      }
      row.result = result
      row.draft = null
      snapshot.progress.complete_count += 1
      return { data: result, created: result.revision === 1 }
    },
  )
  host = document.createElement('div')
  host.dataset.sheetAnswerPoint = 'point-1'
  host.innerHTML = '<input aria-label="DEMO 實測值" />'
  document.body.append(host)
})
afterEach(() => {
  host.remove()
  vi.restoreAllMocks()
})
async function setup() {
  const hook = renderHook(() => useSheetFlow('sheet-1', 'person-1'))
  await waitFor(() => expect(hook.result.current.sheet).not.toBeNull())
  return hook
}

it.each([100, 600, 3000])(
  '聚焦輸入停頓 %sms 仍只有草稿，離欄才確認完整值',
  async (ms) => {
    const { result } = await setup()
    const input = host.querySelector('input')!
    act(() => input.focus())
    act(() => result.current.update('point-1', value('1')))
    await pause(ms)
    expect(resultsApi.put).not.toHaveBeenCalled()
    act(() => result.current.update('point-1', value('10.5')))
    await waitFor(() => expect(draftsApi.put).toHaveBeenCalled(), {
      timeout: 1800,
    })
    expect(resultsApi.put).not.toHaveBeenCalled()
    act(() => input.blur())
    await waitFor(() => expect(resultsApi.put).toHaveBeenCalledOnce())
    expect(
      vi.mocked(resultsApi.put).mock.calls[0]?.[2].measurements?.[0]?.value,
    ).toBe('10.5')
  },
)

it('組字中不寫正式結果，切走只暫存並保留尚未確認狀態', async () => {
  const { result } = await setup()
  const input = host.querySelector('input')!
  act(() => input.focus())
  fireEvent.compositionStart(input)
  act(() => result.current.update('point-1', value('1')))
  await pause(650)
  expect(resultsApi.put).not.toHaveBeenCalled()
  await act(async () => result.current.saveBeforeCapture())
  await waitFor(() => expect(draftsApi.put).toHaveBeenCalled())
  expect(resultsApi.put).not.toHaveBeenCalled()
  expect(result.current.sheet?.points[0]?.draft?.measurements[0]?.value).toBe(
    '1',
  )
})

it('正式值改不適用不自動覆寫，明確儲存後再改回仍有原實測值', async () => {
  snapshot.points[0]!.result = resultFor('10.5')
  snapshot.progress.complete_count = 1
  const { result } = await setup()
  act(() =>
    result.current.update('point-1', {
      ...value(),
      outcome: 'NA',
      na_kind: 'NONE',
    }),
  )
  await pause(650)
  expect(resultsApi.put).not.toHaveBeenCalled()
  expect(snapshot.points[0]!.result?.measurements[0]?.value).toBe('10.5')
  await act(async () =>
    result.current.run(async () => {
      await result.current.persist('point-1')
    }),
  )
  expect(snapshot.points[0]!.result?.outcome).toBe('NA')
  const restored = result.current.answerFor(snapshot.points[0]!)
  expect(restored.measurements.length).toBe('10.5')
  act(() =>
    result.current.update(
      'point-1',
      { ...restored, outcome: 'PASS' },
      'confirm',
    ),
  )
  await waitFor(() => expect(resultsApi.put).toHaveBeenCalledTimes(2))
  expect(snapshot.points[0]!.result?.measurements[0]?.value).toBe('10.5')
})

it('第一項自動暫存失敗不擋第二項，失敗項仍保留輸入', async () => {
  snapshot.points.push({
    ...structuredClone(point),
    point_id: 'point-2',
    sequence: 2,
    photo_count: 1,
  })
  const put = vi.mocked(draftsApi.put)
  put.mockRejectedValueOnce(new Error('DEMO network failure'))
  const { result } = await setup()
  act(() => {
    result.current.update('point-1', value('1'))
    result.current.update('point-2', value('2'))
  })
  await waitFor(
    () =>
      expect(put.mock.calls.some((args) => args[1] === 'point-2')).toBe(true),
    { timeout: 2200 },
  )
  expect(result.current.edits['point-1']?.value.measurements.length).toBe('1')
  expect(resultsApi.put).not.toHaveBeenCalled()
})

it('慢草稿回應不吃掉新輸入，離欄只將最終完整值確認一次', async () => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const put = vi.mocked(draftsApi.put)
  const accept = put.getMockImplementation()!
  put.mockImplementationOnce(async (...args) => {
    await gate
    return accept(...args)
  })
  const { result } = await setup()
  const input = host.querySelector('input')!
  act(() => input.focus())
  act(() => result.current.update('point-1', value('1')))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  act(() => result.current.update('point-1', value('10.5')))
  act(() => input.blur())
  await act(async () => {
    release()
    await gate
  })
  await waitFor(() => expect(resultsApi.put).toHaveBeenCalledOnce())
  expect(
    vi.mocked(resultsApi.put).mock.calls[0]?.[2].measurements?.[0]?.value,
  ).toBe('10.5')
})

it('判定先填只暫存，照片到位後可確認最後一項；聚焦中仍不能確認', async () => {
  snapshot.points[0]!.photo_count = 0
  const { result } = await setup()
  act(() => result.current.update('point-1', value(), 'confirm'))
  await waitFor(() => expect(draftsApi.put).toHaveBeenCalledOnce())
  expect(resultsApi.put).not.toHaveBeenCalled()
  const input = host.querySelector('input')!
  act(() => input.focus())
  snapshot.points[0]!.photo_count = 1
  await act(async () => {
    await result.current.reload()
    result.current.confirmPoint('point-1')
  })
  await pause(600)
  expect(resultsApi.put).not.toHaveBeenCalled()
  act(() => input.blur())
  await waitFor(() => expect(resultsApi.put).toHaveBeenCalledOnce())
})

it('關閉後重建保留未確認輸入，不會自動升格或帶給另一帳號', async () => {
  const first = await setup()
  act(() => first.result.current.update('point-1', value('10.5')))
  first.unmount()
  sessionStorage.clear()
  const second = await setup()
  expect(
    second.result.current.edits['point-1']?.value.measurements.length,
  ).toBe('10.5')
  await pause(650)
  expect(resultsApi.put).not.toHaveBeenCalled()
  second.unmount()
  const other = renderHook(() => useSheetFlow('sheet-1', 'other-person'))
  expect(other.result.current.edits).toEqual({})
})

it('不適用保留先前嚴重度與實測值，改回不符合不用重填', async () => {
  snapshot.points[0]!.result = {
    ...resultFor('10.5'),
    outcome: 'FAIL',
    severity: 'MINOR',
    comment: 'DEMO 說明',
  }
  const { result } = await setup()
  act(() =>
    result.current.update('point-1', {
      ...answerFrom(snapshot.points[0]!),
      outcome: 'NA',
      na_kind: 'NONE',
    }),
  )
  await act(async () =>
    result.current.run(async () => {
      await result.current.persist('point-1')
    }),
  )
  const retained = result.current.answerFor(snapshot.points[0]!)
  expect(retained.measurements.length).toBe('10.5')
  expect(retained.severity).toBe('MINOR')
})
