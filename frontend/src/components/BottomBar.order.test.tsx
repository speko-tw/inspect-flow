import { render, screen } from '@testing-library/react'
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
