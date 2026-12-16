import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Route, Routes, useLocation } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { CurrentUserProvider } from '../../auth/useCurrentUser'
import { currentUserFixture } from '../../testing/contractFixtures'
import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import { deferred } from '../../testing/submitGuard'
import { ManagementApiError } from '../api'
import type { ProjectItemCreateApi, ProjectItemData } from './api'
import ProjectItemCreatePage from './ProjectItemCreatePage'

const created: ProjectItemData = {
  id: 'new-item',
  project_id: 'p',
  sequence: 3,
  title: '給水管試壓',
  instruction: '',
  // IP-R34：自建項目沒有來源。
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
  return (
    <div>
      新項目的詳情頁
      <span data-testid="state">{JSON.stringify(location.state)}</span>
    </div>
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

function fillMinimum(name = '給水管試壓') {
  fireEvent.change(screen.getByLabelText(/查核項目名稱/), {
    target: { value: name },
  })
  fireEvent.change(screen.getByLabelText(/項次標題/), {
    target: { value: '管路無滲漏' },
  })
}

function submit() {
  fireEvent.click(screen.getByRole('button', { name: '新增查核項目' }))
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

describe('ProjectItemCreatePage', () => {
  it('shows the denial page without project_inspection_item.edit', () => {
    renderPage(apiWith(), ['inspection_plan.read'])
    expect(screen.getByRole('heading', { name: '無權限' })).toBeVisible()
    expect(screen.queryByLabelText(/查核項目名稱/)).not.toBeInTheDocument()
  })

  it('renders a blank editor with one point, no source concept', () => {
    renderPage(apiWith())
    expect(
      screen.getByRole('heading', { name: '新增專案查核項目' }),
    ).toBeVisible()
    expect(screen.getByLabelText(/查核項目名稱/)).toHaveValue('')
    expect(screen.getAllByLabelText(/項次標題/)).toHaveLength(1)
    expect(screen.queryByText(/來源範本/)).not.toBeInTheDocument()
    for (const link of screen.getAllByRole('link', {
      name: '返回專案查核項目',
    })) {
      expect(link).toHaveAttribute('href', '/projects/p/inspection-items')
    }
  })

  it('creates the item and opens its detail with a one-time notice', async () => {
    const create = vi.fn(async () => created)
    renderPage(apiWith(create))
    fillMinimum('  給水管試壓  ')
    submit()

    expect(await screen.findByText(/新項目的詳情頁/)).toBeVisible()
    expect(create).toHaveBeenCalledTimes(1)
    const [projectId, input] = create.mock.calls[0] as unknown as [
      string,
      Parameters<ProjectItemCreateApi['create']>[1],
    ]
    expect(projectId).toBe('p')
    expect(input.title).toBe('  給水管試壓  ')
    expect(input.inspection_points).toHaveLength(1)
    expect(input.inspection_points[0]).toMatchObject({
      sequence: 1,
      title: '管路無滲漏',
      evidence_requirements: [{ min_count: 1 }],
    })
    // 新項目沒有 id，後端只收 client_id；不得送出任何 id。
    expect(input.inspection_points[0].id).toBeUndefined()
    expect(screen.getByTestId('state')).toHaveTextContent(
      '{"createdItemTitle":"給水管試壓"}',
    )
  })

  it('does not run the unsaved-changes guard after a successful save', async () => {
    renderPage(apiWith())
    fillMinimum()
    submit()
    await screen.findByText(/新項目的詳情頁/)
    expect(screen.queryByText(/尚未儲存/)).not.toBeInTheDocument()
  })

  it('blocks invalid input locally and does not call the API', async () => {
    const create = vi.fn(async () => created)
    renderPage(apiWith(create))
    submit()
    expect(await screen.findAllByText('請填寫查核項目名稱')).not.toHaveLength(
      0,
    )
    expect(screen.getByLabelText(/查核項目名稱/)).toHaveAttribute(
      'aria-invalid',
      'true',
    )
    await waitFor(() =>
      expect(screen.getByLabelText(/查核項目名稱/)).toHaveFocus(),
    )
    expect(create).not.toHaveBeenCalled()
  })

  it('sends only once while a save is in flight', async () => {
    const pending = deferred<ProjectItemData>()
    const create = vi.fn(() => pending.promise)
    renderPage(apiWith(create))
    fillMinimum()
    submit()
    expect(await screen.findByText('正在儲存查核項目…')).toBeVisible()
    fireEvent.submit(screen.getByRole('form', { name: '查核項目編輯器' }))
    expect(create).toHaveBeenCalledTimes(1)
    pending.resolve(created)
    await screen.findByText(/新項目的詳情頁/)
  })

  describe('422 field errors', () => {
    it('maps /title to the name field', async () => {
      renderPage(
        apiWith(
          failWith(422, 'request.validation_failed', [
            { path: '/title', code: 'field.too_long' },
          ]),
        ),
      )
      fillMinimum()
      submit()
      const name = screen.getByLabelText(/查核項目名稱/)
      await waitFor(() => expect(name).toHaveFocus())
      expect(name).toHaveAttribute('aria-invalid', 'true')
      expect(name.parentElement).toHaveTextContent('輸入內容太長')
    })

    it('maps nested inspection_points/0 paths onto the point', async () => {
      renderPage(
        apiWith(
          failWith(422, 'request.validation_failed', [
            { path: '/inspection_points/0/title', code: 'field.too_long' },
          ]),
        ),
      )
      fillMinimum()
      submit()
      const pointTitle = screen.getByLabelText(/項次標題/)
      await waitFor(() => expect(pointTitle).toHaveFocus())
      expect(pointTitle).toHaveAttribute('aria-invalid', 'true')
      expect(pointTitle.parentElement).toHaveTextContent('輸入內容太長')
      // 沒對到欄位的錯誤才進一般訊息；這筆全部對到，所以沒有。
      expect(
        screen.queryByText('查核項目未儲存，請檢查欄位內容。'),
      ).not.toBeInTheDocument()
    })

    it('maps measurement field and photo requirement paths', async () => {
      renderPage(
        apiWith(
          failWith(422, 'request.validation_failed', [
            {
              path: '/inspection_points/0/measurement_fields/0/name',
              code: 'field.required',
            },
            {
              path: '/inspection_points/0/evidence_requirements/0/min_count',
              code: 'template.photo_requirement_count',
            },
          ]),
        ),
      )
      fillMinimum()
      fireEvent.click(screen.getByRole('button', { name: '新增實測欄位' }))
      // 第一個欄位預填項次標題，改成非空白名稱與單位以通過本地檢查。
      fireEvent.change(screen.getByLabelText(/欄位名稱/), {
        target: { value: '壓力' },
      })
      fireEvent.change(screen.getByLabelText(/單位/), {
        target: { value: 'MPa' },
      })
      submit()
      const fieldName = await screen.findByLabelText(/欄位名稱/)
      await waitFor(() => expect(fieldName).toHaveFocus())
      expect(fieldName.parentElement).toHaveTextContent('請填寫此欄位')
      // 錯誤摘要與欄位旁各一句。
      expect(
        (await screen.findAllByText('每個項次必須設定一筆照片需求。')).length,
      ).toBeGreaterThan(0)
    })

    it('expands every point with an error and focuses the first (TPL-R18)', async () => {
      renderPage(
        apiWith(
          failWith(422, 'request.validation_failed', [
            { path: '/inspection_points/0/title', code: 'field.too_long' },
            { path: '/inspection_points/2/title', code: 'field.too_long' },
          ]),
        ),
      )
      fillMinimum()
      for (const title of ['第二項', '第三項']) {
        fireEvent.click(screen.getByRole('button', { name: '新增查核項次' }))
        const titles = screen.getAllByLabelText(/項次標題/)
        fireEvent.change(titles[titles.length - 1], {
          target: { value: title },
        })
      }
      // 收合所有卡片，讓錯誤文字只有在展開後才看得到。
      const cards = () =>
        Array.from(
          document.querySelectorAll<HTMLDetailsElement>(
            'details.tpl-point-card',
          ),
        )
      expect(cards()).toHaveLength(3)
      // 新增項次會展開新卡片，所以收合的是最後一張。
      fireEvent.click(cards()[2].querySelector('summary')!)
      await waitFor(() => expect(cards()[2].open).toBe(false))
      expect(cards().map((card) => card.open)).toEqual([false, false, false])

      submit()

      await waitFor(() =>
        expect(cards().map((card) => card.open)).toEqual([true, false, true]),
      )
      const titles = screen.getAllByLabelText(/項次標題/)
      expect(titles[0].parentElement).toHaveTextContent('輸入內容太長')
      expect(titles[2].parentElement).toHaveTextContent('輸入內容太長')
      await waitFor(() => expect(titles[0]).toHaveFocus())
      fireEvent.click(cards()[2].querySelector('summary')!)
      expect(cards()[2].open).toBe(false)
      fireEvent.change(titles[0], { target: { value: '修正第一項次' } })
      expect(cards()[2].open).toBe(false)
    })

    it('keeps unmapped field errors in the general message', async () => {
      renderPage(
        apiWith(
          failWith(422, 'request.validation_failed', [
            { path: '/unknown', code: 'field.invalid' },
          ]),
        ),
      )
      fillMinimum()
      submit()
      expect(
        await screen.findByText('查核項目未儲存，請檢查欄位內容。'),
      ).toBeVisible()
    })
  })

  describe('409 same-name', () => {
    it('shows an active duplicate at the name field', async () => {
      renderPage(
        apiWith(failWith(409, 'project_inspection_item.duplicate_name')),
      )
      fillMinimum()
      submit()
      const name = screen.getByLabelText(/查核項目名稱/)
      await waitFor(() => expect(name).toHaveFocus())
      expect(name).toHaveAttribute('aria-invalid', 'true')
      expect(name.parentElement).toHaveTextContent(
        '這個專案已有同名查核項目，請換個名稱。',
      )
      // 錯誤貼在名稱欄，儲存鈕旁不重複一句。
      expect(
        document.querySelector('.tpl-editor-footer [role="alert"]'),
      ).toBeNull()
    })

    it('explains an inactive same-name item and clears on edit', async () => {
      renderPage(
        apiWith(failWith(409, 'project_inspection_item.inactive_name')),
      )
      fillMinimum()
      submit()
      const name = screen.getByLabelText(/查核項目名稱/)
      expect((await screen.findAllByText(/同名項目已停用/)).length).toBe(2)
      expect(name.parentElement).toHaveTextContent('同名項目已停用')
      fireEvent.change(name, { target: { value: '給水管試壓（二）' } })
      expect(screen.queryByText(/同名項目已停用/)).not.toBeInTheDocument()
      expect(name).toHaveAttribute('aria-invalid', 'false')
    })
  })

  it('shows a page-level message next to save for other failures', async () => {
    renderPage(apiWith(failWith(403, 'permission.denied')))
    fillMinimum()
    submit()
    const alert = await screen.findByText('你沒有權限在這個專案新增查核項目。')
    expect(alert.closest('.tpl-editor-footer')).not.toBeNull()
    // 失敗後草稿保留，使用者不必重填。
    expect(screen.getByLabelText(/查核項目名稱/)).toHaveValue('給水管試壓')
  })

  it('asks before leaving a dirty draft', async () => {
    renderPage(apiWith())
    fillMinimum()
    fireEvent.click(
      screen.getAllByRole('link', { name: '返回專案查核項目' })[0],
    )
    expect(
      await screen.findByRole('button', { name: /捨棄|離開/ }),
    ).toBeVisible()
    expect(screen.queryByText('專案查核項目列表')).not.toBeInTheDocument()
  })
})
