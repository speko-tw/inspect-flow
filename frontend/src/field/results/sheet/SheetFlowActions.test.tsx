import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SheetFlowActions } from './SheetFlowActions'

describe('現場操作列固定位置', () => {
  it('暫存維持次要，填齊只改前進按鈕強調並維持相同節點', () => {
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
    expect(save).toHaveClass('btn-secondary')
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

it('F27 填齊目前項目後，固定底列主要動作是下一項，暫存為次要', () => {
  const next = vi.fn()
  render(
    <SheetFlowActions
      left={1}
      review={false}
      saving={false}
      conflict={false}
      confirming={false}
      pending={0}
      notice=""
      saveLeave={vi.fn()}
      finish={vi.fn()}
      currentReady
      next={next}
    />,
  )
  expect(screen.getByRole('button', { name: '暫存離開' })).toHaveClass(
    'btn-secondary',
  )
  const button = screen.getByRole('button', { name: '下一項' })
  expect(button).toHaveClass('btn-primary')
  fireEvent.click(button)
  expect(next).toHaveBeenCalledOnce()
})
