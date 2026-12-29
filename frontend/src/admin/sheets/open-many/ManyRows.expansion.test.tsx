import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { MemoryRouter } from 'react-router'
import { expect, it } from 'vitest'
import { emptyForm } from '../open/openForm'
import { blankRow, NO_ZONE, type ManyRow, type RowErrors } from './manyForm'
import { ManyRows } from './ManyRows'

function Example({
  row,
  initialRows,
  errors = {},
}: {
  row?: ManyRow
  initialRows?: ManyRow[]
  errors?: Record<string, RowErrors>
}) {
  const [rows, setRows] = useState(
    initialRows ?? [
      row ?? {
        ...blankRow(),
        name: 'DEMO 第一張',
        tag: 'DEMO-DELIVERY',
        collapsed: true,
      },
    ],
  )
  return (
    <MemoryRouter>
      <ManyRows
        rows={rows}
        shared={emptyForm()}
        lists={{ zones: [], batches: [], assignees: [], checklists: [] }}
        projectId="DEMO-project"
        errors={errors}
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

it('觸控另一列刪除時，先完成刪除再收合正在編輯的列', async () => {
  const first = { ...blankRow(), name: 'DEMO 第一張' }
  const second = { ...blankRow(), name: 'DEMO 第二張' }
  render(<Example initialRows={[first, second]} />)
  const input = screen.getByRole('textbox', { name: '第 1 列 分項名稱' })
  const row = input.closest('li')!
  const remove = screen.getByRole('button', { name: '刪除第 2 列' })
  input.focus()
  fireEvent.pointerDown(remove)
  fireEvent.pointerUp(remove)
  fireEvent.blur(input, { relatedTarget: null })
  fireEvent.click(remove)
  await screen.findByText('已刪除第 2 張')
  await waitFor(() => expect(row).toHaveAttribute('data-collapsed', 'true'))
})

it.each(['mouse', 'touch'])(
  'N2：另一列刪除的 %s 按住期間不會先收合目前編輯列',
  async (pointerType) => {
    const first = { ...blankRow(), name: 'DEMO 第一張', collapsed: false }
    const second = { ...blankRow(), name: 'DEMO 第二張', collapsed: false }
    render(<Example initialRows={[first, second]} />)
    const input = screen.getByRole('textbox', { name: '第 1 列 分項名稱' })
    const row = input.closest('li')!
    const remove = screen.getByRole('button', { name: '刪除第 2 列' })
    input.focus()
    fireEvent.pointerDown(remove, { pointerType })
    fireEvent.blur(input, { relatedTarget: null })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(row).not.toHaveAttribute('data-collapsed', 'true')
    fireEvent.pointerUp(remove, { pointerType })
    fireEvent.click(remove)
    await screen.findByText('已刪除第 2 張')
  },
)

it.each(['外部點按', '鍵盤離列', '沒有 click 的 pointer 結束'])(
  '%s 會清理未完成的觸控狀態',
  async (exitPath) => {
    render(<Example row={{ ...blankRow(), name: 'DEMO 第一張' }} />)
    const input = screen.getByRole('textbox', { name: '第 1 列 分項名稱' })
    const row = input.closest('li')!
    const location = screen.getByRole('button', {
      name: '第 1 列 位置：選位置',
    })
    fireEvent.pointerDown(location)
    fireEvent.pointerUp(location)
    if (exitPath === '外部點按') fireEvent.pointerDown(document.body)
    else if (exitPath === '鍵盤離列')
      fireEvent.keyDown(document, { key: 'Tab' })
    else
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      )
    fireEvent.blur(input, {
      relatedTarget: screen.getByRole('button', { name: 'DEMO 下一列' }),
    })
    await waitFor(() => expect(row).toHaveAttribute('data-collapsed', 'true'))
  },
)

const prefilledQuantityCases = [375, 768, 1024, 1280].flatMap((width) => [
  { width, qty: '12', unit: '' },
  { width, qty: '', unit: '箱' },
  { width, qty: '12', unit: '箱' },
])

it.each(prefilledQuantityCases)(
  '#1355：既有數量或單位一律顯示，不能收合（$width px）',
  ({ width, qty, unit }) => {
    const originalWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: width,
    })
    try {
      const row: ManyRow = {
        ...blankRow(),
        name: 'DEMO 既有進貨資料',
        qty: qty ? { [NO_ZONE]: qty } : {},
        received_qty_unit: unit,
      }
      render(<Example row={row} />)
      const item = screen
        .getByRole('textbox', { name: '第 1 列 分項名稱' })
        .closest('li')!
      expect(item).toHaveAttribute('data-more', 'true')
      const quantityToggle = screen.getByRole('button', {
        name: '第 1 列 進貨數量與單位',
      })
      expect(quantityToggle).toHaveAttribute('aria-expanded', 'true')
      expect(quantityToggle).toBeDisabled()
      expect(quantityToggle).toHaveAttribute('aria-controls')
      expect(
        screen.getByRole('textbox', { name: '第 1 列 進貨數量' }),
      ).toHaveValue(qty)
      expect(
        screen.getByRole('textbox', { name: '第 1 列 單位' }),
      ).toHaveValue(unit)
      fireEvent.click(quantityToggle)
      expect(item).toHaveAttribute('data-more', 'true')
    } finally {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value: originalWidth,
      })
    }
  },
)

it('錯誤強制展開但沒有數量時，按鈕說明待修正而不宣稱數量已填', () => {
  const row = { ...blankRow(), name: 'DEMO 無數量錯誤' }
  render(
    <Example errors={{ [row.id]: { assignee_id: '請選派給' } }} row={row} />,
  )
  const item = screen
    .getByRole('textbox', { name: '第 1 列 分項名稱' })
    .closest('li')!
  expect(item).toHaveAttribute('data-more', 'true')
  expect(screen.getByText('其他設定（有欄位待修正）')).toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: '第 1 列 進貨數量與單位' }),
  ).toHaveTextContent('有欄位待修正')
})
