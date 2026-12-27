import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SheetFlowActions } from './SheetFlowActions'

describe('現場操作列固定位置', () => {
  it('未填齊優先暫存，填齊只改強調並維持相同按鈕節點', () => {
    const props = {
      review: false,
      saving: false,
      conflict: false,
      confirming: false,
      pending: 0,
      notice: '',
      saveLeave: vi.fn(),
      finish: vi.fn(),
    }
    const { rerender } = render(<SheetFlowActions {...props} left={2} />)
    const save = screen.getByRole('button', { name: '暫存離開' })
    const complete = screen.getByRole('button', { name: /完成查驗/ })
    expect(screen.getByRole('group', { name: '查驗單操作' })).toHaveAttribute(
      'data-desktop-sticky',
      'true',
    )
    expect(screen.getAllByRole('button')).toEqual([save, complete])
    expect(save).toHaveClass('btn-primary')
    expect(complete).toHaveClass('btn-secondary')
    fireEvent.click(save)
    fireEvent.click(complete)
    expect(props.saveLeave).toHaveBeenCalledOnce()
    expect(props.finish).toHaveBeenCalledOnce()
    rerender(<SheetFlowActions {...props} left={0} />)
    expect(screen.getAllByRole('button')).toEqual([save, complete])
    expect(save).toHaveClass('btn-secondary')
    expect(complete).toHaveClass('btn-primary')
  })
})
