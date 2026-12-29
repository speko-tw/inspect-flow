import {
  act,
  fireEvent,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { StrictMode } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  draftsApi,
  fieldApi,
  resultsApi,
  sheetsApi,
  SheetsApiError,
  SheetsTimeoutError,
  type FieldSheetDetail,
  type DraftOut,
  type SheetPoint,
} from '../../../sheets'
import * as fieldLegacyApi from '../../api'
import * as authApi from '../../../auth/api'
import { currentUserFixture } from '../../../testing/contractFixtures'
import { SESSION_EXPIRED_EVENT } from '../../../http'
import { flushEffects, waitForFocus } from '../../../testing/focus'
import * as evidenceApi from '../../evidence/evidenceApi'
import {
  clearCameraIntent,
  readCameraIntent,
} from '../../evidence/cameraIntent'
import type { FieldPhoto } from '../../evidence/types'
import { photo } from '../../evidence/testFixtures'
import SheetResultsRoute from './SheetResultsRoute'
import { SheetSaveNotice } from './SheetSaveNotice'
import { answerFrom } from './answer'
import { point, resultFor, sheet } from './testFixtures'

const state = vi.hoisted(() => ({
  counts: { pending: 0, uploading: 0, failed: 0 },
  photos: [] as unknown[],
  capture: vi.fn(),
}))
vi.mock('../../uploadQueue/UploadQueueProvider', () => ({
  useUploadCounts: () => state.counts,
}))
vi.mock('../../evidence/EvidenceSection', async () => {
  const { useEffect } = await import('react')
  return {
    default: function EvidenceMock({
      onCaptureReady,
      onPhotosChange,
      photoRefreshKey,
      onUploadSuccess,
    }: {
      onCaptureReady: (value: () => void) => void
      onPhotosChange: (value: unknown[]) => void
      photoRefreshKey: number
      onUploadSuccess?: () => void
    }) {
      useEffect(() => {
        onCaptureReady(state.capture)
      }, [onCaptureReady])
      useEffect(() => {
        onPhotosChange(state.photos)
      }, [onPhotosChange, photoRefreshKey])
      return (
        <div>
          照片區<button onClick={onUploadSuccess}>模擬照片傳完</button>
        </div>
      )
    },
  }
})

vi.mock('../../../auth/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: { id: 'person-1' } }),
}))

let snapshot: FieldSheetDetail
const groups = () => ({
  items: [
    { item_id: 'item-1', title: 'DEMO 檢查表', points: snapshot.points },
  ],
  has_defects: false,
})
const draft = (outcome: DraftOut['outcome'] = 'FAIL'): DraftOut => ({
  point_id: point.point_id,
  version: 1,
  outcome,
  comment: '示範備註',
  severity: null,
  na_kind: null,
  na_reason: null,
  measurements: [{ field_id: 'length', value: '10' }],
  saved_by: { id: 'person-1', name_zh: 'DEMO' },
  updated_at: '2026-12-26T00:00:00Z',
})
function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
function mount(
  path = '/sheets/sheet-1/fill/point-1?floor=3F&view=INCOMPLETE&q=DEMO',
  strictMode = false,
) {
  const router = createMemoryRouter(
    [
      {
        path: '/sheets/:id/*',
        element: <SheetResultsRoute taskId="sheet-1" />,
      },
      {
        path: '/sheets',
        element: (
          <>
            <h1>我的查驗單</h1>
            <SheetSaveNotice />
          </>
        ),
      },
      { path: '/elsewhere', element: <h1>其他頁</h1> },
    ],
    { initialEntries: [path] },
  )
  const app = <RouterProvider router={router} />
  render(strictMode ? <StrictMode>{app}</StrictMode> : app)
  return router
}

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  clearCameraIntent('sheet-1')
  vi.spyOn(fieldLegacyApi, 'fetchFieldWorkflowPermissions').mockResolvedValue({
    viewer_permission_codes: [],
  })
  vi.spyOn(evidenceApi, 'fetchFieldPhotos').mockImplementation(
    async () => state.photos as FieldPhoto[],
  )
  vi.spyOn(authApi, 'fetchCurrentUser').mockResolvedValue(
    currentUserFixture({ id: 'person-1' }),
  )
  snapshot = structuredClone({
    ...sheet,
    points: [
      point,
      {
        ...point,
        point_id: 'point-2',
        sequence: 2,
        title: '第二項',
        measurement_fields: [],
      },
    ],
    progress: { ...sheet.progress, point_count: 2 },
  })
  state.counts = { pending: 0, uploading: 0, failed: 0 }
  state.photos = []
  state.capture.mockClear()
  vi.spyOn(fieldApi, 'get').mockImplementation(async () =>
    structuredClone(snapshot),
  )
  vi.spyOn(resultsApi, 'list').mockImplementation(async () =>
    structuredClone(groups()),
  )
  vi.spyOn(resultsApi, 'completionCheck').mockResolvedValue({
    ready: false,
    problems: [
      { kind: 'result_missing', item_id: 'item-1', point_id: 'point-1' },
    ],
    summary: {
      point_count: 2,
      answered_count: 0,
      pass_count: 0,
      fail_count: 0,
      na_count: 0,
    },
  })
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('T32 現場逐項流程', () => {
  it.each(['save', 'reload', 'photo'])(
    'A6：%s 等待時新輸入不被覆蓋或自動跳項',
    async (stage) => {
      const gate = deferred()
      const put = vi
        .spyOn(resultsApi, 'put')
        .mockImplementation(async (_id, _p, body) => {
          if (stage !== 'reload') await gate.promise
          const result = resultFor(body.measurements![0]!.value)
          snapshot.points[0]!.result = result
          return { data: result, created: true }
        })
      const get = vi.mocked(fieldApi.get)
      mount()
      const input = await screen.findByRole('textbox', { name: /長度/ })
      fireEvent.change(input, { target: { value: '10' } })
      fireEvent.click(screen.getByRole('radio', { name: '符合' }))
      if (stage === 'reload')
        get.mockImplementation(async () => {
          await gate.promise
          return structuredClone(snapshot)
        })
      fireEvent.click(screen.getByRole('button', { name: '下一項' }))
      await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
      expect(screen.getByRole('button', { name: '下一項' })).toBeDisabled()
      expect(input).toBeEnabled()
      if (stage === 'photo') {
        fireEvent.click(screen.getByRole('button', { name: '模擬照片傳完' }))
        fireEvent.click(screen.getByRole('button', { name: '模擬照片傳完' }))
        expect(get).toHaveBeenCalledTimes(1)
      }

      fireEvent.change(input, { target: { value: '20' } })
      await act(async () => {
        gate.resolve()
        await gate.promise
      })
      await screen.findByText(/你後來的新輸入仍保留/)
      expect(input).toHaveValue('20')
      expect(
        screen.getByRole('heading', { name: '示範長度' }),
      ).toBeInTheDocument()
      expect(put.mock.calls[0]![2].measurements![0]!.value).toBe('10')
      await waitFor(() =>
        expect(get).toHaveBeenCalledTimes(stage === 'photo' ? 3 : 2),
      )
      expect(input).toHaveValue('20')
    },
  )
  it('連續照片通知合併成一次背景重讀', async () => {
    mount()
    await screen.findByRole('heading', { name: '示範長度' })
    const get = vi.mocked(fieldApi.get)

    fireEvent.click(screen.getByRole('button', { name: '模擬照片傳完' }))
    fireEvent.click(screen.getByRole('button', { name: '模擬照片傳完' }))

    await waitFor(() => expect(get).toHaveBeenCalledTimes(2))
  })
  it('離開前最後一次重讀期間再輸入，也不會離開或遺失', async () => {
    const gate = deferred()
    const get = vi.mocked(fieldApi.get)
    const router = mount()
    const input = await screen.findByRole('textbox', { name: /長度/ })
    // 沒有既有變更時，暫存離開仍會核對最新進度。
    get.mockImplementation(async () => {
      await gate.promise
      return structuredClone(snapshot)
    })
    fireEvent.click(screen.getByRole('button', { name: '暫存離開' }))
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2))
    fireEvent.change(input, { target: { value: '20' } })
    await act(async () => {
      gate.resolve()
      await gate.promise
    })
    await screen.findByText(/你後來的新輸入仍保留/)
    expect(router.state.location.pathname).toContain('/fill/')
    expect(input).toHaveValue('20')
  })
  it('背景收到已完成狀態，仍保留尚未送出的新輸入', async () => {
    mount()
    const input = await screen.findByRole('textbox', { name: /長度/ })
    fireEvent.change(input, { target: { value: '20' } })
    snapshot.status = 'COMPLETED'
    fireEvent.click(screen.getByRole('button', { name: '模擬照片傳完' }))
    await screen.findByText('目前不能填寫這張查驗單。')
    expect(input).toBeInTheDocument()
    expect(input).toHaveValue('20')
    expect(input).toBeDisabled()
  })
  it('SHT-AC60/92：顯示未存與已暫存，離開後保留樓層搜尋並帶回 FAIL', async () => {
    const put = vi
      .spyOn(draftsApi, 'put')
      .mockImplementation(async (_id, _p, body) => {
        snapshot.points[0]!.draft = {
          ...draft(),
          ...body,
          comment: body.comment ?? null,
          outcome: body.outcome ?? null,
          severity: body.severity ?? null,
          na_kind: body.na_kind ?? null,
          na_reason: body.na_reason ?? null,
          measurements: body.measurements ?? [],
        }
        return { data: snapshot.points[0]!.draft!, created: true }
      })
    const router = mount()
    fireEvent.click(await screen.findByRole('radio', { name: /不符合/ }))
    expect(await screen.findByText('這一項還沒存')).toBeVisible()
    expect(screen.getByText('這一項還沒存').closest('.notice')).toHaveClass(
      'notice-info',
    )
    fireEvent.change(
      screen.getByRole('textbox', { name: /備註|不符合說明/ }),
      { target: { value: '稍後補嚴重度' } },
    )
    fireEvent.click(screen.getByRole('button', { name: '暫存離開' }))
    await screen.findByRole('heading', { name: '我的查驗單' })
    expect(router.state.location.search).toBe(
      '?floor=3F&view=INCOMPLETE&q=DEMO',
    )
    expect(put.mock.calls[0]![2]).toMatchObject({
      outcome: 'FAIL',
      severity: null,
      expected_version: null,
      comment: '稍後補嚴重度',
    })
    await act(() => router.navigate('/sheets/sheet-1/fill/point-1'))
    expect(await screen.findByRole('radio', { name: /不符合/ })).toBeChecked()
    expect(await screen.findByText('已暫存')).toBeVisible()
    expect(screen.getByRole('textbox', { name: /不符合說明/ })).toHaveValue(
      '稍後補嚴重度',
    )
    expect(await screen.findByText('請選擇嚴重度。')).toBeVisible()
  })
  it.each([
    ['判定改選不符合', 'outcome'],
    ['備註改字', 'comment'],
    ['量測值改數字', 'measurement'],
  ])(
    '已有暫存後%s：畫面內容一變就改成「這一項還沒存」，不得仍是綠色已暫存',
    async (_name, kind) => {
      snapshot.points[0]!.draft = draft('PASS')
      mount()
      expect(await screen.findByText('已暫存')).toBeVisible()
      if (kind === 'outcome')
        fireEvent.click(screen.getByRole('radio', { name: /不符合/ }))
      if (kind === 'comment')
        fireEvent.change(screen.getByRole('textbox', { name: /備註/ }), {
          target: { value: '改過的備註' },
        })
      if (kind === 'measurement')
        fireEvent.change(screen.getByRole('textbox', { name: /長度/ }), {
          target: { value: '99' },
        })
      expect(await screen.findByText('這一項還沒存')).toBeVisible()
      expect(screen.queryByText('已暫存')).not.toBeInTheDocument()
    },
  )
  it.each(['result', 'draft'])(
    '存%s的回應缺欄位：不當掉、不說失敗，重讀該單、只送一次',
    async (kind) => {
      const gate = deferred()
      let armed = false
      const body = { data: { point_id: 'point-1' } as never, created: true }
      const put =
        kind === 'result'
          ? vi.spyOn(resultsApi, 'put').mockImplementation(async () => {
              armed = true
              return body
            })
          : vi.spyOn(draftsApi, 'put').mockImplementation(async () => {
              armed = true
              return body
            })
      vi.mocked(fieldApi.get).mockImplementation(async () => {
        if (armed) await gate.promise
        return structuredClone(snapshot)
      })
      mount()
      const input = await screen.findByRole('textbox', { name: /長度/ })
      fireEvent.change(input, { target: { value: '10' } })
      if (kind === 'result')
        fireEvent.click(screen.getByRole('radio', { name: '符合' }))
      fireEvent.click(
        screen.getByRole('button', {
          name: kind === 'result' ? '下一項' : '暫存離開',
        }),
      )
      expect(await screen.findByText(/已儲存，正在重新讀取/)).toBeVisible()
      expect(screen.queryByText(/無法儲存/)).toBeNull()
      await act(async () => {
        gate.resolve()
        await gate.promise
      })
      await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
      expect(screen.queryByText(/無法儲存/)).toBeNull()
    },
  )
  it('回應缺欄位要重讀時，送出 10、等待中改成 20：保留 20、停在這一項、顯示還沒存', async () => {
    const gate = deferred()
    const put = vi.spyOn(resultsApi, 'put').mockImplementation(async () => {
      await gate.promise
      return { data: { point_id: 'point-1' } as never, created: true }
    })
    mount()
    const input = await screen.findByRole('textbox', { name: /長度/ })
    fireEvent.change(input, { target: { value: '10' } })
    fireEvent.click(screen.getByRole('radio', { name: '符合' }))
    fireEvent.click(screen.getByRole('button', { name: '下一項' }))
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    fireEvent.change(input, { target: { value: '20' } })
    await act(async () => {
      gate.resolve()
      await gate.promise
    })
    expect(await screen.findByText('這一項還沒存')).toBeVisible()
    expect(input).toHaveValue('20')
    expect(
      screen.getByRole('heading', { name: '示範長度' }),
    ).toBeInTheDocument()
    expect(put).toHaveBeenCalledTimes(1)
  })
  it('SHT-AC71：有照片未傳完時不顯示已暫存，傳完才更新', async () => {
    state.counts.uploading = 2
    const router = mount('/sheets')
    await act(() =>
      router.navigate('/sheets?floor=3F', {
        state: {
          sheetSaved: {
            id: 'sheet-1',
            name: 'DEMO 查驗單',
            remaining: 2,
          },
        },
      }),
    )
    expect(await screen.findByText(/還有 2 張照片未上傳/)).toBeInTheDocument()
    expect(screen.queryByText(/已暫存/)).not.toBeInTheDocument()
    state.counts = { pending: 0, uploading: 0, failed: 0 }
    await act(() =>
      router.navigate('/sheets?floor=3F', {
        state: {
          sheetSaved: {
            id: 'sheet-1',
            name: 'DEMO 查驗單',
            remaining: 2,
          },
        },
      }),
    )
    expect(await screen.findByText(/DEMO 查驗單 已暫存/)).toBeInTheDocument()
  })
  it('相機中斷後重建逐項頁，提示一次重拍', async () => {
    const router = mount()
    await screen.findByRole('button', { name: '拍照' })
    fireEvent.click(screen.getByRole('button', { name: '拍照' }))
    expect(readCameraIntent('sheet-1')).toBe(true)

    clearCameraIntent('sheet-1')
    sessionStorage.setItem('inspectflow.field.camera-intent:sheet-1', '1')
    await act(() => router.navigate('/elsewhere'))
    await act(() => router.navigate('/sheets/sheet-1/fill/point-1'))
    expect(
      await screen.findByText('剛才的照片沒有存到，請再拍一次。'),
    ).toBeVisible()
    expect(readCameraIntent('sheet-1')).toBe(false)
    await act(() => router.navigate('/elsewhere'))
    await act(() => router.navigate('/sheets/sheet-1/fill/point-1'))
    expect(screen.queryByText('剛才的照片沒有存到，請再拍一次。')).toBeNull()
  })
  it('StrictMode 重掛載不會在 render 消耗相機提示', async () => {
    clearCameraIntent('sheet-1')
    sessionStorage.setItem('inspectflow.field.camera-intent:sheet-1', '1')
    const router = mount(
      '/sheets/sheet-1/fill/point-1?floor=3F&view=INCOMPLETE&q=DEMO',
      true,
    )
    expect(
      await screen.findByText('剛才的照片沒有存到，請再拍一次。'),
    ).toBeVisible()
    expect(readCameraIntent('sheet-1')).toBe(false)
    await act(() => router.navigate('/elsewhere'))
    await act(() =>
      router.navigate(
        '/sheets/sheet-1/fill/point-1?floor=3F&view=INCOMPLETE&q=DEMO',
      ),
    )
    expect(screen.queryByText('剛才的照片沒有存到，請再拍一次。')).toBeNull()
  })
  it('SHT-AC60：保留輸入開始時的結果版本，重建後並列衝突內容', async () => {
    snapshot.points[0]!.result = resultFor('10')
    const saveDraft = vi
      .spyOn(draftsApi, 'put')
      .mockImplementation(async (_id, _pointId, body) => {
        const saved = {
          ...draft('PASS'),
          version: 1,
          outcome: body.outcome ?? null,
          comment: body.comment ?? null,
          measurements: body.measurements ?? [],
          updated_at: '2026-12-27T00:01:00Z',
        }
        snapshot.points[0]!.draft = saved
        return { data: saved, created: true }
      })
    const removeDraft = vi
      .spyOn(draftsApi, 'remove')
      .mockResolvedValue(undefined)
    const writeResult = vi.spyOn(resultsApi, 'put')
    const router = mount()
    fireEvent.change(await screen.findByRole('textbox', { name: /長度/ }), {
      target: { value: '12' },
    })
    const otherResult = {
      ...resultFor('20'),
      revision: 2,
      filled_by: {
        ...resultFor('20').filled_by,
        name_zh: 'DEMO 同事',
      },
      updated_at: '2026-12-27T00:00:30Z',
    }
    snapshot.points[0]!.result = otherResult
    fireEvent.click(screen.getByRole('button', { name: '拍照' }))
    await waitFor(() => expect(saveDraft).toHaveBeenCalledOnce())

    await act(() => router.navigate('/elsewhere'))
    await act(() => router.navigate('/sheets/sheet-1/fill/point-1'))
    fireEvent.click(await screen.findByRole('button', { name: '下一項' }))
    expect(
      await screen.findByText(/DEMO 同事剛才改過『示範長度』/),
    ).toBeVisible()
    const comparison = screen.getByRole('group', { name: '兩份填寫內容' })
    expect(comparison).toHaveTextContent('20')
    expect(comparison).toHaveTextContent('12')
    expect(comparison).toHaveTextContent('其他都一樣：符合')
    expect(
      [...comparison.querySelectorAll('strong')].map(
        (node) => node.textContent,
      ),
    ).toEqual(['20 mm', '12 mm'])
    // 欄位名稱獨立一欄，兩個答案同一列（INTEG 看圖 3）。
    expect(
      comparison.querySelector('.sheet-conflict-row .sheet-conflict-label'),
    ).toHaveTextContent('長度')
    expect(comparison).toHaveTextContent('DEMO 同事填的（已送出）')
    expect(comparison).toHaveTextContent('你剛才填的（還沒送出）')
    expect(snapshot.points[0]!.result).toEqual(otherResult)
    expect(writeResult).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '用對方的' }))
    await waitFor(() =>
      expect(removeDraft).toHaveBeenCalledWith('sheet-1', 'point-1', {
        expected_version: 1,
      }),
    )
    expect(snapshot.points[0]!.result).toEqual(otherResult)
    expect(writeResult).not.toHaveBeenCalled()
  })
  it('INTEG Q1：草稿衝突選「用我填的」而我還沒選判定，要存回草稿，不能送結果', async () => {
    const colleague = {
      ...draft(null),
      version: 2,
      measurements: [{ field_id: 'length', value: '14' }],
    }
    const put = vi
      .spyOn(draftsApi, 'put')
      .mockRejectedValueOnce(
        new SheetsApiError(409, 'result_draft.version_conflict'),
      )
      .mockImplementation(async (_id, _pointId, body) => {
        const saved = {
          ...draft(null),
          version: 3,
          outcome: body.outcome ?? null,
          measurements: body.measurements ?? [],
        }
        snapshot.points[0]!.draft = saved
        return { data: saved, created: false }
      })
    const writeResult = vi.spyOn(resultsApi, 'put')
    mount()
    const input = await screen.findByRole('textbox', { name: /長度/ })
    fireEvent.change(input, { target: { value: '13' } })
    snapshot.points[0]!.draft = colleague
    fireEvent.click(screen.getByRole('button', { name: '暫存離開' }))
    const comparison = await screen.findByRole('group', {
      name: '兩份填寫內容',
    })
    expect(comparison).toHaveTextContent('14')
    expect(comparison).toHaveTextContent('13')
    // 對照每一列都有欄位名稱，兩個答案同一列；沒填的那邊寫「未填寫」。
    const rows = comparison.querySelectorAll('.sheet-conflict-row')
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows)
      expect(
        row.querySelector('.sheet-conflict-label')?.textContent,
      ).toBeTruthy()
    expect([...rows].some((row) => row.textContent?.includes('長度'))).toBe(
      true,
    )
    fireEvent.click(screen.getByRole('button', { name: '用我填的' }))
    await waitFor(() => expect(put).toHaveBeenCalledTimes(2))
    expect(put.mock.calls[1]![2]).toMatchObject({
      expected_version: 2,
      measurements: [{ field_id: 'length', value: '13' }],
    })
    expect(writeResult).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(screen.queryByRole('group', { name: '兩份填寫內容' })).toBeNull(),
    )
    expect(snapshot.points[0]!.draft?.version).toBe(3)
  })
  it('沒有原始版本備份時不自動升格伺服器草稿', async () => {
    snapshot.points[0]!.result = {
      ...resultFor('20'),
      revision: 2,
      updated_at: '2026-12-27T00:00:30Z',
    }
    snapshot.points[0]!.draft = {
      ...draft('PASS'),
      measurements: [{ field_id: 'length', value: '12' }],
      updated_at: '2026-12-27T00:01:00Z',
    }
    const writeResult = vi.spyOn(resultsApi, 'put')
    mount()
    fireEvent.click(await screen.findByRole('button', { name: '下一項' }))
    expect(await screen.findByText(/剛才改過『示範長度』/)).toBeVisible()
    expect(writeResult).not.toHaveBeenCalled()
    expect(snapshot.points[0]!.result?.measurements[0]?.value).toBe('20')
  })
  it.each(['result', 'draft'] as const)(
    '無原始版本的既有草稿先修改，再明確選擇採用 %s',
    async (choice) => {
      snapshot.points[0]!.result = {
        ...resultFor('20'),
        revision: 2,
        filled_by: {
          ...resultFor('20').filled_by,
          name_zh: 'DEMO 同事',
        },
      }
      snapshot.points[0]!.draft = {
        ...draft('PASS'),
        measurements: [{ field_id: 'length', value: '12' }],
      }
      const removeDraft = vi
        .spyOn(draftsApi, 'remove')
        .mockImplementation(async () => {
          snapshot.points[0]!.draft = null
        })
      const put = vi
        .spyOn(resultsApi, 'put')
        .mockImplementation(async (_id, _pointId, body) => {
          const saved = {
            ...resultFor(body.measurements?.[0]?.value ?? ''),
            revision: 3,
          }
          snapshot.points[0]!.result = saved
          snapshot.points[0]!.draft = null
          return { data: saved, created: false }
        })
      const router = mount()
      const input = await screen.findByRole('textbox', { name: /長度/ })
      expect(input).toHaveValue('12')
      fireEvent.change(input, { target: { value: '13' } })
      fireEvent.click(screen.getByRole('button', { name: '下一項' }))
      const comparison = await screen.findByRole('group', {
        name: '兩份填寫內容',
      })
      expect(comparison).toHaveTextContent('20')
      expect(comparison).toHaveTextContent('13')
      expect(put).not.toHaveBeenCalled()

      fireEvent.click(
        screen.getByRole('button', {
          name: choice === 'result' ? '用對方的' : '用我填的',
        }),
      )
      if (choice === 'result') {
        await waitFor(() =>
          expect(removeDraft).toHaveBeenCalledWith('sheet-1', 'point-1', {
            expected_version: 1,
          }),
        )
        expect(put).not.toHaveBeenCalled()
      } else {
        await waitFor(() => expect(put).toHaveBeenCalledOnce())
        expect(put.mock.calls[0]![2]).toMatchObject({
          expected_revision: 2,
          measurements: [{ field_id: 'length', value: '13' }],
        })
      }
      fireEvent.click(screen.getByRole('button', { name: '下一項' }))
      await waitFor(() =>
        expect(router.state.location.pathname).toContain('/fill/point-2'),
      )
    },
  )
  it('零筆項目顯示出口，不把 0／0 當成可完成', async () => {
    snapshot.points = []
    snapshot.progress.point_count = 0
    mount('/sheets/sheet-1')
    expect(
      await screen.findByText('目前沒有檢查項目，請聯絡專案經理。'),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /完成查驗/ }),
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '只看不符合' })).toBeNull()
    expect(
      screen.getByRole('link', { name: '返回這張單' }),
    ).toBeInTheDocument()
  })
  it('零筆項目的檢視不顯示可操作日期、代登與新增照片', async () => {
    snapshot.points = []
    snapshot.progress.point_count = 0
    mount('/sheets/sheet-1/review')
    expect(
      await screen.findByText('目前沒有檢查項目，請聯絡專案經理。'),
    ).toBeInTheDocument()
    expect(screen.queryByLabelText(/實際檢查日/)).toBeNull()
    expect(screen.queryByRole('checkbox', { name: /我替別人登錄/ })).toBeNull()
    expect(screen.queryByRole('button', { name: '加整體照片' })).toBeNull()
    expect(screen.queryByText(/還有項目要補/)).toBeNull()
  })
  it('具體草稿缺項已顯示時，不重複泛稱草稿提示', async () => {
    snapshot.points[0]!.draft = draft()
    vi.mocked(resultsApi.completionCheck).mockResolvedValue({
      ready: false,
      problems: [
        { kind: 'draft_pending', item_id: 'item-1', point_id: 'point-1' },
      ],
      summary: {
        point_count: 2,
        answered_count: 0,
        pass_count: 0,
        fail_count: 0,
        na_count: 0,
      },
    })
    mount('/sheets/sheet-1/review')
    expect(
      await screen.findByText('草稿已暫存，還要補：嚴重度'),
    ).toBeInTheDocument()
    expect(screen.queryByText('草稿還沒填齊')).toBeNull()
  })
  it('半填不符合的清單明示缺少嚴重度，不只顯示泛稱草稿', async () => {
    snapshot.points[0]!.draft = draft()
    mount('/sheets/sheet-1')
    expect(
      await screen.findByText('草稿已暫存，還要補：嚴重度'),
    ).toBeInTheDocument()
  })
  it('半填草稿顯示本地欄位錯誤，修正後自動清除', async () => {
    snapshot.points[0]!.draft = draft()
    mount('/sheets/sheet-1/fill/point-1')

    expect(await screen.findByText('請選擇嚴重度。')).toBeVisible()
    const severity = screen.getByRole('radio', { name: '一般' })
    fireEvent.click(severity)

    expect(screen.queryByText('請選擇嚴重度。')).toBeNull()
    expect(severity).toBeChecked()
    expect(snapshot.points[0]!.draft?.severity).toBeNull()
  })
  it('伺服器欄位錯誤優先於本地草稿提示', async () => {
    snapshot.points[0]!.draft = draft()
    const serverError = new SheetsApiError(422)
    serverError.fields = [
      { path: '/severity', code: 'inspection_result.severity_invalid' },
    ]
    vi.spyOn(draftsApi, 'put').mockRejectedValue(serverError)
    mount('/sheets/sheet-1/fill/point-1')

    expect(await screen.findByText('請選擇嚴重度。')).toBeVisible()
    fireEvent.change(screen.getByRole('textbox', { name: /不符合說明/ }), {
      target: { value: '補充說明' },
    })
    fireEvent.click(screen.getByRole('button', { name: '暫存離開' }))

    expect(
      await screen.findByText('欄位內容不符合規則，請檢查後再試。'),
    ).toBeVisible()
    expect(screen.queryByText('請選擇嚴重度。')).toBeNull()
  })
  it('起訖倒置草稿在開始時間欄顯示本地錯誤', async () => {
    const start: SheetPoint = {
      ...point,
      point_id: 'start-point',
      title: '開始時間',
      measurement_fields: [
        {
          field_id: 'start',
          name: '開始時間',
          field_type: 'datetime',
          unit: null,
          required: true,
          time_role: 'START',
        },
      ],
      draft: {
        ...draft('PASS'),
        point_id: 'start-point',
        outcome: 'PASS',
        comment: null,
        measurements: [{ field_id: 'start', value: '2026-12-26T10:00' }],
      },
    }
    const end: SheetPoint = {
      ...point,
      point_id: 'end-point',
      sequence: 2,
      title: '結束時間',
      measurement_fields: [
        {
          field_id: 'end',
          name: '結束時間',
          field_type: 'datetime',
          unit: null,
          required: true,
          time_role: 'END',
        },
      ],
      result: {
        ...resultFor(''),
        point_id: 'end-point',
        measurements: [{ field_id: 'end', value: '2026-12-25T10:00' }],
      } as SheetPoint['result'],
    }
    snapshot.points = [start, end]
    snapshot.progress = {
      ...snapshot.progress,
      point_count: 2,
      complete_count: 1,
      judged_count: 2,
      draft_count: 1,
    }
    mount('/sheets/sheet-1/fill/start-point')

    expect(
      await screen.findByText('結束不得早於開始，請核對整張單的日期與時間。'),
    ).toBeVisible()
  })
  it('逐項切換控制在備註之前且位於判定之後', async () => {
    mount()

    const comment = await screen.findByRole('textbox', {
      name: '備註（選填）',
    })
    const navigation = screen.getByRole('navigation', { name: '逐項切換' })
    expect(
      navigation.compareDocumentPosition(comment) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })
  it('照片需求夠時不提示還差零張', async () => {
    snapshot.points[0]!.photo_count = 1
    state.photos = [photo({ point_ids: ['point-1'] })]
    mount()

    expect(
      await screen.findByRole('region', { name: '項目照片' }),
    ).toHaveTextContent('至少 1 張，已有 1 張')
    expect(screen.queryByText(/還差 0 張/)).not.toBeInTheDocument()
  })
  it('已填齊的檢視項目以整列操作', async () => {
    snapshot.points = [{ ...point, photo_count: 1, result: resultFor('10') }]
    snapshot.progress = {
      ...snapshot.progress,
      point_count: 1,
      complete_count: 1,
    }
    vi.mocked(resultsApi.completionCheck).mockResolvedValue({
      ready: true,
      problems: [],
      summary: {
        point_count: 1,
        answered_count: 1,
        pass_count: 1,
        fail_count: 0,
        na_count: 0,
      },
    })
    mount('/sheets/sheet-1/review')

    const view = await screen.findByRole('button', {
      name: '檢視：示範長度',
    })
    expect(view).toHaveTextContent('長度：10 mm')
    expect(screen.queryByText('看這項')).not.toBeInTheDocument()
  })
  it('完成前檢視統計已選不符合並另標未填齊項目', async () => {
    snapshot.points[0]!.draft = draft()
    snapshot.progress = { ...snapshot.progress, point_count: 2 }
    vi.mocked(resultsApi.completionCheck).mockResolvedValue({
      ready: false,
      problems: [
        { kind: 'draft_pending', item_id: 'item-1', point_id: 'point-1' },
      ],
      summary: {
        point_count: 2,
        answered_count: 0,
        pass_count: 0,
        fail_count: 0,
        na_count: 0,
      },
    })
    mount('/sheets/sheet-1/review')

    expect(await screen.findByText('不符合 1')).toBeInTheDocument()
    expect(screen.getByText('還沒填齊 2')).toBeInTheDocument()
    expect(screen.getByText('草稿已暫存，還要補：嚴重度')).toBeInTheDocument()
  })
  it('空答案草稿覆蓋舊 FAIL 結果，摘要不沿用舊判定', async () => {
    snapshot.points = [
      {
        ...snapshot.points[0]!,
        result: {
          ...resultFor('10'),
          outcome: 'FAIL',
          severity: 'MODERATE',
        },
        draft: { ...draft(null), outcome: null },
      },
    ]
    snapshot.progress = {
      ...snapshot.progress,
      point_count: 1,
      complete_count: 0,
    }
    vi.mocked(resultsApi.completionCheck).mockResolvedValue({
      ready: false,
      problems: [
        { kind: 'draft_pending', item_id: 'item-1', point_id: 'point-1' },
      ],
      summary: {
        point_count: 1,
        answered_count: 0,
        pass_count: 0,
        fail_count: 0,
        na_count: 0,
      },
    })
    mount('/sheets/sheet-1/review')

    expect(await screen.findByText('不符合 0')).toBeInTheDocument()
    expect(screen.getByText('還沒填齊 1')).toBeInTheDocument()
  })
  it('清單可只看不符合，整體照片使用既有拍照流程與正確歸屬', async () => {
    snapshot.points[0]!.result = {
      ...resultFor('10'),
      outcome: 'FAIL',
      severity: 'MINOR',
      comment: 'DEMO 待改善',
    }
    mount('/sheets/sheet-1')
    const filter = await screen.findByRole('button', { name: '只看不符合' })
    fireEvent.click(filter)
    expect(filter).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('heading', { name: /示範長度/ })).toBeVisible()
    expect(screen.queryByRole('heading', { name: /第二項/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '加整體照片' }))
    expect(state.capture).toHaveBeenCalledWith(
      { itemId: 'item-1', pointIds: [], overview: true },
      'camera',
    )
  })
  it('完成前檢視不重複未判定文案，並用短句提供更正出路', async () => {
    mount('/sheets/sheet-1/review')
    await waitFor(() =>
      expect(screen.getAllByText('尚未判定')).toHaveLength(2),
    )
    expect(
      screen.getByText(/核對後完成；判定錯誤請聯絡經理/),
    ).toBeInTheDocument()
  })
  it('完成前檢視列出選符合但實測超標的項目，只提醒不代判', async () => {
    snapshot.points[0]!.result = resultFor('250')
    mount('/sheets/sheet-1/review')
    expect(
      await screen.findByText(/以下項目實測超出標準，但選了符合/),
    ).toBeInTheDocument()
    expect(await screen.findByText('✓ 符合')).toBeInTheDocument()
  })
  it('清單頁的剩餘項數不把填齊但未確認的草稿算成完成', async () => {
    snapshot.points[0]!.draft = draft('PASS')
    snapshot.points[0]!.photo_count = 1
    mount('/sheets/sheet-1')
    await screen.findByText('這 1 項還沒確認')
    expect(
      screen.getByRole('button', { name: '完成查驗（還剩 2 項）' }),
    ).toBeInTheDocument()
    expect(screen.getByText(/已填齊/)).toHaveTextContent(
      /已填齊\s*0／\s*2\s*項/,
    )
  })
  it('SHT-AC98：清單與完成按鈕用 complete_count，按完成定位未填齊', async () => {
    snapshot.progress = {
      ...snapshot.progress,
      complete_count: 0,
      judged_count: 2,
    }
    mount('/sheets/sheet-1')
    const finish = await screen.findByRole('button', {
      name: '完成查驗（還剩 2 項）',
    })
    expect(screen.getByText(/已填齊/)).toHaveTextContent(
      /已填齊\s*0／\s*2\s*項/,
    )
    fireEvent.click(finish)
    expect(
      await screen.findByRole('textbox', { name: /長度/ }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('group', { name: '查驗單操作' }),
    ).toHaveTextContent('還有 2 項要補，已帶你到第一項')
  })
  // FIELDFIX8：重讀後應明確選擇，不再把卡住且不能送出當成正確行為。
  it('背景重讀保留輸入，明確選我填的後才使用目前版本送出', async () => {
    snapshot.points[0]!.result = resultFor('10')
    const put = vi
      .spyOn(resultsApi, 'put')
      .mockImplementation(async (_id, _point, body) => {
        const result = {
          ...resultFor(body.measurements![0]!.value),
          revision: 3,
        }
        snapshot.points[0]!.result = result
        return { data: result, created: false }
      })
    mount()
    const input = await screen.findByRole('textbox', { name: /長度/ })
    fireEvent.change(input, { target: { value: '20' } })
    snapshot.points[0]!.result = { ...resultFor('15'), revision: 2 }
    fireEvent.click(screen.getByRole('button', { name: '模擬照片傳完' }))
    await waitFor(() => expect(fieldApi.get).toHaveBeenCalledTimes(2))
    fireEvent.click(screen.getByRole('button', { name: '下一項' }))
    const comparison = await screen.findByRole('group', {
      name: '兩份填寫內容',
    })
    expect(comparison).toHaveTextContent('15')
    expect(comparison).toHaveTextContent('20')
    expect(put).not.toHaveBeenCalled()
    await waitForFocus(() =>
      comparison.closest<HTMLElement>('[tabindex="-1"]'),
    )
    fireEvent.click(screen.getByRole('button', { name: '用我填的' }))
    await waitFor(() => expect(put).toHaveBeenCalledOnce())
    expect(put.mock.calls[0]![2].expected_revision).toBe(2)
    await waitFor(() => expect(screen.queryByText('這一項還沒存')).toBeNull())
  })
  it('一般 409 自動重讀且提供選擇，第三人再改時必須重選', async () => {
    const put = vi
      .spyOn(resultsApi, 'put')
      .mockRejectedValueOnce(
        new SheetsApiError(409, 'inspection_result.revision_conflict'),
      )
    mount()
    const input = await screen.findByRole('textbox', { name: /長度/ })
    fireEvent.change(input, { target: { value: '20' } })
    fireEvent.click(screen.getByRole('radio', { name: '符合' }))
    snapshot.points[0]!.result = { ...resultFor('15'), revision: 4 }
    fireEvent.click(screen.getByRole('button', { name: '下一項' }))
    await screen.findByRole('group', { name: '兩份填寫內容' })
    expect(input).toHaveValue('20')
    put.mockImplementationOnce(async () => {
      snapshot.points[0]!.result = { ...resultFor('16'), revision: 5 }
      throw new SheetsApiError(409, 'inspection_result.revision_conflict')
    })
    fireEvent.click(screen.getByRole('button', { name: '用我填的' }))
    await screen.findByText('內容又變了，請再看一次並重新選擇。')
    expect(put.mock.calls.at(-1)?.[2].expected_revision).toBe(4)
    expect(
      screen.getByRole('group', { name: '兩份填寫內容' }),
    ).toHaveTextContent('16')
    put.mockImplementationOnce(async (_id, _point, body) => {
      const result = {
        ...resultFor(body.measurements![0]!.value),
        revision: 6,
      }
      snapshot.points[0]!.result = result
      return { data: result, created: false }
    })
    fireEvent.click(screen.getByRole('button', { name: '用我填的' }))
    await waitFor(() => expect(put).toHaveBeenCalledTimes(3))
    expect(put.mock.calls.at(-1)?.[2].expected_revision).toBe(5)
    expect(input).toHaveValue('20')
  })
  it('422 對焦到欄位，401 保留輸入並說明原帳號重新登入', async () => {
    const put = vi.spyOn(resultsApi, 'put')
    const invalid = new SheetsApiError(422, 'request.validation_failed')
    invalid.fields = [{ path: '/measurements/0/value', code: 'field.invalid' }]
    put.mockRejectedValueOnce(invalid)
    mount()
    const input = await screen.findByRole('textbox', { name: /長度/ })
    fireEvent.change(input, { target: { value: '20' } })
    fireEvent.click(screen.getByRole('radio', { name: '符合' }))
    fireEvent.click(screen.getByRole('button', { name: '下一項' }))
    await waitForFocus(input)
    expect(input).toHaveValue('20')
    put.mockRejectedValueOnce(new SheetsApiError(401))
    fireEvent.click(screen.getByRole('button', { name: '下一項' }))
    await screen.findByText(/登入已過期/)
    expect(screen.getByText(/以新分頁開啟/)).toBeVisible()
    expect(input).toHaveValue('20')
  })
  it('不適用不接受新的實測值，改回判定時仍保留先前輸入', async () => {
    mount()
    const input = await screen.findByRole('textbox', { name: /長度/ })
    fireEvent.change(input, { target: { value: '20' } })
    fireEvent.click(screen.getByRole('radio', { name: '不適用' }))
    expect(
      screen.queryByRole('textbox', { name: /長度/ }),
    ).not.toBeInTheDocument()
    expect(screen.getByText(/不適用項目免填實測值/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: '符合' }))
    expect(screen.getByRole('textbox', { name: /長度/ })).toHaveValue('20')
  })
  it('離頁保護不捨棄尚未保存的輸入', async () => {
    const router = mount()
    const input = await screen.findByRole('textbox', { name: /長度/ })
    fireEvent.change(input, { target: { value: '20' } })
    await act(() => router.navigate('/elsewhere'))
    fireEvent.click(await screen.findByRole('button', { name: '繼續編輯' }))
    expect(input).toHaveValue('20')
    expect(router.state.location.pathname).toContain('/fill/')
  })
  it('SHT-AC95：一個 PATCH 沿用，保留原有涵蓋並可取消', async () => {
    snapshot.last_photo = {
      id: 'photo-1',
      point_ids: ['point-2'],
      captured_at: null,
    }
    state.photos = [photo({ item_id: 'item-1', point_ids: ['point-2'] })]
    const patch = vi
      .spyOn(evidenceApi, 'updatePhoto')
      .mockImplementation(async (_id, _p, change) => {
        state.photos = state.photos.map((p) => ({
          ...(p as FieldPhoto),
          point_ids: change.point_ids ?? [],
        }))
        snapshot.points[0]!.photo_count = change.point_ids?.includes('point-1')
          ? 1
          : 0
      })
    mount()
    fireEvent.click(
      await screen.findByRole('button', { name: '沿用上一張照片' }),
    )
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1))
    expect(patch.mock.calls[0]![2].point_ids).toEqual(['point-2', 'point-1'])
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: '沿用上一張照片' }),
      ).not.toBeInTheDocument(),
    )
    fireEvent.click(screen.getByRole('button', { name: '取消沿用' }))
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(2))
    expect(patch.mock.calls[1]![2].point_ids).toEqual(['point-2'])
  })
  it('登入過期暫停時說明後續照片會等待，仍保留雙入口', async () => {
    mount()
    await screen.findByRole('heading', { name: '示範長度' })
    act(() => window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT)))
    expect(
      await screen.findByText(/現在加入的照片會先等待/),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '拍照' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '從相簿選擇' })).toBeEnabled()
  })
  it('暫存離開不會靜默丟掉尚未完成送出的日期與代登資訊', async () => {
    const router = mount('/sheets/sheet-1/review')
    const date = await screen.findByLabelText(/實際檢查日/)
    fireEvent.change(date, { target: { value: '2026-12-24' } })
    fireEvent.click(screen.getByRole('button', { name: '暫存離開' }))
    fireEvent.click(await screen.findByRole('button', { name: '繼續編輯' }))
    expect(router.state.location.pathname).toBe('/sheets/sheet-1/review')
    expect(date).toHaveValue('2026-12-24')
  })
  it('完成缺項 409 重讀預檢，與格式錯誤 422 的欄位提示分開', async () => {
    snapshot.progress.complete_count = 2
    const ready = {
      ready: true,
      problems: [],
      summary: {
        point_count: 2,
        answered_count: 2,
        pass_count: 2,
        fail_count: 0,
        na_count: 0,
      },
    }
    const check = vi.mocked(resultsApi.completionCheck)
    check.mockResolvedValue(ready)
    const complete = vi
      .spyOn(sheetsApi, 'complete')
      .mockImplementation(async () => {
        check.mockResolvedValue({
          ...ready,
          ready: false,
          problems: [
            {
              kind: 'photos_insufficient',
              item_id: 'item-1',
              point_id: 'point-1',
              required: 1,
              covered: 0,
            },
          ],
        })
        throw new SheetsApiError(409, 'inspection_task.items_incomplete')
      })
    mount('/sheets/sheet-1/review')
    await screen.findByRole('heading', { name: '完成前，先看一眼' })
    await waitFor(() =>
      expect(
        screen.getByRole('button', {
          name: '完成查驗（還剩 0 項）',
        }),
      ).toBeEnabled(),
    )
    await screen.findByText('符合 0')
    fireEvent.click(
      screen.getByRole('button', { name: '完成查驗（還剩 0 項）' }),
    )
    expect(screen.getByRole('button', { name: '取消' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '確認完成查驗' }))
    await screen.findByText('還有項目沒有填齊，請依完成前檢視補齊。')
    expect(await screen.findByText('照片不足')).toBeInTheDocument()
    expect(complete).toHaveBeenCalledTimes(1)
    expect(complete.mock.calls[0]?.[1]).not.toHaveProperty('actual_inspector')
    expect(screen.getByLabelText(/實際檢查日/)).toBeEnabled()
    expect(document.querySelectorAll('[aria-invalid="true"]')).toHaveLength(0)
  })
  it('內業代填帶 proxy=1 時預設代登，並載入實際檢查人', async () => {
    const fetcher = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ items: [] }))
    mount('/sheets/sheet-1/review?proxy=1')
    expect(
      await screen.findByRole('checkbox', { name: /我替別人登錄/ }),
    ).toBeChecked()
    await waitFor(() =>
      expect(
        fetcher.mock.calls.some(([url]) =>
          String(url).includes('/inspector-candidates'),
        ),
      ).toBe(true),
    )
  })
  it('SHT-AC67/69：實際檢查日與外部代登送到完成端點', async () => {
    snapshot.points[0]!.result = resultFor('10')
    snapshot.points[1]!.result = {
      ...resultFor('10'),
      point_id: 'point-2',
    }
    snapshot.progress.complete_count = 2
    vi.mocked(resultsApi.completionCheck).mockResolvedValue({
      ready: true,
      problems: [],
      summary: {
        point_count: 2,
        answered_count: 2,
        pass_count: 2,
        fail_count: 0,
        na_count: 0,
      },
    })
    const complete = vi
      .spyOn(sheetsApi, 'complete')
      .mockResolvedValue({} as never)
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({ items: [] }),
    )
    mount('/sheets/sheet-1/review')
    const date = await screen.findByLabelText(/實際檢查日/)
    fireEvent.change(date, { target: { value: '2026-12-25' } })
    fireEvent.click(screen.getByRole('checkbox', { name: /我替別人登錄/ }))
    fireEvent.change(screen.getByRole('combobox', { name: /實際檢查人/ }), {
      target: { value: '__external__' },
    })
    fireEvent.change(screen.getByRole('textbox', { name: /外部人員姓名/ }), {
      target: { value: 'DEMO 檢查人' },
    })
    await screen.findByText('符合 2')
    fireEvent.click(
      screen.getByRole('button', { name: '完成查驗（還剩 0 項）' }),
    )
    fireEvent.click(
      await screen.findByRole('button', { name: '確認完成查驗' }),
    )
    await waitFor(() =>
      expect(complete).toHaveBeenCalledWith('sheet-1', {
        inspection_date: '2026-12-25',
        proxy_entry: true,
        actual_inspector_identity_type: 'EXTERNAL',
        actual_inspector: 'DEMO 檢查人',
      }),
    )
  })
})

describe('整合審查回歸', () => {
  it.each([false, true])(
    '文字清空仍能離開，已有草稿 %s 時清除伺服器舊草稿',
    async (existing) => {
      if (existing)
        snapshot.points[0]!.draft = { ...draft(null), comment: null }
      const put = vi.spyOn(draftsApi, 'put')
      const remove = vi.spyOn(draftsApi, 'remove').mockResolvedValue(undefined)
      const router = mount()
      const input = await screen.findByRole('textbox', { name: /長度/ })
      fireEvent.change(input, { target: { value: '12' } })
      fireEvent.change(input, { target: { value: '' } })
      fireEvent.click(screen.getByRole('button', { name: '暫存離開' }))
      await waitFor(() =>
        expect(router.state.location.pathname).toBe('/sheets'),
      )
      expect(put).not.toHaveBeenCalled()
      expect(remove).toHaveBeenCalledTimes(existing ? 1 : 0)
    },
  )
  it('沒有改動時顯示下一項，既有結果不重送', async () => {
    snapshot.points[0]!.result = resultFor('10')
    const put = vi.spyOn(resultsApi, 'put')
    const router = mount()
    fireEvent.click(await screen.findByRole('button', { name: '下一項' }))
    await waitFor(() =>
      expect(router.state.location.pathname).toContain('/fill/point-2'),
    )
    expect(put).not.toHaveBeenCalled()
  })
  it('項目清單能以手機返回鍵回到原項目', async () => {
    const router = mount()
    await screen.findByRole('textbox', { name: /長度/ })
    fireEvent.click(screen.getByRole('button', { name: '項目清單' }))
    await screen.findByRole('heading', { name: '項目清單' })
    await act(() => router.navigate(-1))
    expect(await screen.findByRole('textbox', { name: /長度/ })).toBeVisible()
  })
  it('送出前發現登入者不同，保留輸入且不寫入', async () => {
    vi.mocked(authApi.fetchCurrentUser).mockResolvedValue(
      currentUserFixture({ id: 'another-person' }),
    )
    const put = vi.spyOn(resultsApi, 'put')
    mount()
    const input = await screen.findByRole('textbox', { name: /長度/ })
    fireEvent.change(input, { target: { value: '10' } })
    fireEvent.click(screen.getByRole('radio', { name: '符合' }))
    fireEvent.click(screen.getByRole('button', { name: '下一項' }))
    expect(await screen.findByText(/登入帳號已變更/)).toBeVisible()
    expect(input).toHaveValue('10')
    expect(put).not.toHaveBeenCalled()
  })
})

it('完成回應遺失時重讀已完成狀態，不重送完成', async () => {
  snapshot.points[0]!.result = resultFor('10')
  snapshot.points[1]!.result = {
    ...resultFor('10'),
    point_id: 'point-2',
  }
  snapshot.progress.complete_count = 2
  vi.mocked(resultsApi.completionCheck).mockResolvedValue({
    ready: true,
    problems: [],
    summary: {
      point_count: 2,
      answered_count: 2,
      pass_count: 2,
      fail_count: 0,
      na_count: 0,
    },
  })
  const complete = vi
    .spyOn(sheetsApi, 'complete')
    .mockImplementation(async () => {
      snapshot.status = 'COMPLETED'
      throw new TypeError('response lost')
    })
  const router = mount('/sheets/sheet-1/review')
  await screen.findByText('符合 2')
  fireEvent.click(
    await screen.findByRole('button', {
      name: '完成查驗（還剩 0 項）',
    }),
  )
  fireEvent.click(await screen.findByRole('button', { name: '確認完成查驗' }))
  await waitFor(() => expect(router.state.location.pathname).toBe('/sheets'))
  expect(complete).toHaveBeenCalledTimes(1)
  expect(router.state.location.state.notice).toContain('已完成查驗')
})

describe('FIELDFIX5 現場資料保全', () => {
  it.each(['拍照', '從相簿選擇'])(
    '%s 同步開啟並送草稿，重建仍在原項看到輸入',
    async (label) => {
      const pending = deferred()
      vi.mocked(authApi.fetchCurrentUser).mockImplementation(async () => {
        await pending.promise
        return currentUserFixture({ id: 'person-1' })
      })
      const put = vi
        .spyOn(draftsApi, 'put')
        .mockImplementation(async (_id, pointId, body) => {
          const saved = {
            ...draft(null),
            ...body,
            point_id: pointId,
            version: 1,
          }
          snapshot.points[1]!.draft = saved
          return { data: saved, created: true }
        })
      mount('/sheets/sheet-1/fill/point-2')
      const input = await screen.findByRole('textbox', { name: /備註/ })
      fireEvent.change(input, { target: { value: 'DEMO 未存內容' } })
      fireEvent.click(screen.getByRole('button', { name: label }))
      expect(state.capture).toHaveBeenCalledTimes(1)
      expect(put).not.toHaveBeenCalled()
      await act(async () => pending.resolve())
      await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
      await waitFor(() =>
        expect(screen.getByRole('button', { name: '暫存離開' })).toBeEnabled(),
      )
      cleanup()
      const router = mount('/sheets/sheet-1/fill/point-2')
      expect(await screen.findByRole('textbox', { name: /備註/ })).toHaveValue(
        'DEMO 未存內容',
      )
      expect(router.state.location.pathname).toBe(
        '/sheets/sheet-1/fill/point-2',
      )
    },
  )
  it('背景保存失敗不擋拍照，指出這項還沒存並保留輸入', async () => {
    vi.spyOn(draftsApi, 'put').mockRejectedValue(new TypeError('offline'))
    mount()
    const input = await screen.findByRole('textbox', { name: /長度/ })
    fireEvent.change(input, { target: { value: '-2.5' } })
    fireEvent.click(screen.getByRole('button', { name: '拍照' }))
    expect(state.capture).toHaveBeenCalledTimes(1)
    expect(await screen.findByText(/這一項還沒存/)).toBeVisible()
    expect(input).toHaveValue('-2.5')
    expect(input).toHaveAttribute('inputmode', 'text')
  })
  it.each(['拍照', '從相簿選擇'])(
    '背景暫存等待時仍同步開啟%s',
    async (label) => {
      const gate = deferred()
      const put = vi.spyOn(draftsApi, 'put').mockImplementation(async () => {
        await gate.promise
        return { data: draft(null), created: true }
      })
      mount()
      const input = await screen.findByRole('textbox', { name: /長度/ })
      const button = await screen.findByRole('button', { name: label })
      await waitFor(() => expect(button).toBeEnabled())
      fireEvent.change(input, {
        target: { value: '12' },
      })
      await screen.findByRole('button', { name: '模擬照片傳完' })
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
      fireEvent(document, new Event('visibilitychange'))
      await waitFor(() => expect(put).toHaveBeenCalledOnce())
      expect(button).toBeEnabled()
      try {
        fireEvent.click(button)
        expect(state.capture).toHaveBeenCalledOnce()
      } finally {
        await act(async () => {
          gate.resolve()
          await gate.promise
        })
      }
    },
  )
  it('背景暫存等待時仍接受沿用上一張照片', async () => {
    const gate = deferred()
    const put = vi.spyOn(draftsApi, 'put').mockImplementation(async () => {
      await gate.promise
      return { data: draft(null), created: true }
    })
    snapshot.last_photo = {
      id: 'photo-1',
      point_ids: ['point-2'],
      captured_at: null,
    }
    state.photos = [
      photo({
        id: 'photo-1',
        item_id: 'item-1',
        point_ids: ['point-2'],
      }),
    ]
    const update = vi.spyOn(evidenceApi, 'updatePhoto').mockResolvedValue()
    mount()
    const input = await screen.findByRole('textbox', { name: /長度/ })
    const reuse = await screen.findByRole('button', {
      name: '沿用上一張照片',
    })
    await waitFor(() => expect(reuse).toBeEnabled())
    fireEvent.change(input, {
      target: { value: '12' },
    })
    await screen.findByRole('button', { name: '模擬照片傳完' })
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    fireEvent(document, new Event('visibilitychange'))
    await waitFor(() => expect(put).toHaveBeenCalledOnce())
    expect(reuse).toBeEnabled()
    try {
      fireEvent.click(reuse)
      expect(update).not.toHaveBeenCalled()
      await act(async () => {
        gate.resolve()
        await gate.promise
      })
      await waitFor(() => expect(update).toHaveBeenCalledOnce())
    } finally {
      gate.resolve()
    }
  })
  it('切到背景會送出草稿', async () => {
    const put = vi
      .spyOn(draftsApi, 'put')
      .mockResolvedValue({ data: draft(null), created: true })
    mount()
    const input = await screen.findByRole('textbox', { name: /長度/ })
    fireEvent.change(input, { target: { value: '12' } })
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    fireEvent(document, new Event('visibilitychange'))
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    expect(put.mock.calls[0]![2].measurements).toEqual([
      { field_id: 'length', value: '12' },
    ])
  })
  it.each([false, true])('跨臺灣午夜：日期曾修改 %s', async (touched) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-26T15:59:59Z'))
    try {
      mount('/sheets/sheet-1/review')
      const input = await screen.findByLabelText(/實際檢查日/)
      // 日期更新在 effect 註冊監聽後才能接收真實的回前景事件。
      await flushEffects()
      expect(input).toHaveValue('2026-12-26')
      if (touched) fireEvent.change(input, { target: { value: '2026-12-25' } })
      vi.setSystemTime(new Date('2026-12-26T16:00:01Z'))
      fireEvent(window, new Event('focus'))
      await waitFor(() =>
        expect(input).toHaveValue(touched ? '2026-12-25' : '2026-12-27'),
      )
    } finally {
      vi.useRealTimers()
    }
  })
  it('他人的上一張照片對沒有管理權的人不顯示', async () => {
    snapshot.last_photo = {
      id: 'photo-1',
      point_ids: ['point-2'],
      captured_at: null,
    }
    state.photos = [
      photo({
        item_id: 'item-1',
        point_ids: ['point-2'],
        uploaded_by: { is_me: false, name_zh: 'DEMO' },
      }),
    ]
    mount()
    await screen.findByRole('heading', { name: '示範長度' })
    expect(
      screen.queryByRole('button', { name: '沿用上一張照片' }),
    ).not.toBeInTheDocument()
  })
  it.each([403, 404])('照片沿用 %s 有專屬錯誤', async (status) => {
    snapshot.last_photo = {
      id: 'photo-1',
      point_ids: ['point-2'],
      captured_at: null,
    }
    state.photos = [photo({ item_id: 'item-1', point_ids: ['point-2'] })]
    vi.spyOn(evidenceApi, 'updatePhoto').mockRejectedValue(
      new SheetsApiError(status),
    )
    mount()
    fireEvent.click(
      await screen.findByRole('button', { name: '沿用上一張照片' }),
    )
    await screen.findByText(status === 403 ? /沒有權限修改/ : /找不到這筆資料/)
    expect(screen.queryByText(/請確認連線/)).not.toBeInTheDocument()
  })
  it('沿用與取消沿用以送出前重讀的涵蓋項目增減', async () => {
    snapshot.last_photo = {
      id: 'photo-1',
      point_ids: ['point-2'],
      captured_at: null,
    }
    state.photos = [photo({ item_id: 'item-1', point_ids: ['point-2'] })]
    vi.mocked(evidenceApi.fetchFieldPhotos).mockResolvedValue([
      photo({ item_id: 'item-1', point_ids: ['point-2', 'concurrent-point'] }),
    ])
    const patch = vi.spyOn(evidenceApi, 'updatePhoto').mockResolvedValue()
    mount()
    fireEvent.click(
      await screen.findByRole('button', { name: '沿用上一張照片' }),
    )
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1))
    expect(patch.mock.calls[0]![2].point_ids).toEqual([
      'point-2',
      'concurrent-point',
      'point-1',
    ])
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '取消沿用' })).toBeEnabled(),
    )
    vi.mocked(evidenceApi.fetchFieldPhotos).mockResolvedValue([
      photo({
        item_id: 'item-1',
        point_ids: ['point-2', 'concurrent-point', 'point-1', 'newer-point'],
      }),
    ])
    fireEvent.click(screen.getByRole('button', { name: '取消沿用' }))
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(2))
    expect(patch.mock.calls[1]![2].point_ids).toEqual([
      'point-2',
      'concurrent-point',
      'newer-point',
    ])
  })
  it('預檢缺少項目識別時指出問題種類與可走的清單', async () => {
    snapshot.points.forEach((p) => {
      p.result = { ...resultFor('10'), point_id: p.point_id }
      p.photo_count = 1
    })
    snapshot.progress.complete_count = 2
    vi.mocked(resultsApi.completionCheck).mockResolvedValue({
      ready: false,
      problems: [
        { kind: 'end_before_start', item_id: 'item-1', point_id: null },
      ],
      summary: {
        point_count: 2,
        answered_count: 2,
        pass_count: 2,
        fail_count: 0,
        na_count: 0,
      },
    })
    mount('/sheets/sheet-1/fill/point-2')
    fireEvent.click(await screen.findByRole('button', { name: '完成查驗' }))
    expect(
      await screen.findByText(/結束早於開始，請核對日期與時間/),
    ).toBeVisible()
    expect(screen.getByRole('button', { name: '項目清單' })).toBeEnabled()
  })
})

it('寫入逾時不確定成功與否，保留輸入且解除所有導航鎖', async () => {
  vi.spyOn(draftsApi, 'put').mockRejectedValue(new SheetsTimeoutError('PUT'))
  const router = mount()
  const input = await screen.findByRole('textbox', { name: /長度/ })
  fireEvent.change(input, { target: { value: '12' } })
  fireEvent.click(screen.getByRole('button', { name: '下一項' }))
  expect(
    await screen.findByText('還不確定有沒有存成功，請重新載入確認'),
  ).toBeVisible()
  expect(input).toHaveValue('12')
  expect(screen.getByRole('button', { name: '項目清單' })).toBeEnabled()
  expect(screen.getByRole('button', { name: '暫存離開' })).toBeEnabled()
  await act(() => router.navigate('/elsewhere'))
  fireEvent.click(await screen.findByRole('button', { name: '繼續編輯' }))
  expect(input).toHaveValue('12')
})
it('結果逾時後重讀確認成功，下一次編輯改用新版本', async () => {
  snapshot.points[0]!.result = { ...resultFor('10'), revision: 1 }
  const put = vi
    .spyOn(resultsApi, 'put')
    .mockImplementationOnce(async (_id, _pointId, body) => {
      const saved = {
        ...resultFor(body.measurements?.[0]?.value ?? ''),
        revision: 2,
      }
      snapshot.points[0]!.result = saved
      throw new SheetsTimeoutError('PUT')
    })
  const router = mount()
  const input = await screen.findByRole('textbox', { name: /長度/ })
  fireEvent.change(input, { target: { value: '12' } })
  fireEvent.click(screen.getByRole('button', { name: '下一項' }))
  await screen.findByText('還不確定有沒有存成功，請重新載入確認')
  put.mockRejectedValueOnce(
    new SheetsApiError(409, 'inspection_result.revision_conflict'),
  )
  fireEvent.click(screen.getByRole('button', { name: '下一項' }))
  // 重讀已確認同一內容，不需再做二選一。
  await waitFor(() =>
    expect(
      screen.queryByRole('group', {
        name: '兩份填寫內容',
      }),
    ).toBeNull(),
  )
  expect(input).toHaveValue('12')
  fireEvent.click(screen.getByRole('button', { name: '下一項' }))
  await screen.findByRole('heading', { name: '第二項' })
  expect(put).toHaveBeenCalledTimes(2)

  await act(() => router.navigate('/sheets/sheet-1/fill/point-1'))
  const restoredInput = await screen.findByRole('textbox', { name: /長度/ })
  expect(restoredInput).toHaveValue('12')
  fireEvent.change(restoredInput, { target: { value: '13' } })
  put.mockImplementationOnce(async (_id, _pointId, body) => {
    expect(body.expected_revision).toBe(2)
    const saved = { ...resultFor('13'), revision: 3 }
    snapshot.points[0]!.result = saved
    return { data: saved, created: false }
  })
  fireEvent.click(screen.getByRole('button', { name: '下一項' }))
  await screen.findByRole('heading', { name: '第二項' })
  expect(put).toHaveBeenCalledTimes(3)
})
it('拍照自動草稿已填齊時，下一項仍會正式送出結果', async () => {
  snapshot.points[0]!.draft = { ...draft('PASS'), severity: null }
  const put = vi.spyOn(resultsApi, 'put').mockImplementation(async () => {
    snapshot.points[0]!.draft = null
    snapshot.points[0]!.result = resultFor('10')
    return { data: resultFor('10'), created: true }
  })
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '下一項' }))
  await screen.findByRole('heading', { name: '第二項' })
  expect(put).toHaveBeenCalledTimes(1)
})
it('有照片管理權可沿用他人的上一張照片', async () => {
  vi.mocked(fieldLegacyApi.fetchFieldWorkflowPermissions).mockResolvedValue({
    viewer_permission_codes: ['evidence.manage'],
  })
  snapshot.last_photo = {
    id: 'photo-1',
    point_ids: ['point-2'],
    captured_at: null,
  }
  state.photos = [
    photo({
      item_id: 'item-1',
      point_ids: ['point-2'],
      uploaded_by: { is_me: false, name_zh: 'DEMO' },
    }),
  ]
  mount()
  expect(
    await screen.findByRole('button', { name: '沿用上一張照片' }),
  ).toBeVisible()
})

it('按拍照後網路尚未回應便重建，仍回原項並恢復未存輸入', async () => {
  const pending = deferred()
  vi.mocked(authApi.fetchCurrentUser).mockImplementation(async () => {
    await pending.promise
    return currentUserFixture({ id: 'person-1' })
  })
  vi.spyOn(draftsApi, 'put').mockResolvedValue({
    data: draft(null),
    created: true,
  })
  mount('/sheets/sheet-1/fill/point-1')
  const input = await screen.findByRole('textbox', { name: /長度/ })
  fireEvent.change(input, { target: { value: '-12.5' } })
  fireEvent.click(screen.getByRole('radio', { name: '不符合' }))
  fireEvent.click(screen.getByRole('button', { name: '拍照' }))
  expect(state.capture).toHaveBeenCalledOnce()
  cleanup()
  const router = mount('/sheets/sheet-1/fill/point-1')
  expect(await screen.findByRole('textbox', { name: /長度/ })).toHaveValue(
    '-12.5',
  )
  expect(screen.getByRole('radio', { name: '不符合' })).toBeChecked()
  expect(router.state.location.pathname).toBe('/sheets/sheet-1/fill/point-1')
  await act(async () => pending.resolve())
})
it('重建帶回的舊版本不能蓋掉其他人剛存的內容', async () => {
  const put = vi.spyOn(resultsApi, 'put')
  mount()
  const input = await screen.findByRole('textbox', { name: /長度/ })
  fireEvent.change(input, { target: { value: '20' } })
  fireEvent.click(screen.getByRole('radio', { name: '符合' }))
  cleanup()
  snapshot.points[0]!.result = { ...resultFor('15'), revision: 4 }
  mount()
  expect(await screen.findByRole('textbox', { name: /長度/ })).toHaveValue(
    '20',
  )
  fireEvent.click(screen.getByRole('button', { name: '下一項' }))
  const comparison = await screen.findByRole('group', {
    name: '兩份填寫內容',
  })
  expect(comparison).toHaveTextContent('15')
  expect(comparison).toHaveTextContent('20')
  expect(put).not.toHaveBeenCalled()
})

it('明確按捨棄變更時刪除未存備份', async () => {
  const router = mount()
  const input = await screen.findByRole('textbox', { name: /長度/ })
  fireEvent.change(input, { target: { value: '20' } })
  await act(() => router.navigate('/elsewhere'))
  fireEvent.click(await screen.findByRole('button', { name: '捨棄變更' }))
  await screen.findByRole('heading', { name: '其他頁' })
  cleanup()
  mount()
  expect(await screen.findByRole('textbox', { name: /長度/ })).toHaveValue('')
})

describe('FIELDFIX8 回歸', () => {
  it.each([false, true])(
    '草稿基準未知但伺服器已無草稿，重建 %s 仍能送出',
    async (rebuild) => {
      snapshot.points[0]!.result = { ...resultFor('15'), revision: 4 }
      sessionStorage.setItem(
        'inspectflow.field.draft-bases:person-1:sheet-1',
        JSON.stringify({ 'point-1': 'unknown' }),
      )
      const put = vi
        .spyOn(resultsApi, 'put')
        .mockImplementation(async (_id, _point, body) => {
          const result = {
            ...resultFor(body.measurements![0]!.value),
            revision: 5,
          }
          snapshot.points[0]!.result = result
          return { data: result, created: false }
        })
      const router = mount()
      await screen.findByRole('textbox', { name: /長度/ })
      if (rebuild) {
        await act(() => router.navigate('/elsewhere'))
        await act(() => router.navigate('/sheets/sheet-1/fill/point-1'))
      }
      const input = await screen.findByRole('textbox', { name: /長度/ })
      fireEvent.change(input, { target: { value: '' } })
      fireEvent.change(input, { target: { value: '20' } })
      fireEvent.click(screen.getByRole('button', { name: '下一項' }))
      await waitFor(() => expect(put).toHaveBeenCalledOnce())
      expect(put.mock.calls[0]![2].expected_revision).toBe(4)
      expect(put.mock.calls[0]![2].measurements).toContainEqual({
        field_id: 'length',
        value: '20',
      })
      expect(screen.queryByText('這一項還沒存')).toBeNull()
    },
  )
  it('刪除草稿帶目前版本，409 後重讀並讓使用者重新選擇', async () => {
    snapshot.points[0]!.draft = {
      ...draft('PASS'),
      version: 7,
      measurements: [{ field_id: 'length', value: '12' }],
    }
    const remove = vi
      .spyOn(draftsApi, 'remove')
      .mockImplementationOnce(async () => {
        snapshot.points[0]!.draft = {
          ...draft('PASS'),
          version: 8,
          measurements: [{ field_id: 'length', value: '13' }],
        }
        throw new SheetsApiError(409, 'result_draft.version_conflict')
      })
    mount()
    const input = await screen.findByRole('textbox', { name: /長度/ })
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.click(screen.getByRole('radio', { name: '符合' }))
    // 完全清空可由清單暫存判斷；此處明確採對方，核對刪除 CAS。
    snapshot.points[0]!.result = { ...resultFor('15'), revision: 4 }
    fireEvent.click(screen.getByRole('button', { name: '模擬照片傳完' }))
    await waitFor(() => expect(fieldApi.get).toHaveBeenCalledTimes(2))
    fireEvent.click(screen.getByRole('button', { name: '下一項' }))
    await screen.findByRole('button', { name: '用我填的' })
    fireEvent.click(screen.getByRole('button', { name: '用對方的' }))
    await screen.findByText('內容又變了，請再看一次並重新選擇。')
    expect(remove.mock.calls[0]?.[2]).toEqual({ expected_version: 7 })
    expect(input).toHaveValue('')
    expect(
      screen.getByRole('group', { name: '兩份填寫內容' }),
    ).toHaveTextContent('13')
  })
  it('同一頁返回前景後離開再進，不誤報相機照片遺失', async () => {
    const router = mount()
    fireEvent.click(await screen.findByRole('button', { name: '拍照' }))
    fireEvent.focus(window)
    await act(() => router.navigate('/elsewhere'))
    await act(() => router.navigate('/sheets/sheet-1/fill/point-1'))
    await screen.findByRole('button', { name: '拍照' })
    expect(screen.queryByText('剛才的照片沒有存到，請再拍一次。')).toBeNull()
  })
})

it.each([false, true])(
  '同事改結果後清空重填，明確選擇後可送出；重建 %s',
  async (rebuild) => {
    snapshot.points[0]!.result = { ...resultFor('10'), revision: 1 }
    const baseline = answerFrom(snapshot.points[0]!)
    const put = vi
      .spyOn(resultsApi, 'put')
      .mockImplementation(async (_id, _point, body) => {
        const result = {
          ...resultFor(body.measurements![0]!.value),
          revision: 5,
        }
        snapshot.points[0]!.result = result
        return { data: result, created: false }
      })
    if (rebuild) {
      sessionStorage.setItem(
        'inspectflow.field.unsaved:person-1:sheet-1',
        JSON.stringify({
          'point-1': {
            baseline,
            generation: 1,
            resultRevision: 1,
            draftVersion: null,
            value: { ...baseline, measurements: { length: '12' } },
          },
        }),
      )
      sessionStorage.setItem(
        'inspectflow.field.draft-bases:person-1:sheet-1',
        JSON.stringify({ 'point-1': 'unknown' }),
      )
      snapshot.points[0]!.result = { ...resultFor('15'), revision: 4 }
    }
    mount()
    const input = await screen.findByRole('textbox', { name: /長度/ })
    if (!rebuild) {
      fireEvent.change(input, { target: { value: '12' } })
      snapshot.points[0]!.result = { ...resultFor('15'), revision: 4 }
      fireEvent.click(screen.getByRole('button', { name: '模擬照片傳完' }))
      await waitFor(() => expect(fieldApi.get).toHaveBeenCalledTimes(2))
    }
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.change(input, { target: { value: '20' } })
    fireEvent.click(screen.getByRole('button', { name: '下一項' }))
    const comparison = await screen.findByRole('group', {
      name: '兩份填寫內容',
    })
    expect(comparison).toHaveTextContent('15')
    expect(comparison).toHaveTextContent('20')
    expect(put).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '用我填的' }))
    await waitFor(() => expect(put).toHaveBeenCalledOnce())
    expect(put.mock.calls[0]![2].expected_revision).toBe(4)
    expect(put.mock.calls[0]![2].measurements).toContainEqual({
      field_id: 'length',
      value: '20',
    })
    await waitFor(() => expect(screen.queryByText('這一項還沒存')).toBeNull())
  },
)

it('草稿 409 重讀後重建，仍比較新草稿並保留原始寫入版本', async () => {
  snapshot.points[0]!.result = { ...resultFor('15'), revision: 4 }
  snapshot.points[0]!.draft = {
    ...draft('PASS'),
    version: 7,
    measurements: [{ field_id: 'length', value: '12' }],
  }
  const save = vi.spyOn(draftsApi, 'put').mockImplementationOnce(async () => {
    snapshot.points[0]!.draft = {
      ...draft('PASS'),
      version: 8,
      measurements: [{ field_id: 'length', value: '13' }],
    }
    throw new SheetsApiError(409, 'result_draft.version_conflict')
  })
  const remove = vi.spyOn(draftsApi, 'remove')
  mount()
  fireEvent.change(await screen.findByRole('textbox', { name: /長度/ }), {
    target: { value: '' },
  })
  fireEvent.click(screen.getByRole('button', { name: '下一項' }))
  await screen.findByRole('group', { name: '兩份填寫內容' })
  const saved = JSON.parse(
    sessionStorage.getItem('inspectflow.field.unsaved:person-1:sheet-1')!,
  )
  expect(saved['point-1'].draftVersion).toBe(7)
  cleanup()
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '下一項' }))
  const comparison = await screen.findByRole('group', { name: '兩份填寫內容' })
  expect(comparison).toHaveTextContent('13')
  expect(save).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: '用對方的' }))
  await waitFor(() =>
    expect(
      screen.queryByRole('group', {
        name: '兩份填寫內容',
      }),
    ).toBeNull(),
  )
  expect(remove).not.toHaveBeenCalled()
  expect(snapshot.points[0]!.draft?.version).toBe(8)
})

/** 以背景重讀形成兩份不同內容，保留尚未選擇的對照。 */
async function openUnchosenComparison() {
  const router = mount()
  const input = await screen.findByRole('textbox', { name: /長度/ })
  fireEvent.change(input, { target: { value: '12' } })
  fireEvent.click(screen.getByRole('radio', { name: '符合' }))
  snapshot.points[0]!.result = { ...resultFor('15'), revision: 4 }
  fireEvent.click(screen.getByRole('button', { name: '模擬照片傳完' }))
  await waitFor(() => expect(fieldApi.get).toHaveBeenCalledTimes(2))
  fireEvent.click(screen.getByRole('button', { name: '下一項' }))
  const comparison = await screen.findByRole('group', {
    name: '兩份填寫內容',
  })
  return { router, input, comparison }
}

it.each(['next', 'save', 'finish'] as const)(
  '未選對照時 %s 不送出或離開，重複操作仍捲回並提示',
  async (action) => {
    const put = vi.spyOn(resultsApi, 'put')
    const draftPut = vi.spyOn(draftsApi, 'put')
    const remove = vi.spyOn(draftsApi, 'remove')
    const complete = vi.spyOn(sheetsApi, 'complete')
    const { router, input, comparison } = await openUnchosenComparison()
    // 即使改成與對方相同，也不能把一般儲存當成已明確選擇。
    fireEvent.change(input, { target: { value: '15' } })
    const panel = comparison.closest('[tabindex="-1"]') as HTMLElement
    const scroll = vi.fn()
    Object.defineProperty(panel, 'scrollIntoView', {
      configurable: true,
      value: scroll,
    })
    const label =
      action === 'next'
        ? '下一項'
        : action === 'save'
          ? '暫存離開'
          : /完成查驗/
    for (let repeat = 0; repeat < 2; repeat++) {
      fireEvent.click(screen.getByRole('button', { name: label }))
      await screen.findByText('請先選一份', { exact: true })
      await waitForFocus(panel)
      await waitFor(() => expect(scroll).toHaveBeenCalledTimes(repeat + 1))
    }
    expect(router.state.location.pathname).toBe('/sheets/sheet-1/fill/point-1')
    expect(input).toHaveValue('15')
    expect(comparison).toBeVisible()
    expect(put).not.toHaveBeenCalled()
    expect(draftPut).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    expect(complete).not.toHaveBeenCalled()
  },
)

it('未選對照即使沒有本機編輯，站內離開與重新整理仍有保護', async () => {
  snapshot.points[0]!.result = { ...resultFor('15'), revision: 4 }
  snapshot.points[0]!.draft = { ...draft('PASS'), version: 7 }
  const router = mount()
  fireEvent.click(await screen.findByRole('button', { name: '下一項' }))
  await screen.findByRole('group', { name: '兩份填寫內容' })
  const refresh = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(refresh)
  expect(refresh.defaultPrevented).toBe(true)
  await act(() => router.navigate('/elsewhere'))
  expect(await screen.findByText('有尚未儲存的變更')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
  expect(router.state.location.pathname).toBe('/sheets/sheet-1/fill/point-1')
  expect(screen.getByRole('group', { name: '兩份填寫內容' })).toBeVisible()
})

it('清空草稿遇 409 current:null 視為已刪除，重讀同事結果後可下一項', async () => {
  snapshot.points[0]!.draft = {
    ...draft(null),
    version: 7,
    comment: '',
    measurements: [],
  }
  const put = vi.spyOn(resultsApi, 'put')
  const draftPut = vi.spyOn(draftsApi, 'put')
  const remove = vi.spyOn(draftsApi, 'remove').mockImplementation(async () => {
    snapshot.points[0]!.draft = null
    snapshot.points[0]!.result = { ...resultFor('15'), revision: 4 }
    throw Object.assign(
      new SheetsApiError(409, 'result_draft.version_conflict'),
      {
        current: null,
      },
    )
  })
  mount()
  const input = await screen.findByRole('textbox', { name: /長度/ })
  fireEvent.change(input, { target: { value: '1' } })
  fireEvent.change(input, { target: { value: '' } })
  fireEvent.click(screen.getByRole('button', { name: '下一項' }))
  await screen.findByRole('heading', { name: '第二項' })
  expect(remove).toHaveBeenCalledExactlyOnceWith('sheet-1', 'point-1', {
    expected_version: 7,
  })
  expect(put).not.toHaveBeenCalled()
  expect(draftPut).not.toHaveBeenCalled()
  expect(screen.queryByRole('group', { name: '兩份填寫內容' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '上一項' }))
  expect(await screen.findByRole('textbox', { name: /長度/ })).toHaveValue(
    '15',
  )
})

it('選用對方時刪草稿遇 409 current:null，不再開空白對照', async () => {
  snapshot.points[0]!.result = { ...resultFor('15'), revision: 4 }
  snapshot.points[0]!.draft = { ...draft('PASS'), version: 7 }
  const put = vi.spyOn(resultsApi, 'put')
  const remove = vi.spyOn(draftsApi, 'remove').mockImplementation(async () => {
    snapshot.points[0]!.draft = null
    snapshot.points[0]!.result = { ...resultFor('16'), revision: 5 }
    throw Object.assign(
      new SheetsApiError(409, 'result_draft.version_conflict'),
      {
        current: null,
      },
    )
  })
  mount()
  const input = await screen.findByRole('textbox', { name: /長度/ })
  fireEvent.change(input, { target: { value: '20' } })
  fireEvent.click(screen.getByRole('button', { name: '下一項' }))
  await screen.findByRole('group', { name: '兩份填寫內容' })
  fireEvent.click(screen.getByRole('button', { name: '用對方的' }))
  await waitFor(() => expect(input).toHaveValue('16'))
  expect(remove).toHaveBeenCalledExactlyOnceWith('sheet-1', 'point-1', {
    expected_version: 7,
  })
  expect(put).not.toHaveBeenCalled()
  expect(screen.queryByRole('group', { name: '兩份填寫內容' })).toBeNull()
  expect(screen.queryByText('內容又變了，請再看一次並重新選擇。')).toBeNull()
})

it('最後一項填齊當下就顯示已填齊，不必離項；慢回應仍標示待儲存', async () => {
  snapshot.points = [{ ...point, photo_count: 1 }]
  snapshot.progress.point_count = 1
  const gate = deferred()
  vi.spyOn(resultsApi, 'put').mockImplementation(async () => {
    await gate.promise
    snapshot.points[0]!.result = resultFor('10')
    snapshot.progress.complete_count = 1
    return { data: resultFor('10'), created: true }
  })
  const router = mount('/sheets/sheet-1/fill/point-1')
  fireEvent.change(await screen.findByRole('textbox', { name: /長度/ }), {
    target: { value: '10' },
  })
  fireEvent.click(screen.getByRole('radio', { name: '符合' }))
  expect(screen.getByText(/第 1／1 項/)).toHaveTextContent(/已填齊\s*1\s*項/)
  expect(screen.getByRole('button', { name: '完成查驗' })).toHaveClass(
    'btn-primary',
  )
  expect(screen.getByText(/輸入會先暫存/)).toBeVisible()
  expect(router.state.location.pathname).toBe('/sheets/sheet-1/fill/point-1')
  await act(async () => {
    gate.resolve()
  })
})

it('確認框具名核對日期、檢查人、照片與不符合數，並可就地改日期', async () => {
  snapshot.points.forEach((p) => {
    p.result = { ...resultFor('10'), point_id: p.point_id }
    p.photo_count = 1
  })
  snapshot.photo_count = 3
  snapshot.progress.complete_count = 2
  vi.mocked(resultsApi.completionCheck).mockResolvedValue({
    ready: true,
    problems: [],
    summary: {
      point_count: 2,
      answered_count: 2,
      pass_count: 2,
      fail_count: 0,
      na_count: 0,
    },
  })
  const complete = vi
    .spyOn(sheetsApi, 'complete')
    .mockResolvedValue({} as never)
  mount('/sheets/sheet-1/review')
  const dateInput = await screen.findByLabelText(/實際檢查日/)
  // 完成前預檢是非同步的：按鈕在預檢回來前就能按，但那時會走補項流程、
  // 不開確認框。要等預檢結果顯示（符合 2）才算「預檢完成」再按。
  await screen.findByText('符合 2')
  fireEvent.change(dateInput, { target: { value: '2026-12-25' } })
  fireEvent.click(
    screen.getByRole('button', { name: '完成查驗（還剩 0 項）' }),
  )
  const dialog = screen.getByRole('dialog', { name: '確認完成這張查驗單？' })
  expect(within(dialog).getByLabelText(/實際檢查日/)).toHaveValue('2026-12-25')
  expect(within(dialog).getByText(/檢查人：目前登入者/)).toBeVisible()
  expect(within(dialog).getByText('照片 3 張')).toBeVisible()
  expect(within(dialog).getByText('不符合 0 項')).toBeVisible()
  fireEvent.change(within(dialog).getByLabelText(/實際檢查日/), {
    target: { value: '2026-12-24' },
  })
  fireEvent.click(within(dialog).getByRole('button', { name: '確認完成查驗' }))
  await waitFor(() =>
    expect(complete).toHaveBeenCalledWith('sheet-1', {
      inspection_date: '2026-12-24',
      proxy_entry: false,
    }),
  )
})

describe('預檢未回來就按完成', () => {
  beforeEach(() => {
    vi.mocked(resultsApi.completionCheck).mockClear()
  })
  const READY = {
    ready: true,
    problems: [],
    summary: {
      point_count: 2,
      answered_count: 2,
      pass_count: 2,
      fail_count: 0,
      na_count: 0,
    },
  }
  function gateCheck() {
    let release!: (value: unknown) => void
    const gate = new Promise((resolve) => {
      release = resolve
    })
    vi.mocked(resultsApi.completionCheck).mockImplementation(
      () => gate as never,
    )
    return release
  }
  function fillAll() {
    snapshot.points.forEach((p) => {
      p.result = { ...resultFor('10'), point_id: p.point_id }
      p.photo_count = 1
    })
    snapshot.progress.complete_count = 2
  }
  /** 頁面自己的預檢在畫面出現後才發出；先等它，才是「等待中」再按。 */
  const pagePrecheckSent = () =>
    waitFor(() => expect(resultsApi.completionCheck).toHaveBeenCalled())
  const finishButton = () =>
    screen.getByRole('button', { name: '完成查驗（還剩 0 項）' })

  it('重新預檢通過後直接開確認框，等待中按鈕進行中且不重複送出', async () => {
    fillAll()
    const release = gateCheck()
    mount('/sheets/sheet-1/review')
    await pagePrecheckSent()
    await screen.findByLabelText(/實際檢查日/)
    fireEvent.click(finishButton())
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(finishButton()).toBeDisabled())
    expect(screen.getByText('正在確認可否完成…')).toBeInTheDocument()
    const calls = vi.mocked(resultsApi.completionCheck).mock.calls.length
    fireEvent.click(finishButton())
    expect(vi.mocked(resultsApi.completionCheck).mock.calls).toHaveLength(
      calls,
    )
    release(READY)
    // 不必再按一次。
    expect(
      await screen.findByRole('dialog', { name: '確認完成這張查驗單？' }),
    ).toBeVisible()
    expect(screen.queryByText('正在確認可否完成…')).toBeNull()
  })

  it('預檢未通過仍走補項流程，不開確認框', async () => {
    fillAll()
    const release = gateCheck()
    const router = mount('/sheets/sheet-1/review')
    await pagePrecheckSent()
    await screen.findByLabelText(/實際檢查日/)
    fireEvent.click(finishButton())
    release({
      ready: false,
      problems: [
        { kind: 'result_missing', item_id: 'item-1', point_id: 'point-1' },
      ],
      summary: { ...READY.summary, answered_count: 1, pass_count: 1 },
    })
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        '/sheets/sheet-1/fill/point-1',
      ),
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('等待期間離開檢視頁，舊回應不得開確認框', async () => {
    fillAll()
    const release = gateCheck()
    const router = mount('/sheets/sheet-1/review')
    await pagePrecheckSent()
    await screen.findByLabelText(/實際檢查日/)
    fireEvent.click(finishButton())
    await act(() => router.navigate('/sheets/sheet-1/fill/point-1'))
    release(READY)
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    // 回到檢視頁後也不會被舊回應補開。
    await act(() => router.navigate('/sheets/sheet-1/review'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  /** 依呼叫順序各自控制回應的預檢：第 n 次呼叫由第 n 個 release 放行。 */
  function sequencedChecks() {
    const releases: ((value: unknown) => void)[] = []
    vi.mocked(resultsApi.completionCheck).mockImplementation(
      () =>
        new Promise((resolve) => {
          releases.push(resolve)
        }) as never,
    )
    return releases
  }

  it('交錯回應：新的不通過先到、舊的通過後到，不得開框也不得蓋掉新結果', async () => {
    fillAll()
    const releases = sequencedChecks()
    const router = mount('/sheets/sheet-1/review')
    await pagePrecheckSent()
    await screen.findByLabelText(/實際檢查日/)
    fireEvent.click(finishButton())
    // 已有進行中的預檢，早按不另外發請求。
    expect(releases).toHaveLength(1)
    // 使用者另按「重新載入完成前檢視」＝較新的請求。
    fireEvent.click(screen.getByRole('button', { name: '重新載入完成前檢視' }))
    await waitFor(() => expect(releases).toHaveLength(2))
    const notReady = {
      ready: false,
      problems: [
        { kind: 'result_missing', item_id: 'item-1', point_id: 'point-1' },
      ],
      summary: { ...READY.summary, answered_count: 1, pass_count: 1 },
    }
    releases[1](notReady)
    // 不通過的結果走補項流程，會再發一次預檢；一併以不通過放行。
    await waitFor(() => expect(releases).toHaveLength(3))
    releases[2](notReady)
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        '/sheets/sheet-1/fill/point-1',
      ),
    )
    releases[0](READY)
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('較舊的預檢回應晚到：不蓋掉較新的不通過結果', async () => {
    fillAll()
    const releases = sequencedChecks()
    const router = mount('/sheets/sheet-1/review')
    await pagePrecheckSent()
    await screen.findByLabelText(/實際檢查日/)
    fireEvent.click(screen.getByRole('button', { name: '重新載入完成前檢視' }))
    await waitFor(() => expect(releases).toHaveLength(2))
    const notReady = {
      ready: false,
      problems: [
        { kind: 'result_missing', item_id: 'item-1', point_id: 'point-1' },
      ],
      summary: { ...READY.summary, answered_count: 1, pass_count: 1 },
    }
    releases[1](notReady)
    await screen.findByText('符合 2')
    releases[0](READY)
    await act(async () => {
      await Promise.resolve()
    })
    // 目前有效的結果仍是不通過：按完成走補項流程，不直接開確認框。
    fireEvent.click(finishButton())
    await waitFor(() => expect(releases.length).toBeGreaterThan(2))
    releases[releases.length - 1](notReady)
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        '/sheets/sheet-1/fill/point-1',
      ),
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('較舊的不通過晚到：不關掉較新結果已開啟的確認框', async () => {
    fillAll()
    const releases = sequencedChecks()
    mount('/sheets/sheet-1/review')
    await pagePrecheckSent()
    await screen.findByLabelText(/實際檢查日/)
    fireEvent.click(finishButton())
    fireEvent.click(screen.getByRole('button', { name: '重新載入完成前檢視' }))
    await waitFor(() => expect(releases.length).toBeGreaterThan(1))
    // 重新載入可能連帶多發一次；只放行最新的，載入時那次留到最後。
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    releases[releases.length - 1](READY)
    await screen.findByRole('dialog', { name: '確認完成這張查驗單？' })
    releases[0]({
      ready: false,
      problems: [
        { kind: 'result_missing', item_id: 'item-1', point_id: 'point-1' },
      ],
      summary: { ...READY.summary, answered_count: 1, pass_count: 1 },
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(
      screen.getByRole('dialog', { name: '確認完成這張查驗單？' }),
    ).toBeVisible()
  })

  it('等待中改了完成日期，用目前輸入驗證；有效就直接開框並帶新日期', async () => {
    fillAll()
    const release = gateCheck()
    mount('/sheets/sheet-1/review')
    await pagePrecheckSent()
    const date = await screen.findByLabelText(/實際檢查日/)
    fireEvent.click(finishButton())
    fireEvent.change(date, { target: { value: '2026-12-24' } })
    release(READY)
    const dialog = await screen.findByRole('dialog', {
      name: '確認完成這張查驗單？',
    })
    expect(within(dialog).getByLabelText(/實際檢查日/)).toHaveValue(
      '2026-12-24',
    )
  })

  it('等待中把日期改成無效值：回應後不開框，顯示欄位錯誤', async () => {
    fillAll()
    const release = gateCheck()
    mount('/sheets/sheet-1/review')
    await pagePrecheckSent()
    const date = await screen.findByLabelText(/實際檢查日/)
    fireEvent.click(finishButton())
    fireEvent.change(date, { target: { value: '2999-01-01' } })
    release(READY)
    await screen.findByText('符合 2')
    await waitFor(() => expect(finishButton()).toBeEnabled())
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('等待中勾代登、選外部人員並填姓名：預檢通過直接開框且帶新姓名', async () => {
    fillAll()
    const release = gateCheck()
    mount('/sheets/sheet-1/review')
    await pagePrecheckSent()
    await screen.findByLabelText(/實際檢查日/)
    fireEvent.click(finishButton())
    fireEvent.click(screen.getByLabelText(/我替別人登錄/))
    fireEvent.change(screen.getByLabelText(/實際檢查人/), {
      target: { value: '__external__' },
    })
    fireEvent.change(await screen.findByLabelText(/外部人員姓名/), {
      target: { value: '王小明' },
    })
    release(READY)
    const dialog = await screen.findByRole('dialog', {
      name: '確認完成這張查驗單？',
    })
    expect(within(dialog).getByLabelText(/外部人員姓名/)).toHaveValue('王小明')
  })

  it('等待中勾代登但沒選人：預檢通過也不開框，顯示欄位錯誤', async () => {
    fillAll()
    const release = gateCheck()
    mount('/sheets/sheet-1/review')
    await pagePrecheckSent()
    await screen.findByLabelText(/實際檢查日/)
    fireEvent.click(finishButton())
    fireEvent.click(screen.getByLabelText(/我替別人登錄/))
    release(READY)
    await screen.findByText('符合 2')
    await waitFor(() =>
      expect(
        document.getElementById('/actual_inspector_project_member_id-error'),
      ).not.toBeNull(),
    )
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(finishButton()).toBeEnabled()
  })

  it('等待中登入逾時：回應後不開框', async () => {
    fillAll()
    const release = gateCheck()
    mount('/sheets/sheet-1/review')
    await pagePrecheckSent()
    await screen.findByLabelText(/實際檢查日/)
    fireEvent.click(finishButton())
    act(() => {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT))
    })
    release(READY)
    await screen.findByText('符合 2')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('等待中重讀後單據變成唯讀（失去填寫權限）：回應後不開框', async () => {
    fillAll()
    const release = gateCheck()
    mount('/sheets/sheet-1/review')
    await pagePrecheckSent()
    await screen.findByLabelText(/實際檢查日/)
    fireEvent.click(finishButton())
    snapshot.allowed_actions = snapshot.allowed_actions.filter(
      (action) => action !== 'fill',
    )
    fireEvent.click(screen.getByRole('button', { name: '模擬照片傳完' }))
    // 照片傳完會在 100ms 後合併重讀；等重讀完成再放行預檢。
    await waitFor(() =>
      expect(vi.mocked(fieldApi.get).mock.calls.length).toBeGreaterThan(1),
    )
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    release(READY)
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('進行中的預檢不是自己發的（頁面載入時那次）失敗：立刻恢復並請再按，不等逾時', async () => {
    fillAll()
    const rejects: ((reason: unknown) => void)[] = []
    vi.mocked(resultsApi.completionCheck).mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejects.push(reject)
        }) as never,
    )
    mount('/sheets/sheet-1/review')
    await pagePrecheckSent()
    await screen.findByLabelText(/實際檢查日/)
    fireEvent.click(finishButton())
    expect(rejects).toHaveLength(1)
    await waitFor(() => expect(finishButton()).toBeDisabled())
    rejects[0](new Error('network'))
    expect(
      await screen.findByText(/無法確認可否完成，請再按一次/),
    ).toBeInTheDocument()
    await waitFor(() => expect(finishButton()).toBeEnabled())
    expect(screen.queryByText('正在確認可否完成…')).toBeNull()
  })

  it('等待中「暫存離開」仍可按，只有「完成」停用', async () => {
    fillAll()
    gateCheck()
    const router = mount('/sheets/sheet-1/review')
    await pagePrecheckSent()
    await screen.findByLabelText(/實際檢查日/)
    fireEvent.click(finishButton())
    await waitFor(() => expect(finishButton()).toBeDisabled())
    const save = screen.getByRole('button', { name: '暫存離開' })
    expect(save).toBeEnabled()
    fireEvent.click(save)
    await waitFor(() => expect(router.state.location.pathname).toBe('/sheets'))
  })

  it('預檢逾時：恢復按鈕、顯示白話錯誤，可再按一次', async () => {
    fillAll()
    const releases = sequencedChecks()
    // shouldAdvanceTime 讓 findBy／waitFor 仍能運作，逾時則手動推進。
    vi.useFakeTimers({
      shouldAdvanceTime: true,
      toFake: ['setTimeout', 'clearTimeout'],
    })
    try {
      mount('/sheets/sheet-1/review')
      await pagePrecheckSent()
      await screen.findByLabelText(/實際檢查日/)
      fireEvent.click(finishButton())
      await act(async () => {
        vi.advanceTimersByTime(30_000)
      })
      expect(
        await screen.findByText(/無法確認可否完成，請再按一次/),
      ).toBeInTheDocument()
      await waitFor(() => expect(finishButton()).toBeEnabled())
      expect(screen.queryByText('正在確認可否完成…')).toBeNull()
      fireEvent.click(finishButton())
      await waitFor(() => expect(releases.length).toBeGreaterThan(1))
      releases[releases.length - 1](READY)
      expect(
        await screen.findByRole('dialog', { name: '確認完成這張查驗單？' }),
      ).toBeVisible()
    } finally {
      vi.useRealTimers()
    }
  })

  it('離開後再回到檢視頁，新的一次按下仍可正常開框', async () => {
    fillAll()
    const release = gateCheck()
    const router = mount('/sheets/sheet-1/review')
    await pagePrecheckSent()
    await screen.findByLabelText(/實際檢查日/)
    fireEvent.click(finishButton())
    await act(() => router.navigate('/sheets/sheet-1/fill/point-1'))
    await act(() => router.navigate('/sheets/sheet-1/review'))
    release(READY)
    await screen.findByText('符合 2')
    fireEvent.click(finishButton())
    expect(
      await screen.findByRole('dialog', { name: '確認完成這張查驗單？' }),
    ).toBeVisible()
  })
})

it('臺灣跨午夜時確認框日期不變，送出仍採用已確認的前一天', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-26T15:59:59Z'))
  try {
    snapshot.points.forEach((p) => {
      p.result = { ...resultFor('10'), point_id: p.point_id }
      p.photo_count = 1
    })
    snapshot.progress.complete_count = 2
    vi.mocked(resultsApi.completionCheck).mockResolvedValue({
      ready: true,
      problems: [],
      summary: {
        point_count: 2,
        answered_count: 2,
        pass_count: 2,
        fail_count: 0,
        na_count: 0,
      },
    })
    const complete = vi
      .spyOn(sheetsApi, 'complete')
      .mockResolvedValue({} as never)
    mount('/sheets/sheet-1/review')
    expect(await screen.findByLabelText(/實際檢查日/)).toHaveValue(
      '2026-12-26',
    )
    await screen.findByText('符合 2')
    fireEvent.click(
      screen.getByRole('button', { name: '完成查驗（還剩 0 項）' }),
    )
    const dialog = screen.getByRole('dialog', { name: '確認完成這張查驗單？' })
    vi.setSystemTime(new Date('2026-12-26T16:00:01Z'))
    fireEvent(window, new Event('focus'))
    expect(within(dialog).getByLabelText(/實際檢查日/)).toHaveValue(
      '2026-12-26',
    )
    fireEvent.click(
      within(dialog).getByRole('button', { name: '確認完成查驗' }),
    )
    await waitFor(() =>
      expect(complete).toHaveBeenCalledWith('sheet-1', {
        inspection_date: '2026-12-26',
        proxy_entry: false,
      }),
    )
  } finally {
    vi.useRealTimers()
  }
})

it('最後確認時不符合數變動會更新並請使用者再看，不直接完成', async () => {
  snapshot.points.forEach((p) => {
    p.result = { ...resultFor('10'), point_id: p.point_id }
    p.photo_count = 1
  })
  snapshot.progress.complete_count = 2
  const base = {
    ready: true,
    problems: [],
    summary: {
      point_count: 2,
      answered_count: 2,
      pass_count: 2,
      fail_count: 0,
      na_count: 0,
    },
  }
  vi.mocked(resultsApi.completionCheck).mockResolvedValue(base)
  const complete = vi
    .spyOn(sheetsApi, 'complete')
    .mockResolvedValue({} as never)
  mount('/sheets/sheet-1/review')
  await screen.findByLabelText(/實際檢查日/)
  await waitFor(() => expect(resultsApi.completionCheck).toHaveBeenCalled())
  fireEvent.click(
    screen.getByRole('button', { name: '完成查驗（還剩 0 項）' }),
  )
  const dialog = screen.getByRole('dialog', { name: '確認完成這張查驗單？' })
  vi.mocked(resultsApi.completionCheck).mockResolvedValue({
    ...base,
    summary: { ...base.summary, pass_count: 1, fail_count: 1 },
  })
  fireEvent.click(within(dialog).getByRole('button', { name: '確認完成查驗' }))
  await within(dialog).findByText('不符合 1 項')
  expect(complete).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: '確認完成查驗' }))
  await waitFor(() => expect(complete).toHaveBeenCalledOnce())
})

it('草稿總覽：完成前清楚列出未確認項目並可直接前往', async () => {
  snapshot.points[0]!.draft = draft('PASS')
  snapshot.points[0]!.photo_count = 1
  const put = vi.spyOn(resultsApi, 'put')
  mount('/sheets/sheet-1/review')
  await screen.findByText('這 1 項還沒確認')
  fireEvent.click(
    await screen.findByRole('button', { name: '前往確認：示範長度' }),
  )
  await screen.findByRole('heading', { name: '示範長度' })
  expect(put).not.toHaveBeenCalled()
})

it.each(['上一項', '項目清單', '模擬照片傳完'])(
  '未編輯且未確認的就緒伺服器草稿，%s 後仍維持草稿',
  async (action) => {
    snapshot.points[1]!.draft = {
      ...draft('PASS'),
      point_id: 'point-2',
      measurements: [],
      version: 9,
    }
    snapshot.points[1]!.photo_count = 1
    const put = vi.spyOn(resultsApi, 'put')
    const router = mount('/sheets/sheet-1/fill/point-2')
    await screen.findByRole('heading', { name: '第二項' })
    fireEvent.click(screen.getByRole('button', { name: action }))
    if (action === '上一項')
      await waitFor(() =>
        expect(router.state.location.pathname).toBe(
          '/sheets/sheet-1/fill/point-1',
        ),
      )
    else if (action === '項目清單')
      await waitFor(() =>
        expect(router.state.location.search).toContain('items=1'),
      )
    else await waitFor(() => expect(fieldApi.get).toHaveBeenCalledTimes(2))
    expect(put).not.toHaveBeenCalled()
    expect(snapshot.points[1]!.draft?.version).toBe(9)
    expect(snapshot.points[1]!.result).toBeNull()
  },
)

it('本次編輯過的項目按上一項仍會確認', async () => {
  snapshot.points[1]!.measurement_fields = point.measurement_fields
  snapshot.points[1]!.photo_count = 1
  const put = vi
    .spyOn(resultsApi, 'put')
    .mockImplementation(async (_id, pointId) => {
      const result = { ...resultFor('22'), point_id: pointId }
      snapshot.points[1]!.result = result
      return { data: result, created: true }
    })
  mount('/sheets/sheet-1/fill/point-2')
  const input = await screen.findByRole('textbox', { name: /長度/ })
  fireEvent.change(input, { target: { value: '22' } })
  fireEvent.click(screen.getByRole('radio', { name: '符合' }))
  fireEvent.click(screen.getByRole('button', { name: '上一項' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  await waitFor(() =>
    expect(snapshot.points[1]!.result?.measurements[0]?.value).toBe('22'),
  )
})

it('只查看未確認的就緒草稿後暫存離開不會升格為正式結果', async () => {
  snapshot.points[0]!.draft = {
    ...draft('PASS'),
    version: 9,
  }
  snapshot.points[0]!.photo_count = 1
  const put = vi.spyOn(resultsApi, 'put')
  const router = mount()
  await screen.findByRole('heading', { name: '示範長度' })
  fireEvent.click(screen.getByRole('button', { name: '暫存離開' }))
  await waitFor(() => expect(router.state.location.pathname).toBe('/sheets'))
  expect(put).not.toHaveBeenCalled()
  expect(snapshot.points[0]!.draft?.version).toBe(9)
  expect(snapshot.points[0]!.result).toBeNull()
})

it.each(['下一項', '暫存離開'])(
  '操作排隊：背景草稿送出時按%s，回應後接著走、不吃掉點擊',
  async (label) => {
    const gate = deferred()
    const put = vi
      .spyOn(draftsApi, 'put')
      .mockImplementation(async (_id, _p, body) => {
        await gate.promise
        const saved = { ...draft(null), measurements: body.measurements ?? [] }
        snapshot.points[0]!.draft = saved
        return { data: saved, created: true }
      })
    const router = mount()
    const input = await screen.findByRole('textbox', { name: /長度/ })
    fireEvent.change(input, { target: { value: '1' } })
    await waitFor(() => expect(put).toHaveBeenCalledOnce())
    try {
      const action = screen.getByRole('button', { name: label })
      expect(action).toBeEnabled()
      fireEvent.click(action)
      expect(router.state.location.pathname).toContain('/fill/point-1')
    } finally {
      await act(async () => {
        gate.resolve()
        await gate.promise
      })
    }
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        label === '下一項' ? '/sheets/sheet-1/fill/point-2' : '/sheets',
      ),
    )
  },
)

it('已存草稿升正式遇到他人結果時保留兩份內容供選擇', async () => {
  snapshot.points[0]!.photo_count = 1
  snapshot.points[0]!.draft = {
    ...draft('PASS'),
    measurements: [{ field_id: 'length', value: '0.5' }],
  }
  const put = vi.spyOn(resultsApi, 'put').mockImplementationOnce(async () => {
    snapshot.points[0]!.draft = null
    snapshot.points[0]!.result = { ...resultFor('1.2'), revision: 4 }
    throw new SheetsApiError(409, 'inspection_result.revision_conflict')
  })
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '下一項' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  const comparison = await screen.findByRole('group', {
    name: '兩份填寫內容',
  })
  expect(comparison).toHaveTextContent('1.2')
  expect(comparison).toHaveTextContent('0.5')
  expect(screen.getByRole('button', { name: '用對方的' })).toBeEnabled()
  expect(screen.getByRole('button', { name: '用我填的' })).toBeEnabled()
})

it('完成入口遇已存草稿升正式衝突時先顯示可比較內容', async () => {
  snapshot.points = [
    {
      ...point,
      photo_count: 1,
      draft: {
        ...draft('PASS'),
        measurements: [{ field_id: 'length', value: '0.5' }],
      },
    },
  ]
  snapshot.progress.point_count = 1
  vi.spyOn(resultsApi, 'put').mockImplementationOnce(async () => {
    snapshot.points[0]!.draft = null
    snapshot.points[0]!.result = { ...resultFor('1.2'), revision: 4 }
    throw new SheetsApiError(409, 'inspection_result.revision_conflict')
  })
  mount('/sheets/sheet-1/fill/point-1')
  fireEvent.click(await screen.findByRole('button', { name: '完成查驗' }))
  const comparison = await screen.findByRole('group', {
    name: '兩份填寫內容',
  })
  expect(comparison).toHaveTextContent('1.2')
  expect(comparison).toHaveTextContent('0.5')
  expect(screen.getByRole('button', { name: '用我填的' })).toBeEnabled()
})

it('正式結果與原暫存相同時不要求二選一', async () => {
  snapshot.points[0]!.photo_count = 1
  snapshot.points[0]!.result = null
  snapshot.points[0]!.draft = {
    ...draft('PASS'),
    measurements: [{ field_id: 'length', value: '0.5' }],
  }
  const put = vi.spyOn(resultsApi, 'put').mockImplementationOnce(async () => {
    snapshot.points[0]!.draft = null
    snapshot.points[0]!.result = {
      ...resultFor('0.5'),
      comment: '示範備註',
      revision: 4,
    }
    throw new SheetsApiError(409, 'inspection_result.revision_conflict')
  })
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '下一項' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  await waitFor(() => expect(fieldApi.get).toHaveBeenCalledTimes(2))

  expect(screen.queryByRole('group', { name: '兩份填寫內容' })).toBeNull()
  expect(screen.getByRole('textbox', { name: /長度/ })).toHaveValue('0.5')
})

it('本人送出的內容回應讀不懂後重讀，不誤報別人改寫', async () => {
  snapshot.points[0]!.draft = {
    ...draft('PASS'),
    version: 7,
    measurements: [{ field_id: 'length', value: '0.5' }],
  }
  snapshot.points[0]!.photo_count = 1
  snapshot.points[0]!.result = null
  const put = vi.spyOn(resultsApi, 'put').mockImplementationOnce(async () => {
    snapshot.points[0]!.draft = null
    snapshot.points[0]!.result = {
      ...resultFor('1.2'),
      comment: '示範備註',
      revision: 4,
    }
    return { data: {} } as never
  })
  mount()
  const input = await screen.findByRole('textbox', { name: /長度/ })
  fireEvent.change(input, { target: { value: '1.2' } })
  fireEvent.click(screen.getByRole('button', { name: '下一項' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  await waitFor(() => expect(input).toHaveValue('1.2'))

  expect(screen.queryByRole('group', { name: '兩份填寫內容' })).toBeNull()
})

it('草稿升正式衝突讀取失敗後重試仍保留原值', async () => {
  snapshot.points[0]!.photo_count = 1
  snapshot.points[0]!.draft = {
    ...draft('PASS'),
    measurements: [{ field_id: 'length', value: '0.5' }],
  }
  const get = vi.mocked(fieldApi.get)
  vi.spyOn(resultsApi, 'put').mockImplementationOnce(async () => {
    snapshot.points[0]!.draft = null
    snapshot.points[0]!.result = { ...resultFor('1.2'), revision: 4 }
    throw new SheetsApiError(409, 'inspection_result.revision_conflict')
  })
  mount()
  await screen.findByRole('button', { name: '下一項' })
  get.mockImplementationOnce(async () => {
    throw new Error('暫時讀取失敗')
  })
  fireEvent.click(screen.getByRole('button', { name: '下一項' }))
  const retry = await screen.findByRole('button', {
    name: '重新讀取內容，保留我的輸入',
  })
  expect(retry).toBeEnabled()
  expect(screen.queryByRole('group', { name: '兩份填寫內容' })).toBeNull()
  expect(screen.queryByRole('button', { name: '用我填的' })).toBeNull()
  get.mockImplementation(async () => structuredClone(snapshot))
  fireEvent.click(retry)
  const comparison = await screen.findByRole('group', {
    name: '兩份填寫內容',
  })
  expect(comparison).toHaveTextContent('1.2')
  expect(comparison).toHaveTextContent('0.5')
})

it('照片到達後相同正式內容直接採用，不要求再選一次', async () => {
  snapshot.points[0]!.result = { ...resultFor('0.4'), revision: 3 }
  snapshot.points[0]!.draft = {
    ...draft('PASS'),
    version: 7,
    measurements: [{ field_id: 'length', value: '0.5' }],
  }
  mount()
  await screen.findByRole('heading', { name: '示範長度' })

  snapshot.points[0]!.draft = null
  snapshot.points[0]!.result = {
    ...resultFor('0.5'),
    comment: '示範備註',
    revision: 4,
  }
  fireEvent.click(screen.getByRole('button', { name: '模擬照片傳完' }))
  await waitFor(() => expect(fieldApi.get).toHaveBeenCalledTimes(2))

  expect(screen.queryByRole('group', { name: '兩份填寫內容' })).toBeNull()
  expect(screen.getByRole('textbox', { name: /長度/ })).toHaveValue('0.5')
})

it('多項背景衝突依序核對，採用我填的送出而採用對方不再寫入', async () => {
  snapshot.points[0]!.result = { ...resultFor('0.4'), revision: 3 }
  snapshot.points[0]!.draft = {
    ...draft('PASS'),
    version: 7,
    measurements: [{ field_id: 'length', value: '0.5' }],
  }
  snapshot.points[1]!.measurement_fields = point.measurement_fields
  snapshot.points[1]!.result = {
    ...resultFor('0.6'),
    point_id: 'point-2',
    revision: 3,
  }
  snapshot.points[1]!.draft = {
    ...draft('PASS'),
    point_id: 'point-2',
    version: 8,
    measurements: [{ field_id: 'length', value: '0.8' }],
  }
  const put = vi
    .spyOn(resultsApi, 'put')
    .mockImplementationOnce(async (_id, pointId, body) => {
      const saved = {
        ...resultFor(body.measurements?.[0]?.value ?? ''),
        point_id: pointId,
        revision: 5,
      }
      const row = snapshot.points.find((item) => item.point_id === pointId)!
      row.result = saved
      row.draft = null
      return { data: saved, created: false }
    })
  mount()
  await screen.findByRole('heading', { name: '示範長度' })

  snapshot.points[0]!.draft = null
  snapshot.points[0]!.result = { ...resultFor('1.2'), revision: 4 }
  snapshot.points[1]!.draft = null
  snapshot.points[1]!.result = {
    ...resultFor('1.5'),
    point_id: 'point-2',
    revision: 4,
  }
  fireEvent.click(screen.getByRole('button', { name: '模擬照片傳完' }))

  let comparison = await screen.findByRole('group', {
    name: '兩份填寫內容',
  })
  expect(comparison).toHaveTextContent('0.5')
  expect(comparison).toHaveTextContent('1.2')
  fireEvent.click(screen.getByRole('button', { name: '用我填的' }))
  comparison = await screen.findByRole('group', {
    name: '兩份填寫內容',
  })
  expect(comparison).toHaveTextContent('0.8')
  expect(comparison).toHaveTextContent('1.5')
  expect(put).toHaveBeenCalledTimes(1)
  expect(put.mock.calls[0]![1]).toBe('point-1')
  expect(put.mock.calls[0]![2]).toMatchObject({
    expected_revision: 4,
    measurements: [{ field_id: 'length', value: '0.5' }],
  })

  fireEvent.click(screen.getByRole('button', { name: '用對方的' }))
  await waitFor(() =>
    expect(screen.queryByRole('group', { name: '兩份填寫內容' })).toBeNull(),
  )
  expect(put).toHaveBeenCalledTimes(1)
  expect(snapshot.points[0]!.result?.measurements[0]?.value).toBe('0.5')
  expect(snapshot.points[1]!.result?.measurements[0]?.value).toBe('1.5')
})

it('暫存離開前重讀發現本人暫存被取代時留在本項核對', async () => {
  snapshot.points[0]!.result = { ...resultFor('0.4'), revision: 3 }
  snapshot.points[0]!.draft = {
    ...draft(null),
    version: 7,
    measurements: [{ field_id: 'length', value: '0.5' }],
  }
  const router = mount()
  await screen.findByRole('heading', { name: '示範長度' })

  snapshot.points[0]!.draft = null
  snapshot.points[0]!.result = { ...resultFor('1.2'), revision: 4 }
  fireEvent.click(screen.getByRole('button', { name: '暫存離開' }))

  const comparison = await screen.findByRole('group', {
    name: '兩份填寫內容',
  })
  expect(router.state.location.pathname).toContain('/fill/point-1')
  expect(comparison).toHaveTextContent('0.5')
  expect(comparison).toHaveTextContent('1.2')
  expect(screen.getByRole('button', { name: '暫存離開' })).toBeInTheDocument()
})

it('409重讀期間輸入較新內容時不清掉新輸入', async () => {
  const gate = deferred()
  snapshot.points[0]!.result = null
  snapshot.points[0]!.draft = {
    ...draft('PASS'),
    version: 7,
    measurements: [{ field_id: 'length', value: '0.5' }],
  }
  snapshot.points[0]!.photo_count = 1
  const put = vi.spyOn(resultsApi, 'put')
  put.mockImplementationOnce(async () => {
    await gate.promise
    snapshot.points[0]!.draft = null
    snapshot.points[0]!.result = {
      ...resultFor('0.5'),
      comment: '示範備註',
      revision: 4,
    }
    throw new SheetsApiError(409, 'inspection_result.revision_conflict')
  })
  mount()
  const input = await screen.findByRole('textbox', { name: /長度/ })
  fireEvent.click(screen.getByRole('button', { name: '下一項' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  fireEvent.change(input, { target: { value: '0.8' } })
  await act(async () => {
    gate.resolve()
    await gate.promise
  })

  const comparison = await screen.findByRole('group', {
    name: '兩份填寫內容',
  })
  expect(comparison).toHaveTextContent('0.5')
  expect(comparison).toHaveTextContent('0.8')
  expect(input).toHaveValue('0.8')
  expect(screen.getByRole('button', { name: '用我填的' })).toBeEnabled()
})

it('完成後重讀也保留被取代的本人暫存供核對', async () => {
  snapshot.points[0]!.result = { ...resultFor('0.4'), revision: 3 }
  snapshot.points[0]!.draft = {
    ...draft('PASS'),
    version: 7,
    measurements: [{ field_id: 'length', value: '0.5' }],
  }
  mount()
  await screen.findByRole('heading', { name: '示範長度' })

  snapshot.status = 'COMPLETED'
  snapshot.points[0]!.draft = null
  snapshot.points[0]!.result = { ...resultFor('1.2'), revision: 4 }
  fireEvent.click(screen.getByRole('button', { name: '模擬照片傳完' }))

  const comparison = await screen.findByRole('group', {
    name: '兩份填寫內容',
  })
  expect(comparison).toHaveTextContent('0.5')
  expect(comparison).toHaveTextContent('1.2')
})

it('照片到達後不把別人暫存誤當成本人輸入', async () => {
  snapshot.points[0]!.draft = {
    ...draft('PASS'),
    saved_by: { id: 'person-2', name_zh: 'DEMO 另一位使用者' },
    measurements: [{ field_id: 'length', value: '0.5' }],
  }
  mount()
  await screen.findByRole('heading', { name: '示範長度' })

  snapshot.points[0]!.draft = null
  snapshot.points[0]!.result = { ...resultFor('1.2'), revision: 4 }
  fireEvent.click(screen.getByRole('button', { name: '模擬照片傳完' }))
  await waitFor(() => expect(fieldApi.get).toHaveBeenCalledTimes(2))

  expect(screen.queryByRole('group', { name: '兩份填寫內容' })).toBeNull()
  expect(screen.getByRole('textbox', { name: /長度/ })).toHaveValue('1.2')
})

it('另一項有未存輸入時仍比較被取代暫存的那一項', async () => {
  snapshot.points[1]!.measurement_fields = point.measurement_fields
  snapshot.points[0]!.result = { ...resultFor('0.4'), revision: 3 }
  snapshot.points[0]!.draft = {
    ...draft('PASS'),
    version: 7,
    measurements: [{ field_id: 'length', value: '0.5' }],
  }
  mount('/sheets/sheet-1/fill/point-2')
  const input = await screen.findByRole('textbox', { name: /長度/ })
  fireEvent.change(input, { target: { value: '9' } })

  snapshot.points[0]!.draft = null
  snapshot.points[0]!.result = { ...resultFor('1.2'), revision: 4 }
  fireEvent.click(screen.getByRole('button', { name: '模擬照片傳完' }))

  const comparison = await screen.findByRole('group', {
    name: '兩份填寫內容',
  })
  expect(comparison).toHaveTextContent('0.5')
  expect(comparison).toHaveTextContent('1.2')
  expect(
    screen.getByRole('heading', { name: /剛才改過.*示範長度/ }),
  ).toBeVisible()
  expect(input).toHaveValue('9')
})

it('照片到達後正式結果取代本人暫存時保留兩份內容供選擇', async () => {
  snapshot.points[0]!.result = { ...resultFor('0.4'), revision: 3 }
  snapshot.points[0]!.draft = {
    ...draft('PASS'),
    version: 7,
    measurements: [{ field_id: 'length', value: '0.5' }],
  }
  mount()
  await screen.findByRole('heading', { name: '示範長度' })

  snapshot.points[0]!.draft = null
  snapshot.points[0]!.result = { ...resultFor('1.2'), revision: 4 }
  fireEvent.click(screen.getByRole('button', { name: '模擬照片傳完' }))

  const comparison = await screen.findByRole('group', {
    name: '兩份填寫內容',
  })
  expect(comparison).toHaveTextContent('0.5')
  expect(comparison).toHaveTextContent('1.2')
  expect(screen.getByRole('button', { name: '用我填的' })).toBeEnabled()
  expect(screen.getByRole('button', { name: '用對方的' })).toBeEnabled()
})
