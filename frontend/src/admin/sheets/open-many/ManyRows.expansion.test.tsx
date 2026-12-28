import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { MemoryRouter } from 'react-router'
import { expect, it } from 'vitest'
import { emptyForm } from '../open/openForm'
import { blankRow } from './manyForm'
import { ManyRows } from './ManyRows'

function Example() {
  const [rows, setRows] = useState([
    {
      ...blankRow(),
      name: 'DEMO 第一張',
      tag: 'DEMO-DELIVERY',
      collapsed: true,
    },
  ])
  return (
    <MemoryRouter>
      <ManyRows
        rows={rows}
        shared={emptyForm()}
        lists={{ zones: [], batches: [], assignees: [], checklists: [] }}
        projectId="DEMO-project"
        errors={{}}
        duplicates={{}}
        onDismissDuplicate={() => {}}
        onChange={setRows}
      />
      <button>DEMO 下一列</button>
    </MemoryRouter>
  )
}

it.each(['click', 'Enter', 'Space'])(
  '#1305：%s 展開後按鈕隱藏的失焦不會再收合，真正離列仍會收合',
  async (method) => {
    render(<Example />)
    const user = userEvent.setup()
    const input = screen.getByRole('textbox', { name: '第 1 列 分項名稱' })
    const row = input.closest('li')!
    for (let cycle = 0; cycle < 3; cycle += 1) {
      expect(row).toHaveAttribute('data-collapsed', 'true')
      const expand = screen.getByRole('button', { name: '展開第 1 張' })
      if (method === 'click') fireEvent.click(expand)
      else {
        expand.focus()
        await user.keyboard(method === 'Enter' ? '{Enter}' : ' ')
      }
      // 真瀏覽器會在 CSS 隱藏剛點的按鈕後送出 focusout，jsdom 不會。
      fireEvent.blur(expand, { relatedTarget: null })
      expect(row).not.toHaveAttribute('data-collapsed')
      expect(input).toHaveValue('DEMO 第一張')
      expect(
        screen.getByRole('textbox', { name: '第 1 列 送貨單號' }),
      ).toHaveValue('DEMO-DELIVERY')
      fireEvent.blur(input, {
        relatedTarget: screen.getByRole('button', {
          name: '第 1 列 位置：選位置',
        }),
      })
      expect(row).not.toHaveAttribute('data-collapsed')
      fireEvent.blur(input, {
        relatedTarget: screen.getByRole('button', { name: 'DEMO 下一列' }),
      })
    }
    expect(row).toHaveAttribute('data-collapsed', 'true')
  },
)
