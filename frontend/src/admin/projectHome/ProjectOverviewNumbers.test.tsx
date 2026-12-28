import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import { setSheetsTransport, sheetsApi, summaryApi } from '../../sheets'
import { createMockSheets, PROJECT_ID } from '../../sheets/mock'
import { listQuery } from '../sheets/list/listFilters'
import ProjectOverview, { todayNext } from './ProjectOverview'
import type { WorkflowSummary } from './api'

let restore: () => void
beforeEach(() => {
  restore = setSheetsTransport(createMockSheets({ role: 'manager' }).transport)
})
afterEach(() => {
  cleanup()
  restore()
})

/** 照概況連結的篩選，到查驗單清單數有幾張（所有頁）。 */
async function listedCount(href: string): Promise<number> {
  const params = new URL(href, 'http://testserver').searchParams
  const query = { ...listQuery(params), limit: 100 }
  let total = 0
  let cursor: string | null = null
  do {
    const page = await sheetsApi.list(PROJECT_ID, { ...query, cursor })
    total += page.items.length
    cursor = page.next_cursor
  } while (cursor)
  return total
}

async function showOverview() {
  const summary = (await summaryApi.get(
    PROJECT_ID,
  )) as unknown as WorkflowSummary
  render(
    <DataMemoryRouter>
      <ProjectOverview summary={summary} projectId={PROJECT_ID} />
    </DataMemoryRouter>,
  )
  return summary
}

describe('原則 9：概況的數字對得起清單', () => {
  it('五張計數卡的數字等於點進去的清單張數', async () => {
    const summary = await showOverview()
    const cards = summary.cards!
    const expected: [string, number][] = [
      ['現場待填', cards.waiting],
      ['缺失待處理', cards.deficiency_open],
      ['可出報告', cards.reportable],
      ['我派的未完成', cards.dispatched_by_me_open],
      ['逾期', cards.overdue],
    ]
    const group = screen.getByRole('list', { name: '專案進度摘要' })
    for (const [label, count] of expected) {
      const link = within(group).getByRole('link', {
        name: new RegExp(label),
      })
      expect(link, label).toHaveTextContent(String(count))
      expect(await listedCount(link.getAttribute('href')!), label).toBe(count)
    }
  })

  it('矩陣每一格的完成數、缺失數與草稿數等於點進去的清單', async () => {
    const summary = await showOverview()
    const table = screen.getByRole('table', { name: '系統與類型進度' })
    let checked = 0
    for (const link of within(table).getAllByRole('link')) {
      const href = link.getAttribute('href')!
      const params = new URL(href, 'http://testserver').searchParams
      const row = summary.matrix!.rows.find(
        (r) => r.system === params.get('system_name'),
      )!
      const cell = (
        row.cells as unknown as Record<
          string,
          { total: number; draft?: number | null; deficiency_open: number }
        >
      )[params.get('inspection_type')!]!
      const all = await listedCount(href)
      // 清單含草稿；作廢的不在矩陣也不在預設清單。
      expect(all, href).toBe(cell.total + (cell.draft ?? 0))
      const defects = await listedCount(`${href}&view=DEFICIENCY_OPEN`)
      expect(defects, `${href} 缺失`).toBe(cell.deficiency_open)
      checked += 1
    }
    expect(checked).toBeGreaterThan(0)
  })

  it('「今天要處理」只列有數字的前兩項，全是 0 就說等現場填寫', () => {
    const base = {
      waiting: 0,
      deficiency_open: 0,
      reportable: 0,
      dispatched_by_me_open: 0,
      overdue: 0,
    } as NonNullable<WorkflowSummary['cards']>
    expect(todayNext(base)).toBe('等現場填寫')
    expect(
      todayNext({ ...base, deficiency_open: 6, overdue: 5, reportable: 20 }),
    ).toBe('今天先處理 6 張缺失待處理、5 張逾期')
    expect(todayNext({ ...base, waiting: 14 })).toBe(
      '今天先處理 14 張現場待填',
    )
  })
})
