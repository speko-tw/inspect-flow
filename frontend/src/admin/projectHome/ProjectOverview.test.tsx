import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import fixture from '../../sheets/fixtures/summary.get.response.json'
import type { WorkflowSummary } from './api'
import ProjectOverview from './ProjectOverview'

function show(change: Partial<WorkflowSummary> = {}) {
  const summary = {
    ...structuredClone(fixture),
    viewer_permission_codes: [
      'project.read',
      'inspection_result.read',
      'inspection_task.create',
    ],
    ...change,
  } as WorkflowSummary
  render(
    <DataMemoryRouter>
      <ProjectOverview summary={summary} projectId="demo" />
    </DataMemoryRouter>,
  )
  return summary
}

describe('SHT 概況', () => {
  it('只有作廢單的零值格顯示破折號且不能點', () => {
    const matrix = structuredClone(fixture.matrix) as NonNullable<
      WorkflowSummary['matrix']
    >
    matrix.rows[0].cells.INTAKE = {
      done: 0,
      total: 0,
      deficiency_open: 0,
      draft: null,
    }
    show({ matrix })
    const table = screen.getByRole('table', { name: '系統與類型進度' })
    expect(
      within(table).queryByRole('link', { name: /^空調系統 進料/ }),
    ).toBeNull()
    expect(
      within(table).getByRole('img', { name: '空調系統沒有進料查驗單' }),
    ).toBeVisible()
  })

  it('路由參數的特殊字元經共用路由編碼', () => {
    render(
      <DataMemoryRouter>
        <ProjectOverview
          summary={structuredClone(fixture) as WorkflowSummary}
          projectId="demo/a b"
        />
      </DataMemoryRouter>,
    )
    expect(screen.getByRole('link', { name: '進貨數量統計' })).toHaveAttribute(
      'href',
      '/projects/demo%2Fa%20b/intake-quantities',
    )
  })

  it('缺少報告讀取權限時不顯示報告卡', () => {
    show({ viewer_permission_codes: ['inspection_task.read'] })
    expect(screen.queryByRole('heading', { name: '報告' })).toBeNull()
    expect(screen.queryByRole('link', { name: '前往報告' })).toBeNull()
  })

  it('非空低角色沒有寫入入口，矩陣不透露草稿', () => {
    const matrix = structuredClone(fixture.matrix)
    for (const row of matrix.rows)
      for (const cell of Object.values(row.cells)) if (cell) cell.draft = 0
    show({
      matrix: matrix as WorkflowSummary['matrix'],
      can_update_companies: false,
      can_view_intake_quantities: false,
      viewer_permission_codes: [
        'inspection_task.read',
        'inspection_result.read',
      ],
    })
    expect(screen.queryByText(/草稿/)).toBeNull()
    for (const name of ['＋ 開查驗單', '修改專案', '位置管理', '批次管理'])
      expect(screen.queryByRole('link', { name })).toBeNull()
  })

  it.each(['CLOSED', 'ARCHIVED'] as const)('%s 仍可閱讀報告卡', (state) => {
    show({
      project: { ...fixture.project, lifecycle_state: state },
      viewer_permission_codes: ['inspection_result.read'],
    })
    expect(screen.getByRole('link', { name: '前往報告' })).toBeVisible()
    expect(screen.getByText(/最近核發/)).toHaveTextContent(
      'DEMO-RPT-001（2026-12-23）',
    )
  })

  it('R83 五卡的數字與清單條件直接來自摘要', () => {
    const summary = show()
    const panel = screen.getByRole('list', { name: '專案進度摘要' })
    const expected = [
      ['現場待填', summary.cards!.waiting, 'view=PENDING'],
      ['缺失待處理', summary.cards!.deficiency_open, 'view=DEFICIENCY_OPEN'],
      ['可出報告', summary.cards!.reportable, 'view=COMPLETED&in_report=NONE'],
      [
        '我派的未完成',
        summary.cards!.dispatched_by_me_open,
        'dispatched_by_me=true',
      ],
      ['逾期', summary.cards!.overdue, 'view=OVERDUE'],
    ]
    for (const [label, count, filter] of expected) {
      const link = within(panel).getByRole('link', {
        name: new RegExp(String(label)),
      })
      expect(link).toHaveTextContent(String(count))
      expect(link).toHaveAttribute('href', `/projects/demo/sheets?${filter}`)
    }
  })

  it('AC84 矩陣使用伺服器完成數，保留 null 與只有草稿的格子', () => {
    const matrix = structuredClone(fixture.matrix) as NonNullable<
      WorkflowSummary['matrix']
    >
    matrix.rows[0].cells.BUILD = null
    matrix.rows[0].cells.TEST = {
      done: 0,
      total: 0,
      draft: 2,
      deficiency_open: 0,
    }
    show({ matrix })
    const table = screen.getByRole('table', { name: '系統與類型進度' })
    const intake = within(table).getByRole('link', { name: /^空調系統 進料/ })
    expect(intake).toHaveAccessibleName(
      '空調系統 進料：8 張裡完成 6 張，缺失 1 張，草稿 1 張',
    )
    expect(intake).toHaveTextContent('6/8')
    expect(intake).toHaveTextContent('缺失 1')
    expect(intake).toHaveAttribute(
      'href',
      '/projects/demo/sheets?inspection_type=INTAKE&system_name=' +
        encodeURIComponent('空調系統'),
    )
    expect(
      within(table).queryByRole('link', { name: /^空調系統 施工/ }),
    ).toBeNull()
    expect(
      within(table).getByRole('link', { name: /^空調系統 測試/ }),
    ).toHaveTextContent('草稿 2')
    expect(table).not.toHaveTextContent('0/0')
  })

  it('AC84 空專案只呈現三步，完成步驟打勾且低角色沒有開單鈕', () => {
    show({
      viewer_permission_codes: ['inspection_task.read'],
      onboarding: {
        has_members: true,
        has_checklists: false,
        has_sheets: false,
      },
    })
    expect(screen.getByRole('heading', { name: '開始使用' })).toBeVisible()
    expect(screen.getByText('已加入成員')).toBeVisible()
    expect(screen.getByText('先把現場與內業的人加進專案。')).toBeVisible()
    expect(screen.getByText('從範本庫挑，或自己建。')).toBeVisible()
    expect(
      screen.getByText('選檢查表、填分項名稱與位置，派給現場。'),
    ).toBeVisible()
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
    const steps = screen.getAllByRole('listitem')
    expect(steps[0]).toHaveAttribute('data-complete', 'true')
    expect(steps[1]).toHaveAttribute('aria-current', 'step')
    expect(within(steps[1]).getByText('目前這一步')).toBeVisible()
    expect(screen.queryByRole('list', { name: '專案進度摘要' })).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
    expect(
      screen.queryByRole('link', { name: '＋ 開第一張查驗單' }),
    ).toBeNull()
    expect(screen.getByText('請專案工程師或專案經理開單。')).toBeVisible()
  })

  it('工程師空專案可從第三步與手機底列開第一張單', () => {
    show({
      viewer_permission_codes: ['project.read', 'inspection_task.create'],
      onboarding: {
        has_members: false,
        has_checklists: false,
        has_sheets: false,
      },
    })
    const links = screen.getAllByRole('link', { name: '＋ 開第一張查驗單' })
    for (const link of links)
      expect(link).toHaveAttribute('href', '/projects/demo/sheets/new')
  })

  it('隱藏的進度不顯示成 0，保留報告與管理能力', () => {
    show({
      task_counts_visible: false,
      viewer_permission_codes: ['project.read', 'inspection_result.read'],
    })
    expect(screen.queryByRole('list', { name: '專案進度摘要' })).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.getByRole('link', { name: '前往報告' })).toBeVisible()
    expect(screen.getByRole('link', { name: '進貨數量統計' })).toBeVisible()
  })

  it('報告卡顯示核發資料，pending 為 null 時不洩漏未核發數量', () => {
    show({
      viewer_permission_codes: ['project.read', 'inspection_result.read'],
      reports: {
        print_ready: 0,
        pending_issue: null,
        issued: 2,
        latest: null,
      },
    })
    expect(screen.queryByText(/待核發/)).toBeNull()
    expect(screen.getByText(/已核發/)).toHaveTextContent('2 份，可查看')
    expect(screen.getByText(/最近核發/)).toHaveTextContent('尚未核發報告')
  })

  it.each(['CLOSED', 'ARCHIVED'] as const)(
    '%s 不提供寫入管理或開單',
    (state) => {
      show({
        project: { ...fixture.project, lifecycle_state: state },
        viewer_permission_codes: [
          'project.read',
          'project_zone.manage',
          'inspection_task.create',
        ],
      })
      expect(screen.queryByRole('link', { name: '＋ 開查驗單' })).toBeNull()
      expect(screen.queryByRole('link', { name: '位置管理' })).toBeNull()
      expect(screen.queryByRole('link', { name: '批次管理' })).toBeNull()
      if (state === 'ARCHIVED')
        expect(screen.queryByRole('link', { name: '修改專案' })).toBeNull()
    },
  )

  it('管理列依序提供修改、位置、批次與進貨入口', () => {
    show({
      viewer_permission_codes: [
        'project.read',
        'project_zone.manage',
        'inspection_task.create',
      ],
    })
    const links = within(
      screen.getByRole('navigation', {
        name: '專案管理',
      }),
    ).getAllByRole('link')
    expect(links.map((link) => link.textContent)).toEqual([
      '修改專案',
      '位置管理',
      '批次管理',
      '進貨數量統計',
    ])
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/projects/demo/edit',
      '/projects/demo/zones',
      '/projects/demo/batches',
      '/projects/demo/intake-quantities',
    ])
  })

  it('AC105 能力 false 即使可建立查驗單也沒有進貨入口', () => {
    show({
      can_view_intake_quantities: false,
      viewer_permission_codes: ['project.read', 'inspection_task.create'],
    })
    expect(screen.queryByRole('link', { name: '進貨數量統計' })).toBeNull()
  })
})

it.each(
  (['CLOSED', 'ARCHIVED'] as const).flatMap((state) =>
    [false, true].map((hasChecklists) => ({ state, hasChecklists })),
  ),
)(
  '無單的 $state 專案不提供開始使用步驟（有表：$hasChecklists）',
  ({ state, hasChecklists }) => {
    show({
      project: { ...fixture.project, lifecycle_state: state },
      onboarding: {
        has_members: true,
        has_checklists: hasChecklists,
        has_sheets: false,
      },
    })
    expect(
      screen.getByText(
        `這個專案已${state === 'CLOSED' ? '結案' : '封存'}，沒有查驗單。`,
      ),
    ).toBeVisible()
    expect(screen.queryByRole('heading', { name: '開始使用' })).toBeNull()
    expect(screen.queryByText('目前這一步')).toBeNull()
    expect(
      screen.queryByRole('link', { name: '＋ 開第一張查驗單' }),
    ).toBeNull()
  },
)

it('F1 概況說明另外的草稿數，矩陣總張數算法不變', () => {
  const summary = show({ draft_count: 5 })
  expect(screen.getByText('現在：').parentElement).toHaveTextContent(
    `共 ${summary.matrix!.totals.all.total} 張查驗單，另有 5 張草稿`,
  )
})

it('F2 可出報告數旁明示包含有缺失的單，數字與目的篩選不變', () => {
  const summary = show()
  const card = screen.getByRole('link', { name: /可出報告/ })
  expect(card).toHaveTextContent('含有缺失的單')
  expect(card).toHaveTextContent(String(summary.cards!.reportable))
  expect(card).toHaveAttribute(
    'href',
    '/projects/demo/sheets?view=COMPLETED&in_report=NONE',
  )
})
