import { afterEach, describe, expect, it } from 'vitest'

import { disableSheetsMock, enableSheetsMock, sheetsApi } from '../../sheets'
import type { Sheet, SheetListQuery } from '../../sheets'
import { getWorkflowSummary } from './api'
import { sheetListPath } from './ProjectOverview'

import { PROJECT_ID as PID } from '../../sheets/mock'

afterEach(() => disableSheetsMock())

async function allRows(query: SheetListQuery): Promise<Sheet[]> {
  const rows: Sheet[] = []
  let cursor: string | null = null
  do {
    const page = await sheetsApi.list(PID, { ...query, limit: 5, cursor })
    rows.push(...page.items)
    cursor = page.next_cursor
  } while (cursor)
  return rows
}

describe('SHT-R83 概況與清單契約', () => {
  it.each(['viewer', 'inspector', 'engineer', 'manager'] as const)(
    '%s 的五卡與帶相同條件的完整分頁清單張數一致',
    async (role) => {
      await enableSheetsMock({ scenario: 'large', role })
      const summary = await getWorkflowSummary(PID)
      const pairs = [
        [summary.cards!.waiting, { view: 'PENDING' }],
        [summary.cards!.deficiency_open, { view: 'DEFICIENCY_OPEN' }],
        [summary.cards!.reportable, { view: 'COMPLETED', in_report: 'NONE' }],
        [summary.cards!.dispatched_by_me_open, { dispatched_by_me: true }],
        [summary.cards!.overdue, { view: 'OVERDUE' }],
      ] as const
      for (const [count, query] of pairs) {
        const rows = await allRows(query)
        expect(rows).toHaveLength(count)
      }
      const all = await allRows({})
      expect(all.length).toBeGreaterThan(0)
      expect(summary.matrix!.totals.all.total).toBe(
        all.filter((sheet) => sheet.status !== 'DRAFT').length,
      )
      expect(summary.matrix!.totals.all.done).toBe(
        all.filter(
          (sheet) =>
            sheet.status === 'COMPLETED' && sheet.deficiency.open === 0,
        ).length,
      )
    },
  )

  it('長系統名稱與特殊字元經網址編碼後維持同一個精確條件', () => {
    const name = '示範系統 & 管線／A+B'
    const url = new URL(
      sheetListPath(PID, {
        system_name: name,
        inspection_type: 'INTAKE',
      }),
      'https://example.com',
    )
    expect(url.searchParams.get('system_name')).toBe(name)
    expect(url.searchParams.get('inspection_type')).toBe('INTAKE')
  })
})
