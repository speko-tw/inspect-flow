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
            {
              ...point,
              point_id: 'point-3',
              sequence: 3,
              title: 'DEMO 已填齊',
              photo_count: 1,
              result: resultFor('30'),
            },
            {
              ...point,
              point_id: 'point-4',
              sequence: 4,
              title: 'DEMO 待填',
            },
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
            { kind: 'result_missing', point_id: 'point-4', item_id: 'item-4' },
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
    expect(row).toHaveTextContent('›')
    const list = screen.getByRole('list')
    expect(list).toHaveClass('sheet-review-list')
    expect(list.closest('.sheet-review-card')).toContainElement(row)
    expect(list.querySelectorAll(':scope > li')).toHaveLength(4)
    expect(
      screen.getByRole('button', { name: '檢視：DEMO 已填齊' }),
    ).toHaveTextContent('›')
    expect(screen.queryByText('看這項')).not.toBeInTheDocument()
    fireEvent.click(row)
    expect(open).toHaveBeenLastCalledWith('point-1')
    fireEvent.click(
      screen.getByRole('button', { name: '前往填寫：DEMO 缺項' }),
    )
    expect(open).toHaveBeenLastCalledWith('point-2', '/measurements/0/value')
    fireEvent.click(
      screen.getByRole('button', { name: '前往填寫：DEMO 待填' }),
    )
    expect(open).toHaveBeenLastCalledWith('point-4', undefined)
  })
})

it('OF1 F35：完成前列出整張照片數', () => {
  render(
    <SheetReview
      sheet={{ ...sheet, photo_count: 7 }}
      check={null}
      errors={{}}
      disabled={false}
      value={{}}
      onChange={vi.fn()}
      open={vi.fn()}
      retry={vi.fn()}
    />,
  )
  expect(screen.getByText('照片 7 張')).toBeVisible()
})
