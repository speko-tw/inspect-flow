import { createRef } from 'react'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { PageHeader } from './PageHeader'

describe('PageHeader 選用標題焦點', () => {
  it('既有呼叫不新增焦點入口，保留標題、說明與動作順序', () => {
    const view = render(
      <PageHeader
        title="示範頁"
        description="說明"
        action={<button>新增</button>}
      />,
    )
    const heading = screen.getByRole('heading', { level: 1, name: '示範頁' })
    expect(heading).not.toHaveAttribute('tabindex')
    expect(view.container.querySelector('header')?.children[0]).toBe(heading)
    expect(
      view.container.querySelector('header')?.children[1],
    ).toHaveTextContent('說明')
    expect(
      view.container.querySelector('header')?.children[2],
    ).toContainElement(screen.getByRole('button', { name: '新增' }))
  })
  it('只在傳入 ref 時允許程式聚焦，並保留說明內的語意', () => {
    const titleRef = createRef<HTMLHeadingElement>()
    render(
      <PageHeader
        title="示範文章"
        titleRef={titleRef}
        description={<strong>重要說明</strong>}
      />,
    )
    expect(titleRef.current).toBe(
      screen.getByRole('heading', { name: '示範文章' }),
    )
    expect(titleRef.current).toHaveAttribute('tabindex', '-1')
    titleRef.current?.focus()
    expect(titleRef.current).toHaveFocus()
    expect(screen.getByText('重要說明').tagName).toBe('STRONG')
  })
})
