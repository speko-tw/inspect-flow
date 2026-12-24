import { render, screen } from '@testing-library/react'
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
})
