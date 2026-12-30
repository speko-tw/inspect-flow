import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { ReportTemplateCatalog } from './ReportTemplateCatalog'

afterEach(() => vi.unstubAllGlobals())

it('提供示範樣板下載，欄位清單不列目前帶不出資料的欄位', async () => {
  const field = (name: string, available: boolean) => ({
    name,
    section: '每頁共用表頭',
    required: name === '工程名稱',
    available,
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        fields: [field('工程名稱', true), field('公司Logo', false)],
      }),
    ),
  )
  render(<ReportTemplateCatalog />)
  expect(await screen.findByText('{{工程名稱}}')).toBeInTheDocument()
  expect(screen.queryByText('{{公司Logo}}')).toBeNull()
  const link = screen.getByText('下載示範樣板').closest('a')!
  expect(link).toHaveAttribute('href', '/api/v1/reports/templates/example')
  expect(link).toHaveAttribute('download', '自主檢查表示範樣板.docx')
  expect(document.body.textContent ?? '').not.toMatch(
    /[，。；：！？、] [\p{Script=Han}]/u,
  )
})

it('複製失敗時用錯誤提示，並保留手動複製說明', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        fields: [
          {
            name: '工程名稱',
            section: '每頁共用表頭',
            required: true,
            available: true,
          },
        ],
      }),
    ),
  )
  const writeText = vi.fn().mockRejectedValue(new Error('denied'))
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
  render(<ReportTemplateCatalog />)
  fireEvent.click(
    await screen.findByRole('button', { name: '複製工程名稱標記' }),
  )
  const alert = await screen.findByRole('alert')
  expect(alert).toHaveClass('notice-error')
  expect(alert).toHaveTextContent('無法自動複製，請選取標記文字手動複製。')
  expect(writeText).toHaveBeenCalledWith('{{工程名稱}}')
})
