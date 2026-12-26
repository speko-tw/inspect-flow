import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SheetReview } from './SheetReview'
import { point, resultFor, sheet } from './testFixtures'

describe('完成前檢視的整列入口', () => {
  it('填齊列可直接開啟，缺項列保留去填並指向缺漏欄位', () => {
    const open = vi.fn()
    render(
      <SheetReview
        sheet={{
          ...sheet,
          points: [
            { ...point, photo_count: 1, result: resultFor('10') },
            { ...point, point_id: 'point-2', sequence: 2, title: 'DEMO 缺項' },
          ],
        }}
        check={{
          ready: false,
          problems: [
            {
              kind: 'result_invalid',
              point_id: 'point-2',
              item_id: 'item-1',
              measurement_field_id: 'length',
            },
          ],
          summary: {
            point_count: 2,
            answered_count: 1,
            pass_count: 1,
            fail_count: 0,
            na_count: 0,
          },
        }}
        errors={{}}
        disabled={false}
        value={{}}
        onChange={vi.fn()}
        open={open}
        retry={vi.fn()}
      />,
    )
    const row = screen.getByRole('button', { name: '檢視：示範長度' })
    expect(row).toHaveTextContent('長度：10 mm')
    expect(screen.queryByText('看這項')).not.toBeInTheDocument()
    fireEvent.click(row)
    expect(open).toHaveBeenLastCalledWith('point-1')
    fireEvent.click(
      screen.getByRole('button', { name: '前往填寫：DEMO 缺項' }),
    )
    expect(open).toHaveBeenLastCalledWith('point-2', '/measurements/0/value')
  })
})
