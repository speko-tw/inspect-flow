import { afterEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { createElement } from 'react'

import { disableSheetsMock, enableSheetsMock, sheetsApi } from '../../sheets'
import type { Sheet, SheetListQuery } from '../../sheets'
import { getWorkflowSummary } from './api'
import { sheetListPath } from './ProjectOverview'
import ProjectOverview from './ProjectOverview'
import { DataMemoryRouter } from '../../testing/DataMemoryRouter'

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
  it.each(['viewer', 'inspector'] as const)(
    'R58 %s 的實際摘要畫面不顯示草稿與寫入入口',
    async (role) => {
      const controls = await enableSheetsMock({ role })
      expect(controls!.world().sheets.some((s) => s.status === 'DRAFT')).toBe(
        true,
      )
      const summary = await getWorkflowSummary(PID)
      render(
        createElement(
          DataMemoryRouter,
          null,
          createElement(ProjectOverview, { summary, projectId: PID }),
        ),
      )
      expect(
        screen.getByRole('table', { name: '系統與類型進度' }),
      ).toBeVisible()
      expect(screen.queryByText(/草稿/)).toBeNull()
      for (const name of ['＋ 開查驗單', '修改專案', '位置管理', '批次管理'])
        expect(screen.queryByRole('link', { name })).toBeNull()
    },
  )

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
