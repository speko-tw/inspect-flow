import {
  act,
  cleanup,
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
  clearProjectItemDrafts,
  projectItemDraftKey,
  PROJECT_ITEM_DRAFT_TTL_MS,
  readProjectItemDraft,
  writeProjectItemDraft,
} from '../../shared/projectItemDraftStorage'
import { SESSION_EXPIRED_EVENT } from '../../http'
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

/** 清單頁替身：同時露出導覽 state，驗證標亮與一次性提示的來源。 */
function ListProbe() {
  const location = useLocation()
  const navigate = useNavigate()
  return (
    <>
      <div>專案查核項目列表</div>
      <button onClick={() => navigate(-1)} type="button">
        上一頁
      </button>
      <span data-testid="state">{JSON.stringify(location.state)}</span>
    </>
  )
}

const CREATED_STATE =
  '{"createdItemId":"new-item","createdItemTitle":"給水管試壓",' +
  '"highlightedItemIds":["new-item"],"highlightSource":"created"}'

function SwitchProjectButton() {
  const navigate = useNavigate()
  return (
    <button
      type="button"
      onClick={() => navigate('/projects/q/checklists/new')}
    >
      切換專案
    </button>
  )
}

function renderPage(
  api: ProjectItemCreateApi,
  viewerPermissions = ['project_inspection_item.edit'],
  history: { entries?: string[]; index?: number } = {},
) {
  return render(
    <DataMemoryRouter
      initialEntries={history.entries ?? ['/projects/p/checklists/new']}
      initialIndex={history.index}
    >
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
            path="/projects/:projectId/checklists/new"
          />
          <Route
            element={<DetailProbe />}
            path="/projects/:projectId/checklists/:itemId"
          />
          <Route
            element={<ListProbe />}
            path="/projects/:projectId/checklists"
          />
          <Route element={<div>上一頁來源</div>} path="/before" />
        </Routes>
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
}

function renderProjectSwitch(api: ProjectItemCreateApi) {
  return render(
    <DataMemoryRouter initialEntries={['/projects/p/checklists/new']}>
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
            path="/projects/:projectId/checklists/new"
          />
        </Routes>
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
}

function enterValidPoint(name = '管路無滲漏') {
  fireEvent.change(screen.getByLabelText('檢查項目名稱 新檢查項目'), {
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
  fireEvent.click(screen.getByRole('button', { name: /新增查核項目/ }))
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
    // 卸載時會寫出尚未暫存的最後輸入，所以要先卸載再清儲存。
    cleanup()
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('還原滿 200 項草稿不增加空白尾列', () => {
    writeProjectItemDraft('p', currentUserFixture().id, {
      title: '滿額草稿',
      rows: Array.from({ length: 200 }, (_, index) => ({
        ...blankPointRow(`full-${index}`),
        title: `項次 ${index + 1}`,
        judgment: 'none' as const,
      })),
    })
    renderPage(apiWith())
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
    expect(screen.getByText('已填 200／200')).toBeVisible()
    expect(
      screen.queryByLabelText('檢查項目名稱 新檢查項目'),
    ).not.toBeInTheDocument()
  })

  it('卡片送出失敗後切回表格補尾列仍保留頁面錯誤', async () => {
    localStorage.setItem('inspect-flow:project-item-grid-mode', 'strip')
    renderPage(apiWith(failWith(500, 'internal_error')))
    fireEvent.change(screen.getByLabelText('查核項目名稱'), {
      target: { value: '保留送出錯誤' },
    })
    fireEvent.change(screen.getByLabelText('檢查項目名稱 第 1 項'), {
      target: { value: '有效項次' },
    })
    fireEvent.change(screen.getByLabelText('判定 第 1 項'), {
      target: { value: 'none' },
    })
    fireEvent.click(
      screen.getByRole('button', {
        name: '新增查核項目（1 個項次）',
      }),
    )
    expect(
      await screen.findByText('伺服器暫時無法處理，請稍後再試。'),
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '表格' }))
    expect(screen.getByLabelText('檢查項目名稱 新檢查項目')).toBeVisible()
    expect(screen.getByText('伺服器暫時無法處理，請稍後再試。')).toBeVisible()
  })

  it('沒有專案編輯權限時不顯示建立表單', () => {
    renderPage(apiWith(), ['inspection_task.read'])
    expect(screen.getByRole('heading', { name: '無權限' })).toBeVisible()
    expect(screen.queryByLabelText('查核項目名稱')).not.toBeInTheDocument()
  })

  it('必填星號是 label 內的共用標記，不會掉到下一行（#1195）', () => {
    renderPage(apiWith())
    const label = document.querySelector('label[for="project-item-title"]')
    expect(label).not.toBeNull()
    // 全域 label 是 grid；只有 .required-mark 有對應規則把標籤改回文字同行。
    const marks = label!.querySelectorAll(':scope > .required-mark')
    expect(marks).toHaveLength(1)
    expect(marks[0]).toHaveAttribute('aria-hidden', 'true')
    expect(label!.querySelector(':scope > :not(.required-mark)')).toBeNull()
  })

  it('提供預設表格尾列與可切換卡片模式', () => {
    renderPage(apiWith())
    expect(
      screen.getByRole('heading', { name: '新增專案查核項目' }),
    ).toBeVisible()
    expect(screen.getByLabelText('查核項目名稱')).toHaveValue('')
    expect(screen.getAllByLabelText('檢查項目名稱 新檢查項目')).toHaveLength(1)
    expect(screen.getByRole('button', { name: '表格' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByRole('button', { name: '卡片' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(screen.getByText(/逐項填寫，或從 Excel/)).toBeVisible()
  })

  it('末列開始輸入後增列，並只呼叫一次建立 API', async () => {
    const create = vi.fn(async () => created)
    renderPage(apiWith(create))
    fillMinimum('給水管試壓')
    expect(
      screen.getByLabelText('檢查項目名稱 新檢查項目'),
    ).toBeInTheDocument()
    submit()

    expect(await screen.findByTestId('state')).toHaveTextContent(CREATED_STATE)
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
    const emptyTail = screen.getByLabelText('檢查項目名稱 新檢查項目')

    fireEvent.blur(emptyTail, { relatedTarget: document.body })

    expect(
      within(screen.getByLabelText('檢查項目表格')).queryByRole('alert'),
    ).not.toBeInTheDocument()
  })

  it('只有項目名稱時送出會聚焦第一個空列名稱', async () => {
    renderPage(apiWith())
    fireEvent.change(screen.getByLabelText('查核項目名稱'), {
      target: { value: '尚未填項次' },
    })

    submit()

    const firstPointName = screen.getByLabelText('檢查項目名稱 新檢查項目')
    await waitFor(() => expect(firstPointName).toHaveFocus())
  })

  it('卡片預設空卡不送出，送出與零項次摘要皆聚焦名稱', async () => {
    localStorage.setItem('inspect-flow:project-item-grid-mode', 'strip')
    const create = vi.fn(async () => created)
    renderPage(apiWith(create))
    fireEvent.change(screen.getByLabelText('查核項目名稱'), {
      target: { value: '卡片空表' },
    })
    const title = screen.getByLabelText('檢查項目名稱 第 1 項')
    expect(screen.getByText('已填 0／200')).toBeVisible()
    submit()

    await waitFor(() => expect(title).toHaveFocus())
    expect(create).not.toHaveBeenCalled()
    fireEvent.click(
      screen.getByRole('button', {
        name: '檢查項目：請至少填寫一個檢查項目（名稱與判定）',
      }),
    )
    expect(title).toHaveFocus()
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(create).not.toHaveBeenCalled()
  })

  it('新增成功後 replace 回清單並標亮，上一頁不會回到空白新增頁', async () => {
    renderPage(apiWith(), ['project_inspection_item.edit'], {
      entries: ['/before', '/projects/p/checklists/new'],
      index: 1,
    })
    fillMinimum('給水管試壓')
    submit()

    expect(await screen.findByText('專案查核項目列表')).toBeVisible()
    expect(screen.getByTestId('state')).toHaveTextContent(CREATED_STATE)
    // 新增頁被清單取代：往回一步直接到新增頁之前的頁面。
    fireEvent.click(screen.getByRole('button', { name: '上一頁' }))
    expect(await screen.findByText('上一頁來源')).toBeVisible()
    expect(screen.queryByLabelText('查核項目名稱')).toBeNull()
  })

  it('只有名稱的卡片草稿還原後可直接輸入，空卡不進建立請求', async () => {
    localStorage.setItem('inspect-flow:project-item-grid-mode', 'strip')
    const create = vi.fn<ProjectItemCreateApi['create']>(async () => created)
    const first = renderPage(apiWith(create))
    fireEvent.change(screen.getByLabelText('查核項目名稱'), {
      target: { value: '還原卡片空卡' },
    })
    // 草稿只靠自動暫存；頁面隱藏時把最後一次輸入寫出。
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })
    first.unmount()
    renderPage(apiWith(create))
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))

    const title = screen.getByLabelText('檢查項目名稱 第 1 項')
    expect(title).toHaveValue('')
    expect(screen.getAllByRole('article')).toHaveLength(1)
    fireEvent.change(title, { target: { value: '還原後填入項次' } })
    fireEvent.change(screen.getByLabelText('判定 第 1 項'), {
      target: { value: 'none' },
    })
    fireEvent.click(screen.getByRole('button', { name: '再填一個檢查項目' }))
    submit()

    await screen.findByTestId('state')
    expect(create).toHaveBeenCalledTimes(1)
    const input = create.mock.calls[0][1]
    expect(input.inspection_points).toHaveLength(1)
    expect(input.inspection_points[0].title).toBe('還原後填入項次')
  })

  it('卡片預設空卡尚未填寫就新增下一列，不先顯示送出錯誤', () => {
    localStorage.setItem('inspect-flow:project-item-grid-mode', 'strip')
    renderPage(apiWith())
    screen.getByLabelText('檢查項目名稱 第 1 項').focus()

    fireEvent.click(screen.getByRole('button', { name: '再填一個檢查項目' }))

    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByLabelText('檢查項目名稱 第 1 項')).toHaveFocus()
    expect(screen.getByText('已填 0／200')).toBeVisible()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('卡片模式有效列旁新增的全空卡片離開時不出現全表錯誤', () => {
    localStorage.setItem('inspect-flow:project-item-grid-mode', 'strip')
    renderPage(apiWith())
    fireEvent.change(screen.getByLabelText('查核項目名稱'), {
      target: { value: '卡片有效列' },
    })
    fireEvent.click(screen.getByRole('button', { name: '再填一個檢查項目' }))
    fireEvent.change(screen.getByLabelText('檢查項目名稱 第 1 項'), {
      target: { value: '已完成項次' },
    })
    fireEvent.change(screen.getByLabelText('判定 第 1 項'), {
      target: { value: 'none' },
    })
    fireEvent.click(screen.getByRole('button', { name: '再填一個檢查項目' }))
    const blankTitle = screen.getByLabelText('檢查項目名稱 第 2 項')

    fireEvent.blur(blankTitle, { relatedTarget: document.body })

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('清空未完成項次時立即移除本地錯誤，尾端動作不因失焦跳動', () => {
    renderPage(apiWith())
    fillMinimum()
    fireEvent.change(screen.getByLabelText('檢查項目名稱 新檢查項目'), {
      target: { value: '暫填的第二項' },
    })
    const title = screen.getByLabelText('檢查項目名稱 第 2 項')
    fireEvent.blur(title, { relatedTarget: document.body })
    expect(screen.getByLabelText('判定 第 2 項')).toHaveAttribute(
      'aria-invalid',
      'true',
    )

    fireEvent.change(title, { target: { value: '' } })

    expect(screen.getByLabelText('判定 第 2 項')).toHaveAttribute(
      'aria-invalid',
      'false',
    )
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
    fireEvent.change(screen.getByLabelText('檢查項目名稱 新檢查項目'), {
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
    const title = screen.getByLabelText('檢查項目名稱 第 1 項')
    await waitFor(() => expect(title).toHaveFocus())
    expect(title).toHaveAttribute('aria-invalid', 'true')
    expect(
      within(screen.getByLabelText('檢查項目表格')).getByRole('alert'),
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
    // 卸載會寫出最後輸入；清掉它，第二次渲染才從空白開始。
    localStorage.clear()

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
    ['name', '檢查項目名稱 第 1 項'],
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
    fireEvent.change(screen.getByLabelText('檢查項目名稱 新檢查項目'), {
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
    expect(screen.getByLabelText('檢查項目名稱 第 1 項')).toHaveValue(
      '管路無滲漏',
    )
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
    expect(screen.getByLabelText('檢查項目名稱 第 1 項')).toHaveValue(
      '管路無滲漏',
    )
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
    expect(screen.getByLabelText('檢查項目名稱 第 1 項')).toHaveValue(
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
    expect(screen.getByLabelText('至少照片數 第 1 項')).toHaveValue(3)
    expect(
      screen.getByLabelText('檢查項目名稱 新檢查項目'),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /新增查核項目（1 個項次）/ }),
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
    expect(
      screen.getByLabelText('檢查項目名稱 新檢查項目'),
    ).toBeInTheDocument()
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
    expect(
      screen.getByLabelText('檢查項目名稱 新檢查項目'),
    ).toBeInTheDocument()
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
    fireEvent.change(screen.getByLabelText('檢查項目名稱 新檢查項目'), {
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
    expect(screen.getByLabelText('檢查項目名稱 第 1 項')).toBeDisabled()
    expect(screen.getByRole('button', { name: '貼上表格資料' })).toBeDisabled()
    resolveCreate(created)
    expect(await screen.findByTestId('state')).toHaveTextContent(CREATED_STATE)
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
    fireEvent.click(screen.getByRole('button', { name: '捨棄草稿' }))
    expect(
      localStorage.getItem(projectItemDraftKey('p', currentUserFixture().id)),
    ).toBeNull()
    fireEvent.change(screen.getByLabelText('查核項目名稱'), {
      target: { value: '尚未建立' },
    })
    fireEvent.click(screen.getByRole('link', { name: '取消' }))
    expect(
      await screen.findByRole('button', { name: '捨棄變更' }),
    ).toBeVisible()
  })

  const standardRequired = [
    {
      path: '/inspection_points/0/text_standard/text',
      code: 'field.required',
    },
  ]

  async function submitWithServerError(
    create: ProjectItemCreateApi['create'],
  ) {
    renderPage(apiWith(create))
    fillMinimum()
    submit()
    const standard = screen.getByLabelText('標準內容 第 1 項')
    await waitFor(() => expect(standard).toHaveFocus())
    return standard
  }

  it('送出失敗聚焦錯誤欄後，在別處輸入焦點不會被拉回', async () => {
    await submitWithServerError(
      failWith(422, 'request.validation_failed', standardRequired),
    )

    const title = screen.getByLabelText('查核項目名稱')
    title.focus()
    fireEvent.change(title, { target: { value: '改個名稱' } })
    await act(async () => {})
    expect(title).toHaveFocus()

    const instruction = screen.getByLabelText('說明 第 1 項')
    instruction.focus()
    fireEvent.change(instruction, { target: { value: '補充說明' } })
    await act(async () => {})
    expect(instruction).toHaveFocus()
  })

  it('伺服器欄位錯誤保留到下次送出，編輯其他欄或該欄都不清掉', async () => {
    const create = vi
      .fn()
      .mockRejectedValueOnce(
        Object.assign(
          new ManagementApiError(422, 'request.validation_failed'),
          {
            fields: standardRequired,
          },
        ),
      )
      .mockResolvedValueOnce(created)
    const standard = await submitWithServerError(create)
    expect(standard).toHaveAttribute('aria-invalid', 'true')

    fireEvent.change(screen.getByLabelText('檢查項目名稱 第 1 項'), {
      target: { value: '改過的項次名稱' },
    })
    expect(standard).toHaveAttribute('aria-invalid', 'true')
    fireEvent.change(standard, { target: { value: '改過標準' } })
    expect(standard).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('有 1 個欄位需要修正')).toBeVisible()

    submit()
    expect(await screen.findByTestId('state')).toBeInTheDocument()
    expect(create).toHaveBeenCalledTimes(2)
  })

  it('被改動欄位的伺服器舊錯誤標「待驗證」，沒改的欄位不標', async () => {
    const standard = await submitWithServerError(
      failWith(422, 'request.validation_failed', standardRequired),
    )
    expect(screen.queryByText(/待驗證/)).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('檢查項目名稱 第 1 項'), {
      target: { value: '只改名稱' },
    })
    expect(screen.queryByText(/待驗證/)).not.toBeInTheDocument()

    fireEvent.change(standard, { target: { value: '改過標準' } })
    expect(standard).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getAllByText(/（待驗證）/).length).toBeGreaterThan(0)
    expect(standard).toHaveAccessibleDescription(/（待驗證）/)
    // 再次編輯不會重複疊加標示。
    fireEvent.change(standard, { target: { value: '再改標準' } })
    expect(screen.queryByText(/（待驗證）（待驗證）/)).not.toBeInTheDocument()
  })

  it('移除列時一併清掉該列的伺服器錯誤', async () => {
    await submitWithServerError(
      failWith(422, 'request.validation_failed', standardRequired),
    )
    expect(screen.getByText('有 1 個欄位需要修正')).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: '移除第 1 列' }))

    // 剩下的唯一錯誤是「至少要有一個檢查項目」，伺服器錯誤已隨該列消失。
    expect(screen.queryByRole('button', { name: /標準內容/ })).toBeNull()
    expect(screen.getByText('還不能建立')).toBeVisible()
    expect(screen.getByRole('button', { name: /檢查項目：/ })).toBeVisible()
  })

  it('編輯時只清被編輯列、被編輯欄且本地重驗通過的錯誤', () => {
    renderPage(apiWith())
    const first = screen.getByLabelText('檢查項目名稱 新檢查項目')
    fireEvent.change(first, { target: { value: '甲' } })
    fireEvent.blur(first, { relatedTarget: document.body })
    const second = screen.getByLabelText('檢查項目名稱 新檢查項目')
    fireEvent.change(second, { target: { value: '乙' } })
    fireEvent.blur(second, { relatedTarget: document.body })
    expect(screen.getByLabelText('判定 第 1 項')).toHaveAttribute(
      'aria-invalid',
      'true',
    )
    expect(screen.getByLabelText('判定 第 2 項')).toHaveAttribute(
      'aria-invalid',
      'true',
    )

    // 改別列、別欄：兩個判定錯誤都不動。
    fireEvent.change(screen.getByLabelText('說明 第 2 項'), {
      target: { value: '只改說明' },
    })
    fireEvent.change(screen.getByLabelText('檢查項目名稱 第 1 項'), {
      target: { value: '甲改' },
    })
    expect(screen.getByLabelText('判定 第 1 項')).toHaveAttribute(
      'aria-invalid',
      'true',
    )
    expect(screen.getByLabelText('判定 第 2 項')).toHaveAttribute(
      'aria-invalid',
      'true',
    )

    // 改正第 1 列判定：只清第 1 列的判定錯誤。
    fireEvent.change(screen.getByLabelText('判定 第 1 項'), {
      target: { value: 'none' },
    })
    expect(screen.getByLabelText('判定 第 1 項')).toHaveAttribute(
      'aria-invalid',
      'false',
    )
    expect(screen.getByLabelText('判定 第 2 項')).toHaveAttribute(
      'aria-invalid',
      'true',
    )
  })

  it('只多一列空白或名稱只有空白不算有未建立內容，離頁不攔截', () => {
    renderPage(apiWith())
    fireEvent.click(screen.getByRole('button', { name: '再填一個檢查項目' }))
    fireEvent.change(screen.getByLabelText('查核項目名稱'), {
      target: { value: '   ' },
    })

    fireEvent.click(screen.getByRole('link', { name: '取消' }))

    expect(screen.queryByRole('button', { name: '捨棄變更' })).toBeNull()
    expect(screen.getByText('專案查核項目列表')).toBeVisible()
  })

  it('名稱空白時焦點一律留給名稱欄，不被列錯誤覆蓋', async () => {
    renderPage(apiWith())
    submit()
    await waitFor(() =>
      expect(screen.getByLabelText('查核項目名稱')).toHaveFocus(),
    )
    expect(screen.getByLabelText('查核項目名稱')).toHaveAttribute(
      'aria-describedby',
      'project-item-title-error',
    )
  })

  it('按鈕列依［退出］［主要］排列，建立鈕是主要按鈕', () => {
    renderPage(apiWith())
    const actions = screen.getByRole('link', { name: '取消' }).parentElement
    expect(
      Array.from(actions?.children ?? []).map((node) => node.textContent),
    ).toEqual(['取消', '新增查核項目（0 個項次）'])
    // 已有自動暫存，不另設「暫時保存」；頁面上只剩一顆「新增…」主要鈕。
    expect(screen.queryByRole('button', { name: '暫時保存' })).toBeNull()
    expect(
      screen.getAllByRole('button', { name: /^新增查核項目/ }),
    ).toHaveLength(1)
    expect(screen.getByRole('button', { name: /新增查核項目/ })).toHaveClass(
      'btn-primary',
    )
  })

  describe('草稿生命週期', () => {
    const userId = currentUserFixture().id
    const draftKey = projectItemDraftKey('p', userId)

    it('進頁時清掉各專案已逾期、與非目前使用者的草稿，保留自己有效的', () => {
      const old = Date.now() - PROJECT_ITEM_DRAFT_TTL_MS - 1000
      writeProjectItemDraft('stale', userId, { title: '自己過期' }, old)
      writeProjectItemDraft('other', userId, { title: '自己有效' })
      writeProjectItemDraft('other', 'someone', { title: '別人有效' })

      renderPage(apiWith())

      expect(
        localStorage.getItem(projectItemDraftKey('stale', userId)),
      ).toBeNull()
      expect(
        localStorage.getItem(projectItemDraftKey('other', 'someone')),
      ).toBeNull()
      expect(
        localStorage.getItem(projectItemDraftKey('other', userId)),
      ).not.toBeNull()
    })

    it('卸載與 pagehide 時立刻寫出尚未暫存的最後一次輸入', () => {
      const page = renderPage(apiWith())
      fillMinimum('最後輸入')
      expect(localStorage.getItem(draftKey)).toBeNull()

      act(() => {
        window.dispatchEvent(new Event('pagehide'))
      })
      expect(
        readProjectItemDraft<{ title: string }>('p', userId)?.value.title,
      ).toBe('最後輸入')

      localStorage.clear()
      fireEvent.change(screen.getByLabelText('查核項目名稱'), {
        target: { value: '卸載前輸入' },
      })
      page.unmount()
      expect(
        readProjectItemDraft<{ title: string }>('p', userId)?.value.title,
      ).toBe('卸載前輸入')
    })

    it('登出清除草稿後不再寫回，卸載也不會把草稿救回來', () => {
      const page = renderPage(apiWith())
      fillMinimum('登出前輸入')

      act(() => {
        clearProjectItemDrafts()
      })
      expect(screen.getByText(/不再暫存/)).toBeVisible()
      page.unmount()

      expect(localStorage.getItem(draftKey)).toBeNull()
    })

    it('其他分頁清掉這份草稿（storage 事件）後本頁停止寫入', () => {
      const page = renderPage(apiWith())
      fillMinimum('多分頁')

      act(() => {
        window.dispatchEvent(
          new StorageEvent('storage', { key: draftKey, newValue: null }),
        )
      })
      expect(screen.getByText(/其他分頁/)).toBeVisible()
      page.unmount()

      expect(localStorage.getItem(draftKey)).toBeNull()
    })

    it('登入逾時（401）不清草稿也不停寫，同一人重登入可接續', () => {
      const page = renderPage(apiWith())
      fillMinimum('逾時前輸入')
      act(() => {
        window.dispatchEvent(new Event('pagehide'))
      })
      expect(localStorage.getItem(draftKey)).not.toBeNull()

      act(() => {
        window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT))
      })
      expect(screen.queryByText(/不再暫存/)).not.toBeInTheDocument()
      fireEvent.change(screen.getByLabelText('查核項目名稱'), {
        target: { value: '逾時後仍可暫存' },
      })
      page.unmount()

      expect(
        readProjectItemDraft<{ title: string }>('p', userId)?.value.title,
      ).toBe('逾時後仍可暫存')
    })

    it('內容全部清空後移除先前暫存的草稿', async () => {
      renderPage(apiWith())
      fillMinimum('會被清空')
      act(() => {
        window.dispatchEvent(new Event('pagehide'))
      })
      expect(localStorage.getItem(draftKey)).not.toBeNull()

      fireEvent.change(screen.getByLabelText('查核項目名稱'), {
        target: { value: '' },
      })
      fireEvent.change(screen.getByLabelText('檢查項目名稱 第 1 項'), {
        target: { value: '' },
      })
      fireEvent.change(screen.getByLabelText('判定 第 1 項'), {
        target: { value: '' },
      })
      fireEvent.change(screen.getByLabelText('標準內容 第 1 項'), {
        target: { value: '' },
      })

      await waitFor(() => expect(localStorage.getItem(draftKey)).toBeNull())
    })

    it('還原詢問框：焦點在「繼續編輯」、表單 inert、Esc 等同繼續編輯', () => {
      writeProjectItemDraft('p', userId, {
        title: '舊草稿',
        rows: [
          {
            ...testBlankPointRow(),
            title: '舊項次',
            judgment: 'none' as const,
          },
          testBlankPointRow(),
        ],
      })

      renderPage(apiWith())

      const dialog = screen.getByRole('dialog', { name: '找到暫存的草稿' })
      expect(dialog).toHaveAttribute('aria-modal', 'true')
      expect(screen.getByRole('button', { name: '繼續編輯' })).toHaveFocus()
      expect(
        screen.getByLabelText('查核項目名稱').closest('[inert]'),
      ).not.toBeNull()
      // 讀舊草稿前不得被新輸入覆寫。
      expect(localStorage.getItem(draftKey)).not.toBeNull()

      fireEvent.keyDown(dialog, { key: 'Escape' })

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.getByLabelText('查核項目名稱')).toHaveValue('舊草稿')
      expect(
        screen.getByLabelText('查核項目名稱').closest('[inert]'),
      ).toBeNull()
    })
  })
})
