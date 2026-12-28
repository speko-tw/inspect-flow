import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import fixture from '../../../sheets/fixtures/sheets.get.response.json'
import { deficienciesApi } from '../../../sheets'
import type { SheetDetail, SheetPoint } from '../../../sheets'
import { DataMemoryRouter } from '../../../testing/DataMemoryRouter'
import SheetPanel from './SheetPanel'

vi.mock('../../../sheets', async (original) => {
  const module = await original<typeof import('../../../sheets')>()
  return {
    ...module,
    deficienciesApi: { ...module.deficienciesApi, list: vi.fn() },
  }
})

const base = fixture as unknown as SheetDetail
const template = base.points[0]

/** 第 n 個項目：依判定給結果；`FAIL` 另有嚴重度。 */
function point(n: number, outcome: 'PASS' | 'FAIL' | 'NA'): SheetPoint {
  return {
    ...template,
    point_id: `point-${n}`,
    sequence: n,
    title: `DEMO 項目 ${n}`,
    needs_refill: false,
    draft: null,
    result: {
      ...template.result!,
      point_id: `point-${n}`,
      outcome,
      severity: outcome === 'FAIL' ? 'MODERATE' : null,
      na_kind: outcome === 'NA' ? 'NONE' : null,
      na_reason: null,
      measurements: [],
      comment: null,
    },
  }
}

const OUTCOMES = ['PASS', 'PASS', 'FAIL', 'NA', 'PASS', 'FAIL'] as const
const six = (): SheetDetail => ({
  ...base,
  status: 'COMPLETED',
  deficiency: { total: 2, open: 1 },
  points: OUTCOMES.map((o, i) => point(i + 1, o)),
})

function show(sheet: SheetDetail) {
  render(
    <DataMemoryRouter initialEntries={['/projects/p1/sheets/s1']}>
      <SheetPanel sheet={sheet} tab="" permissions={['evidence.read']} />
    </DataMemoryRouter>,
  )
}

/** 表格裡依顯示順序的項目標題。 */
const titles = () =>
  screen
    .getAllByText(/^DEMO 項目 \d$/, { selector: 'strong' })
    .map((node) => node.textContent)

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(deficienciesApi.list).mockResolvedValue({
    items: [
      { point_id: 'point-3', state: 'OPEN' },
      { point_id: 'point-6', state: 'IMPROVED' },
    ],
  } as Awaited<ReturnType<typeof deficienciesApi.list>>)
})

describe('檢查項目篩選（P03）', () => {
  it('項目少於 6 個：不顯示篩選，維持項次順序', () => {
    show({ ...six(), points: six().points.slice(0, 5) })
    expect(screen.queryByRole('group', { name: '檢查項目篩選' })).toBeNull()
    expect(titles()).toEqual([1, 2, 3, 4, 5].map((n) => `DEMO 項目 ${n}`))
    expect(deficienciesApi.list).not.toHaveBeenCalled()
  })

  it('6 個以上：有四個篩選與張數，預設不符合排前面、其餘維持項次順序', async () => {
    show(six())
    const group = await screen.findByRole('group', { name: '檢查項目篩選' })
    expect(
      within(group)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(
      expect.arrayContaining([
        expect.stringContaining('全部'),
        expect.stringContaining('不符合'),
        expect.stringContaining('不適用'),
        expect.stringContaining('待改善'),
      ]),
    )
    expect(titles()).toEqual([3, 6, 1, 2, 4, 5].map((n) => `DEMO 項目 ${n}`))
  })

  it('不符合、不適用、待改善各只列對的項目；待改善只算還沒改善完成的', async () => {
    show(six())
    const group = await screen.findByRole('group', { name: '檢查項目篩選' })
    const pick = (name: RegExp) =>
      fireEvent.click(within(group).getByRole('button', { name }))
    pick(/不符合/)
    expect(titles()).toEqual(['DEMO 項目 3', 'DEMO 項目 6'])
    pick(/不適用/)
    expect(titles()).toEqual(['DEMO 項目 4'])
    pick(/待改善/)
    await screen.findByText('DEMO 項目 3')
    expect(titles()).toEqual(['DEMO 項目 3'])
    pick(/全部/)
    expect(titles()).toHaveLength(6)
  })

  it('篩選後沒有項目：說明而不是空白', async () => {
    vi.mocked(deficienciesApi.list).mockResolvedValue({ items: [] })
    show(six())
    const group = await screen.findByRole('group', { name: '檢查項目篩選' })
    fireEvent.click(within(group).getByRole('button', { name: /待改善/ }))
    expect(screen.getByText('沒有符合「待改善」的檢查項目。')).toBeVisible()
  })

  it('沒有未改善缺失時不去讀缺失清單', () => {
    show({ ...six(), deficiency: { total: 1, open: 0 } })
    expect(deficienciesApi.list).not.toHaveBeenCalled()
  })
})
