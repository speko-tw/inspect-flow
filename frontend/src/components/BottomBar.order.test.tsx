import { act, render, screen } from '@testing-library/react'
import { Fragment, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { BottomBar } from './BottomBar'
import { Button } from './Button'

function mockDesktop(matches: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation(() => ({
      matches,
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  )
}

const names = () =>
  screen.getAllByRole('button').map((button) => button.textContent)

describe('#1305 BottomBar：DOM 順序＝視覺順序＝Tab 順序', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('電腦側欄直排：主要在最上面、退出類在最下面（DOM 就是這個順序）', () => {
    mockDesktop(true)
    render(
      <BottomBar
        stacked
        aria-label="側欄操作"
        desktopOnly={<Button>取消</Button>}
      >
        <Button>先存草稿</Button>
        <Button variant="primary">建立並派出</Button>
      </BottomBar>,
    )
    expect(names()).toEqual(['建立並派出', '先存草稿', '取消'])
  })

  it('手機橫排：退出在左、主要在右', () => {
    mockDesktop(false)
    render(
      <BottomBar
        stacked
        aria-label="側欄操作"
        desktopOnly={<Button>取消</Button>}
      >
        <Button>先存草稿</Button>
        <Button variant="primary">建立並派出</Button>
      </BottomBar>,
    )
    expect(names()).toEqual(['取消', '先存草稿', '建立並派出'])
  })

  it('不是直排版時不反轉，也不使用正 tabindex', () => {
    mockDesktop(true)
    const { container } = render(
      <BottomBar aria-label="流程操作">
        <>
          <Button>暫存離開</Button>
          <Button variant="primary">完成查驗</Button>
        </>
      </BottomBar>,
    )
    expect(names()).toEqual(['暫存離開', '完成查驗'])
    expect(
      container.querySelector(
        '[tabindex]:not([tabindex="-1"]):not([tabindex="0"])',
      ),
    ).toBeNull()
  })
})

describe('#1305 BottomBar 跨斷點只換順序，不重建節點', () => {
  afterEach(() => vi.unstubAllGlobals())

  function breakpoint(initial: boolean) {
    let matches = initial
    const listeners = new Set<() => void>()
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation(() => ({
        get matches() {
          return matches
        },
        addEventListener: (_: string, listener: () => void) =>
          listeners.add(listener),
        removeEventListener: (_: string, listener: () => void) =>
          listeners.delete(listener),
      })),
    )
    return (next: boolean) =>
      act(() => {
        matches = next
        for (const listener of listeners) listener()
      })
  }

  const variants: [string, () => ReactNode][] = [
    [
      '直接子元素',
      () => (
        <>
          <Button>先存草稿</Button>
          <Button variant="primary">建立並派出</Button>
        </>
      ),
    ],
    [
      'Fragment',
      () => (
        <Fragment>
          <Button>先存草稿</Button>
          <Button variant="primary">建立並派出</Button>
        </Fragment>
      ),
    ],
    [
      '帶 key 的 Fragment',
      () => (
        <Fragment key="actions">
          <Button>先存草稿</Button>
          <Button variant="primary">建立並派出</Button>
        </Fragment>
      ),
    ],
  ]

  for (const [label, children] of variants) {
    it(`${label}：手機→電腦，主要鈕節點相同、焦點保留`, () => {
      const set = breakpoint(false)
      render(
        <BottomBar
          stacked
          aria-label="側欄操作"
          desktopOnly={<Button>取消</Button>}
        >
          {children()}
        </BottomBar>,
      )
      const primary = screen.getByRole('button', { name: '建立並派出' })
      const draft = screen.getByRole('button', { name: '先存草稿' })
      primary.focus()
      expect(document.activeElement).toBe(primary)
      set(true)
      expect(names()).toEqual(['建立並派出', '先存草稿', '取消'])
      expect(screen.getByRole('button', { name: '建立並派出' })).toBe(primary)
      expect(screen.getByRole('button', { name: '先存草稿' })).toBe(draft)
      expect(document.activeElement).toBe(primary)
    })

    it(`${label}：電腦→手機，次要鈕節點相同、焦點保留`, () => {
      const set = breakpoint(true)
      render(
        <BottomBar
          stacked
          aria-label="側欄操作"
          desktopOnly={<Button>取消</Button>}
        >
          {children()}
        </BottomBar>,
      )
      const primary = screen.getByRole('button', { name: '建立並派出' })
      const draft = screen.getByRole('button', { name: '先存草稿' })
      draft.focus()
      set(false)
      expect(names()).toEqual(['取消', '先存草稿', '建立並派出'])
      expect(screen.getByRole('button', { name: '建立並派出' })).toBe(primary)
      expect(screen.getByRole('button', { name: '先存草稿' })).toBe(draft)
      expect(document.activeElement).toBe(draft)
    })
  }
})
