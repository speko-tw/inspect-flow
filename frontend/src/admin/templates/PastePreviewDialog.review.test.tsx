import { useState } from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { PastePreviewDialog } from './PastePreviewDialog'
import type { ParsedBatch } from './batchRows'

function Preview({
  initial,
  onConfirm = vi.fn(),
}: {
  initial: string
  onConfirm?: (parsed: ParsedBatch) => void
}) {
  const [text, setText] = useState(initial)
  return (
    <PastePreviewDialog
      text={text}
      currentCount={0}
      strip
      requireValid
      onTextChange={setText}
      onCancel={vi.fn()}
      onConfirm={onConfirm}
    />
  )
}
it('#1254 R1 未知欄集中確認，加入前不得丟失', () => {
  render(
    <Preview initial={'檢查項目\t檢查標準\t自訂欄\n管路\t無漏水\t重要內容'} />,
  )
  expect(screen.getByRole('button', { name: '加入項次' })).toBeDisabled()
  expect(screen.getByLabelText('第 3 欄對應')).toHaveValue('unconfirmed')
  fireEvent.change(screen.getByLabelText('第 3 欄對應'), {
    target: { value: 'instruction' },
  })
  expect(screen.getByRole('button', { name: '加入項次' })).toBeEnabled()
})
it('#1254 R1 可選表頭且同欄數修字保留人工對應與判定', () => {
  const confirmed = vi.fn()
  render(
    <Preview initial={'檢查項目\t自訂欄\n\t無漏水'} onConfirm={confirmed} />,
  )
  expect(screen.getByText(/請確認第一列是不是標題/)).toBeInTheDocument()
  fireEvent.click(
    screen.getByRole('checkbox', { name: '第一列是標題，不加入' }),
  )
  fireEvent.change(screen.getByLabelText('第 2 欄對應'), {
    target: { value: 'standard' },
  })
  fireEvent.change(screen.getByLabelText('沒有判定欄時'), {
    target: { value: 'text' },
  })
  fireEvent.change(screen.getByLabelText('貼上表格資料內容'), {
    target: { value: '檢查項目\t自訂欄\n管路\t無漏水' },
  })
  expect(screen.getByLabelText('第 2 欄對應')).toHaveValue('standard')
  expect(screen.getByLabelText('沒有判定欄時')).toHaveValue('text')
  expect(
    screen.getByRole('checkbox', { name: '第一列是標題，不加入' }),
  ).toBeChecked()
  expect(screen.getByRole('button', { name: '加入項次' })).toBeEnabled()
  fireEvent.click(screen.getByRole('button', { name: '加入項次' }))
  expect(confirmed).toHaveBeenCalledWith(
    expect.objectContaining({
      headerSkips: 1,
      rows: [
        expect.objectContaining({
          title: '管路',
          judgment: 'text',
          standard: '無漏水',
        }),
      ],
    }),
  )
  const textarea = screen.getByLabelText('貼上表格資料內容')
  textarea.focus()
  fireEvent.change(screen.getByLabelText('貼上表格資料內容'), {
    target: { value: '檢查項目\t檢查標準\t備註\n管路\t無漏水\t看這裡' },
  })
  expect(textarea).toHaveFocus()
  expect(
    screen.getByText('欄位對應已重新判斷，請再確認。'),
  ).toBeInTheDocument()
})
it('#1254 R1 第 51 列之後的錯誤可以看到列號與原因', () => {
  render(
    <Preview
      initial={[
        '檢查項目\t檢查標準',
        ...Array.from({ length: 50 }, (_, i) => `項次${i + 1}\t無裂縫`),
        '\t缺名稱',
      ].join('\n')}
    />,
  )
  expect(
    within(screen.getByLabelText('其餘列的問題')).getByText(
      /第 51 列.*請輸入項次名稱/,
    ),
  ).toBeInTheDocument()
})
