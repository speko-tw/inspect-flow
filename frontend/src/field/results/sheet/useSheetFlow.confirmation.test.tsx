import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fetchCurrentUser } from '../../../auth/api'
import { currentUserFixture } from '../../../testing/contractFixtures'
import {
  draftsApi,
  fieldApi,
  resultsApi,
  SheetsApiError,
  type FieldSheetDetail,
} from '../../../sheets'
import { answerFrom } from './answer'
import { point, resultFor, sheet } from './testFixtures'
import { SheetConflict } from './SheetConflict'
import { useSheetFlow, type SheetFlow } from './useSheetFlow'
import { recoverAnswerInputs, rememberAnswerInputs } from './recovery'
import { waitForFocus } from '../../../testing/focus'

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

it.each(['blur', 'remove'] as const)(
  '組字中的輸入欄%s 後可再確認並送出',
  async (exit) => {
    const { result } = await setup()
    const input = host.querySelector('input')!
    act(() => {
      input.focus()
      fireEvent.compositionStart(input)
      result.current.update('point-1', value())
    })
    if (exit === 'blur') fireEvent.focusOut(input)
    else {
      await act(async () => {
        input.remove()
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      act(() => result.current.confirmPoint('point-1', true))
    }
    await act(async () => {
      await result.current.run(async () => {
        await result.current.persistAll()
      })
    })
    await waitFor(() => expect(resultsApi.put).toHaveBeenCalledOnce())
  },
)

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

it.each(['重新載入', '另一台裝置'])(
  '確認範圍：%s的完整外觀草稿不因整張暫存而升格',
  async (origin) => {
    if (origin === '重新載入') {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('DEMO storage unavailable')
      })
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('DEMO storage unavailable')
      })
    }
    snapshot.points[0]!.draft = {
      ...resultFor('1'),
      version: 1,
      saved_by: { id: 'other-person', name_zh: 'DEMO' },
      updated_at: '2026-12-29T00:00:00Z',
    }
    const { result } = await setup()
    await act(async () => {
      await result.current.run(async () => {
        await result.current.persistAll()
      })
    })
    expect(resultsApi.put).not.toHaveBeenCalled()
    expect(snapshot.points[0]!.draft?.measurements[0]?.value).toBe('1')
    expect(result.current.unconfirmedPointIds()).toEqual(['point-1'])
  },
)

it('確認範圍：第一項下一項不替第三項舊草稿做確認', async () => {
  snapshot.points.push(
    { ...structuredClone(point), point_id: 'point-2', sequence: 2 },
    {
      ...structuredClone(point),
      point_id: 'point-3',
      sequence: 3,
      photo_count: 1,
      draft: {
        ...resultFor('1'),
        point_id: 'point-3',
        version: 1,
        saved_by: { id: 'other-person', name_zh: 'DEMO' },
        updated_at: '2026-12-29T00:00:00Z',
      },
    },
  )
  const { result } = await setup()
  act(() => result.current.update('point-1', value(), 'confirm'))
  await act(async () => {
    await result.current.run(async () => {
      await result.current.persistAll()
    })
  })
  expect(vi.mocked(resultsApi.put).mock.calls.map((v) => v[1])).toEqual([
    'point-1',
  ])
  expect(snapshot.points[2]!.draft?.measurements[0]?.value).toBe('1')
})

it('確認範圍：他人重存相同內容的新草稿版次仍須再看', async () => {
  snapshot.points[0]!.draft = {
    ...resultFor('10.5'),
    version: 1,
    saved_by: { id: 'person-1', name_zh: 'DEMO' },
    updated_at: '2026-12-29T00:00:00Z',
  }
  const { result } = await setup()
  act(() => result.current.confirmPoint('point-1'))
  snapshot.points[0]!.draft!.version = 2
  await act(async () => {
    await result.current.reload()
    await result.current.run(async () => {
      await result.current.persistAll()
    })
  })
  expect(resultsApi.put).not.toHaveBeenCalled()
  expect(result.current.unconfirmedPointIds()).toEqual(['point-1'])
})

it('操作排隊：背景儲存中接受一次明確操作，完成後接著執行', async () => {
  const { result } = await setup()
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let background!: Promise<void>
  act(() => {
    background = result.current.run(async () => {
      await gate
    }, true)
  })
  const action = vi.fn(async () => {})
  act(() => {
    void result.current.run(action)
    void result.current.run(action)
  })
  expect(action).not.toHaveBeenCalled()
  await act(async () => {
    release()
    await background
  })
  await waitFor(() => expect(action).toHaveBeenCalledOnce())
})

it('操作排隊：背景日期檢查不搶走正在編輯的游標', async () => {
  const { result } = await setup()
  const date = host.querySelector('input')!
  date.type = 'date'
  vi.spyOn(
    Object.getPrototypeOf(date.validity),
    'badInput',
    'get',
  ).mockReturnValue(true)
  const outside = document.createElement('input')
  document.body.append(outside)
  try {
    act(() => {
      outside.focus()
      result.current.update('point-1', value())
    })
    await act(async () => {
      await result.current.run(async () => {
        await result.current.persist('point-1', true)
      }, true)
    })
    await waitForFocus(outside)
    expect(resultsApi.put).not.toHaveBeenCalled()
  } finally {
    outside.remove()
  }
})

it.each(['COMPLETED', 'CANCELLED', 'PENDING'] as const)(
  '保留值清理：載入%s不留下舊的免填輸入備份',
  async (status) => {
    rememberAnswerInputs('sheet-1', 'person-1', { 'point-1': value() })
    snapshot.status = status
    const { result } = await setup()
    expect(result.current.sheet?.status).toBe(status)
    expect(recoverAnswerInputs('sheet-1', 'person-1')).toEqual({})
  },
)

it('操作排隊：相機或切背景的草稿儲存也允許後續明確操作', async () => {
  const { result } = await setup()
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
  act(() => {
    result.current.update('point-1', value('1'))
    result.current.saveBeforeCapture()
  })
  try {
    await waitFor(() => expect(put).toHaveBeenCalledOnce())
    expect(result.current.foregroundSaving).toBe(false)
    const action = vi.fn(async () => {})
    act(() => {
      void result.current.run(action)
    })
    await act(async () => {
      release()
      await gate
    })
    await waitFor(() => expect(action).toHaveBeenCalledOnce())
  } finally {
    release()
  }
})

it('多項已存草稿第二項升正式衝突時標記實際項目並保留其值', async () => {
  snapshot.points = [
    {
      ...point,
      photo_count: 1,
      draft: {
        ...resultFor('0.5'),
        version: 1,
        saved_by: { id: 'person-1', name_zh: 'DEMO' },
      },
    },
    {
      ...point,
      point_id: 'point-2',
      sequence: 2,
      title: '第二項',
      photo_count: 1,
      draft: {
        ...resultFor('0.8'),
        point_id: 'point-2',
        version: 1,
        saved_by: { id: 'person-1', name_zh: 'DEMO' },
      },
    },
  ]
  const put = vi.mocked(resultsApi.put)
  put
    .mockImplementationOnce(async (_id, pointId) => {
      const saved = { ...resultFor('0.5'), point_id: pointId, revision: 1 }
      snapshot.points[0]!.result = saved
      snapshot.points[0]!.draft = null
      return { data: saved, created: true }
    })
    .mockImplementationOnce(async () => {
      snapshot.points[1]!.result = {
        ...resultFor('1.2'),
        point_id: 'point-2',
        revision: 4,
      }
      snapshot.points[1]!.draft = null
      throw new SheetsApiError(409, 'inspection_result.revision_conflict')
    })
  const { result } = await setup()
  await act(async () => {
    result.current.confirmPoint('point-1', true)
    result.current.confirmPoint('point-2', true)
    await result.current.run(async () => {
      await result.current.persistAll()
    })
  })
  await waitFor(() => expect(put).toHaveBeenCalledTimes(2))
  expect(put.mock.calls.map((call) => call[1])).toEqual(['point-1', 'point-2'])
  expect(result.current.draftConflictPointId).toBe('point-2')
  expect(result.current.edits['point-2']?.value.measurements.length).toBe(
    '0.8',
  )
})

it('沒有保留輸入時重讀失敗不聲稱輸入仍在', async () => {
  const { result } = await setup()
  vi.mocked(fieldApi.get).mockRejectedValueOnce(new Error('暫時讀取失敗'))
  await act(async () => {
    await result.current.run(async () => {
      throw new SheetsApiError(409, 'inspection_result.revision_conflict')
    })
  })
  expect(result.current.edits).toEqual({})
  expect(result.current.error).toBe(
    '內容已變動，但目前讀不到。請重新讀取內容。',
  )
  expect(result.current.error).not.toContain('仍保留')
})

it('沒有保留輸入時衝突面板只提供一般重讀入口', () => {
  const flow = {
    sheet: structuredClone(sheet),
    conflict: true,
    comparison: null,
    comparisonAttempt: 0,
    edits: {},
    saving: false,
    draftConflictPointId: null,
    draftConflictSource: 'result',
    run: vi.fn(),
    reloadConflict: vi.fn(),
    resolveDraftConflict: vi.fn(),
  } as unknown as SheetFlow
  render(<SheetConflict flow={flow} />)
  expect(
    screen.getByRole('button', { name: '重新讀取目前內容' }),
  ).toBeEnabled()
  expect(screen.queryByText(/保留我的輸入|你填的內容還在/)).toBeNull()
})
