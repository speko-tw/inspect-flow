import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SheetPhotoCaptionCorrection } from './SheetPhotoCaptionCorrection'
import { correctPhotoCaption } from '../results/photoCorrectionsApi'
import { photo } from './testFixtures'

vi.mock('../results/photoCorrectionsApi', () => ({
  correctPhotoCaption: vi.fn(),
}))

describe('完成後更正單張照片說明', () => {
  beforeEach(() => vi.clearAllMocks())
  it('選填說明可清空，帶舊值與必填原因，單次只改一張', async () => {
    const saved = vi.fn()
    render(
      <SheetPhotoCaptionCorrection
        sheetId="demo-sheet"
        photo={photo({ caption: '原照片說明' })}
        onCancel={vi.fn()}
        onSaved={saved}
      />,
    )
    expect(screen.getByRole('button', { name: '確認更正' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText('照片說明（選填）'), {
      target: { value: '' },
    })
    fireEvent.change(screen.getByLabelText('更正原因（必填）'), {
      target: { value: '清除誤植' },
    })
    fireEvent.click(screen.getByRole('button', { name: '確認更正' }))
    await waitFor(() => expect(saved).toHaveBeenCalledOnce())
    expect(correctPhotoCaption).toHaveBeenCalledWith('demo-sheet', 'photo-1', {
      expected_caption: '原照片說明',
      caption: null,
      reason: '清除誤植',
    })
  })
  it('失敗保留草稿，取消先確認，繼續編輯不清空', async () => {
    vi.mocked(correctPhotoCaption).mockRejectedValue(new Error('conflict'))
    render(
      <SheetPhotoCaptionCorrection
        sheetId="demo-sheet"
        photo={photo({ caption: null })}
        onCancel={vi.fn()}
        onSaved={vi.fn()}
      />,
    )
    fireEvent.change(screen.getByLabelText('照片說明（選填）'), {
      target: { value: '更清楚的說明' },
    })
    fireEvent.change(screen.getByLabelText('更正原因（必填）'), {
      target: { value: '現場補充' },
    })
    fireEvent.click(screen.getByRole('button', { name: '確認更正' }))
    await screen.findByText('無法更正照片說明，請檢查內容或重新載入後再試。')
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await screen.findByRole('button', { name: '繼續編輯' })
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
    expect(screen.getByLabelText('照片說明（選填）')).toHaveValue(
      '更清楚的說明',
    )
  })
})
