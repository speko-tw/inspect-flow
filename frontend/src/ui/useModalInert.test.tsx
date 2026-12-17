import { render, screen } from '@testing-library/react'
import { createPortal } from 'react-dom'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'

import { useModalInert } from './useModalInert'

function Modal({ active }: { active: boolean }) {
  const [node, setNode] = useState<HTMLDivElement | null>(null)
  useModalInert(active, node)
  return createPortal(
    <div data-testid="modal" ref={setNode}>
      對話框
    </div>,
    document.body,
  )
}

describe('useModalInert', () => {
  it('開著 modal 時 body 其餘區塊 inert，關閉後只還原自己標記的', () => {
    const own = document.createElement('div')
    own.setAttribute('inert', '')
    document.body.append(own)
    const { rerender, unmount } = render(<Modal active />)
    const container = screen.getByTestId('modal').parentElement

    expect(container).toBe(document.body)
    const others = Array.from(document.body.children).filter(
      (child) => child !== screen.getByTestId('modal'),
    )
    expect(others.length).toBeGreaterThan(0)
    expect(others.every((child) => child.hasAttribute('inert'))).toBe(true)

    rerender(<Modal active={false} />)
    // 原本就 inert 的區塊不被還原掉。
    expect(own).toHaveAttribute('inert')
    expect(
      others
        .filter((child) => child !== own)
        .every((child) => !child.hasAttribute('inert')),
    ).toBe(true)

    unmount()
    own.remove()
  })
})
