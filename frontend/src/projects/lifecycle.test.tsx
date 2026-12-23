import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ProjectReadonlyNotice } from './lifecycle'

const original = Element.prototype.scrollIntoView

afterEach(() => {
  Element.prototype.scrollIntoView = original
})

it.each([
  // 現場頁：這條說明是操作消失的唯一解釋，必須捲入畫面。
  { autoReveal: undefined, calls: true },
  // 專案頁：不得捲動，否則下方的操作結果會被拉出畫面。
  { autoReveal: false, calls: false },
])('autoReveal=$autoReveal 時是否捲動：$calls', ({ autoReveal, calls }) => {
  const scroll = vi.fn()
  Element.prototype.scrollIntoView = scroll
  // jsdom 沒有版面；放在視窗外才會觸發 Notice 的揭露。
  const rect = vi
    .spyOn(Element.prototype, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, -900, 300, 60))
  render(<ProjectReadonlyNotice autoReveal={autoReveal} state="CLOSED" />)
  expect(screen.getByText(/專案已結案/)).toBeInTheDocument()
  expect(scroll.mock.calls.length > 0).toBe(calls)
  rect.mockRestore()
})
