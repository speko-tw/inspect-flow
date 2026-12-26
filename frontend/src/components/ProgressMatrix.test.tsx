import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { DataMemoryRouter } from '../testing/DataMemoryRouter'
import { ProgressMatrix, sumCells } from './ProgressMatrix'

describe('ProgressMatrix 草稿', () => {
  it('合計保留草稿、完成與缺失張數', () => {
    expect(
      sumCells([
        { done: 2, total: 3, defects: 1, draft: 2 },
        { done: 1, total: 1, draft: null },
      ]),
    ).toEqual({ done: 3, total: 4, defects: 1, draft: 2 })
  })
  it('只有草稿時保留入口與可及張數，不顯示 0/0', () => {
    render(
      <DataMemoryRouter>
        <ProgressMatrix
          label="進度"
          columns={[{ key: 'TEST', label: '測試' }]}
          rows={[
            {
              key: 'DEMO',
              label: '示範系統',
              cells: {
                TEST: { done: 0, total: 0, draft: 2 },
              },
            },
          ]}
          cellTo={() => '/sheets'}
        />
      </DataMemoryRouter>,
    )
    const link = screen.getByRole('link', {
      name: '示範系統 測試：草稿 2 張',
    })
    expect(link).toHaveTextContent('草稿 2')
    expect(screen.getByRole('table')).not.toHaveTextContent('0/0')
    expect(link.querySelector('small')).toBeInTheDocument()
  })
})
