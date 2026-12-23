import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ProjectReadonlyNotice } from './lifecycle'

const original = Element.prototype.scrollIntoView

afterEach(() => {
  Element.prototype.scrollIntoView = original
})

it.each(['CLOSED', 'ARCHIVED'] as const)(
  '%s 的唯讀說明不自動捲動，避免把下方的操作結果拉出畫面',
  (state) => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    // jsdom 沒有版面；放在視窗外才會觸發 Notice 的揭露。
    const rect = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, -900, 300, 60))
    render(<ProjectReadonlyNotice state={state} />)
    expect(screen.getByText(/查看/)).toBeInTheDocument()
    expect(scroll).not.toHaveBeenCalled()
    rect.mockRestore()
  },
)
