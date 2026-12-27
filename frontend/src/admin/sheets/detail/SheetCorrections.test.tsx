import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { correctFieldResult } from '../../../field/api'
import { HttpError, listAllPages } from '../../../http'
import fixture from '../../../sheets/fixtures/sheets.get.response.json'
import { sheetsApi } from '../../../sheets'
import type { SheetDetail } from '../../../sheets'
import { DataMemoryRouter } from '../../../testing/DataMemoryRouter'
import SheetPanel from './SheetPanel'

vi.mock('../../../http', async (original) => ({
  ...(await original<typeof import('../../../http')>()),
  listAllPages: vi.fn(),
}))
vi.mock('../../../field/api', async (original) => ({
  ...(await original<typeof import('../../../field/api')>()),
  correctFieldResult: vi.fn(),
}))
vi.mock('../../../sheets', async (original) => {
  const module = await original<typeof import('../../../sheets')>()
  return {
    ...module,
    sheetsApi: { ...module.sheetsApi, get: vi.fn(), events: vi.fn() },
  }
})

const base = fixture as unknown as SheetDetail
const first = base.points[0]
const completed: SheetDetail = {
  ...base,
  status: 'COMPLETED',
  report_refs: [{ id: 'r1', number: 'DEMO-RPT-001', state: 'ISSUED' }],
  points: [{ ...first, needs_refill: false }],
}
const OPERATOR = [
  'evidence.read',
  'inspection_task.correct',
  'inspection_result.read_history',
]

function show(
  permissions: string[],
  extra: Partial<{ sheet: SheetDetail; lifecycle: 'ACTIVE' | 'CLOSED' }> = {},
  onChanged = vi.fn(),
) {
  render(
    <DataMemoryRouter initialEntries={['/projects/p1/sheets/s1']}>
      <SheetPanel
        sheet={extra.sheet ?? completed}
        tab=""
        lifecycle={extra.lifecycle ?? 'ACTIVE'}
        permissions={permissions}
        onChanged={onChanged}
      />
    </DataMemoryRouter>,
  )
  return onChanged
}

const correction = {
  id: 'c1',
  target_type: 'RESULT',
  target_id: first.point_id,
  before: {
    comment: '吊架間距超過規定',
    'deficiency:d1:description': '吊架間距超過規定',
  },
  after: {
    comment: '吊架間距 3.4 m，超過規定',
    'deficiency:d1:description': '吊架間距 3.4 m，超過規定',
  },
  reason: '補寫實測值',
  corrected_by: { name_zh: '林查核' },
  is_original_inspector: false,
  corrected_at: '2026-12-20T02:00:00Z',
}
const voided = {
  ...first.result!,
  outcome: 'PASS',
  severity: null,
  comment: '舊結果的備註',
  voided_at: '2026-12-19T02:00:00Z',
  void_reason: '標準已變更',
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(listAllPages).mockImplementation((async (path: string) =>
    path.endsWith('/corrections')
      ? [correction]
      : [voided]) as unknown as typeof listAllPages)
  vi.mocked(sheetsApi.get).mockResolvedValue(completed)
})

describe('內業單項更正與歷程（P02）', () => {
  it('有 inspection_task.correct 且單已完成：每個有結果的項目有「更正這一項」', async () => {
    show(OPERATOR)
    expect(
      await screen.findByRole('button', { name: /更正第 1 項/ }),
    ).toBeVisible()
  })

  it.each([
    ['沒有更正權限', ['evidence.read'], {}],
    ['專案已結案', OPERATOR, { lifecycle: 'CLOSED' as const }],
    [
      '單還在進行中',
      OPERATOR,
      { sheet: { ...completed, status: 'IN_PROGRESS' as const } },
    ],
  ])('不給更正按鈕：%s', async (_name, permissions, extra) => {
    show(permissions, extra)
    await screen.findByText('吊架間距')
    expect(screen.queryByRole('button', { name: /更正第 1 項/ })).toBeNull()
  })

  it('更正框說明判定不能改，沒有改判定與嚴重度的欄位；原因必填', async () => {
    show(OPERATOR)
    fireEvent.click(await screen.findByRole('button', { name: /更正第 1 項/ }))
    const dialog = await screen.findByRole('dialog', { name: '更正這一項' })
    expect(dialog).toHaveTextContent('判定：不符合（不能改）')
    expect(dialog).toHaveTextContent('DEMO-RPT-001')
    expect(screen.queryByRole('radio', { name: /符合|不適用/ })).toBeNull()
    fireEvent.change(screen.getByLabelText('備註（選填）'), {
      target: { value: '補寫備註' },
    })
    // 原因欄是必填；沒填就不會送出。
    expect(screen.getByLabelText('更正原因（必填）')).toBeRequired()
    fireEvent.click(screen.getByRole('button', { name: '確認更正' }))
    expect(correctFieldResult).not.toHaveBeenCalled()
  })

  it('儲存：帶版次與原因送出，成功後關框並通知頁面重讀', async () => {
    vi.mocked(correctFieldResult).mockResolvedValue({} as never)
    const onChanged = show(OPERATOR)
    fireEvent.click(await screen.findByRole('button', { name: /更正第 1 項/ }))
    await screen.findByRole('dialog', { name: '更正這一項' })
    fireEvent.change(screen.getByLabelText('備註（選填）'), {
      target: { value: '補寫備註' },
    })
    fireEvent.change(screen.getByLabelText('更正原因（必填）'), {
      target: { value: '現場補述' },
    })
    fireEvent.click(screen.getByRole('button', { name: '確認更正' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(correctFieldResult).toHaveBeenCalledWith(
      completed.id,
      first.point_id,
      expect.objectContaining({
        expected_revision: first.result!.revision,
        comment: '補寫備註',
        reason: '現場補述',
      }),
    )
    expect(screen.queryByRole('dialog', { name: '更正這一項' })).toBeNull()
  })

  it('別人先改過（409）：讀回目前內容、保留輸入，不覆蓋', async () => {
    vi.mocked(correctFieldResult).mockRejectedValue(new HttpError(409))
    const onChanged = show(OPERATOR)
    fireEvent.click(await screen.findByRole('button', { name: /更正第 1 項/ }))
    await screen.findByRole('dialog', { name: '更正這一項' })
    fireEvent.change(screen.getByLabelText('備註（選填）'), {
      target: { value: '我的備註' },
    })
    fireEvent.change(screen.getByLabelText('更正原因（必填）'), {
      target: { value: '我的原因' },
    })
    fireEvent.click(screen.getByRole('button', { name: '確認更正' }))
    expect(await screen.findByText(/內容已變動/)).toBeVisible()
    expect(screen.getByLabelText('備註（選填）')).toHaveValue('我的備註')
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('逐項顯示更正紀錄：改了什麼、原因、更正者；作廢的舊結果另列', async () => {
    show(OPERATOR)
    expect(await screen.findByText('更正紀錄（1）')).toBeVisible()
    expect(screen.getByText(/補寫實測值/)).toBeInTheDocument()
    expect(screen.getByText(/林查核/)).toBeInTheDocument()
    expect(
      screen.getByText(/備註：吊架間距超過規定 → 吊架間距 3.4 m，超過規定/),
    ).toBeInTheDocument()
    // 自動缺失說明隨備註同步、內容相同，不再另列一行（只列真的有變的欄位）。
    expect(screen.queryByText(/缺失說明/)).toBeNull()
    expect(screen.queryByText(/實測值：/)).toBeNull()
    expect(screen.getByText('作廢的舊結果（1）')).toBeVisible()
    expect(screen.getByText(/標準已變更/)).toBeInTheDocument()
  })

  it('缺失說明自己有變（和備註不同）時才另列', async () => {
    vi.mocked(listAllPages).mockImplementation((async (path: string) =>
      path.endsWith('/corrections')
        ? [
            {
              ...correction,
              before: { 'deficiency:d1:description': '舊說明' },
              after: { 'deficiency:d1:description': '新說明' },
            },
          ]
        : []) as unknown as typeof listAllPages)
    show(OPERATOR)
    fireEvent.click(await screen.findByText('更正紀錄（1）'))
    expect(
      screen.getByText('缺失說明（隨備註同步）：舊說明 → 新說明'),
    ).toBeInTheDocument()
  })

  it('更正紀錄預設收合，放在項目下方整列寬（不擠在結果欄）', async () => {
    show(OPERATOR)
    const summary = await screen.findByText('更正紀錄（1）')
    const details = summary.closest('details')!
    expect(details).not.toHaveAttribute('open')
    expect(details.closest('tr')).toHaveClass('data-table-detail')
  })

  it('沒有讀歷程權限：不呼叫更正紀錄與作廢結果端點', async () => {
    show(['evidence.read', 'inspection_task.correct'])
    await screen.findByText('吊架間距')
    expect(listAllPages).not.toHaveBeenCalled()
    expect(screen.queryByText(/更正紀錄（/)).toBeNull()
  })

  it('歷程讀取失敗：只提示一次並可重新載入', async () => {
    vi.mocked(listAllPages).mockRejectedValueOnce(new Error('down'))
    show(OPERATOR)
    expect(
      await screen.findByText(/目前無法讀取更正紀錄與作廢的舊結果/),
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
    expect(await screen.findByText('更正紀錄（1）')).toBeVisible()
  })
})
