import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SheetPhotoReplacement } from './SheetPhotoReplacement'
import { replaceFieldPhoto } from '../results/photoCorrectionsApi'
import { photo } from './testFixtures'

vi.mock('../results/photoCorrectionsApi', () => ({
  replaceFieldPhoto: vi.fn(),
}))
vi.mock('./imageEdit', () => ({ newIdempotencyKey: () => 'demo-key' }))
vi.mock('../results/PhotoReplacementEditor', () => ({
  PhotoReplacementEditor: ({
    onPrepared,
    onCancel,
  }: {
    onPrepared: (value: unknown) => void
    onCancel: () => void
  }) => {
    const [prepared, setPrepared] = useState(false)
    return (
      <>
        <input type="file" aria-label="尚未編修照片" />
        <button
          onClick={() => {
            setPrepared(true)
            onPrepared({
              file: new Blob(['DEMO']),
              sha256: 'demo-new',
              expectedSha256: 'demo-old',
              captureSource: 'library',
            })
          }}
        >
          選好替換照片
        </button>
        {prepared ? (
          <button
            onClick={() => {
              setPrepared(false)
              onPrepared(null)
            }}
          >
            上一步
          </button>
        ) : (
          <button onClick={onCancel}>取消</button>
        )}
      </>
    )
  },
}))

describe('完成後換照片', () => {
  beforeEach(() => vi.clearAllMocks())
  it('沒有照片與原因不可送出，失敗重試保留鍵與內容', async () => {
    const saved = vi.fn()
    vi.mocked(replaceFieldPhoto).mockRejectedValueOnce(new Error('offline'))
    render(
      <SheetPhotoReplacement
        sheetId="sheet-demo"
        photo={photo({ uploaded_by: { name_zh: 'DEMO', is_me: true } })}
        onCancel={vi.fn()}
        onSaved={saved}
      />,
    )
    expect(screen.queryByRole('button', { name: '確認更正' })).toBeNull()
    expect(replaceFieldPhoto).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('選好替換照片'))
    expect(screen.getByRole('button', { name: '確認更正' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText('更正原因（必填）'), {
      target: { value: '更清楚的近照' },
    })
    fireEvent.click(screen.getByRole('button', { name: '確認更正' }))
    await screen.findByText('換照片失敗，請再試一次；不會重複建立這次更正。')
    fireEvent.click(screen.getByRole('button', { name: '確認更正' }))
    await waitFor(() => expect(saved).toHaveBeenCalledOnce())
    const calls = vi.mocked(replaceFieldPhoto).mock.calls
    expect(calls).toHaveLength(2)
    expect(calls[0][2]).toBe(calls[1][2])
    expect(calls[0][2]).toMatchObject({
      key: 'demo-key',
      reason: '更清楚的近照',
      expectedSha256: 'demo-old',
    })
  })
  it('原因只在準備完成後出現，上一步與繼續編輯保留同一編修器', () => {
    render(
      <SheetPhotoReplacement
        sheetId="sheet-demo"
        photo={photo()}
        onCancel={vi.fn()}
        onSaved={vi.fn()}
      />,
    )
    const input = screen.getByLabelText('尚未編修照片')
    expect(screen.queryByRole('textbox')).toBeNull()
    fireEvent.click(screen.getByText('選好替換照片'))
    expect(screen.getByRole('textbox')).toBeVisible()
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
    expect(screen.getByLabelText('尚未編修照片')).toBe(input)
    expect(screen.getByRole('textbox')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '上一步' }))
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.getByLabelText('尚未編修照片')).toBe(input)
    expect(replaceFieldPhoto).not.toHaveBeenCalled()
  })
  it('選圖尚未預覽時取消也必須確認', async () => {
    const cancel = vi.fn()
    render(
      <SheetPhotoReplacement
        sheetId="sheet-demo"
        photo={photo({ uploaded_by: { name_zh: 'DEMO', is_me: true } })}
        onCancel={cancel}
        onSaved={vi.fn()}
      />,
    )
    fireEvent.change(screen.getByLabelText('尚未編修照片'), {
      target: {
        files: [new File(['DEMO'], 'demo.jpg', { type: 'image/jpeg' })],
      },
    })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(
      await screen.findByRole('button', { name: '捨棄變更' }),
    ).toBeVisible()
    expect(cancel).not.toHaveBeenCalled()
  })
})
