import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { InspectionPoint } from './api'
import { NumericStandardEditor } from './NumericStandardEditor'

function point(): InspectionPoint {
  return {
    title: '合成數值項次',
    sequence: 1,
    instruction: '',
    text_standard: null,
    numeric_standard: {
      condition: 'range',
      range_form: 'interval',
      lower_bound: '1',
      upper_bound: '2',
      value: null,
      tolerance: null,
      unit: 'mm',
      measurement_field_client_key: 'field',
    },
    measurement_fields: [
      {
        clientKey: 'field',
        name: '長度',
        field_type: 'number',
        unit: 'mm',
      },
    ],
    evidence_requirements: [{ min_count: 1 }],
  }
}

describe('數值標準三組選項按鈕（UDS-R34）', () => {
  it('兩張檢查項目保持獨立單選群組，三組都有勾選線索並保留原回呼', () => {
    const updatePoint = vi.fn()
    const updateNumeric = vi.fn()
    render(
      <>
        {[0, 1].map((index) => (
          <NumericStandardEditor
            key={index}
            point={point()}
            pointIndex={index}
            errors={{}}
            updatePoint={updatePoint}
            updateNumeric={updateNumeric}
          />
        ))}
      </>,
    )
    for (const label of ['判定方式', '條件', '範圍形式']) {
      const groups = screen.getAllByRole('group', { name: label })
      expect(groups).toHaveLength(2)
      groups.forEach((group) => {
        expect(group).toHaveClass('tpl-option-buttons')
        const checked = within(group)
          .getAllByRole('radio')
          .filter((input) => (input as HTMLInputElement).checked)
        expect(checked).toHaveLength(1)
        expect(
          checked[0].closest('label')?.querySelector('.tpl-option-mark'),
        ).toHaveAttribute('aria-hidden', 'true')
      })
    }
    const kinds = screen.getAllByRole('group', { name: '判定方式' })
    expect(
      within(kinds[0]).getByRole('radio', { name: '數值' }),
    ).toHaveAttribute('name', 'standard-kind-0')
    expect(
      within(kinds[1]).getByRole('radio', { name: '數值' }),
    ).toHaveAttribute('name', 'standard-kind-1')
    within(kinds[1]).getByRole('radio', { name: '無' }).click()
    expect(updatePoint).toHaveBeenCalledWith(1, {
      numeric_standard: null,
      text_standard: null,
    })
    const conditions = screen.getAllByRole('group', { name: '條件' })
    within(conditions[0]).getByRole('radio', { name: '≤' }).click()
    expect(updateNumeric).toHaveBeenCalledWith(
      0,
      expect.objectContaining({ condition: '<=' }),
    )
    // TPL-R06：嚴格的 >、< 與 ≥、≤ 並列，點選時清掉範圍專用欄位。
    within(conditions[0]).getByRole('radio', { name: '>' }).click()
    expect(updateNumeric).toHaveBeenLastCalledWith(
      0,
      expect.objectContaining({
        condition: '>',
        range_form: null,
        lower_bound: null,
        upper_bound: null,
      }),
    )
    within(conditions[0]).getByRole('radio', { name: '<' }).click()
    expect(updateNumeric).toHaveBeenLastCalledWith(
      0,
      expect.objectContaining({ condition: '<' }),
    )
  })

  it('結構鎖定時判定方式仍不可更改', () => {
    const updatePoint = vi.fn()
    render(
      <NumericStandardEditor
        point={point()}
        pointIndex={0}
        errors={{}}
        structureLocked
        updatePoint={updatePoint}
        updateNumeric={vi.fn()}
      />,
    )
    const group = screen.getByRole('group', { name: '判定方式' })
    for (const radio of within(group).getAllByRole('radio')) {
      expect(radio).toBeDisabled()
    }
    // 原生 click 遵守 disabled；fireEvent 直接 dispatch 會繞過瀏覽器守門。
    within(group).getByRole('radio', { name: '文字' }).click()
    expect(updatePoint).not.toHaveBeenCalled()
  })
})
