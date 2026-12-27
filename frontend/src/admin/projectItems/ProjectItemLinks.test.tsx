import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CurrentUserProvider } from '../../auth/useCurrentUser'
import { currentUserFixture } from '../../testing/contractFixtures'
import ProjectItemLinks from './ProjectItemLinks'
import { ProjectItemLibraryActions } from './ProjectItemLibraryActions'
import { ProjectLifecycleContext } from '../projectHome/ProjectSectionShell'
import type { ProjectLifecycleState } from '../../projects/lifecycle'
import { summaryResponse } from '../../testing/summaryFixture'

// 範本建議入口（件數、提出確認）自己讀寫 API，由 suggestions 目錄的
// 元件測試涵蓋；這裡只驗證它們在哪些人、哪些位置出現，以及提出成功後
// 會通知清單重讀件數。
vi.mock('../templates/suggestions/ProjectSuggestionLink', async () => {
  const { createElement } = await import('react')
  return {
    ProjectSuggestionLink: ({
      projectId,
      refreshKey,
    }: {
      projectId: string
      refreshKey: number
    }) =>
      createElement(
        'a',
        { href: '#suggestions' },
        `我的範本建議 ${projectId} 重讀 ${refreshKey}`,
      ),
  }
})
vi.mock('../templates/suggestions/ProposeSuggestion', async () => {
  const { createElement } = await import('react')
  return {
    ProposeSuggestion: ({
      itemTitle,
      onProposed,
    }: {
      itemTitle: string
      onProposed: () => void
    }) =>
      createElement(
        'button',
        { onClick: onProposed, type: 'button' },
        `建議加入範本庫：${itemTitle}`,
      ),
  }
})

function StateProbe() {
  const location = useLocation()
  return (
    <output aria-label="導覽狀態">{JSON.stringify(location.state)}</output>
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('ProjectItemLinks', () => {
  it('shows shared denial for a 403 item list', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json(
            { error: { code: 'permission.denied' } },
            { status: 403 },
          ),
        ),
    )

    render(
      <CurrentUserProvider
        value={{
          user: currentUserFixture({ is_admin: true }),
          clear: vi.fn(),
        }}
      >
        <MemoryRouter initialEntries={['/projects/project-1/checklists']}>
          <Routes>
            <Route
              element={
                <ProjectItemLinks
                  projectId="project-1"
                  viewerPermissions={[]}
                />
              }
              path="/projects/:projectId/checklists"
            />
          </Routes>
        </MemoryRouter>
      </CurrentUserProvider>,
    )

    expect(
      await screen.findByRole('heading', { name: '無權限', level: 2 }),
    ).toBeVisible()
    expect(
      (
        await screen.findByText('你沒有使用這個頁面的權限', { exact: true })
      ).closest('p[role="status"]'),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: '前往我的首頁' })).toHaveAttribute(
      'href',
      '/overview',
    )
  })

  describe('剛新增的項目（IP-R35）', () => {
    const point = {
      id: 'point-1',
      sequence: 1,
      title: '出水壓力',
      instruction: '',
      text_standard: null,
      numeric_standard: {
        value: '1',
        condition: '>',
        unit: 'MPa',
        tolerance: null,
        measurement_field_id: 'field-1',
      },
      measurement_fields: [
        { id: 'field-1', name: '壓力', field_type: 'number', unit: 'MPa' },
      ],
      evidence_requirements: [{ min_count: 2 }],
    }

    function renderCreated(state: unknown) {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          Response.json({
            items: [
              {
                id: 'new-1',
                project_id: 'project-1',
                sequence: 1,
                title: '給水管試壓',
                instruction: '',
                source_template_name: null,
                applied_at: null,
                inspection_points: [point],
                task_count: 0,
              },
              {
                id: 'old-1',
                project_id: 'project-1',
                sequence: 2,
                title: '既有項目',
                instruction: '',
                source_template_name: null,
                applied_at: null,
                inspection_points: [point],
                task_count: 0,
              },
            ],
            next_cursor: null,
          }),
        ),
      )
      return render(
        <CurrentUserProvider
          value={{
            user: currentUserFixture({ is_admin: true }),
            clear: vi.fn(),
          }}
        >
          <MemoryRouter
            initialEntries={[
              { pathname: '/projects/project-1/checklists', state },
            ]}
          >
            <Routes>
              <Route
                element={
                  <>
                    <ProjectItemLinks
                      projectId="project-1"
                      viewerPermissions={['project_inspection_item.edit']}
                    />
                    <StateProbe />
                  </>
                }
                path="/projects/:projectId/checklists"
              />
            </Routes>
          </MemoryRouter>
        </CurrentUserProvider>,
      )
    }

    const created = {
      createdItemId: 'new-1',
      createdItemTitle: '給水管試壓',
      highlightedItemIds: ['new-1'],
      highlightSource: 'created',
    }

    it('標亮「剛新增」並只在被標亮的列展開白話摘要', async () => {
      renderCreated(created)
      expect(await screen.findByText('剛新增')).toBeVisible()
      expect(screen.queryByText('剛套用')).toBeNull()
      const summaries = screen.getAllByText(/出水壓力｜/)
      expect(summaries).toHaveLength(1)
      expect(summaries[0]).toHaveTextContent(
        '出水壓力｜> 1 MPa｜至少照片數 2 張',
      )
      expect(summaries[0].closest('details')).toHaveAttribute('open')
    })

    it('提示附「修改這個項目」「再新增一個」，只播一次', async () => {
      renderCreated(created)
      expect(
        await screen.findByText(/已新增「給水管試壓」，現在可以用在新任務/),
      ).toBeVisible()
      expect(
        screen.getByRole('link', { name: '修改這個項目' }),
      ).toHaveAttribute('href', '/projects/project-1/checklists/new-1')
      expect(screen.getByRole('link', { name: '再新增一個' })).toHaveAttribute(
        'href',
        '/projects/project-1/checklists/new',
      )
      // 一次性欄位從 history 清掉，標亮欄位保留。
      await waitFor(() =>
        expect(screen.getByLabelText('導覽狀態')).toHaveTextContent(
          '{"highlightedItemIds":["new-1"],"highlightSource":"created"}',
        ),
      )
      expect(screen.getByText('剛新增')).toBeVisible()
    })

    describe('#1267 用這個項目建立任務', () => {
      const plan = (id: string, name: string, status = 'DRAFT') => ({
        id,
        project_id: 'project-1',
        name,
        status,
        archived: status === 'ARCHIVED',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      })
      function renderWithPlans(
        plans: unknown[],
        permissions = [
          'project_inspection_item.edit',
          'inspection_task.create',
          'inspection_task.create',
        ],
      ) {
        vi.stubGlobal(
          'fetch',
          vi.fn((url: string) =>
            Promise.resolve(
              Response.json(
                url.includes('/inspection-plans')
                  ? { items: plans, next_cursor: null }
                  : {
                      items: [
                        {
                          id: 'new-1',
                          project_id: 'project-1',
                          sequence: 1,
                          title: '給水管試壓',
                          instruction: '',
                          source_template_name: null,
                          applied_at: null,
                          inspection_points: [point],
                          task_count: 0,
                        },
                      ],
                      next_cursor: null,
                    },
              ),
            ),
          ),
        )
        return render(
          <CurrentUserProvider
            value={{ user: currentUserFixture(), clear: vi.fn() }}
          >
            <MemoryRouter
              initialEntries={[
                {
                  pathname: '/projects/project-1/checklists',
                  state: created,
                },
              ]}
            >
              <Routes>
                <Route
                  element={
                    <ProjectItemLinks
                      projectId="project-1"
                      viewerPermissions={permissions}
                    />
                  }
                  path="/projects/:projectId/checklists"
                />
              </Routes>
            </MemoryRouter>
          </CurrentUserProvider>,
        )
      }

      it('只有一個進行中計畫：直接連到該計畫的新增任務表單並寫出計畫名', async () => {
        renderWithPlans([
          plan('p-1', '主體計畫'),
          plan('p-0', '舊計畫', 'ARCHIVED'),
        ])
        const link = await screen.findByRole('link', {
          name: '用這個項目建立任務',
        })
        expect(link).toHaveAttribute(
          'href',
          '/projects/project-1/sheets/planning/p-1/tasks/new',
        )
        expect(screen.getByText(/主體計畫/)).toBeVisible()
      })

      it('沒有計畫：先帶去建立計畫', async () => {
        renderWithPlans([])
        const link = await screen.findByRole('link', {
          name: '用這個項目建立任務',
        })
        expect(link).toHaveAttribute(
          'href',
          '/projects/project-1/sheets/planning/new',
        )
        expect(screen.getByText(/還沒有查核計畫/)).toBeVisible()
      })

      it('多個進行中計畫：不代選，帶去計畫清單', async () => {
        renderWithPlans([plan('p-1', '甲計畫'), plan('p-2', '乙計畫')])
        const link = await screen.findByRole('link', {
          name: '用這個項目建立任務',
        })
        expect(link).toHaveAttribute(
          'href',
          '/projects/project-1/sheets/planning',
        )
        expect(screen.getByText(/2 個計畫/)).toBeVisible()
      })

      it('只有已完成的計畫：計畫沒封存仍可新增任務，帶去該計畫並寫出名稱', async () => {
        renderWithPlans([plan('p-1', '主體計畫', 'COMPLETED')])
        const link = await screen.findByRole('link', {
          name: '用這個項目建立任務',
        })
        expect(link).toHaveAttribute(
          'href',
          '/projects/project-1/sheets/planning/p-1/tasks/new',
        )
        expect(screen.getByText(/主體計畫/)).toBeVisible()
        expect(screen.queryByText(/還沒有查核計畫/)).toBeNull()
      })

      it('已完成與進行中的計畫都沒封存：帶去計畫清單讓使用者選', async () => {
        renderWithPlans([
          plan('p-1', '甲計畫', 'COMPLETED'),
          plan('p-2', '乙計畫', 'IN_PROGRESS'),
        ])
        const link = await screen.findByRole('link', {
          name: '用這個項目建立任務',
        })
        expect(link).toHaveAttribute(
          'href',
          '/projects/project-1/sheets/planning',
        )
        expect(screen.getByText(/2 個計畫/)).toBeVisible()
      })

      it('只剩封存的計畫：說沒有可用的計畫，帶去新增計畫', async () => {
        renderWithPlans([plan('p-1', '舊計畫', 'ARCHIVED')])
        const link = await screen.findByRole('link', {
          name: '用這個項目建立任務',
        })
        expect(link).toHaveAttribute(
          'href',
          '/projects/project-1/sheets/planning/new',
        )
        expect(screen.getByText(/沒有可用的查核計畫/)).toBeVisible()
        expect(screen.queryByText(/還沒有查核計畫/)).toBeNull()
      })

      it('沒有建立任務與計畫的權限時不顯示', async () => {
        renderWithPlans(
          [plan('p-1', '主體計畫')],
          ['project_inspection_item.edit'],
        )
        expect(await screen.findByText(/已新增「給水管試壓」/)).toBeVisible()
        expect(
          screen.queryByRole('link', { name: '用這個項目建立任務' }),
        ).toBeNull()
      })
    })

    it('沒有來源時沿用「剛套用」，且不出現新增提示', async () => {
      renderCreated({ highlightedItemIds: ['new-1'] })
      expect(await screen.findByText('剛套用')).toBeVisible()
      expect(screen.queryByText('剛新增')).toBeNull()
      expect(screen.queryByRole('link', { name: '再新增一個' })).toBeNull()
    })
  })

  it('shows source, applied time, and new-item highlight', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json({
          items: [
            {
              id: 'copy-1',
              project_id: 'project-1',
              sequence: 1,
              title: '管線查核',
              instruction: '確認管線安裝',
              source_template_name: '給排水',
              source_category_name: '建築設備',
              source_system_name: '給排水系統',
              applied_at: '2026-10-05T01:00:00Z',
              task_count: 0,
              inspection_points: [],
            },
          ],
          next_cursor: null,
        }),
      ),
    )

    render(
      <CurrentUserProvider
        value={{
          user: currentUserFixture({ is_admin: true }),
          clear: vi.fn(),
        }}
      >
        <MemoryRouter
          initialEntries={[
            {
              pathname: '/projects/project-1',
              state: {
                highlightedItemIds: ['copy-1'],
                savedFromItemId: 'copy-1',
                savedTemplateTitle: '示範範本',
                savedTemplateId: 'template-1',
              },
            },
          ]}
        >
          <Routes>
            <Route
              element={
                <ProjectItemLinks
                  projectId="project-1"
                  viewerPermissions={['project_inspection_item.edit']}
                />
              }
              path="/projects/:projectId"
            />
          </Routes>
        </MemoryRouter>
      </CurrentUserProvider>,
    )

    expect(
      await screen.findByText('來源：給排水（建築設備 / 給排水系統）'),
    ).toBeInTheDocument()
    expect(screen.getByText('剛套用')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '到範本庫查看' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '刪除「管線查核」' }))
    expect(screen.queryByRole('link', { name: '到範本庫查看' })).toBeNull()

    expect(screen.getByText(/套用時間：/).closest('time')).toHaveAttribute(
      'datetime',
      '2026-10-05T01:00:00Z',
    )
    const editLinkName = '修改「管線查核」'
    const editLink = screen.getByRole('link', { name: editLinkName })
    expect(editLink).toHaveTextContent('修改')
    expect(editLink).toHaveAttribute(
      'href',
      '/projects/project-1/checklists/copy-1',
    )
    expect(screen.getByText('0 個查核項次')).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: '從範本新增查核項目' }),
    ).toHaveAttribute('href', '/projects/project-1/checklists/library')
  })

  it('keeps project items read-only without edit permission', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json({
          items: [
            {
              id: 'copy-1',
              project_id: 'project-1',
              sequence: 1,
              title: '管線查核',
              instruction: '確認管線安裝',
              source_template_name: '舊來源名稱',
              source_category_name: null,
              source_system_name: null,
              applied_at: '2026-10-05T01:00:00Z',
              task_count: 0,
              inspection_points: [],
            },
          ],
          next_cursor: null,
        }),
      ),
    )

    render(
      <CurrentUserProvider
        value={{ user: currentUserFixture(), clear: vi.fn() }}
      >
        <MemoryRouter initialEntries={['/projects/project-1/checklists']}>
          <Routes>
            <Route
              element={
                <ProjectItemLinks
                  projectId="project-1"
                  viewerPermissions={['inspection_task.read']}
                />
              }
              path="/projects/:projectId/checklists"
            />
          </Routes>
        </MemoryRouter>
      </CurrentUserProvider>,
    )

    expect(await screen.findByText('管線查核')).toBeInTheDocument()
    expect(screen.getByText('來源：舊來源名稱（未記錄）')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /刪除/ })).toBeNull()
    const viewLinkName = '查看「管線查核」'
    const viewLink = screen.getByRole('link', { name: viewLinkName })
    expect(viewLink).toHaveTextContent('查看查核項目')
    expect(viewLink).toHaveAttribute(
      'href',
      '/projects/project-1/checklists/copy-1',
    )
    expect(
      screen.queryByRole('link', { name: '從範本新增查核項目' }),
    ).toBeNull()
  })
})

describe('#435 刪除專案查核項目', () => {
  function LocationProbe() {
    const location = useLocation()
    return (
      <span data-testid="route-state">{JSON.stringify(location.state)}</span>
    )
  }

  function renderItems(
    fetchMock: ReturnType<typeof vi.fn>,
    user = currentUserFixture(),
    permissions = ['project_inspection_item.edit'],
  ) {
    vi.stubGlobal('fetch', fetchMock)
    render(
      <CurrentUserProvider value={{ user, clear: vi.fn() }}>
        <MemoryRouter>
          <LocationProbe />
          <ProjectItemLinks projectId="p1" viewerPermissions={permissions} />
        </MemoryRouter>
      </CurrentUserProvider>,
    )
  }

  function itemList(taskCount = 0) {
    return Response.json({
      items: [
        {
          id: 'i1',
          title: '未使用項目',
          task_count: taskCount,
          inspection_points: [],
          source_template_name: '示範',
          applied_at: '2026-10-22T00:00:00Z',
        },
      ],
      next_cursor: null,
    })
  }

  it('確認後刪除未使用項目並更新清單', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(itemList())
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    renderItems(fetchMock)
    fireEvent.click(
      await screen.findByRole('button', {
        name: '刪除「未使用項目」',
      }),
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const box = screen.getByRole('group', { name: '刪除查核項目' })
    expect(box).toHaveTextContent('刪除後無法復原')
    expect(
      within(box).getByText(
        '只有沒有任務引用的項目可以刪除，草稿與已取消任務也算引用。',
      ),
    ).toBeVisible()
    fireEvent.click(within(box).getByRole('button', { name: '確認刪除' }))
    await waitFor(() => expect(screen.queryByText('未使用項目')).toBeNull())
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/v1/projects/p1/inspection-items/i1',
      expect.objectContaining({ method: 'DELETE' }),
    )
    const success = screen.getByRole('status')
    expect(success).toHaveTextContent('已刪除「未使用項目」')
    expect(success.parentElement).toHaveAttribute(
      'aria-labelledby',
      'project-items-heading',
    )
  })

  it('已使用項目被拒時保留項目並提示任務數', async () => {
    renderItems(
      vi
        .fn()
        .mockResolvedValueOnce(itemList(0))
        .mockResolvedValueOnce(
          Response.json(
            {
              error: {
                code: 'project_inspection_item.in_use',
                details: ['2'],
              },
            },
            { status: 409 },
          ),
        ),
    )
    fireEvent.click(
      await screen.findByRole('button', {
        name: '刪除「未使用項目」',
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: '確認刪除' }))
    const panel = await screen.findByRole('group', {
      name: '無法刪除查核項目',
    })
    expect(within(panel).getByRole('alert')).toHaveTextContent(
      '為什麼不能刪：已有 2 個任務使用這個項目，草稿與已取消的任務也算；' +
        '為保留查核紀錄，不能刪除。 可以怎麼做：若只是寫錯名稱或標準，' +
        '請改用「修改」；若都是草稿，到「查核計畫」刪除草稿後即可刪除。',
    )
    expect(
      within(panel).queryByRole('button', { name: '確認刪除' }),
    ).toBeNull()
    expect(screen.getByText('使用中（2 個任務）')).toBeInTheDocument()
    expect(screen.getByText('未使用項目')).toBeInTheDocument()
  })

  it('已知使用中的項目直接顯示列內說明而不詢問確認刪除', async () => {
    renderItems(vi.fn().mockResolvedValueOnce(itemList(2)))
    const item = await screen
      .findByText('未使用項目')
      .then((title) => title.closest('tr'))
    expect(item).not.toBeNull()
    expect(
      await within(item!).findByText('使用中（2 個任務）'),
    ).toBeInTheDocument()
    fireEvent.click(
      within(item!).getByRole('button', { name: '刪除「未使用項目」' }),
    )

    const panel = within(item!).getByRole('group', {
      name: '無法刪除查核項目',
    })
    const alert = within(panel).getByRole('alert')
    expect(alert).toHaveTextContent(
      '為什麼不能刪：已有 2 個任務使用這個項目，草稿與已取消的任務也算；' +
        '為保留查核紀錄，不能刪除。 可以怎麼做：若只是寫錯名稱或標準，' +
        '請改用「修改」；若都是草稿，到「查核計畫」刪除草稿後即可刪除。',
    )
    expect(within(panel).getByRole('button', { name: '知道了' })).toBeVisible()
    expect(
      within(panel).getByRole('link', { name: '前往修改' }),
    ).toHaveAttribute('href', '/projects/p1/checklists/i1')
    expect(
      within(panel).queryByRole('button', { name: '確認刪除' }),
    ).toBeNull()
    await waitFor(() => expect(alert).toHaveFocus())
    fireEvent.click(within(panel).getByRole('button', { name: '知道了' }))
    expect(within(item!).queryByRole('group')).toBeNull()
    expect(within(item!).getByText('未使用項目')).toBeInTheDocument()
  })

  it('顯示一次範本管理提示，並將修改、刪除放同列次要小按鈕且不顯示秒', async () => {
    renderItems(vi.fn().mockResolvedValueOnce(itemList()))
    const item = await screen
      .findByText('未使用項目')
      .then((title) => title.closest('tr'))
    expect(screen.queryByText(/需要「範本管理權」/)).toBeNull()
    const actions = within(item!).getByRole('link', {
      name: '修改「未使用項目」',
    }).parentElement
    expect(actions).toHaveClass('project-item-actions')
    expect(
      within(actions!).getByRole('button', { name: '刪除「未使用項目」' }),
    ).toHaveClass('btn-sm')
    expect(
      within(actions!).getByRole('button', { name: '刪除「未使用項目」' }),
    ).not.toHaveClass('btn-danger')
    expect(within(item!).getByText(/套用時間：/)).toHaveTextContent(
      /\d{2}:\d{2}$/,
    )
  })

  it('唯讀清單不顯示編輯者專用的使用中任務數', async () => {
    renderItems(
      vi.fn().mockResolvedValueOnce(itemList(2)),
      currentUserFixture(),
      ['inspection_task.read'],
    )
    await screen.findByText('未使用項目')
    expect(screen.queryByText('使用中（2 個任務）')).toBeNull()
  })

  it('範本管理員可從項目卡片進入來源已指定的存為範本流程', async () => {
    renderItems(
      vi.fn().mockResolvedValueOnce(itemList()),
      currentUserFixture({ can_manage_template_library: true }),
    )
    await screen.findByText('未使用項目')
    expect(
      screen.queryByRole('link', { name: '將「未使用項目」存為範本' }),
    ).toBeNull()
    render(
      <CurrentUserProvider
        value={{
          user: currentUserFixture({ can_manage_template_library: true }),
          clear: vi.fn(),
        }}
      >
        <MemoryRouter>
          <LocationProbe />
          <ProjectItemLibraryActions
            projectId="p1"
            itemId="i1"
            title="未使用項目"
            editable
          />
        </MemoryRouter>
      </CurrentUserProvider>,
    )
    const saveLink = screen.getByRole('link', {
      name: '將「未使用項目」存為範本',
    })
    expect(saveLink).toHaveAttribute('href', '/projects/p1/checklists/library')
    fireEvent.click(saveLink)
    await waitFor(() =>
      expect(screen.getAllByTestId('route-state').at(-1)).toHaveTextContent(
        '"saveItemId":"i1"',
      ),
    )
  })

  it.each([
    ['ACTIVE', true],
    ['CLOSED', false],
    ['ARCHIVED', false],
  ] as const)(
    '範本管理者兼查閱人員在 %s 專案，存為範本入口顯示為 %s（TPL-R09 門檻不變）',
    (state: ProjectLifecycleState, visible: boolean) => {
      // 只有範本管理權、沒有專案編輯權：進行中仍可存為範本。
      render(
        <CurrentUserProvider
          value={{
            user: currentUserFixture({ can_manage_template_library: true }),
            clear: vi.fn(),
          }}
        >
          <ProjectLifecycleContext.Provider value={state}>
            <MemoryRouter>
              <ProjectItemLibraryActions
                projectId="p1"
                itemId="i1"
                title="未使用項目"
                editable={false}
              />
            </MemoryRouter>
          </ProjectLifecycleContext.Provider>
        </CurrentUserProvider>,
      )
      const link = screen.queryByRole('link', {
        name: '將「未使用項目」存為範本',
      })
      if (visible) expect(link).toBeVisible()
      else expect(link).toBeNull()
    },
  )

  it('刪除收到 403 時在確認框提示權限不足並保留項目', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(itemList())
      .mockResolvedValueOnce(
        Response.json(
          { error: { code: 'permission.denied' } },
          { status: 403 },
        ),
      )
    renderItems(fetchMock)
    fireEvent.click(
      await screen.findByRole('button', {
        name: '刪除「未使用項目」',
      }),
    )
    const box = screen.getByRole('group', { name: '刪除查核項目' })
    fireEvent.click(within(box).getByRole('button', { name: '確認刪除' }))

    expect(await within(box).findByRole('alert')).toHaveTextContent(
      '你沒有權限刪除此查核項目。',
    )
    await waitFor(() => expect(within(box).getByRole('alert')).toHaveFocus())
    expect(screen.queryByRole('heading', { name: '無權限' })).toBeNull()
    expect(screen.getByText('未使用項目')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/v1/projects/p1/inspection-items/i1',
      expect.objectContaining({ method: 'DELETE' }),
    )
  })

  it('取消刪除不送出請求', async () => {
    const fetchMock = vi.fn().mockResolvedValue(itemList())
    renderItems(fetchMock)
    fireEvent.click(
      await screen.findByRole('button', {
        name: '刪除「未使用項目」',
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('group')).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

it('存檔提示只顯示一次，清 history state 並保留其他欄位', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        items: [
          {
            id: 'copy',
            title: '來源項目',
            inspection_points: [],
            applied_at: '2026-10-01T00:00:00Z',
            task_count: 0,
          },
        ],
        next_cursor: null,
      }),
    ),
  )
  function Probe() {
    const location = useLocation()
    const navigate = useNavigate()
    return (
      <>
        <output data-testid="notice-state">
          {JSON.stringify(location.state)}
        </output>
        <button onClick={() => navigate('/outside')}>離開清單</button>
        <button onClick={() => navigate(-1)}>返回前頁</button>
      </>
    )
  }
  render(
    <CurrentUserProvider
      value={{ user: currentUserFixture(), clear: vi.fn() }}
    >
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/items',
            state: {
              savedFromItemId: 'copy',
              savedTemplateTitle: '示範範本',
              savedTemplateId: 'new-template',
              highlightedItemIds: ['copy'],
              keep: true,
            },
          },
        ]}
      >
        <Probe />
        <Routes>
          <Route
            path="/items"
            element={
              <ProjectItemLinks projectId="p1" viewerPermissions={[]} />
            }
          />
          <Route path="/outside" element={<p>其他頁面</p>} />
        </Routes>
      </MemoryRouter>
    </CurrentUserProvider>,
  )
  expect(
    await screen.findByRole('link', { name: '到範本庫查看' }),
  ).toBeVisible()
  const state = JSON.parse(screen.getByTestId('notice-state').textContent!)
  expect(state).toEqual({ highlightedItemIds: ['copy'], keep: true })
  fireEvent.click(screen.getByRole('button', { name: '離開清單' }))
  await screen.findByText('其他頁面')
  fireEvent.click(screen.getByRole('button', { name: '返回前頁' }))
  await screen.findByText('來源項目')
  expect(screen.queryByRole('link', { name: '到範本庫查看' })).toBeNull()
})

describe('TPL-AC33 範本建議入口只給可編輯者', () => {
  function renderList(permissions: string[], renderItemList = false) {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json({
          items: [
            {
              id: 'i1',
              title: '鋼筋綁紮',
              task_count: 0,
              inspection_points: [],
              source_template_name: '示範',
              applied_at: '2026-10-22T00:00:00Z',
            },
          ],
          next_cursor: null,
        }),
      ),
    )
    render(
      <CurrentUserProvider
        value={{ user: currentUserFixture(), clear: vi.fn() }}
      >
        <MemoryRouter>
          {renderItemList ? (
            <ProjectItemLinks projectId="p1" viewerPermissions={permissions} />
          ) : (
            <ProjectItemLibraryActions
              projectId="p1"
              itemId="i1"
              title="鋼筋綁紮"
              editable={permissions.includes('project_inspection_item.edit')}
            />
          )}
        </MemoryRouter>
      </CurrentUserProvider>,
    )
  }

  it.each([
    ['有權限', ['project_zone.read'], true],
    ['沒有權限', [], false],
  ])(
    '查核項目頁依分區讀取權限顯示入口（%s）',
    async (_label, permissions, canReadZones) => {
      renderList(permissions as string[], true)
      if (canReadZones) {
        expect(
          await screen.findByRole('link', { name: '分區' }),
        ).toHaveAttribute('href', '/projects/p1/zones')
      } else {
        expect(screen.queryByRole('link', { name: '分區' })).toBeNull()
      }
    },
  )

  it('可編輯者看到專案連結與每個項目的提議入口', async () => {
    renderList(['project_inspection_item.edit'])
    expect(
      await screen.findByRole('button', {
        name: '建議加入範本庫：鋼筋綁紮',
      }),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: /我的範本建議/ })).toBeVisible()
  })

  it('提出成功後通知連結重讀本案件數', async () => {
    renderList(['project_inspection_item.edit'])
    fireEvent.click(
      await screen.findByRole('button', {
        name: '建議加入範本庫：鋼筋綁紮',
      }),
    )
    expect(
      screen.getByRole('link', { name: '我的範本建議 p1 重讀 1' }),
    ).toBeVisible()
  })

  it('只有唯讀權限者看不到任何提議入口', async () => {
    renderList([])
    expect(screen.getByRole('heading', { name: '範本操作' })).toBeVisible()
    expect(screen.queryByText(/建議加入範本庫/)).toBeNull()
    expect(screen.queryByRole('link', { name: /我的範本建議/ })).toBeNull()
  })
})

it('B4a 詳情範本提議依專案編輯權，不拿結果重查唯讀推測', async () => {
  const fetchMock = vi.fn().mockResolvedValue(
    Response.json(
      summaryResponse({
        viewer_permission_codes: [
          'project.read',
          'project_inspection_item.edit',
        ],
      }),
    ),
  )
  vi.stubGlobal('fetch', fetchMock)
  render(
    <CurrentUserProvider
      value={{ user: currentUserFixture(), clear: vi.fn() }}
    >
      <MemoryRouter>
        <ProjectItemLibraryActions
          projectId="p1"
          itemId="i1"
          title="獨立的範本權限"
        />
      </MemoryRouter>
    </CurrentUserProvider>,
  )
  expect(
    await screen.findByRole('button', {
      name: '建議加入範本庫：獨立的範本權限',
    }),
  ).toBeVisible()
  expect(fetchMock).toHaveBeenCalledWith(
    '/api/v1/projects/p1/workflow-summary',
    expect.any(Object),
  )
})

describe('IP-R34 專案內直接新增入口', () => {
  const selfBuilt = {
    id: 'own-1',
    project_id: 'project-1',
    sequence: 1,
    title: '自建的試壓檢查',
    instruction: '',
    // 自建項目沒有來源與套用時間。
    source_template_name: null,
    source_category_name: null,
    source_system_name: null,
    applied_at: null,
    task_count: 0,
    inspection_points: [],
  }

  function renderList(viewerPermissions: string[]) {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ items: [selfBuilt], next_cursor: null }),
        ),
    )
    return render(
      <CurrentUserProvider
        value={{
          // 沒有範本管理權：入口不能綁在範本管理權上。
          user: currentUserFixture(),
          clear: vi.fn(),
        }}
      >
        <MemoryRouter initialEntries={['/projects/project-1/checklists']}>
          <Routes>
            <Route
              element={
                <ProjectItemLinks
                  projectId="project-1"
                  viewerPermissions={viewerPermissions}
                />
              }
              path="/projects/:projectId/checklists"
            />
          </Routes>
        </MemoryRouter>
      </CurrentUserProvider>,
    )
  }

  it('shows 新增查核項目 beside the template entry for editors', async () => {
    renderList(['project_inspection_item.edit'])
    await screen.findByText('自建的試壓檢查')
    expect(screen.getByRole('link', { name: '新增查核項目' })).toHaveAttribute(
      'href',
      '/projects/project-1/checklists/new',
    )
    expect(
      screen.getByRole('link', { name: '從範本新增查核項目' }),
    ).toBeVisible()
    const actions = screen
      .getByRole('heading', { name: '專案查核項目' })
      .closest('.project-page-heading')
      ?.querySelector('.card-actions')
    expect(actions?.lastElementChild).toBe(
      screen.getByRole('link', { name: '新增查核項目' }),
    )
  })

  it('hides the entry without project_inspection_item.edit', async () => {
    renderList(['project.read', 'inspection_task.read'])
    await screen.findByText('自建的試壓檢查')
    expect(screen.queryByRole('link', { name: '新增查核項目' })).toBeNull()
    expect(
      screen.queryByRole('link', { name: '從範本新增查核項目' }),
    ).toBeNull()
  })

  it('renders an item without a source cleanly', async () => {
    renderList(['project_inspection_item.edit'])
    await screen.findByText('自建的試壓檢查')
    expect(screen.getByText('專案自建項目')).toBeVisible()
    expect(screen.queryByText(/來源範本/)).toBeNull()
    expect(screen.queryByText(/來源分類／系統/)).toBeNull()
    expect(screen.queryByText(/套用時間/)).toBeNull()
    expect(screen.queryByText(/null|undefined|—/)).toBeNull()
  })
})
