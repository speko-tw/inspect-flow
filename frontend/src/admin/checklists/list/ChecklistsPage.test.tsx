import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'

import { setSheetsTransport } from '../../../sheets'
import { createMockSheets, PROJECT_ID } from '../../../sheets/mock'
import { ProjectLifecycleContext } from '../../projectHome/ProjectSectionShell'
import ChecklistsPage from './ChecklistsPage'
import ChecklistLibraryPage from './ChecklistLibraryPage'

let mock: ReturnType<typeof createMockSheets>
let restore: () => void
const permissions = ['project_inspection_item.edit']

beforeEach(() => {
  mock = createMockSheets({ role: 'engineer' })
  restore = setSheetsTransport(mock.transport)
})
afterEach(() => {
  cleanup()
  restore()
})

function show({ library = false, editable = true, closed = false } = {}) {
  return render(
    <MemoryRouter
      initialEntries={[
        `/projects/${PROJECT_ID}/checklists${library ? '/library' : ''}`,
      ]}
    >
      <ProjectLifecycleContext value={closed ? 'CLOSED' : 'ACTIVE'}>
        <Routes>
          <Route
            path="/projects/:projectId/checklists"
            element={
              <ChecklistsPage
                viewerPermissions={editable ? permissions : []}
                canApplyTemplates={editable}
              />
            }
          />
          <Route
            path="/projects/:projectId/checklists/library"
            element={
              <ChecklistLibraryPage
                viewerPermissions={editable ? permissions : []}
                canApplyTemplates={editable}
              />
            }
          />
          <Route
            path="/projects/:projectId/checklists/new"
            element={<p>新增檢查表入口</p>}
          />
          <Route
            path="/projects/:projectId/checklists/:checklistId"
            element={<p>編輯檢查表入口</p>}
          />
        </Routes>
      </ProjectLifecycleContext>
    </MemoryRouter>,
  )
}

describe('SHT-AC07 檢查表清單', () => {
  it('顯示類型、系統、項目數、使用張數與待補類型', async () => {
    show()
    const table = await screen.findByRole('table', {
      name: '使用中的檢查表',
    })
    expect(within(table).getByText('請補類型')).toBeInTheDocument()
    for (const column of ['預設類型', '預設系統', '檢查項目', '使用張數']) {
      expect(
        within(table).getByRole('columnheader', {
          name: column,
        }),
      ).toBeInTheDocument()
    }
    expect(
      screen.getByRole('heading', {
        name: '不限系統（通用）',
      }),
    ).toBeInTheDocument()
  })

  it('搜尋與類型可並用，修改連到編輯器', async () => {
    const user = userEvent.setup()
    show()
    await screen.findByRole('table', { name: '使用中的檢查表' })
    await user.click(screen.getByRole('button', { name: '施工' }))
    const row = mock.controls
      .world()
      .checklists.find((item) => item.inspection_type === 'BUILD')!
    await user.type(screen.getByRole('searchbox'), row.title)
    expect(screen.getByRole('link', { name: row.title })).toHaveAttribute(
      'href',
      `/projects/${PROJECT_ID}/checklists/${row.id}`,
    )
    await user.click(screen.getByRole('button', { name: '修改' }))
    expect(screen.getByText('編輯檢查表入口')).toBeInTheDocument()
  })

  it('確認前不停用，停用後可從停用區恢復', async () => {
    const user = userEvent.setup()
    show()
    await screen.findByRole('table', { name: '使用中的檢查表' })
    const row = mock.controls.world().checklists[0]
    await user.click(
      screen.getByRole('button', {
        name: `停用：${row.title}`,
      }),
    )
    expect(screen.getByText(/既有紀錄不受影響/)).toBeInTheDocument()
    expect(
      mock.controls.calls.some((call) => call.id === 'checklists.deactivate'),
    ).toBe(false)
    await user.click(screen.getByRole('button', { name: '停用檢查表' }))
    await screen.findByText(`已停用「${row.title}」。`)
    await user.click(screen.getByText(/^已停用（/))
    await user.click(
      screen.getByRole('button', {
        name: `恢復：${row.title}`,
      }),
    )
    await screen.findByText(`已恢復「${row.title}」。`)
    expect(
      mock.controls.calls.filter(
        (call) => call.id === 'checklists.deactivate',
      ),
    ).toHaveLength(1)
    expect(
      mock.controls.calls.filter((call) => call.id === 'checklists.activate'),
    ).toHaveLength(1)
  })

  it.each([{ closed: true }, { editable: false }])(
    '唯讀或結案不顯示寫入入口 %j',
    async (options) => {
      show(options)
      await screen.findByRole('table', { name: '使用中的檢查表' })
      expect(
        screen.queryByRole('button', {
          name: '自己建立',
        }),
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', {
          name: /^停用：/,
        }),
      ).not.toBeInTheDocument()
      expect(
        screen.getAllByRole('button', {
          name: '查看',
        }).length,
      ).toBeGreaterThan(0)
    },
  )

  it('零筆同時提供從範本挑與自己建立', async () => {
    mock.controls.reset({ scenario: 'empty' })
    const user = userEvent.setup()
    show()
    await screen.findByText('還沒有檢查表')
    expect(screen.getByRole('button', { name: '從範本挑' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: '自己建立' }))
    expect(screen.getByText('新增檢查表入口')).toBeInTheDocument()
  })

  it('失敗可重試，且失敗時不誤顯示空清單', async () => {
    mock.controls.failNext('checklists.list', { status: 500 })
    const user = userEvent.setup()
    show()
    await screen.findByRole('heading', { name: '無法載入檢查表' })
    expect(screen.queryByText('還沒有檢查表')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '重新載入' }))
    await screen.findByRole('table', { name: '使用中的檢查表' })
  })

  it('大量情境完整顯示檢查表', async () => {
    mock.controls.reset({ scenario: 'large' })
    show()
    await screen.findByRole('table', { name: '使用中的檢查表' })
    const total = mock.controls.world().checklists.length
    expect(total).toBeGreaterThan(0)
    expect(screen.getAllByRole('link')).toHaveLength(total)
  })
})

describe('SHT-AC93.11 範本挑選的可用範圍', () => {
  it('可搜尋、多選，跨類型保留選擇；缺完整內容時不送加入', async () => {
    const user = userEvent.setup()
    show({ library: true })
    await screen.findByRole('table', { name: '檢查表範本' })
    const rows = mock.controls.world().templates
    expect(rows.length).toBeGreaterThan(1)
    await user.click(screen.getByRole('checkbox', { name: rows[0].name }))
    await user.click(screen.getByRole('checkbox', { name: rows[1].name }))
    await user.click(screen.getByRole('button', { name: '測試' }))
    expect(screen.getByText(/已選 2 份/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '全部' }))
    await user.type(screen.getByRole('searchbox'), rows[0].name)
    await user.click(
      screen.getAllByRole('button', {
        name: '查看內容',
      })[0],
    )
    expect(screen.getByText(/目前無法取得項目與標準/)).toBeInTheDocument()
    const add = screen.getByRole('button', { name: '加入 2 份檢查表' })
    expect(add).toBeDisabled()
    await user.click(add)
    expect(
      mock.controls.calls.some(
        (call) => call.id === 'checklists.apply_template',
      ),
    ).toBe(false)
    await user.click(screen.getByRole('button', { name: '清除選取' }))
    expect(
      screen.getByRole('button', {
        name: '加入 0 份檢查表',
      }),
    ).toBeDisabled()
  })
})
