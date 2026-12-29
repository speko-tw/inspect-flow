import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { PhotoImage, Thumb } from './index'

const HINT = '請重新整理；仍不行請找系統管理員。'

describe('PhotoImage（#1305）', () => {
  it('讀取中有提示，載入後移除；讀不到時換成說明，不留破圖', () => {
    render(<PhotoImage alt="內業版，A 棟" src="/photo/1" />)
    const image = screen.getByRole('img', { name: '內業版，A 棟' })
    expect(screen.getByText('載入照片中…')).toBeInTheDocument()
    fireEvent.load(image)
    expect(screen.queryByText('載入照片中…')).toBeNull()
    expect(image).toBeVisible()

    fireEvent.error(image)
    expect(screen.queryByRole('img', { name: '內業版，A 棟' })).toBeNull()
    const group = screen.getByRole('group', {
      name: '照片讀不到：內業版，A 棟',
    })
    expect(group).toHaveTextContent(HINT)
  })

  it('重試重新建立圖片並帶新參數；再失敗仍可重試，成功後恢復', () => {
    render(<PhotoImage alt="照片" src="/photo/1?v=abc" />)
    fireEvent.error(screen.getByRole('img', { name: '照片' }))
    fireEvent.click(screen.getByRole('button', { name: '重試' }))
    const retried = screen.getByRole('img', { name: '照片' })
    expect(retried).toHaveAttribute('src', '/photo/1?v=abc&_retry=1')
    fireEvent.error(retried)
    fireEvent.click(screen.getByRole('button', { name: '重試' }))
    const again = screen.getByRole('img', { name: '照片' })
    expect(again).toHaveAttribute('src', '/photo/1?v=abc&_retry=2')
    fireEvent.load(again)
    expect(screen.queryByText('照片讀不到')).toBeNull()
  })

  it('換來源就回到讀取中，並重新計重試次數', () => {
    const view = render(<PhotoImage alt="照片" src="/a" />)
    fireEvent.error(screen.getByRole('img', { name: '照片' }))
    fireEvent.click(screen.getByRole('button', { name: '重試' }))
    view.rerender(<PhotoImage alt="照片" src="/b" />)
    expect(screen.getByRole('img', { name: '照片' })).toHaveAttribute(
      'src',
      '/b',
    )
    expect(screen.getByText('載入照片中…')).toBeInTheDocument()
  })

  it('外層已是按鈕時不放重試鈕，仍顯示說明', () => {
    render(
      <button type="button">
        <PhotoImage alt="照片" interactive={false} src="/a" />
      </button>,
    )
    fireEvent.error(screen.getByRole('img', { name: '照片' }))
    expect(screen.getByText('照片讀不到')).toBeVisible()
    expect(screen.queryByRole('button', { name: '重試' })).toBeNull()
  })
})

describe('Thumb 讀取狀態（#1305）', () => {
  it('讀取中框內有提示，不是空白黑框', () => {
    render(<Thumb alt="改善照片" src="/p" />)
    expect(screen.getByText('載入照片中…')).toBeInTheDocument()
    fireEvent.load(screen.getByRole('img', { name: '改善照片' }))
    expect(screen.queryByText('載入照片中…')).toBeNull()
  })

  it('讀不到時框內是重試鈕、框下有簡短做法，不能再開原比例', () => {
    const open = vi.fn()
    render(<Thumb alt="改善照片" caption="圖下說明" onOpen={open} src="/p" />)
    fireEvent.error(screen.getByRole('img', { name: '改善照片' }))
    expect(screen.queryByRole('button', { name: /看原比例/ })).toBeNull()
    const retry = screen.getByRole('button', {
      name: '照片讀不到，重試：改善照片',
    })
    expect(retry).toHaveAccessibleDescription(HINT)
    expect(screen.getByText('圖下說明')).toBeInTheDocument()
    // 鍵盤可操作：原生按鈕，Enter／Space 即重試。
    retry.focus()
    fireEvent.click(retry)
    const image = screen.getByRole('img', { name: '改善照片' })
    expect(image).toHaveAttribute('src', '/p?_retry=1')
    fireEvent.load(image)
    expect(
      screen.getByRole('button', { name: '看原比例：改善照片' }),
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '看原比例：改善照片' }))
    expect(open).toHaveBeenCalledTimes(1)
  })
})
