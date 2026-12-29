import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

import { TemplatePointPaste } from './TemplatePointPaste'

it('#1249 範本舊編輯器共用標題辨識、欄位對應與可調判定', () => {
  const append = vi.fn()
  render(<TemplatePointPaste count={0} disabled={false} onAppend={append} />)
  fireEvent.click(screen.getByRole('button', { name: '貼上表格資料' }))
  const dialog = screen.getByRole('dialog')
  fireEvent.change(within(dialog).getByLabelText('貼上表格資料內容'), {
    target: {
      value: '項次\t檢查項目\t檢查標準\t檢查結果\n1\tDEMO 接頭\t無滲漏\t符合',
    },
  })
  expect(within(dialog).getByLabelText('第 4 欄對應')).toHaveValue('skip')
  fireEvent.click(within(dialog).getByRole('button', { name: '加入檢查項目' }))
  expect(append).toHaveBeenCalledWith([
    expect.objectContaining({
      title: 'DEMO 接頭',
      text_standard: { text: '無滲漏' },
      numeric_standard: null,
    }),
  ])
})
