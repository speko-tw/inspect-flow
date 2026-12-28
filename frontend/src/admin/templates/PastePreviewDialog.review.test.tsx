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
  expect(screen.getByRole('button', { name: '加入檢查項目' })).toBeDisabled()
  expect(screen.getByLabelText('第 3 欄對應')).toHaveValue('unconfirmed')
  fireEvent.change(screen.getByLabelText('第 3 欄對應'), {
    target: { value: 'instruction' },
  })
  expect(screen.getByRole('button', { name: '加入檢查項目' })).toBeEnabled()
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
  expect(screen.getByRole('button', { name: '加入檢查項目' })).toBeEnabled()
  fireEvent.click(screen.getByRole('button', { name: '加入檢查項目' }))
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
      /第 51 列.*請輸入檢查項目名稱/,
    ),
  ).toBeInTheDocument()
})

const HEADED = [
  '項次\t檢查項目\t檢查標準\t檢查結果',
  '1\t管路外觀\t無漏水\t',
  '2\t支架\t無鬆脫\t',
  '3\t接地\t連續\t',
].join('\n')
const HEADER_LINE_REMOVED = HEADED.split('\n').slice(1).join('\n')

function addedTitles(confirmed: ReturnType<typeof vi.fn>) {
  const parsed = confirmed.mock.calls[0][0] as ParsedBatch
  return parsed.rows.map((row) => [row.title, row.standard])
}

it('#1254 R2 貼上後刪掉標題列，三筆資料原樣加入', () => {
  const confirmed = vi.fn()
  render(<Preview initial={HEADED} onConfirm={confirmed} />)
  expect(screen.getByText('將加入 3 列')).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('貼上表格資料內容'), {
    target: { value: HEADER_LINE_REMOVED },
  })
  expect(screen.getByText('將加入 3 列')).toBeInTheDocument()
  expect(
    screen.getByRole('checkbox', { name: '第一列是標題，不加入' }),
  ).not.toBeChecked()
  fireEvent.click(screen.getByRole('button', { name: '加入檢查項目' }))
  expect(addedTitles(confirmed)).toEqual([
    ['管路外觀', '無漏水'],
    ['支架', '無鬆脫'],
    ['接地', '連續'],
  ])
})

it('#1254 R2 使用者手動切換後只改一個字，選擇保留', () => {
  const confirmed = vi.fn()
  render(<Preview initial={HEADED} onConfirm={confirmed} />)
  const box = () =>
    screen.getByRole('checkbox', { name: '第一列是標題，不加入' })
  fireEvent.click(box())
  fireEvent.click(box())
  expect(box()).toBeChecked()
  fireEvent.change(screen.getByLabelText('貼上表格資料內容'), {
    target: { value: HEADED.replace('無漏水', '無滲漏') },
  })
  expect(box()).toBeChecked()
  expect(screen.getByText('將加入 3 列')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '加入檢查項目' }))
  expect(addedTitles(confirmed)[0]).toEqual(['管路外觀', '無滲漏'])
})

it('#1254 R2 使用者勾選後刪掉標題列，取消勾選並提示', () => {
  const confirmed = vi.fn()
  render(<Preview initial={HEADED} onConfirm={confirmed} />)
  const box = () =>
    screen.getByRole('checkbox', { name: '第一列是標題，不加入' })
  fireEvent.click(box())
  fireEvent.click(box())
  fireEvent.change(screen.getByLabelText('貼上表格資料內容'), {
    target: { value: HEADER_LINE_REMOVED },
  })
  expect(box()).not.toBeChecked()
  expect(screen.getByText(/標題列已不在/)).toBeInTheDocument()
  expect(screen.getByText('將加入 3 列')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '加入檢查項目' }))
  expect(addedTitles(confirmed)).toHaveLength(3)
})

it('#1254 R2 No.、項目、檢查方法標題自動對應', () => {
  render(
    <Preview
      initial={'No.\t項目\t檢查標準\t檢查方法\n1\t管路\t無漏水\t目視'}
    />,
  )
  expect(screen.getByLabelText('第 1 欄對應')).toHaveValue('skip')
  expect(screen.getByLabelText('第 2 欄對應')).toHaveValue('title')
  expect(screen.getByLabelText('第 4 欄對應')).toHaveValue('instruction')
  expect(screen.getByRole('button', { name: '加入檢查項目' })).toBeEnabled()
})

it('#1254 R2 只是欄位未確認時，說明指出哪一欄', () => {
  render(
    <Preview initial={'檢查項目\t檢查標準\t自訂欄\n管路\t無漏水\t重要內容'} />,
  )
  const button = screen.getByRole('button', { name: '加入檢查項目' })
  expect(button).toBeDisabled()
  expect(button).toHaveAccessibleDescription(/第 3 欄/)
  expect(button).not.toHaveAccessibleDescription(/無法解析/)
})

const UNKNOWN_HEADER = [
  '檢查重點\t驗收要求',
  '管路\t無漏水',
  '支架\t無鬆脫',
  '接地\t連續',
].join('\n')

it('#1254 R3 標題認不出、手動勾選後刪掉標題列，取消勾選並提示', () => {
  const confirmed = vi.fn()
  render(<Preview initial={UNKNOWN_HEADER} onConfirm={confirmed} />)
  const box = () =>
    screen.getByRole('checkbox', { name: '第一列是標題，不加入' })
  fireEvent.click(box())
  expect(screen.getByText('將加入 3 列')).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('貼上表格資料內容'), {
    target: { value: UNKNOWN_HEADER.split('\n').slice(1).join('\n') },
  })
  expect(box()).not.toBeChecked()
  expect(screen.getByText(/標題列已不在/)).toBeInTheDocument()
  expect(screen.getByText('將加入 3 列')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '加入檢查項目' }))
  expect(addedTitles(confirmed)[0]).toEqual(['管路', '無漏水'])
})

it.each([
  ['刪掉最後一筆', (lines: string[]) => lines.slice(0, 3), 2],
  ['刪掉第一筆資料', (lines: string[]) => [lines[0], ...lines.slice(2)], 2],
  [
    '改後面資料的字',
    (lines: string[]) => lines.map((line) => line.replace('無鬆脫', '無鬆動')),
    3,
  ],
])('#1254 R3 手動勾選後%s，不誤取消', (_name, edit, count) => {
  render(<Preview initial={UNKNOWN_HEADER} />)
  const box = () =>
    screen.getByRole('checkbox', { name: '第一列是標題，不加入' })
  fireEvent.click(box())
  fireEvent.change(screen.getByLabelText('貼上表格資料內容'), {
    target: { value: edit(UNKNOWN_HEADER.split('\n')).join('\n') },
  })
  expect(box()).toBeChecked()
  expect(screen.queryByText(/標題列已不在/)).not.toBeInTheDocument()
  expect(screen.getByText(`將加入 ${count} 列`)).toBeInTheDocument()
})
