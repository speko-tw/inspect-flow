import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { Route, Routes, useLocation, useNavigate } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CurrentUserProvider } from '../../auth/useCurrentUser'
import { currentUserFixture } from '../../testing/contractFixtures'
import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import {
  projectItemDraftKey,
  readProjectItemDraft,
  writeProjectItemDraft,
} from '../../shared/projectItemDraftStorage'
import { blankPointRow } from '../templates/batchRows'
import { ManagementApiError } from '../api'
import type { ProjectItemCreateApi, ProjectItemData } from './api'
import ProjectItemCreatePage from './ProjectItemCreatePage'

let testRowSequence = 0

function testBlankPointRow() {
  testRowSequence += 1
  return blankPointRow(`create-test-row-${testRowSequence}`)
}

const created: ProjectItemData = {
  id: 'new-item',
  project_id: 'p',
  sequence: 3,
  title: '給水管試壓',
  instruction: '',
  source_template_name: null,
  source_category_name: null,
  source_system_name: null,
  applied_at: null,
  inspection_points: [],
}

function apiWith(
  create: ProjectItemCreateApi['create'] = vi.fn(async () => created),
): ProjectItemCreateApi {
  return { create }
}

function DetailProbe() {
  const location = useLocation()
  return <span data-testid="state">{JSON.stringify(location.state)}</span>
}

function SwitchProjectButton() {
  const navigate = useNavigate()
  return (
    <button
      type="button"
      onClick={() => navigate('/projects/q/inspection-items/new')}
    >
      切換專案
    </button>
  )
}

function renderPage(
  api: ProjectItemCreateApi,
  viewerPermissions = ['project_inspection_item.edit'],
) {
  return render(
    <DataMemoryRouter initialEntries={['/projects/p/inspection-items/new']}>
      <CurrentUserProvider
        value={{ user: currentUserFixture(), clear: vi.fn() }}
      >
        <Routes>
          <Route
            element={
              <ProjectItemCreatePage
                api={api}
                viewerPermissions={viewerPermissions}
              />
            }
            path="/projects/:projectId/inspection-items/new"
          />
          <Route
            element={<DetailProbe />}
            path="/projects/:projectId/inspection-items/:itemId"
          />
          <Route
            element={<div>專案查核項目列表</div>}
            path="/projects/:projectId/inspection-items"
          />
        </Routes>
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
}

function renderProjectSwitch(api: ProjectItemCreateApi) {
  return render(
    <DataMemoryRouter initialEntries={['/projects/p/inspection-items/new']}>
      <CurrentUserProvider
        value={{ user: currentUserFixture(), clear: vi.fn() }}
      >
        <SwitchProjectButton />
        <Routes>
          <Route
            element={
              <ProjectItemCreatePage
                api={api}
                viewerPermissions={['project_inspection_item.edit']}
              />
            }
            path="/projects/:projectId/inspection-items/new"
          />
        </Routes>
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
}

function enterValidPoint(name = '管路無滲漏') {
  fireEvent.change(screen.getByLabelText('項次名稱 新項次'), {
    target: { value: name },
  })
  fireEvent.change(screen.getByLabelText('判定 第 1 項'), {
    target: { value: 'text' },
  })
  fireEvent.change(screen.getByLabelText('標準內容 第 1 項'), {
    target: { value: '無滲漏' },
  })
}

function fillMinimum(name = '給水管試壓') {
  fireEvent.change(screen.getByLabelText('查核項目名稱'), {
    target: { value: name },
  })
  enterValidPoint()
}

function submit() {
  fireEvent.click(screen.getByRole('button', { name: /建立查核項目/ }))
}

function failWith(
  status: number,
  code: string,
  fields?: Array<{ path: string; code: string }>,
) {
  return vi.fn(async () => {
    const error = new ManagementApiError(status, code)
    if (fields) error.fields = fields
    throw error
  })
}

describe('ProjectItemCreatePage 表格建立', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('沒有專案編輯權限時不顯示建立表單', () => {
    renderPage(apiWith(), ['inspection_plan.read'])
    expect(screen.getByRole('heading', { name: '無權限' })).toBeVisible()
    expect(screen.queryByLabelText('查核項目名稱')).not.toBeInTheDocument()
  })

  it('提供預設表格尾列與可切換長條模式', () => {
    renderPage(apiWith())
    expect(
      screen.getByRole('heading', { name: '新增專案查核項目' }),
    ).toBeVisible()
    expect(screen.getByLabelText('查核項目名稱')).toHaveValue('')
    expect(screen.getAllByLabelText('項次名稱 新項次')).toHaveLength(1)
    expect(screen.getByRole('button', { name: '表格' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByRole('button', { name: '長條' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(
      screen.getByText(/可從 Excel、Google 試算表、Numbers/),
    ).toBeVisible()
  })

  it('末列開始輸入後增列，並只呼叫一次建立 API', async () => {
    const create = vi.fn(async () => created)
    renderPage(apiWith(create))
    fillMinimum('給水管試壓')
    expect(screen.getByLabelText('項次名稱 新項次')).toBeInTheDocument()
    submit()

    expect(await screen.findByTestId('state')).toHaveTextContent(
      '{"createdItemTitle":"給水管試壓"}',
    )
    expect(create).toHaveBeenCalledTimes(1)
    const [projectId, input] = create.mock.calls[0] as unknown as [
      string,
      Parameters<ProjectItemCreateApi['create']>[1],
    ]
    expect(projectId).toBe('p')
    expect(input.title).toBe('給水管試壓')
    expect(input.inspection_points).toHaveLength(1)
    expect(input.inspection_points[0]).toMatchObject({
      sequence: 1,
      title: '管路無滲漏',
      text_standard: { text: '無滲漏' },
      evidence_requirements: [{ min_count: 1 }],
    })
    expect(input.inspection_points[0].id).toBeUndefined()
  })

  it('有效列旁的空白尾列離開時不顯示全表必填錯誤', () => {
    renderPage(apiWith())
    fillMinimum()
    const emptyTail = screen.getByLabelText('項次名稱 新項次')

    fireEvent.blur(emptyTail, { relatedTarget: document.body })

    expect(
      within(screen.getByLabelText('查核項次表格')).queryByRole('alert'),
    ).not.toBeInTheDocument()
  })

  it('只有項目名稱時送出會聚焦第一個空列名稱', async () => {
    renderPage(apiWith())
    fireEvent.change(screen.getByLabelText('查核項目名稱'), {
      target: { value: '尚未填項次' },
    })

    submit()

    const firstPointName = screen.getByLabelText('項次名稱 新項次')
    await waitFor(() => expect(firstPointName).toHaveFocus())
  })

  it('長條模式沒有項次時送出會聚焦可見新增列按鈕', async () => {
    localStorage.setItem('inspect-flow:project-item-grid-mode', 'strip')
    renderPage(apiWith())
    fireEvent.change(screen.getByLabelText('查核項目名稱'), {
      target: { value: '長條空表' },
    })
    submit()

    const addRow = screen.getByRole('button', { name: '新增一列' })
    await waitFor(() => expect(addRow).toHaveFocus())
    expect(screen.getByRole('alert')).toHaveTextContent('至少新增')
    expect(screen.queryByLabelText('項次名稱 新項次')).not.toBeInTheDocument()
  })

  it('長條模式有效列旁新增的全空卡片離開時不出現全表錯誤', () => {
    localStorage.setItem('inspect-flow:project-item-grid-mode', 'strip')
    renderPage(apiWith())
    fireEvent.change(screen.getByLabelText('查核項目名稱'), {
      target: { value: '長條有效列' },
    })
    fireEvent.click(screen.getByRole('button', { name: '新增一列' }))
    fireEvent.change(screen.getByLabelText('項次名稱 第 1 項'), {
      target: { value: '已完成項次' },
    })
    fireEvent.change(screen.getByLabelText('判定 第 1 項'), {
      target: { value: 'none' },
    })
    fireEvent.click(screen.getByRole('button', { name: '新增一列' }))
    const blankTitle = screen.getByLabelText('項次名稱 第 2 項')

    fireEvent.blur(blankTitle, { relatedTarget: document.body })

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('本機拒絕寫入時不顯示草稿已暫存', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError')
    })
    renderPage(apiWith())
    fireEvent.change(screen.getByLabelText('查核項目名稱'), {
      target: { value: '無法暫存' },
    })

    expect(
      await screen.findByText('本機暫存失敗，請保持頁面開啟。'),
    ).toBeVisible()
    expect(screen.queryByText(/草稿已暫存/)).not.toBeInTheDocument()
  })

  it('送出前阻擋缺少名稱與明確判定，並聚焦第一個錯誤', async () => {
    const create = vi.fn(async () => created)
    renderPage(apiWith(create))
    fireEvent.change(screen.getByLabelText('查核項目名稱'), {
      target: { value: '給水管試壓' },
    })
    fireEvent.change(screen.getByLabelText('項次名稱 新項次'), {
      target: { value: '已輸入名稱' },
    })
    submit()
    const judgment = screen.getByLabelText('判定 第 1 項')
    expect(judgment).toHaveAttribute('aria-invalid', 'true')
    await waitFor(() => expect(judgment).toHaveFocus())
    expect(create).not.toHaveBeenCalled()
  })

  it('把 422 JSON pointer 對到正確列並顯示可點錯誤摘要', async () => {
    renderPage(
      apiWith(
        failWith(422, 'request.validation_failed', [
          { path: '/inspection_points/0/title', code: 'field.too_long' },
        ]),
      ),
    )
    fillMinimum()
    submit()
    const title = screen.getByLabelText('項次名稱 第 1 項')
    await waitFor(() => expect(title).toHaveFocus())
    expect(title).toHaveAttribute('aria-invalid', 'true')
    expect(
      within(screen.getByLabelText('查核項次表格')).getByRole('alert'),
    ).toHaveTextContent('輸入內容太長')
  })

  it('把項目名稱422聚焦到名稱欄，文字標準錯誤聚焦標準欄', async () => {
    const nameFailure = renderPage(
      apiWith(
        failWith(422, 'request.validation_failed', [
          { path: '/title', code: 'field.too_long' },
        ]),
      ),
    )
    fillMinimum()
    submit()
    await waitFor(() =>
      expect(screen.getByLabelText('查核項目名稱')).toHaveFocus(),
    )
    expect(screen.getByLabelText('查核項目名稱')).toHaveAttribute(
      'aria-invalid',
      'true',
    )
    nameFailure.unmount()

    renderPage(
      apiWith(
        failWith(422, 'request.validation_failed', [
          {
            path: '/inspection_points/0/text_standard/text',
            code: 'field.required',
          },
        ]),
      ),
    )
    fillMinimum()
    submit()
    const standard = screen.getByLabelText('標準內容 第 1 項')
    await waitFor(() => expect(standard).toHaveFocus())
    expect(standard).toHaveAttribute('aria-invalid', 'true')
  })

  it.each([
    ['name', '項次名稱 第 1 項'],
    ['unit', '單位 第 1 項'],
  ])('把 measurement_fields/%s 的422映射到對應欄位', async (field, label) => {
    renderPage(
      apiWith(
        failWith(422, 'request.validation_failed', [
          {
            path: `/inspection_points/0/measurement_fields/0/${field}`,
            code: 'field.too_long',
          },
        ]),
      ),
    )
    fireEvent.change(screen.getByLabelText('查核項目名稱'), {
      target: { value: '給水管試壓' },
    })
    fireEvent.change(screen.getByLabelText('項次名稱 新項次'), {
      target: { value: '壓力' },
    })
    fireEvent.change(screen.getByLabelText('判定 第 1 項'), {
      target: { value: 'numeric' },
    })
    fireEvent.change(screen.getByLabelText('標準內容 第 1 項'), {
      target: { value: '≥ 0.5' },
    })
    fireEvent.change(screen.getByLabelText('單位 第 1 項'), {
      target: { value: 'MPa' },
    })
    submit()
    const target = screen.getByLabelText(label)
    await waitFor(() => expect(target).toHaveFocus())
    expect(target).toHaveAttribute('aria-invalid', 'true')
  })

  it.each([
    ['project_inspection_item.duplicate_name', '這個專案已有同名查核項目'],
    ['project_inspection_item.inactive_name', '同名項目已停用'],
  ])('把 409 %s 顯示在項目名稱欄', async (code, message) => {
    renderPage(apiWith(failWith(409, code)))
    fillMinimum()
    submit()
    const name = screen.getByLabelText('查核項目名稱')
    await waitFor(() => expect(name).toHaveFocus())
    expect(name).toHaveAttribute('aria-invalid', 'true')
    expect(name.parentElement).toHaveTextContent(message)
    expect(screen.getByLabelText('項次名稱 第 1 項')).toHaveValue('管路無滲漏')
  })

  it('其他失敗保留已輸入內容', async () => {
    renderPage(apiWith(failWith(403, 'permission.denied')))
    fillMinimum()
    submit()
    expect(
      await screen.findByText('你沒有權限在這個專案新增查核項目。'),
    ).toBeVisible()
    expect(screen.getByLabelText('查核項目名稱')).toHaveValue('給水管試壓')
  })

  it('草稿以專案與使用者隔離，重新進入先詢問再還原', async () => {
    const first = renderPage(apiWith())
    fillMinimum('草稿項目')
    await waitFor(
      () => {
        expect(
          localStorage.getItem(
            projectItemDraftKey('p', currentUserFixture().id),
          ),
        ).not.toBeNull()
      },
      { timeout: 1500 },
    )
    first.unmount()

    renderPage(apiWith())
    expect(await screen.findByRole('dialog')).toHaveTextContent(
      '找到暫存的草稿',
    )
    expect(screen.getByLabelText('查核項目名稱')).toHaveValue('')
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
    expect(screen.getByLabelText('查核項目名稱')).toHaveValue('草稿項目')
    expect(screen.getByLabelText('項次名稱 第 1 項')).toHaveValue('管路無滲漏')
  })

  it('路由切換專案時不把舊草稿寫入新 namespace，保留新專案待選草稿', async () => {
    const projectBKey = projectItemDraftKey('q', currentUserFixture().id)
    const projectBDraft = {
      title: '專案 B 草稿',
      rows: [
        {
          ...testBlankPointRow(),
          title: '專案 B 項次',
          judgment: 'text' as const,
          standard: '無破損',
        },
        testBlankPointRow(),
      ],
    }
    writeProjectItemDraft('q', currentUserFixture().id, projectBDraft)
    const storedB = localStorage.getItem(projectBKey)
    renderProjectSwitch(apiWith())
    fillMinimum('專案 A 草稿')
    await waitFor(() =>
      expect(
        localStorage.getItem(
          projectItemDraftKey('p', currentUserFixture().id),
        ),
      ).not.toBeNull(),
    )

    fireEvent.click(screen.getByRole('button', { name: '切換專案' }))
    fireEvent.click(await screen.findByRole('button', { name: '捨棄變更' }))
    expect(await screen.findByRole('dialog')).toHaveTextContent(
      '找到暫存的草稿',
    )
    expect(localStorage.getItem(projectBKey)).toBe(storedB)
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
    expect(screen.getByLabelText('查核項目名稱')).toHaveValue('專案 B 草稿')
    expect(screen.getByLabelText('項次名稱 第 1 項')).toHaveValue(
      '專案 B 項次',
    )
    expect(readProjectItemDraft('q', currentUserFixture().id)?.value).toEqual(
      projectBDraft,
    )
  })

  it('拒絕空列結構的損壞草稿，photo-only草稿還原後仍保留資料與空尾列', async () => {
    const userId = currentUserFixture().id
    const emptyRowsKey = projectItemDraftKey('p', userId)
    localStorage.setItem(
      emptyRowsKey,
      JSON.stringify({
        savedAt: Date.now(),
        value: { title: '損壞', rows: [] },
      }),
    )
    const first = renderPage(apiWith())
    await waitFor(() => expect(localStorage.getItem(emptyRowsKey)).toBeNull())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    first.unmount()

    writeProjectItemDraft('p', userId, {
      title: '照片草稿',
      rows: [{ ...testBlankPointRow(), photos: '3' }],
    })
    renderPage(apiWith())
    fireEvent.click(await screen.findByRole('button', { name: '繼續編輯' }))
    expect(screen.getByLabelText('照片至少 第 1 項')).toHaveValue(3)
    expect(screen.getByLabelText('項次名稱 新項次')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /建立查核項目（1 個項次）/ }),
    ).toBeVisible()
  })

  it('拒絕重複 row ID 的損壞草稿，不顯示還原提示', async () => {
    const userId = currentUserFixture().id
    const duplicate = { ...testBlankPointRow(), title: '重複 ID' }
    writeProjectItemDraft('p', userId, {
      title: '損壞草稿',
      rows: [duplicate, duplicate],
    })
    renderPage(apiWith())
    await waitFor(() =>
      expect(
        localStorage.getItem(projectItemDraftKey('p', userId)),
      ).toBeNull(),
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByLabelText('項次名稱 新項次')).toBeInTheDocument()
  })

  it('拒絕含 CSS 選擇器特殊字元的損壞 row ID 草稿', async () => {
    const userId = currentUserFixture().id
    writeProjectItemDraft('p', userId, {
      title: '損壞草稿',
      rows: [{ ...testBlankPointRow(), id: 'bad"]:focus' }],
    })
    renderPage(apiWith())

    await waitFor(() =>
      expect(
        localStorage.getItem(projectItemDraftKey('p', userId)),
      ).toBeNull(),
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByLabelText('項次名稱 新項次')).toBeInTheDocument()
  })

  it('把 numeric_standard/unit 的 422 聚焦到單位欄', async () => {
    renderPage(
      apiWith(
        failWith(422, 'request.validation_failed', [
          {
            path: '/inspection_points/0/numeric_standard/unit',
            code: 'field.too_long',
          },
        ]),
      ),
    )
    fireEvent.change(screen.getByLabelText('查核項目名稱'), {
      target: { value: '給水管試壓' },
    })
    fireEvent.change(screen.getByLabelText('項次名稱 新項次'), {
      target: { value: '壓力' },
    })
    fireEvent.change(screen.getByLabelText('判定 第 1 項'), {
      target: { value: 'numeric' },
    })
    fireEvent.change(screen.getByLabelText('標準內容 第 1 項'), {
      target: { value: '≥ 0.5' },
    })
    fireEvent.change(screen.getByLabelText('單位 第 1 項'), {
      target: { value: 'MPa' },
    })
    submit()

    const unit = screen.getByLabelText('單位 第 1 項')
    await waitFor(() => expect(unit).toHaveFocus())
    expect(unit).toHaveAttribute('aria-invalid', 'true')
  })

  it('建立API等待期間鎖住欄位與草稿操作，錯誤仍映射至送出快照', async () => {
    let resolveCreate!: (value: ProjectItemData) => void
    const create = vi.fn(
      () =>
        new Promise<ProjectItemData>((resolve) => {
          resolveCreate = resolve
        }),
    )
    renderPage(apiWith(create))
    fillMinimum()
    submit()
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
    expect(screen.getByLabelText('查核項目名稱')).toBeDisabled()
    expect(screen.getByLabelText('項次名稱 第 1 項')).toBeDisabled()
    expect(screen.getByRole('button', { name: '貼上表格資料' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '暫時保存' })).toBeDisabled()
    resolveCreate(created)
    expect(await screen.findByTestId('state')).toHaveTextContent(
      '{"createdItemTitle":"給水管試壓"}',
    )
  })

  it('捨棄草稿會清除該專案草稿且離頁仍有提醒', async () => {
    const first = renderPage(apiWith())
    fillMinimum('暫存後捨棄')
    await waitFor(
      () => {
        expect(
          localStorage.getItem(
            projectItemDraftKey('p', currentUserFixture().id),
          ),
        ).not.toBeNull()
      },
      { timeout: 1500 },
    )
    first.unmount()

    renderPage(apiWith())
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: '捨棄' }))
    expect(
      localStorage.getItem(projectItemDraftKey('p', currentUserFixture().id)),
    ).toBeNull()
    fireEvent.change(screen.getByLabelText('查核項目名稱'), {
      target: { value: '尚未建立' },
    })
    fireEvent.click(screen.getByRole('link', { name: '返回專案查核項目' }))
    expect(
      await screen.findByRole('button', { name: '捨棄變更' }),
    ).toBeVisible()
  })
})
