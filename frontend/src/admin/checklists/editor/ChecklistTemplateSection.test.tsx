import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { CurrentUserProvider } from '../../../auth/useCurrentUser'
import type { ProjectLifecycleState } from '../../../projects/lifecycle'
import type { ChecklistOut } from '../../../sheets'
import { currentUserFixture } from '../../../testing/contractFixtures'
import { ProjectLifecycleContext } from '../../projectHome/ProjectSectionShell'
import { ProjectTemplatesApiError } from '../../projects/projectTemplatesApi'
import { makeSummary } from '../../templates/suggestions/fixtures'
import { ChecklistTemplateSection } from './ChecklistTemplateSection'

const save = vi.fn()
const listMine = vi.fn()
vi.mock('../../projects/projectTemplatesApi', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../projects/projectTemplatesApi')
  >()),
  saveProjectItemAsTemplate: (...args: unknown[]) => save(...args),
}))
vi.mock('../../templates/api', () => ({
  listTemplateCategories: async () => [
    { id: 'c1', name: '機電' },
    { id: 'c2', name: '土建' },
  ],
  listTemplateSystems: async (categoryId: string) =>
    categoryId === 'c1'
      ? [
          { id: 's1', category_id: 'c1', name: '空調系統' },
          { id: 's2', category_id: 'c1', name: '給排水' },
        ]
      : [{ id: 's3', category_id: 'c2', name: '結構' }],
}))
vi.mock('../../templates/suggestions/api', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../templates/suggestions/api')
  >()),
  listMySuggestions: (...args: unknown[]) => listMine(...args),
}))
// 提出確認與「本案共 N 件」連結自己讀寫 API，由 suggestions 目錄的測試涵蓋。
vi.mock('../../templates/suggestions/ProposeSuggestion', async () => {
  const { createElement } = await import('react')
  return {
    ProposeSuggestion: ({ itemTitle }: { itemTitle: string }) =>
      createElement(
        'button',
        { type: 'button' },
        `建議加入範本庫：${itemTitle}`,
      ),
  }
})
vi.mock('../../templates/suggestions/ProjectSuggestionLink', async () => {
  const { createElement } = await import('react')
  return {
    ProjectSuggestionLink: () =>
      createElement('a', { href: '#mine' }, '我的範本建議（本案共 2 件）'),
  }
})

const record = {
  id: 'i1',
  title: '材料進場檢查表',
  is_active: true,
} as ChecklistOut

beforeEach(() => {
  save.mockReset()
  listMine.mockReset()
  listMine.mockResolvedValue({ items: [] })
})
afterEach(() => vi.unstubAllGlobals())

function mount({
  manager = false,
  canEdit = true,
  dirty = false,
  state = 'ACTIVE',
  item = record,
}: {
  manager?: boolean
  canEdit?: boolean
  dirty?: boolean
  state?: ProjectLifecycleState
  item?: ChecklistOut
} = {}) {
  return render(
    <CurrentUserProvider
      value={{
        user: currentUserFixture({ can_manage_template_library: manager }),
        clear: vi.fn(),
      }}
    >
      <ProjectLifecycleContext.Provider value={state}>
        <MemoryRouter>
          <ChecklistTemplateSection
            canEdit={canEdit}
            dirty={dirty}
            projectId="p1"
            record={item}
          />
        </MemoryRouter>
      </ProjectLifecycleContext.Provider>
    </CurrentUserProvider>,
  )
}

it('範本管理者只看到「存成範本」，沒有「建議加入範本庫」', async () => {
  mount({ manager: true })
  expect(
    await screen.findByRole('button', {
      name: '將「材料進場檢查表」存成範本',
    }),
  ).toBeVisible()
  expect(screen.queryByText(/建議加入範本庫/)).toBeNull()
})

it('一般編輯者看到「建議加入範本庫」與開通範本管理權的說明', async () => {
  mount()
  expect(
    await screen.findByRole('button', {
      name: '建議加入範本庫：材料進場檢查表',
    }),
  ).toBeVisible()
  expect(screen.getByText(/需要「範本管理權」/)).toBeVisible()
  expect(screen.queryByRole('button', { name: /存成範本/ })).toBeNull()
})

it('存成範本：選分類與系統後送出，成功顯示去處與範本庫連結', async () => {
  save.mockResolvedValue({ id: 't9', title: '材料進場檢查表' })
  mount({ manager: true })
  fireEvent.click(
    await screen.findByRole('button', {
      name: '將「材料進場檢查表」存成範本',
    }),
  )
  const dialog = within(await screen.findByRole('group', { name: /存成範本/ }))
  await waitFor(() =>
    expect(dialog.getByLabelText('放進哪個系統')).toHaveValue('s1'),
  )
  fireEvent.change(dialog.getByLabelText('放進哪個系統'), {
    target: { value: 's2' },
  })
  fireEvent.change(dialog.getByLabelText('範本名稱'), {
    target: { value: '  進場檢查（範本）  ' },
  })
  fireEvent.click(dialog.getByRole('button', { name: '存成範本' }))
  await screen.findByText(/已將「進場檢查（範本）」存入「機電 \/ 給排水」/)
  expect(save).toHaveBeenCalledWith('p1', 'i1', 's2', '進場檢查（範本）')
  expect(screen.getByRole('link', { name: '到範本庫查看' })).toHaveAttribute(
    'href',
    '/templates',
  )
})

it('換分類會重讀系統，系統預設選第一個', async () => {
  mount({ manager: true })
  fireEvent.click(
    await screen.findByRole('button', {
      name: '將「材料進場檢查表」存成範本',
    }),
  )
  const dialog = within(await screen.findByRole('group', { name: /存成範本/ }))
  await waitFor(() =>
    expect(dialog.getByLabelText('放進哪個系統')).toHaveValue('s1'),
  )
  fireEvent.change(dialog.getByLabelText('放進哪個分類'), {
    target: { value: 'c2' },
  })
  await waitFor(() =>
    expect(dialog.getByLabelText('放進哪個系統')).toHaveValue('s3'),
  )
})

it('同名範本 409：留在對話框並說明，不當成成功', async () => {
  save.mockRejectedValue(
    new ProjectTemplatesApiError(
      409,
      'project_inspection_item.duplicate_name',
    ),
  )
  mount({ manager: true })
  fireEvent.click(
    await screen.findByRole('button', {
      name: '將「材料進場檢查表」存成範本',
    }),
  )
  const dialog = within(await screen.findByRole('group', { name: /存成範本/ }))
  await waitFor(() =>
    expect(dialog.getByLabelText('放進哪個系統')).toHaveValue('s1'),
  )
  fireEvent.click(dialog.getByRole('button', { name: '存成範本' }))
  await dialog.findByRole('alert')
  expect(screen.queryByText(/已將「/)).toBeNull()
})

it('名稱清空時在對話框說明，不送出', async () => {
  mount({ manager: true })
  fireEvent.click(
    await screen.findByRole('button', {
      name: '將「材料進場檢查表」存成範本',
    }),
  )
  const dialog = within(await screen.findByRole('group', { name: /存成範本/ }))
  await waitFor(() =>
    expect(dialog.getByLabelText('放進哪個系統')).toHaveValue('s1'),
  )
  fireEvent.change(dialog.getByLabelText('範本名稱'), {
    target: { value: '   ' },
  })
  fireEvent.click(dialog.getByRole('button', { name: '存成範本' }))
  await dialog.findByText('請填範本名稱。')
  expect(save).not.toHaveBeenCalled()
})

it('畫面有未儲存的修改時按鈕停用並說明先存檔', async () => {
  mount({ manager: true, dirty: true })
  expect(
    await screen.findByRole('button', { name: '存成範本' }),
  ).toBeDisabled()
  expect(screen.getByText(/請先按「儲存檢查表」/)).toBeVisible()
})

it.each(['CLOSED', 'ARCHIVED'] as const)(
  '%s 專案不提供存成範本或提出建議',
  async (state) => {
    mount({ manager: true, state })
    await waitFor(() => expect(listMine).toHaveBeenCalled())
    expect(screen.queryByRole('button')).toBeNull()
  },
)

it('停用的檢查表不能放進範本庫並說明要先恢復', async () => {
  mount({ manager: true, item: { ...record, is_active: false } })
  await waitFor(() => expect(listMine).toHaveBeenCalled())
  expect(screen.queryByRole('button', { name: /存成範本/ })).toBeNull()
  expect(screen.getByText(/請先恢復/)).toBeVisible()
})

it('列出這張表提過的建議與狀態，只看這張，退回要顯示原因', async () => {
  listMine.mockResolvedValue({
    items: [
      makeSummary({ id: 'a', status: 'PENDING', source_item_id: 'i1' }),
      makeSummary({
        id: 'b',
        status: 'RETURNED',
        source_item_id: 'i1',
        latest_return: {
          reason: '請補充照片要求',
          revision_no: 1,
          reviewer_name: '吳經理',
          returned_at: null,
        },
      }),
      makeSummary({ id: 'c', status: 'APPROVED', source_item_id: 'i1' }),
      makeSummary({ id: 'd', status: 'PENDING', source_item_id: 'other' }),
    ],
  })
  mount()
  const list = within(await screen.findByRole('list'))
  expect(list.getAllByRole('listitem')).toHaveLength(3)
  expect(list.getByText('待審')).toBeVisible()
  expect(list.getByText('已核准')).toBeVisible()
  expect(list.getByText(/退回原因：請補充照片要求/)).toBeVisible()
  expect(
    screen.getByRole('link', { name: '我的範本建議（本案共 2 件）' }),
  ).toBeVisible()
})

it('沒有編輯權又沒提過建議：整個區塊不出現', async () => {
  mount({ canEdit: false })
  await waitFor(() => expect(listMine).toHaveBeenCalled())
  expect(screen.queryByRole('heading', { name: '放進範本庫' })).toBeNull()
})
