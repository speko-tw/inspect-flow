import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import fixture from '../../../sheets/fixtures/sheets.get.response.json'
import type { SheetDetail, SheetPoint } from '../../../sheets'
import SheetPanel from './SheetPanel'

const baseSheet = fixture as SheetDetail
const basePoint = baseSheet.points[0]
const emptyNumericStandard: NonNullable<SheetPoint['numeric_standard']> = {
  value: null,
  condition: '>=',
  unit: 'MPa',
  tolerance: null,
  range_form: null,
  lower_bound: null,
  upper_bound: null,
  measurement_field_id: null,
}

function pointWith(
  numericStandard: SheetPoint['numeric_standard'],
): SheetPoint {
  return { ...basePoint, numeric_standard: numericStandard }
}

describe('SheetPanel', () => {
  it.each([
    [{ value: '20', condition: '>=', unit: 'MPa' }, '≥ 20 MPa'],
    [
      {
        value: null,
        condition: 'range',
        unit: 'mm',
        range_form: 'interval',
        lower_bound: '1',
        upper_bound: '5',
      },
      '1～5 mm',
    ],
    [
      {
        value: '20',
        condition: '=',
        unit: 'kPa',
        range_form: 'tolerance',
        tolerance: '2',
      },
      '＝ 20 ± 2 kPa',
    ],
  ] as const)('格式化數值標準 %s', (numericStandard, expected) => {
    const sheet = {
      ...baseSheet,
      points: [
        pointWith({
          ...emptyNumericStandard,
          ...numericStandard,
          measurement_field_id: null,
        }),
      ],
    }
    render(<SheetPanel sheet={sheet} tab="" />)
    expect(screen.getAllByRole('cell')[2]).toHaveTextContent(expected)
  })

  it('六欄表格保留說明、空標準、結果符號、嚴重度與備註', () => {
    render(
      <SheetPanel
        sheet={{
          ...baseSheet,
          points: [
            {
              ...basePoint,
              text_standard: null,
              numeric_standard: null,
            },
          ],
        }}
        tab=""
      />,
    )
    const table = screen.getByRole('table', { name: '檢查項目' })
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((e) => e.textContent),
    ).toEqual(['#', '檢查項目', '標準', '結果', '照片張數', '備註'])
    const row = within(table).getAllByRole('row')[1]
    const cells = within(row).getAllByRole('cell')
    expect(cells[0]).toHaveClass('data-table-number')
    expect(cells[1]).toHaveTextContent(basePoint.instruction!)
    expect(cells[2]).toHaveTextContent('—')
    expect(cells[3]).toHaveTextContent('✕ 不符合・一般')
    expect(within(cells[3]).getByText('✕ 不符合')).toHaveClass(
      'sheet-outcome-fail',
    )
    expect(cells[4]).toHaveTextContent('2 張')
    expect(cells[5]).toHaveTextContent(basePoint.result!.comment!)
  })

  it('符合有綠色語意與符號，實測當地時間不換時區', () => {
    const point = {
      ...basePoint,
      result: {
        ...basePoint.result!,
        outcome: 'PASS' as const,
        severity: null,
      },
    }
    render(<SheetPanel sheet={{ ...baseSheet, points: [point] }} tab="" />)
    expect(screen.getByText('✓ 符合')).toHaveClass('sheet-outcome-pass')
    expect(
      screen.getByText('實測・量測時間').closest('.sheet-measurement'),
    ).toHaveTextContent('2026/12/22 09:30')
    expect(screen.queryByText(/T09:30/)).toBeNull()
  })

  it('照片分頁列出各項目張數，不合併成總數', () => {
    const sheet = {
      ...baseSheet,
      points: [
        { ...basePoint, photo_count: 1 },
        { ...baseSheet.points[1], photo_count: 1 },
      ],
    }
    render(<SheetPanel sheet={sheet} tab="photos" />)
    expect(screen.getByText('各項目照片數')).toBeInTheDocument()
    expect(screen.queryByText('共 2 張')).toBeNull()
  })
  it('保留實測欄名稱、數值與回應單位', () => {
    const point = {
      ...basePoint,
      measurement_fields: [
        {
          field_id: 'demo-measurement',
          name: '壓力',
          field_type: 'number' as const,
          unit: 'MPa',
          required: true,
          time_role: null,
        },
      ],
      result: {
        ...basePoint.result!,
        measurements: [
          {
            field_id: 'demo-measurement',
            value: '2.5',
            unit: 'MPa',
          },
        ],
      },
    }
    render(<SheetPanel sheet={{ ...baseSheet, points: [point] }} tab="" />)
    expect(screen.getByText('實測・壓力')).toBeInTheDocument()
    expect(screen.getByText('2.5 MPa')).toBeInTheDocument()
  })

  it('不適用仍顯示種類與不能量測的原因', () => {
    const point = {
      ...basePoint,
      result: {
        ...basePoint.result!,
        outcome: 'NA' as const,
        severity: null,
        na_kind: 'CANNOT_MEASURE' as const,
        na_reason: '示範位置尚未開放',
      },
    }
    render(<SheetPanel sheet={{ ...baseSheet, points: [point] }} tab="" />)
    expect(
      screen.getByText('應查但無法量測：示範位置尚未開放'),
    ).toBeInTheDocument()
  })
})
