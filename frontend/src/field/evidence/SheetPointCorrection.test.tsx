import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SheetPointCorrection } from './SheetPointCorrection'
import { correctFieldResult } from '../api'
import { fieldApi, SheetsTimeoutError, type SheetPoint } from '../../sheets'
import { sheet } from '../results/sheet/testFixtures'

vi.mock('../api', () => ({ correctFieldResult: vi.fn() }))
const point: SheetPoint = {
  point_id: 'point-demo',
  sequence: 1,
  title: '示範檢查項目',
  instruction: null,
  text_standard: null,
  numeric_standard: null,
  measurement_fields: [],
  min_photos: 0,
  draft: null,
  needs_refill: false,
  photo_count: 0,
  result: {
    point_id: 'point-demo',
    outcome: 'PASS',
    severity: null,
    comment: '原備註',
    na_kind: null,
    na_reason: null,
    measurements: [],
    revision: 3,
    filled_by: {
      name_zh: 'DEMO',
      company_name: null,
      department: null,
      is_external_collaborator: false,
    },
    judged_by: {
      name_zh: 'DEMO',
      company_name: null,
      department: null,
      is_external_collaborator: false,
    },
    filled_by_me: true,
    updated_at: '2026-12-26T00:00:00Z',
    voided_at: null,
    void_reason: null,
  },
}

describe('完成後單項更正', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(fieldApi, 'get').mockResolvedValue({ ...sheet, points: [point] })
  })
  it('帶版本與原因，只送可更正欄位', async () => {
    const saved = vi.fn()
    render(
      <SheetPointCorrection
        sheetId="sheet-demo"
        point={point}
        onCancel={vi.fn()}
        onSaved={saved}
      />,
    )
    fireEvent.change(screen.getByLabelText('備註（選填）'), {
      target: { value: '更正備註' },
    })
    fireEvent.change(screen.getByLabelText('更正原因（必填）'), {
      target: { value: '現場補充' },
    })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '確認更正' })).toBeEnabled(),
    )
    fireEvent.click(screen.getByRole('button', { name: '確認更正' }))
    await waitFor(() => expect(saved).toHaveBeenCalledOnce())
    expect(correctFieldResult).toHaveBeenCalledWith(
      'sheet-demo',
      'point-demo',
      {
        expected_revision: 3,
        comment: '更正備註',
        measurements: [],
        reason: '現場補充',
      },
    )
    expect(screen.queryByLabelText('判定')).not.toBeInTheDocument()
  })
  it('未修改時不寫入，失敗保留草稿並可重試', async () => {
    vi.mocked(correctFieldResult).mockRejectedValue(new Error('conflict'))
    render(
      <SheetPointCorrection
        sheetId="sheet-demo"
        point={point}
        onCancel={vi.fn()}
        onSaved={vi.fn()}
      />,
    )
    fireEvent.change(screen.getByLabelText('更正原因（必填）'), {
      target: { value: '補充' },
    })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '確認更正' })).toBeEnabled(),
    )
    fireEvent.click(screen.getByRole('button', { name: '確認更正' }))
    expect(await screen.findByText('內容沒有變動，不需要儲存。')).toBeVisible()
    expect(correctFieldResult).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('備註（選填）'), {
      target: { value: '保留這段草稿' },
    })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '確認更正' })).toBeEnabled(),
    )
    fireEvent.click(screen.getByRole('button', { name: '確認更正' }))
    await screen.findByText('無法儲存更正，輸入仍保留；請確認連線後再試。')
    expect(screen.getByLabelText('備註（選填）')).toHaveValue('保留這段草稿')
  })
  it('更正逾時後先讀取；內容相同就視為已成功，不重複寫入', async () => {
    const saved = vi.fn()
    vi.mocked(correctFieldResult).mockRejectedValueOnce(
      new SheetsTimeoutError('PATCH'),
    )
    render(
      <SheetPointCorrection
        sheetId="sheet-demo"
        point={point}
        onCancel={vi.fn()}
        onSaved={saved}
      />,
    )
    fireEvent.change(screen.getByLabelText('備註（選填）'), {
      target: { value: '更正備註' },
    })
    fireEvent.change(screen.getByLabelText('更正原因（必填）'), {
      target: { value: '現場補充' },
    })
    const confirm = screen.getByRole('button', { name: '確認更正' })
    await waitFor(() => expect(confirm).toBeEnabled())
    fireEvent.click(confirm)
    await screen.findByText('還不確定有沒有存成功，請重新載入確認')
    vi.mocked(fieldApi.get).mockResolvedValueOnce({
      ...sheet,
      points: [
        {
          ...point,
          result: { ...point.result!, comment: '更正備註', revision: 4 },
        },
      ],
    })
    fireEvent.click(confirm)
    await waitFor(() => expect(saved).toHaveBeenCalledOnce())
    expect(correctFieldResult).toHaveBeenCalledOnce()
  })
  it('取消更正先問是否捨棄，繼續編輯保留內容', async () => {
    const cancel = vi.fn()
    render(
      <SheetPointCorrection
        sheetId="sheet-demo"
        point={point}
        onCancel={cancel}
        onSaved={vi.fn()}
      />,
    )
    fireEvent.change(screen.getByLabelText('備註（選填）'), {
      target: { value: '尚未儲存的備註' },
    })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '取消' })).toBeEnabled(),
    )
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(
      await screen.findByRole('button', { name: '捨棄變更' }),
    ).toBeVisible()
    expect(cancel).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
    expect(screen.getByLabelText('備註（選填）')).toHaveValue('尚未儲存的備註')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '取消' })).toBeEnabled(),
    )
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    fireEvent.click(screen.getByRole('button', { name: '捨棄變更' }))
    await waitFor(() => expect(cancel).toHaveBeenCalledOnce())
  })
  it('不適用原因與備註各自保留，可在同一結果更正內原子送出', async () => {
    const naPoint = {
      ...point,
      result: {
        ...point.result!,
        outcome: 'NA' as const,
        na_kind: 'CANNOT_MEASURE' as const,
        na_reason: '原原因',
        comment: '原備註',
      },
    }
    render(
      <SheetPointCorrection
        sheetId="sheet-demo"
        point={naPoint}
        onCancel={vi.fn()}
        onSaved={vi.fn()}
      />,
    )
    fireEvent.change(screen.getByLabelText('不適用原因'), {
      target: { value: '更新的不適用原因' },
    })
    fireEvent.change(screen.getByLabelText('備註（選填）'), {
      target: { value: '更新的備註' },
    })
    fireEvent.change(screen.getByLabelText('更正原因（必填）'), {
      target: { value: '現場補充' },
    })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '確認更正' })).toBeEnabled(),
    )
    fireEvent.click(screen.getByRole('button', { name: '確認更正' }))
    await waitFor(() => expect(correctFieldResult).toHaveBeenCalledOnce())
    expect(correctFieldResult).toHaveBeenCalledWith(
      'sheet-demo',
      'point-demo',
      {
        expected_revision: 3,
        na_reason: '更新的不適用原因',
        comment: '更新的備註',
        measurements: [],
        reason: '現場補充',
      },
    )
  })
})
