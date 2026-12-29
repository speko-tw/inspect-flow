import {
  act,
  fireEvent,
  render as renderWithoutRouter,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import type { ReactElement } from 'react'
import { useLocation, type InitialEntry } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DataMemoryRouter } from '../../testing/DataMemoryRouter'

import { CurrentUserProvider } from '../../auth/useCurrentUser'
import { currentUserFixture } from '../../testing/contractFixtures'
import { expectImeEnterIgnored, holdRequests } from '../../testing/submitGuard'
import { waitForFocus } from '../../testing/focus'
import TemplatesPage from './TemplatesPage'
import wireFixture from './fixtures/template-item-payload.json'
import type { TemplateItem } from './api'

function LocationProbe() {
  const location = useLocation()
  return (
    <span data-testid="route-state">{JSON.stringify(location.state)}</span>
  )
}

function render(ui: ReactElement, initialEntries?: InitialEntry[]) {
  return renderWithoutRouter(
    <CurrentUserProvider
      value={{ user: currentUserFixture(), clear: vi.fn() }}
    >
      <DataMemoryRouter initialEntries={initialEntries}>
        <LocationProbe />
        {ui}
      </DataMemoryRouter>
    </CurrentUserProvider>,
  )
}

const category = { id: 'category-1', name: '土木工程' }
const otherCategory = { id: 'category-2', name: '建築工程' }
const system = {
  id: 'system-1',
  category_id: category.id,
  name: '護欄',
}
const secondSystem = {
  id: 'system-2',
  category_id: category.id,
  name: '排水',
}
const sampleItem = {
  id: 'template-1',
  system_id: system.id,
  sequence: 1,
  title: '欄杆尺寸',
  instruction: '確認尺寸符合圖說',
  inspection_points: [
    {
      id: 'point-1',
      sequence: 1,
      title: '高度',
      instruction: '量測欄杆高度',
      text_standard: null,
      numeric_standard: {
        value: '110',
        condition: '>=',
        unit: 'cm',
        tolerance: null,
        measurement_field_id: 'field-1',
      },
      measurement_fields: [
        {
          id: 'field-1',
          name: '實際高度',
          field_type: 'number',
          unit: null,
        },
        {
          id: 'field-2',
          name: '第二次量測',
          field_type: 'number',
          unit: 'mm',
        },
      ],
      evidence_requirements: [{ min_count: 2 }],
    },
  ],
}

function hasValidWireContract(value: unknown): boolean {
  const exactKeys = (row: Record<string, unknown>, keys: string[]) =>
    Object.keys(row).sort().join(',') === [...keys].sort().join(',')
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  if (
    !exactKeys(item, [
      'system_id',
      'sequence',
      'title',
      'instruction',
      'inspection_points',
    ]) ||
    !Array.isArray(item.inspection_points)
  ) {
    return false
  }
  return item.inspection_points.every((rawPoint) => {
    if (!rawPoint || typeof rawPoint !== 'object') return false
    const point = rawPoint as Record<string, unknown>
    if (
      !exactKeys(point, [
        'sequence',
        'title',
        'instruction',
        'measurement_fields',
        'numeric_standard',
        'text_standard',
        'evidence_requirements',
      ]) ||
      !Array.isArray(point.measurement_fields) ||
      !Array.isArray(point.evidence_requirements)
    ) {
      return false
    }
    const standard = point.numeric_standard as Record<string, unknown> | null
    const boundClientId = standard?.measurement_field_client_id
    const fields = point.measurement_fields as Array<Record<string, unknown>>
    const matchingFields = fields.filter(
      (field) => field.client_id === boundClientId,
    )
    if (standard && matchingFields.length !== 1) return false
    return (
      fields.every((field) => {
        if (
          !exactKeys(field, ['client_id', 'name', 'field_type', 'unit']) ||
          typeof field.client_id !== 'string' ||
          typeof field.name !== 'string'
        ) {
          return false
        }
        if (field.field_type === 'text') return field.unit === null
        if (field.field_type !== 'number') return false
        const isBound = field.client_id === boundClientId
        return isBound
          ? field.unit === null
          : typeof field.unit === 'string' && field.unit.trim().length > 0
      }) &&
      (!standard ||
        (exactKeys(standard, [
          'value',
          'condition',
          'unit',
          'tolerance',
          'range_form',
          'lower_bound',
          'upper_bound',
          'measurement_field_client_id',
        ]) &&
          typeof standard.unit === 'string' &&
          standard.unit.trim().length > 0))
    )
  })
}

function templateFetch(
  options: {
    categoryError?: number
    systemError?: number
    writeError?: number
    writeFields?: Array<{ path: string; code: string }>
    photoCountError?: boolean
    writeConflict?: boolean
    deleteSuccess?: boolean
    validateWire?: boolean
    categories?: Array<{ id: string; name: string; system_count?: number }>
    systems?: Array<{
      id: string
      category_id: string
      code?: string | null
      name: string
      item_count?: number
    }>
    items?: Array<Record<string, unknown>>
  } = {},
) {
  const categories = options.categories ?? [category]
  const systems = options.systems ?? [system]
  const items = [...(options.items ?? [sampleItem])]
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://localhost').pathname
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : undefined

      if (path === '/api/v1/template-categories' && method === 'GET') {
        if (options.categoryError) {
          return Response.json(
            { error: { code: 'permission.denied' } },
            { status: options.categoryError },
          )
        }
        return Response.json({ items: categories, next_cursor: null })
      }
      if (path === '/api/v1/template-categories' && method === 'POST') {
        const row = { id: `category-${categories.length + 1}`, ...body }
        categories.push(row)
        return Response.json(row, { status: 201 })
      }
      if (
        path.includes('/template-categories/') &&
        path.endsWith('/systems')
      ) {
        const id = path.split('/')[4]
        if (method === 'GET') {
          if (options.systemError) {
            return Response.json(
              { error: { code: 'service.unavailable' } },
              { status: options.systemError },
            )
          }
          return Response.json({
            items: systems.filter((row) => row.category_id === id),
            next_cursor: null,
          })
        }
        if (method === 'POST') {
          const row = {
            id: `system-${systems.length + 1}`,
            category_id: id,
            ...body,
          }
          systems.push(row)
          return Response.json(row, { status: 201 })
        }
      }
      if (
        path.startsWith('/api/v1/template-categories/category-') &&
        method === 'PATCH'
      ) {
        if (options.writeConflict) {
          return Response.json(
            { error: { code: 'template.name_conflict' } },
            { status: 409 },
          )
        }
        return Response.json({ id: category.id, ...body })
      }
      if (
        path.startsWith('/api/v1/template-categories/category-') &&
        method === 'DELETE'
      ) {
        if (!options.deleteSuccess) {
          return Response.json(
            { error: { code: 'template.category_not_empty' } },
            { status: 409 },
          )
        }
        const id = path.split('/').at(-1)
        const index = categories.findIndex((row) => row.id === id)
        if (index >= 0) categories.splice(index, 1)
        return new Response(null, { status: 204 })
      }
      if (
        path.startsWith('/api/v1/template-systems/system-') &&
        method === 'PATCH'
      ) {
        if (options.writeConflict) {
          return Response.json(
            { error: { code: 'template.name_conflict' } },
            { status: 409 },
          )
        }
        return Response.json({
          id: path.split('/').at(-1),
          category_id: category.id,
          ...body,
        })
      }
      if (
        path.startsWith('/api/v1/template-systems/system-') &&
        method === 'DELETE'
      ) {
        if (options.deleteSuccess) {
          const id = path.split('/').at(-1)
          const index = systems.findIndex((row) => row.id === id)
          if (index >= 0) systems.splice(index, 1)
          return new Response(null, { status: 204 })
        }
        return Response.json(
          { error: { code: 'template.system_not_empty' } },
          { status: 409 },
        )
      }
      if (
        path.includes('/template-systems/') &&
        path.endsWith('/templates') &&
        method === 'GET'
      ) {
        const systemId = path.split('/')[4]
        return Response.json({
          items: items.filter((item) => item.system_id === systemId),
          next_cursor: null,
        })
      }
      if (path === '/api/v1/templates' && method === 'POST') {
        const photoCount = (
          body as {
            inspection_points?: Array<{
              evidence_requirements?: Array<{ min_count?: number }>
            }>
          }
        )?.inspection_points?.[0]?.evidence_requirements?.[0]?.min_count
        if (options.photoCountError && photoCount! > 1000) {
          return Response.json(
            {
              error: {
                code: 'request.validation_failed',
                fields: [
                  {
                    path: '/inspection_points/0/evidence_requirements/0/min_count',
                    code: 'field.out_of_range',
                  },
                ],
              },
            },
            { status: 422 },
          )
        }
        if (options.writeError) {
          return Response.json(
            {
              error: {
                code:
                  options.writeError === 403
                    ? 'permission.denied'
                    : 'request.validation_failed',
                ...(options.writeFields
                  ? { fields: options.writeFields }
                  : {}),
              },
            },
            { status: options.writeError },
          )
        }
        if (options.writeConflict) {
          return Response.json(
            { error: { code: 'template.name_conflict' } },
            { status: 409 },
          )
        }
        if (options.validateWire && !hasValidWireContract(body)) {
          return Response.json(
            { error: { code: 'request.validation_failed' } },
            { status: 422 },
          )
        }
        const created = { id: 'template-created', ...body }
        items.push(created)
        return Response.json(created, { status: 201 })
      }
      if (path.startsWith('/api/v1/templates/template-') && method === 'PUT') {
        if (options.writeError) {
          return Response.json(
            {
              error: {
                code:
                  options.writeError === 403
                    ? 'permission.denied'
                    : 'request.validation_failed',
                ...(options.writeFields
                  ? { fields: options.writeFields }
                  : {}),
              },
            },
            { status: options.writeError },
          )
        }
        if (options.validateWire && !hasValidWireContract(body)) {
          return Response.json(
            { error: { code: 'request.validation_failed' } },
            { status: 422 },
          )
        }
        return Response.json({ ...body, id: path.split('/').at(-1) })
      }
      if (
        path.startsWith('/api/v1/templates/template-') &&
        method === 'DELETE'
      ) {
        return new Response(null, { status: 204 })
      }
      return Response.json({ items: [], next_cursor: null })
    },
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function openSystem(): Promise<void> {
  const navigation = await screen.findByRole('complementary', {
    name: '範本庫導覽',
  })
  fireEvent.click(
    await within(navigation).findByRole('button', {
      name: '護欄',
    }),
  )
  await screen.findByRole('heading', { name: '護欄' })
}

async function startNewItem(): Promise<void> {
  await openSystem()
  fireEvent.click(screen.getByRole('button', { name: '新增檢查表' }))
  fireEvent.change(screen.getByLabelText(/檢查表名稱/), {
    target: { value: '管線查核' },
  })
  fireEvent.change(screen.getByLabelText(/檢查項目標題/), {
    target: { value: '坡度' },
  })
  fireEvent.click(screen.getByRole('radio', { name: '數值' }))
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('範本麵包屑在系統、項目與編輯頁保留斜線兩側空白', async () => {
  templateFetch()
  render(<TemplatesPage canManage />)
  await openSystem()
  expect(screen.getByText('範本庫 / 土木工程 / 護欄')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '欄杆尺寸' }))
  expect(
    await screen.findByText('範本庫 / 土木工程 / 護欄 / 欄杆尺寸'),
  ).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '編輯檢查表' }))
  expect(screen.getByText('範本庫 / 土木工程 / 護欄')).toBeVisible()
})

it('範本編輯器使用同一表單內的底列操作', async () => {
  templateFetch({ categories: [category], systems: [system] })
  render(<TemplatesPage canManage />)
  await startNewItem()

  const form = screen.getByRole('form', { name: '檢查表編輯器' })
  const actions = within(form).getByRole('group', { name: '表單操作' })
  expect(actions).toHaveAttribute('data-desktop-sticky')
  expect(actions.closest('form')).toBe(form)
  expect(within(actions).getByRole('button', { name: '取消' })).toBeVisible()
  expect(
    screen.queryByRole('button', { name: '取消編輯' }),
  ).not.toBeInTheDocument()
  expect(
    within(actions).getByRole('button', { name: '儲存檢查表' }),
  ).toBeVisible()
  const libraryHint = within(form).getByText(
    '每張卡片一個步驟；實測欄位可不新增。',
  )
  expect(libraryHint).toHaveClass('field-hint', 'muted-text')
  const titleField = screen.getByLabelText(/檢查項目標題/)
  const fieldGroup = titleField.closest('.form-pattern-group-fields')
  expect(fieldGroup).toBeInTheDocument()
  expect(
    screen.getByLabelText('說明').closest('.form-pattern-group-fields'),
  ).toBe(fieldGroup)
})

it('範本庫摘要省略重複標題與空實測欄位，數量單位保持相連', async () => {
  templateFetch()
  render(<TemplatesPage canManage />)
  await openSystem()
  fireEvent.click(screen.getByRole('button', { name: '欄杆尺寸' }))
  fireEvent.click(screen.getByRole('button', { name: '編輯檢查表' }))

  const summary = document.querySelector('.tpl-point-card > summary')
  const details = summary?.children.item(1)
  expect(details).toBeInTheDocument()
  expect(details).not.toHaveClass('tpl-point-summary', 'muted-text')
  expect(details).toHaveTextContent('量測 實際高度（cm）、第二次量測（mm）')
  expect(details).toHaveTextContent('照片 2 張')
  expect(details).not.toHaveTextContent(/^高度/)
  expect(
    Array.from(details!.querySelectorAll('span')).some(
      (element) => element.textContent === '2 張',
    ),
  ).toBe(true)

  const preview = screen.getByRole('region', { name: '預覽' })
  expect(preview.textContent?.match(/檢查項目 1：高度/g)).toHaveLength(1)
  expect(preview).toHaveTextContent('量測 實際高度（cm）、第二次量測（mm）')
  expect(preview).toHaveTextContent('量測 實際高度（cm）、第二次量測（mm）')
})

it('範本庫預覽保留項目名稱並省略空實測欄位提示', async () => {
  const itemWithoutFields = {
    ...sampleItem,
    inspection_points: sampleItem.inspection_points.map((point) => ({
      ...point,
      measurement_fields: [],
    })),
  }
  templateFetch({ items: [itemWithoutFields] })
  render(<TemplatesPage canManage />)
  await openSystem()
  fireEvent.click(screen.getByRole('button', { name: '欄杆尺寸' }))
  fireEvent.click(screen.getByRole('button', { name: '編輯檢查表' }))

  const summary = document.querySelector('.tpl-point-card > summary')
  const details = summary?.children.item(1)
  expect(details).toBeInTheDocument()
  expect(details).not.toHaveTextContent('無實測欄位')
  expect(details).not.toHaveTextContent('量測')
  const preview = screen.getByRole('region', { name: '預覽' })
  expect(preview).toHaveTextContent('檢查項目 1：高度')
  expect(preview).not.toHaveTextContent('無實測欄位')
})

it('類別命名逾時後以類別清單核對，讀取成功前不重送', async () => {
  const fetchMock = templateFetch()
  const fallback = fetchMock.getMockImplementation()
  if (!fallback) throw new Error('template fixture missing implementation')
  render(<TemplatesPage canManage />)
  await screen.findByRole('button', { name: '土木工程' })
  fireEvent.click(screen.getByRole('button', { name: '重新命名' }))
  const input = await screen.findByLabelText(/名稱/)
  fireEvent.change(input, { target: { value: '土木工程新版' } })
  vi.useFakeTimers()
  fetchMock.mockImplementation(async (url, init) => {
    if (
      new URL(String(url), 'http://localhost').pathname.includes(
        '/template-categories/category-',
      ) &&
      init?.method === 'PATCH'
    ) {
      return new Promise<Response>(() => undefined)
    }
    return fallback(url, init)
  })

  fireEvent.click(screen.getByRole('button', { name: '儲存' }))
  expect(screen.getByRole('button', { name: '儲存中…' })).toBeDisabled()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30_000)
  })
  expect(screen.getByText(/重新命名工程類別的結果還不確定/)).toBeVisible()
  const categoryName = screen.getByLabelText(/名稱/)
  expect(categoryName).toHaveValue('土木工程新版')
  expect(categoryName).toBeEnabled()
  fireEvent.change(categoryName, { target: { value: '土木工程' } })
  expect(categoryName).toHaveValue('土木工程')
  expect(screen.getByRole('button', { name: '儲存' })).toBeDisabled()
  const addCategory = screen.getByRole('button', { name: '新增工程類別' })
  expect(addCategory).toBeVisible()
  expect(addCategory).toBeDisabled()
  const patchCalls = () =>
    fetchMock.mock.calls.filter(
      ([url, init]) =>
        init?.method === 'PATCH' && /template-categories/.test(String(url)),
    )
  expect(patchCalls()).toHaveLength(1)
  vi.useRealTimers()

  let releaseCategoryRead: ((response: Response) => void) | null = null
  fetchMock.mockImplementation(async (url, init) => {
    const path = new URL(String(url), 'http://localhost').pathname
    if (
      path === '/api/v1/template-categories' &&
      (init?.method ?? 'GET') === 'GET'
    ) {
      return new Promise<Response>((resolve) => {
        releaseCategoryRead = resolve
      })
    }
    return fallback(url, init)
  })
  fireEvent.click(screen.getByRole('button', { name: '重新讀取並核對' }))
  await waitFor(() => expect(releaseCategoryRead).not.toBeNull())
  expect(screen.getByLabelText(/名稱/)).toBeDisabled()
  expect(screen.getByLabelText(/名稱/)).toHaveValue('土木工程')
  releaseCategoryRead!(
    Response.json({
      items: [{ ...category, name: '土木工程新版' }],
      next_cursor: null,
    }),
  )
  const discardPrompt = await screen.findByRole('alertdialog', {
    name: '尚未儲存的變更',
  })
  expect(discardPrompt).toBeVisible()
  fireEvent.click(
    within(discardPrompt).getByRole('button', { name: '繼續編輯' }),
  )
  expect(screen.getByLabelText(/名稱/)).toHaveValue('土木工程')
  expect(screen.getByLabelText(/名稱/)).toBeEnabled()
  expect(screen.getByText(/重新命名工程類別的結果還不確定/)).toBeVisible()
  fetchMock.mockImplementation(fallback)
  fireEvent.click(screen.getByRole('button', { name: '重新讀取並核對' }))
  const finalDiscardPrompt = await screen.findByRole('alertdialog', {
    name: '尚未儲存的變更',
  })
  fireEvent.click(
    within(finalDiscardPrompt).getByRole('button', { name: '捨棄變更' }),
  )
  expect(
    await screen.findByText('已重新讀取範本庫資料，請核對後再操作。'),
  ).toBeVisible()
  expect(screen.queryByLabelText(/名稱/)).not.toBeInTheDocument()
  expect(patchCalls()).toHaveLength(1)
})

it('類別改名逾時前捨棄並切換類別後，核對不再要求捨棄離開的草稿', async () => {
  const fetchMock = templateFetch({ categories: [category, otherCategory] })
  const fallback = fetchMock.getMockImplementation()
  if (!fallback) throw new Error('template fixture missing implementation')
  render(<TemplatesPage canManage />)
  const navigation = await screen.findByRole('complementary', {
    name: '範本庫導覽',
  })
  await within(navigation).findByRole('button', { name: '土木工程' })
  fireEvent.click(screen.getByRole('button', { name: '重新命名' }))
  const nameInput = await screen.findByLabelText(/名稱/)
  fireEvent.change(nameInput, { target: { value: '土木工程新版' } })

  vi.useFakeTimers()
  fetchMock.mockImplementation(async (url, init) => {
    const path = new URL(String(url), 'http://localhost').pathname
    if (
      path === '/api/v1/template-categories/category-1' &&
      init?.method === 'PATCH'
    ) {
      return new Promise<Response>(() => undefined)
    }
    return fallback(url, init)
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存' }))
  expect(screen.getByRole('button', { name: '儲存中…' })).toBeDisabled()

  fireEvent.click(within(navigation).getByRole('button', { name: '建築工程' }))
  const discardPrompt = screen.getByRole('alertdialog', {
    name: '尚未儲存的變更',
  })
  fireEvent.click(
    within(discardPrompt).getByRole('button', { name: '捨棄變更' }),
  )
  expect(screen.queryByLabelText(/名稱/)).not.toBeInTheDocument()
  const selectedCategory = within(navigation).getByRole('button', {
    name: '建築工程',
  })
  expect(selectedCategory).toHaveAttribute('aria-current', 'true')
  expect(screen.getByRole('heading', { name: '建築工程' })).toBeVisible()

  await act(async () => {
    await vi.advanceTimersByTimeAsync(30_000)
  })
  expect(screen.getByText(/重新命名工程類別的結果還不確定/)).toBeVisible()
  expect(screen.queryByLabelText(/名稱/)).not.toBeInTheDocument()
  expect(selectedCategory).toHaveAttribute('aria-current', 'true')
  const patchCalls = () =>
    fetchMock.mock.calls.filter(
      ([url, init]) =>
        init?.method === 'PATCH' &&
        String(url).endsWith('/template-categories/category-1'),
    )
  expect(patchCalls()).toHaveLength(1)

  vi.useRealTimers()
  fetchMock.mockImplementation(fallback)
  fireEvent.click(screen.getByRole('button', { name: '重新讀取並核對' }))
  expect(
    await screen.findByText('已重新讀取範本庫資料，請核對後再操作。'),
  ).toBeVisible()
  expect(
    screen.queryByRole('alertdialog', { name: '尚未儲存的變更' }),
  ).toBeNull()
  expect(screen.queryByLabelText(/名稱/)).not.toBeInTheDocument()
  expect(selectedCategory).toHaveAttribute('aria-current', 'true')
  expect(screen.getByRole('heading', { name: '建築工程' })).toBeVisible()
  expect(patchCalls()).toHaveLength(1)
})

it('逾時後保留範本草稿並要求重新讀取才解鎖寫入', async () => {
  const fetchMock = templateFetch()
  const fallback = fetchMock.getMockImplementation()
  if (!fallback) throw new Error('template fixture missing implementation')
  render(<TemplatesPage canManage />)
  await startNewItem()
  fireEvent.change(screen.getByLabelText(/欄位名稱/), {
    target: { value: '坡度' },
  })
  fireEvent.change(screen.getByLabelText(/單位/), {
    target: { value: '%' },
  })
  fireEvent.click(screen.getByRole('radio', { name: '範圍' }))
  fireEvent.change(screen.getByLabelText(/^下限/), {
    target: { value: '1' },
  })
  fireEvent.change(screen.getByLabelText(/^上限/), {
    target: { value: '3' },
  })
  vi.useFakeTimers()
  fetchMock.mockImplementation(async (input, init) => {
    const path = new URL(String(input), 'http://localhost').pathname
    if (path === '/api/v1/templates' && init?.method === 'POST') {
      return new Promise<Response>(() => undefined)
    }
    return fallback(input, init)
  })

  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  expect(screen.getByRole('button', { name: '儲存檢查表' })).toHaveAttribute(
    'aria-busy',
    'true',
  )
  expect(screen.getByRole('button', { name: '儲存檢查表' })).toBeDisabled()
  expect(
    screen.queryByRole('button', { name: '取消編輯' }),
  ).not.toBeInTheDocument()
  const pendingDiscard = () =>
    screen.queryByRole('alertdialog', { name: '尚未儲存的變更' })
  const editorForm = screen.getByRole('form', { name: '檢查表編輯器' })
  fireEvent.keyDown(editorForm, { key: 'Escape' })
  expect(pendingDiscard()).not.toBeInTheDocument()
  expect(
    within(
      within(editorForm).getByRole('group', { name: '表單操作' }),
    ).getByRole('button', { name: '取消' }),
  ).toBeDisabled()
  expect(
    fetchMock.mock.calls.filter(
      ([url, init]) =>
        init?.method === 'POST' && /\/templates$/.test(String(url)),
    ),
  ).toHaveLength(1)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30_000)
  })

  expect(screen.getByText(/新增檢查表的結果還不確定/)).toBeVisible()
  const itemTitle = screen.getByLabelText(/檢查表名稱/)
  expect(itemTitle).toHaveValue('管線查核')
  expect(itemTitle).toBeEnabled()
  fireEvent.change(itemTitle, { target: { value: '保留中的檢查表草稿' } })
  expect(itemTitle).toHaveValue('保留中的檢查表草稿')
  const itemForm = screen.getByRole('form', { name: '檢查表編輯器' })
  expect(itemForm.querySelector('fieldset')).toBeEnabled()
  expect(
    within(
      within(itemForm).getByRole('group', { name: '表單操作' }),
    ).getByRole('button', { name: '取消' }),
  ).toBeEnabled()
  expect(screen.getByRole('button', { name: '儲存檢查表' })).toBeDisabled()
  expect(screen.getByRole('button', { name: '新增工程類別' })).toBeVisible()
  const postCalls = () =>
    fetchMock.mock.calls.filter(
      ([url, init]) =>
        init?.method === 'POST' && /\/templates$/.test(String(url)),
    )
  expect(postCalls()).toHaveLength(1)
  vi.useRealTimers()

  const pendingTemplateRead: { resolve?: (response: Response) => void } = {}
  fetchMock.mockImplementation(async (input, init) => {
    const path = new URL(String(input), 'http://localhost').pathname
    if (
      path === '/api/v1/template-systems/system-1/templates' &&
      (init?.method ?? 'GET') === 'GET'
    ) {
      return new Promise<Response>((resolve) => {
        pendingTemplateRead.resolve = resolve
      })
    }
    return fallback(input, init)
  })
  fireEvent.click(screen.getByRole('button', { name: '重新讀取並核對' }))
  await waitFor(() =>
    expect(pendingTemplateRead.resolve).toBeTypeOf('function'),
  )
  expect(itemTitle).toBeDisabled()
  expect(itemForm.querySelector('fieldset')).toBeDisabled()
  expect(itemTitle).toHaveValue('保留中的檢查表草稿')
  pendingTemplateRead.resolve!(
    Response.json({ error: { code: 'service.unavailable' } }, { status: 503 }),
  )
  expect(
    await screen.findByText(/重新讀取失敗，尚未核對；草稿與鎖定保留/),
  ).toBeVisible()
  expect(screen.getByText(/新增檢查表的結果還不確定/)).toBeVisible()
  expect(itemTitle).toBeEnabled()
  expect(itemForm.querySelector('fieldset')).toBeEnabled()
  expect(itemTitle).toHaveValue('保留中的檢查表草稿')
  expect(postCalls()).toHaveLength(1)

  fetchMock.mockImplementation(fallback)
  fireEvent.click(screen.getByRole('button', { name: '重新讀取並核對' }))
  const discardPrompt = await screen.findByRole('alertdialog', {
    name: '尚未儲存的變更',
  })
  expect(discardPrompt).toBeVisible()
  expect(itemTitle.isConnected).toBe(false)
  fireEvent.click(
    within(discardPrompt).getByRole('button', { name: '繼續編輯' }),
  )
  const restoredForm = screen.getByRole('form', { name: '檢查表編輯器' })
  const restoredTitle = screen.getByLabelText(/檢查表名稱/)
  expect(restoredTitle).toHaveValue('保留中的檢查表草稿')
  expect(restoredTitle).toBeEnabled()
  expect(restoredForm.querySelector('fieldset')).toBeEnabled()
  expect(screen.getByText(/新增檢查表的結果還不確定/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '重新讀取並核對' }))
  const finalDiscardPrompt = await screen.findByRole('alertdialog', {
    name: '尚未儲存的變更',
  })
  fireEvent.click(
    within(finalDiscardPrompt).getByRole('button', { name: '捨棄變更' }),
  )
  expect(
    await screen.findByText('已重新讀取範本庫資料，請核對後再操作。'),
  ).toBeVisible()
  expect(
    screen.queryByText(/新增檢查表的結果還不確定/),
  ).not.toBeInTheDocument()
  expect(screen.queryByLabelText(/檢查表名稱/)).not.toBeInTheDocument()
  expect(postCalls()).toHaveLength(1)
})

it('存檔後返回並選取新範本，顯示目標類別與系統', async () => {
  templateFetch({
    categories: [category],
    systems: [system],
    items: [{ ...sampleItem, id: 'saved-template' }],
  })
  render(<TemplatesPage canManage />, [
    {
      pathname: '/templates',
      state: {
        savedTemplateId: 'saved-template',
        savedCategoryId: category.id,
        savedSystemId: system.id,
      },
    },
  ])

  // 本檔第一個測試會讓 getByRole 第一次建立 ARIA 角色表，成本高；
  // 用 findByRole 輪詢時，每次輪詢都占住主執行緒，擠掉頁面載入。
  // 高負載下頁面還沒載完就逾時（#744）。先用輕量文字查詢等標題出現，
  // 再同步斷言它是標題。
  await screen.findByText('欄杆尺寸', { selector: 'h2' })
  expect(screen.getByRole('heading', { name: '欄杆尺寸' })).toBeInTheDocument()
  // #744：類別、系統與項目依序載入，先等真實資料前提再驗選取結果。
  const navigation = screen.getByRole('complementary', {
    name: '範本庫導覽',
  })
  await within(navigation).findByRole('button', { name: '土木工程' })
  await within(navigation).findByRole('button', { name: '護欄' })
  const navAfterRoute = screen.getByRole('complementary', {
    name: '範本庫導覽',
  })
  expect(
    await within(navAfterRoute).findByRole('button', { name: '欄杆尺寸' }),
  ).toHaveAttribute('aria-current', 'true')
  await waitFor(() =>
    expect(screen.getByTestId('route-state')).toHaveTextContent('null'),
  )
  fireEvent.click(
    within(navAfterRoute).getByRole('button', { name: '土木工程' }),
  )
  expect(screen.queryByRole('link', { name: '從專案存為範本' })).toBeNull()
})

it('背景系統載入失敗時保留焦點且不揭露錯誤', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'scrollIntoView',
  )
  const scrollIntoView = vi.fn()
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: scrollIntoView,
  })
  const originalFocus = document.createElement('button')
  originalFocus.textContent = '目前焦點'
  document.body.append(originalFocus)
  originalFocus.focus()

  try {
    templateFetch({ systemError: 500 })
    render(<TemplatesPage canManage />)
    const alert = await screen.findByRole('alert')
    expect(alert).toBeVisible()
    expect(originalFocus).toHaveFocus()
    expect(scrollIntoView).not.toHaveBeenCalled()
  } finally {
    originalFocus.remove()
    if (descriptor) {
      Object.defineProperty(
        HTMLElement.prototype,
        'scrollIntoView',
        descriptor,
      )
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
    }
  }
})

it('逐階延遲系統與項目仍保留返回選取，資料齊備後才消費 state', async () => {
  const fetchMock = templateFetch({
    items: [{ ...sampleItem, id: 'saved-template' }],
  })
  const systemGate = holdRequests(fetchMock, 'GET', /categories\/.*\/systems/)
  const itemGate = holdRequests(fetchMock, 'GET', /systems\/.*\/templates/)
  render(<TemplatesPage canManage />, [
    {
      pathname: '/templates',
      state: {
        savedTemplateId: 'saved-template',
        savedCategoryId: category.id,
        savedSystemId: system.id,
      },
    },
  ])
  const navigation = await screen.findByRole('complementary', {
    name: '範本庫導覽',
  })
  await within(navigation).findByRole('button', { name: '土木工程' })
  expect(screen.getByTestId('route-state')).toHaveTextContent('saved-template')
  expect(screen.queryByRole('heading', { name: sampleItem.title })).toBeNull()
  await act(async () => systemGate.resolve())
  await within(navigation).findByRole('button', { name: system.name })
  expect(screen.getByTestId('route-state')).toHaveTextContent('saved-template')
  expect(screen.queryByRole('heading', { name: sampleItem.title })).toBeNull()
  await act(async () => itemGate.resolve())
  expect(
    await screen.findByRole('heading', { name: sampleItem.title }),
  ).toBeInTheDocument()
  expect(
    within(navigation).getByRole('button', { name: sampleItem.title }),
  ).toHaveAttribute('aria-current', 'true')
  await waitFor(() =>
    expect(screen.getByTestId('route-state')).toHaveTextContent('null'),
  )
})

describe('TemplatesPage', () => {
  it('uses the shared full page title', async () => {
    templateFetch()
    render(<TemplatesPage canManage />)

    expect(
      await screen.findByRole('heading', { name: '檢查表範本' }),
    ).toBeVisible()
  })

  it('updates the mobile detail cue when the media query changes', async () => {
    let matches = false
    const listeners = new Set<() => void>()
    const matchMedia = vi.fn(() => ({
      get matches() {
        return matches
      },
      addEventListener: (_type: string, listener: () => void) =>
        listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) =>
        listeners.delete(listener),
    }))
    vi.stubGlobal('matchMedia', matchMedia)
    templateFetch()
    render(<TemplatesPage canManage />)
    await openSystem()

    expect(matchMedia).toHaveBeenCalledWith('(max-width: 40rem)')
    expect(screen.queryByText('開啟詳情')).not.toBeInTheDocument()

    matches = true
    act(() => listeners.forEach((listener) => listener()))
    expect(await screen.findByText('開啟詳情')).toBeInTheDocument()

    matches = false
    act(() => listeners.forEach((listener) => listener()))
    await waitFor(() =>
      expect(screen.queryByText('開啟詳情')).not.toBeInTheDocument(),
    )
  })

  it('prefills a first field and follows its title until edited', async () => {
    templateFetch({ items: [] })
    render(<TemplatesPage canManage />)
    await openSystem()
    fireEvent.click(screen.getByRole('button', { name: '新增檢查表' }))
    fireEvent.click(screen.getByRole('radio', { name: '數值' }))
    const name = document.getElementById('field-0-0-name')!
    expect(name).toHaveValue('')
    fireEvent.change(screen.getByLabelText(/檢查項目標題/), {
      target: { value: '厚度' },
    })
    expect(name).toHaveValue('厚度')
    fireEvent.change(screen.getByLabelText(/檢查項目標題/), {
      target: { value: '板厚' },
    })
    expect(name).toHaveValue('板厚')
    fireEvent.change(name, { target: { value: '實測板厚' } })
    fireEvent.change(screen.getByLabelText(/檢查項目標題/), {
      target: { value: '完成厚度' },
    })
    expect(name).toHaveValue('實測板厚')
    fireEvent.change(screen.getByLabelText(/檢查項目標題/), {
      target: { value: '' },
    })
    expect(name).toHaveValue('實測板厚')
  })

  it('prefills only the first manual field', async () => {
    templateFetch({ items: [] })
    render(<TemplatesPage canManage />)
    await openSystem()
    fireEvent.click(screen.getByRole('button', { name: '新增檢查表' }))
    fireEvent.change(screen.getByLabelText(/檢查項目標題/), {
      target: { value: '管線接頭' },
    })
    fireEvent.click(screen.getByRole('button', { name: '新增實測欄位' }))
    const first = document.getElementById('field-0-0-name')
    expect(first).toHaveValue('管線接頭')
    fireEvent.click(screen.getByRole('button', { name: '新增實測欄位' }))
    const second = document.getElementById('field-0-1-name')!
    expect(second).toHaveValue('')
    await waitFor(() => expect(second).toHaveFocus())
    fireEvent.change(screen.getByLabelText(/檢查項目標題/), {
      target: { value: '接頭' },
    })
    expect(first).toHaveValue('接頭')
    expect(second).toHaveValue('')
  })

  it('links equal persisted names and preserves different names', async () => {
    const item = structuredClone(sampleItem)
    item.inspection_points[0].measurement_fields[0].name = '高度'
    templateFetch({ items: [item] })
    render(<TemplatesPage canManage />)
    await openSystem()
    fireEvent.click(screen.getByRole('button', { name: '欄杆尺寸' }))
    fireEvent.click(screen.getByRole('button', { name: '編輯檢查表' }))
    fireEvent.change(screen.getByLabelText(/檢查項目標題/), {
      target: { value: '立柱高度' },
    })
    const first = document.getElementById('field-0-0-name')
    const second = document.getElementById('field-0-1-name')
    expect(first).toHaveValue('立柱高度')
    expect(second).toHaveValue('第二次量測')
  })

  it('focuses new and selected point titles', async () => {
    templateFetch({ items: [] })
    render(<TemplatesPage canManage />)
    await openSystem()
    fireEvent.click(screen.getByRole('button', { name: '新增檢查表' }))
    fireEvent.click(screen.getByRole('button', { name: '新增檢查項目' }))
    const cards = document.querySelectorAll('.tpl-point-card')
    expect(cards[0]).not.toHaveAttribute('open')
    expect(cards[1]).toHaveAttribute('open')
    await waitFor(() =>
      expect(document.getElementById('point-1-title')).toHaveFocus(),
    )
    fireEvent.click(cards[0].querySelector('summary')!)
    expect(cards[0]).toHaveAttribute('open')
    expect(cards[1]).not.toHaveAttribute('open')
    await waitFor(() =>
      expect(document.getElementById('point-0-title')).toHaveFocus(),
    )
    fireEvent.click(cards[0].querySelector('summary')!)
    expect(cards[0]).not.toHaveAttribute('open')
    expect(cards[1]).not.toHaveAttribute('open')
  })

  it('opens invalid points and preserves focus while typing in the first', async () => {
    templateFetch({ items: [] })
    render(<TemplatesPage canManage />)
    await openSystem()
    fireEvent.click(screen.getByRole('button', { name: '新增檢查表' }))
    fireEvent.change(screen.getByLabelText(/檢查表名稱/), {
      target: { value: '管線查核' },
    })
    fireEvent.click(screen.getByRole('button', { name: '新增檢查項目' }))
    fireEvent.click(screen.getByRole('button', { name: '新增檢查項目' }))
    fireEvent.change(document.getElementById('point-1-title')!, {
      target: { value: '已完成' },
    })
    fireEvent.change(document.getElementById('point-2-title')!, {
      target: { value: '已完成' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
    const cards = document.querySelectorAll('.tpl-point-card')
    await waitFor(() => expect(cards[0]).toHaveAttribute('open'))
    expect(cards[0]).toHaveAttribute('open')
    expect(cards[1]).not.toHaveAttribute('open')
    expect(cards[2]).toHaveAttribute('open')
    expect(cards[0].querySelector('summary')).toHaveTextContent('待修正 1')
    expect(cards[1].querySelector('summary')).not.toHaveTextContent('待修正')
    await waitFor(() =>
      expect(document.getElementById('point-0-title')).toHaveFocus(),
    )
    const firstTitle = document.getElementById('point-0-title')!
    fireEvent.change(firstTitle, { target: { value: 'A' } })
    fireEvent.change(firstTitle, { target: { value: 'AB' } })
    expect(firstTitle).toHaveValue('AB')
    expect(cards[0]).toHaveAttribute('open')
    expect(firstTitle).toHaveFocus()
  })

  it('keeps a non-current invalid point open while typing after save', async () => {
    templateFetch({ items: [] })
    render(<TemplatesPage canManage />)
    await openSystem()
    fireEvent.click(screen.getByRole('button', { name: '新增檢查表' }))
    fireEvent.change(screen.getByLabelText(/檢查表名稱/), {
      target: { value: '管線查核' },
    })
    fireEvent.click(screen.getByRole('button', { name: '新增檢查項目' }))
    fireEvent.click(screen.getByRole('button', { name: '新增檢查項目' }))
    fireEvent.change(document.getElementById('point-1-title')!, {
      target: { value: '已完成' },
    })
    fireEvent.click(
      document
        .querySelectorAll('.tpl-point-card')[2]
        .querySelector('summary')!,
    )
    expect(
      [...document.querySelectorAll('.tpl-point-card')].every(
        (card) => !card.hasAttribute('open'),
      ),
    ).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))

    const cards = document.querySelectorAll('.tpl-point-card')
    await waitFor(() => expect(cards[0]).toHaveAttribute('open'))
    expect(cards[0]).toHaveAttribute('open')
    expect(cards[1]).not.toHaveAttribute('open')
    expect(cards[2]).toHaveAttribute('open')
    await waitFor(() =>
      expect(document.getElementById('point-0-title')).toHaveFocus(),
    )
    const firstTitle = document.getElementById('point-0-title')!
    fireEvent.change(firstTitle, { target: { value: 'A' } })
    fireEvent.change(firstTitle, { target: { value: 'AB' } })
    expect(firstTitle).toHaveValue('AB')
    expect(cards[0]).toHaveAttribute('open')
    expect(firstTitle).toHaveFocus()
  })

  it('keeps the third invalid point open while typing XY', async () => {
    templateFetch({ items: [] })
    render(<TemplatesPage canManage />)
    await openSystem()
    fireEvent.click(screen.getByRole('button', { name: '新增檢查表' }))
    fireEvent.change(screen.getByLabelText(/檢查表名稱/), {
      target: { value: '管線查核' },
    })
    fireEvent.click(screen.getByRole('button', { name: '新增檢查項目' }))
    fireEvent.click(screen.getByRole('button', { name: '新增檢查項目' }))
    fireEvent.change(document.getElementById('point-1-title')!, {
      target: { value: '已完成' },
    })
    fireEvent.change(document.getElementById('point-2-title')!, {
      target: { value: '已完成' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))

    const cards = document.querySelectorAll('.tpl-point-card')
    await waitFor(() =>
      expect(document.getElementById('point-0-title')).toHaveFocus(),
    )
    const thirdTitle = document.getElementById('point-2-title')!
    thirdTitle.focus()
    fireEvent.change(thirdTitle, { target: { value: 'X' } })
    fireEvent.change(thirdTitle, { target: { value: 'XY' } })
    expect(thirdTitle).toHaveValue('XY')
    expect(cards[2]).toHaveAttribute('open')
    expect(thirdTitle).toHaveFocus()
  })

  it('keeps remaining errors open and closes a corrected point on expansion', async () => {
    templateFetch({ items: [] })
    render(<TemplatesPage canManage />)
    await openSystem()
    fireEvent.click(screen.getByRole('button', { name: '新增檢查表' }))
    fireEvent.change(screen.getByLabelText(/檢查表名稱/), {
      target: { value: '管線查核' },
    })
    fireEvent.click(screen.getByRole('button', { name: '新增檢查項目' }))
    fireEvent.click(screen.getByRole('button', { name: '新增檢查項目' }))
    fireEvent.change(document.getElementById('point-1-title')!, {
      target: { value: '已完成' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))

    const cards = document.querySelectorAll('.tpl-point-card')
    await waitFor(() => expect(cards[0]).toHaveAttribute('open'))
    expect(cards[0]).toHaveAttribute('open')
    expect(cards[2]).toHaveAttribute('open')
    fireEvent.change(document.getElementById('point-2-title')!, {
      target: { value: '修正完成' },
    })
    fireEvent.click(cards[1].querySelector('summary')!)

    expect(cards[0]).toHaveAttribute('open')
    expect(cards[1]).toHaveAttribute('open')
    expect(cards[2]).not.toHaveAttribute('open')
  })

  it('allows manually collapsing an expanded invalid point', async () => {
    templateFetch({ items: [] })
    render(<TemplatesPage canManage />)
    await openSystem()
    fireEvent.click(screen.getByRole('button', { name: '新增檢查表' }))
    fireEvent.change(screen.getByLabelText(/檢查表名稱/), {
      target: { value: '管線查核' },
    })
    fireEvent.click(screen.getByRole('button', { name: '新增檢查項目' }))
    fireEvent.click(screen.getByRole('button', { name: '新增檢查項目' }))
    fireEvent.click(screen.getByRole('button', { name: '新增檢查項目' }))
    fireEvent.change(document.getElementById('point-1-title')!, {
      target: { value: '已完成' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))

    const cards = document.querySelectorAll('.tpl-point-card')
    await waitFor(() => expect(cards[0]).toHaveAttribute('open'))
    expect(cards[0]).toHaveAttribute('open')
    fireEvent.click(cards[0].querySelector('summary')!)
    expect(cards[0]).not.toHaveAttribute('open')
  })

  it('shows empty state and creates a category', async () => {
    templateFetch({ categories: [], systems: [], items: [] })
    render(<TemplatesPage canManage />)

    expect(
      await screen.findAllByRole('heading', {
        name: '還沒有工程類別',
      }),
    ).toHaveLength(1)
    fireEvent.click(
      screen.getAllByRole('button', {
        name: '新增工程類別',
      })[0],
    )
    fireEvent.change(screen.getByLabelText(/名稱/), {
      target: { value: '橋梁工程' },
    })
    // 表單按鈕固定排成 [取消][儲存]，只有儲存是主要按鈕（#500）。
    const form = screen.getByLabelText(/名稱/).closest('form') as HTMLElement
    const formButtons = within(form).getAllByRole('button')
    expect(formButtons.map((button) => button.textContent)).toEqual([
      '取消',
      '儲存',
    ])
    expect(formButtons[0]).not.toHaveClass('btn-primary')
    expect(formButtons[1]).toHaveClass('btn-primary')
    fireEvent.click(screen.getByRole('button', { name: '儲存' }))

    expect(
      await screen.findByRole('heading', { name: '橋梁工程' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('已新增工程類別')
  })

  it('selects a neighboring category after deleting one', async () => {
    const scrollIntoView = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    })
    const fetchMock = templateFetch({
      categories: [category, otherCategory],
      items: [],
      deleteSuccess: true,
    })
    render(<TemplatesPage canManage />)
    await screen.findByRole('button', { name: '建築工程' })
    const navigation = await screen.findByRole('complementary', {
      name: '範本庫導覽',
    })
    fireEvent.click(
      await within(navigation).findByRole('button', { name: '建築工程' }),
    )
    // 刪除觸發鈕用外框紅；不可復原的最終確認才用實心 btn-danger（#500）。
    const trigger = screen.getByRole('button', { name: '刪除' })
    expect(trigger).toHaveClass('btn-danger-outline')
    expect(trigger).not.toHaveClass('btn-danger')
    fireEvent.click(trigger)
    const confirmBox = screen.getByRole('group', { name: '刪除確認' })
    expect(
      within(confirmBox)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['取消', '確認刪除'])
    fireEvent.click(screen.getByRole('button', { name: '確認刪除' }))

    expect(
      await screen.findByRole('heading', { name: '土木工程' }),
    ).toBeInTheDocument()
    expect(screen.queryByText('還沒有工程類別')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重新命名' }))
    expect(await screen.findByLabelText(/名稱/)).toHaveValue('土木工程')
    fireEvent.change(screen.getByLabelText(/名稱/), {
      target: { value: '保留的工程類別' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    const successNotice = await screen.findByRole('status')
    await waitFor(() =>
      expect(scrollIntoView.mock.contexts).toContain(successNotice),
    )
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) =>
          String(url).endsWith('/template-categories/category-1') &&
          init?.method === 'PATCH',
      ),
    ).toBe(true)
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) =>
          String(url).endsWith('/template-categories/category-2') &&
          init?.method === 'PATCH',
      ),
    ).toBe(false)
  })

  it('deletes a system without retaining its name as the selected category', async () => {
    const fetchMock = templateFetch({
      systems: [system, secondSystem],
      items: [],
      deleteSuccess: true,
    })
    render(<TemplatesPage canManage />)
    const navigation = await screen.findByRole('complementary', {
      name: '範本庫導覽',
    })
    fireEvent.click(
      await within(navigation).findByRole('button', { name: '排水' }),
    )
    await screen.findByRole('heading', { name: '排水' })
    fireEvent.click(screen.getByRole('button', { name: '刪除' }))
    fireEvent.click(screen.getByRole('button', { name: '確認刪除' }))
    await screen.findByRole('heading', { name: '土木工程' })
    fireEvent.click(within(navigation).getByRole('button', { name: '護欄' }))
    await screen.findByRole('heading', { name: '護欄' })
    fireEvent.click(screen.getByRole('button', { name: '重新命名' }))
    expect(await screen.findByLabelText(/名稱/)).toHaveValue('護欄')
    fireEvent.change(screen.getByLabelText(/名稱/), {
      target: { value: '護欄新版' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    await screen.findByRole('status')
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) =>
          String(url).endsWith('/template-systems/system-1') &&
          init?.method === 'PATCH',
      ),
    ).toBe(true)
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) =>
          String(url).endsWith('/template-systems/system-2') &&
          init?.method === 'PATCH',
      ),
    ).toBe(false)
  })

  it('clears stale category and system name drafts when changing selection', async () => {
    const anotherSystem = {
      id: 'system-3',
      category_id: otherCategory.id,
      name: '排水二區',
    }
    templateFetch({
      categories: [category, otherCategory],
      systems: [
        system,
        { ...secondSystem, category_id: otherCategory.id },
        anotherSystem,
      ],
      items: [],
    })
    render(<TemplatesPage canManage />)
    const navigation = await screen.findByRole('complementary', {
      name: '範本庫導覽',
    })
    await within(navigation).findByRole('button', { name: '建築工程' })
    fireEvent.click(screen.getByRole('button', { name: '重新命名' }))
    fireEvent.change(screen.getByLabelText(/名稱/), { target: { value: '' } })
    fireEvent.click(
      within(navigation).getByRole('button', { name: '建築工程' }),
    )
    fireEvent.click(screen.getByRole('button', { name: '捨棄變更' }))
    await screen.findByRole('heading', { name: '建築工程' })
    fireEvent.click(screen.getByRole('button', { name: '重新命名' }))
    expect(await screen.findByLabelText(/名稱/)).toHaveValue('建築工程')
    fireEvent.keyDown(screen.getByLabelText(/名稱/), { key: 'Escape' })

    fireEvent.click(within(navigation).getByRole('button', { name: '排水' }))
    await screen.findByRole('heading', { name: '排水' })
    fireEvent.click(screen.getByRole('button', { name: '重新命名' }))
    fireEvent.change(screen.getByLabelText(/名稱/), { target: { value: '' } })
    fireEvent.click(within(navigation).getByRole('button', { name: '護欄' }))
    fireEvent.click(screen.getByRole('button', { name: '捨棄變更' }))
    await screen.findByRole('heading', { name: '護欄' })
    fireEvent.click(screen.getByRole('button', { name: '重新命名' }))
    expect(await screen.findByLabelText(/名稱/)).toHaveValue('護欄')
  })

  it('keeps cleared category and system names blank until retyped on Enter', async () => {
    const fetchMock = templateFetch()
    render(<TemplatesPage canManage />)
    await screen.findByRole('button', { name: '土木工程' })

    fireEvent.click(screen.getByRole('button', { name: '重新命名' }))
    const categoryInput = await screen.findByLabelText(/名稱/)
    fireEvent.change(categoryInput, { target: { value: '' } })
    expect(categoryInput).toHaveValue('')
    fireEvent.keyDown(categoryInput, { key: 'Enter', code: 'Enter' })
    expect(await screen.findByRole('alert')).toHaveTextContent('請填寫名稱')
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) =>
          String(url).endsWith('/template-categories/category-1') &&
          init?.method === 'PATCH',
      ),
    ).toBe(false)
    fireEvent.change(categoryInput, { target: { value: '土木工程新版' } })
    expect(categoryInput).toHaveValue('土木工程新版')
    fireEvent.keyDown(categoryInput, { key: 'Enter', code: 'Enter' })
    await screen.findByText(/已重新命名為「土木工程新版」/)
    const categoryPatch = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/template-categories/category-1') &&
        init?.method === 'PATCH',
    )
    expect(JSON.parse(String(categoryPatch?.[1]?.body))).toEqual({
      name: '土木工程新版',
    })

    const navigation = screen.getByRole('complementary', {
      name: '範本庫導覽',
    })
    fireEvent.click(
      await within(navigation).findByRole('button', { name: '護欄' }),
    )
    fireEvent.click(screen.getByRole('button', { name: '重新命名' }))
    const systemInput = await screen.findByLabelText(/名稱/)
    fireEvent.change(systemInput, { target: { value: '' } })
    expect(systemInput).toHaveValue('')
    fireEvent.keyDown(systemInput, { key: 'Enter', code: 'Enter' })
    expect(await screen.findByRole('alert')).toHaveTextContent('請填寫名稱')
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) =>
          String(url).endsWith('/template-systems/system-1') &&
          init?.method === 'PATCH',
      ),
    ).toBe(false)
    fireEvent.change(systemInput, { target: { value: '護欄新版' } })
    expect(systemInput).toHaveValue('護欄新版')
    fireEvent.keyDown(systemInput, { key: 'Enter', code: 'Enter' })
    await screen.findByText(/已重新命名為「護欄新版」/)
    const systemPatch = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/template-systems/system-1') &&
        init?.method === 'PATCH',
    )
    expect(JSON.parse(String(systemPatch?.[1]?.body))).toEqual({
      name: '護欄新版',
    })
  })

  it('separates add and rename and preserves draft on duplicate', async () => {
    templateFetch({ categories: [category, otherCategory] })
    render(<TemplatesPage canManage />)
    await screen.findByRole('button', { name: '建築工程' })
    fireEvent.click(screen.getByRole('button', { name: '新增工程類別' }))
    expect(
      screen.getByRole('heading', { name: '新增工程類別' }),
    ).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/名稱/), {
      target: { value: '土木工程' },
    })
    expect(screen.getByText('已有同名項目，請換個名稱')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '儲存' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText(/名稱/), { target: { value: '' } })
    expect(screen.getByLabelText(/名稱/)).toHaveValue('')
    fireEvent.keyDown(screen.getByLabelText(/名稱/), { key: 'Escape' })
    expect(
      screen.queryByRole('heading', { name: '新增工程類別' }),
    ).not.toBeInTheDocument()
  })

  it('creates numeric items with editable units and posts null', async () => {
    const fetchMock = templateFetch({ items: [] })
    render(<TemplatesPage canManage />)
    await startNewItem()

    await waitFor(() =>
      expect(screen.getByLabelText(/欄位名稱/)).toHaveFocus(),
    )
    fireEvent.change(screen.getByLabelText(/欄位名稱/), {
      target: { value: '坡度' },
    })
    fireEvent.change(screen.getByLabelText(/單位/), {
      target: { value: '%' },
    })
    fireEvent.click(screen.getByRole('radio', { name: '範圍' }))
    fireEvent.change(screen.getByLabelText(/^下限/), {
      target: { value: '1' },
    })
    fireEvent.change(screen.getByLabelText(/^上限/), {
      target: { value: '3' },
    })
    expect(
      document.querySelector('.tpl-point-card > summary'),
    ).toHaveTextContent(/1～3 %/)
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))

    await screen.findByRole('status')
    const post = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url) === '/api/v1/templates' && init?.method === 'POST',
    )
    const body = JSON.parse(String(post?.[1]?.body)) as {
      inspection_points: Array<{
        measurement_fields: Array<{ unit: string | null }>
        numeric_standard: { unit: string }
      }>
    }
    expect(body.inspection_points[0].measurement_fields[0].unit).toBeNull()
    expect(body.inspection_points[0].numeric_standard.unit).toBe('%')
  })

  it('does not present a one-sided editor draft as a saved interval', async () => {
    templateFetch({ items: [] })
    render(<TemplatesPage canManage />)
    await startNewItem()
    fireEvent.change(screen.getByLabelText(/欄位名稱/), {
      target: { value: '坡度' },
    })
    fireEvent.change(screen.getByLabelText(/單位/), {
      target: { value: 'cm' },
    })
    fireEvent.click(screen.getByRole('radio', { name: '範圍' }))
    fireEvent.change(screen.getByLabelText(/^下限/), {
      target: { value: '3' },
    })

    const summary = document.querySelector('.tpl-point-card > summary')!
    expect(summary).toHaveTextContent('標準未設定')
    expect(summary).not.toHaveTextContent('≥ 3 cm')
    fireEvent.change(screen.getByLabelText(/^上限/), {
      target: { value: '5' },
    })
    expect(summary).toHaveTextContent('3～5 cm')
  })

  it('preserves units when a new numeric field is not bound', async () => {
    const fetchMock = templateFetch({ items: [], validateWire: true })
    render(<TemplatesPage canManage />)
    await openSystem()
    fireEvent.click(screen.getByRole('button', { name: '新增檢查表' }))
    fireEvent.change(screen.getByLabelText(/檢查表名稱/), {
      target: { value: wireFixture.title },
    })
    fireEvent.change(screen.getByLabelText(/檢查項目標題/), {
      target: { value: wireFixture.inspection_points[5].title },
    })
    fireEvent.click(screen.getByRole('button', { name: '新增實測欄位' }))
    fireEvent.change(screen.getByLabelText(/欄位名稱/), {
      target: {
        value: wireFixture.inspection_points[5].measurement_fields[0].name,
      },
    })
    fireEvent.change(document.getElementById('field-0-0-unit')!, {
      target: {
        value: wireFixture.inspection_points[5].measurement_fields[0].unit,
      },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))

    await screen.findByText('檢查表已儲存')
    const post = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url) === '/api/v1/templates' && init?.method === 'POST',
    )
    const body = JSON.parse(String(post?.[1]?.body))
    const expectedPoint = structuredClone(wireFixture.inspection_points[5])
    expectedPoint.sequence = body.inspection_points[0].sequence
    expectedPoint.measurement_fields[0].client_id =
      body.inspection_points[0].measurement_fields[0].client_id
    expect(body.inspection_points[0]).toEqual(expectedPoint)
    expect(body.inspection_points[0].measurement_fields[0].unit).toBe('m')
  })

  it('does not bind an earlier new field before a persisted field id', async () => {
    const item = structuredClone(sampleItem) as TemplateItem
    item.inspection_points[0].numeric_standard = {
      ...item.inspection_points[0].numeric_standard!,
      measurement_field_id: '00000000-0000-4000-8000-000000000021',
      measurement_field_client_id: undefined,
      unit: 'cm',
    }
    item.inspection_points[0].measurement_fields = [
      {
        client_id: '00000000-0000-4000-8000-000000000020',
        name: '長',
        field_type: 'number',
        unit: 'm',
      },
      {
        id: '00000000-0000-4000-8000-000000000021',
        name: '寬',
        field_type: 'number',
        unit: 'cm',
      },
    ]
    const fetchMock = templateFetch({
      items: [item as unknown as Record<string, unknown>],
      validateWire: true,
    })
    render(<TemplatesPage canManage />)
    await openSystem()
    const navigation = screen.getByRole('complementary', {
      name: '範本庫導覽',
    })
    fireEvent.click(
      await within(navigation).findByRole('button', { name: '欄杆尺寸' }),
    )
    fireEvent.click(screen.getByRole('button', { name: '編輯檢查表' }))
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))

    await screen.findByText('檢查表已儲存')
    const put = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url) === '/api/v1/templates/template-1' &&
        init?.method === 'PUT',
    )
    const body = JSON.parse(String(put?.[1]?.body))
    const point = body.inspection_points[0]
    expect(
      point.measurement_fields.map(
        (field: { unit: string | null }) => field.unit,
      ),
    ).toEqual(['m', null])
    expect(point.numeric_standard.measurement_field_client_id).toBe(
      point.measurement_fields[1].client_id,
    )
    expect(point.numeric_standard.unit).toBe('cm')
  })

  it('binds the second new numeric field and preserves the first unit', async () => {
    const fetchMock = templateFetch({ items: [], validateWire: true })
    render(<TemplatesPage canManage />)
    await startNewItem()
    fireEvent.change(screen.getByLabelText(/檢查項目標題/), {
      target: { value: wireFixture.inspection_points[6].title },
    })
    const firstField = wireFixture.inspection_points[6].measurement_fields[0]
    const secondField = wireFixture.inspection_points[6].measurement_fields[1]
    fireEvent.change(screen.getByLabelText(/欄位名稱/), {
      target: { value: firstField.name },
    })
    fireEvent.change(document.getElementById('field-0-0-unit')!, {
      target: { value: firstField.unit },
    })
    fireEvent.click(screen.getByRole('button', { name: '新增實測欄位' }))
    fireEvent.change(document.getElementById('field-0-1-name')!, {
      target: { value: secondField.name },
    })
    fireEvent.change(document.getElementById('field-0-1-unit')!, {
      target: { value: 'cm' },
    })
    fireEvent.change(screen.getByLabelText(/用來判定的數字欄位/), {
      target: {
        value: screen
          .getByRole('option', { name: 'Width' })
          .getAttribute('value'),
      },
    })
    fireEvent.change(screen.getByLabelText(/^下限/), {
      target: { value: '1' },
    })
    fireEvent.change(screen.getByLabelText(/^上限/), {
      target: { value: '3' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))

    await screen.findByText('檢查表已儲存')
    const post = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url) === '/api/v1/templates' && init?.method === 'POST',
    )
    const body = JSON.parse(String(post?.[1]?.body))
    const point = body.inspection_points[0]
    const expectedPoint = structuredClone(wireFixture.inspection_points[6])
    expectedPoint.sequence = point.sequence
    expectedPoint.measurement_fields.forEach((field, index) => {
      field.client_id = point.measurement_fields[index].client_id
    })
    expectedPoint.numeric_standard!.measurement_field_client_id =
      point.measurement_fields[1].client_id
    expect(point).toEqual(expectedPoint)
    expect(
      point.measurement_fields.map(
        (field: { unit: string | null }) => field.unit,
      ),
    ).toEqual(['m', null])
    expect(point.numeric_standard.measurement_field_client_id).toBe(
      point.measurement_fields[1].client_id,
    )
  })

  it('validates units and reversed interval before any request', async () => {
    const fetchMock = templateFetch({ items: [] })
    render(<TemplatesPage canManage />)
    await startNewItem()
    fireEvent.change(screen.getByLabelText(/欄位名稱/), {
      target: { value: '坡度' },
    })
    fireEvent.change(screen.getByLabelText(/單位/), {
      target: { value: '%' },
    })
    fireEvent.click(screen.getByRole('radio', { name: '範圍' }))
    fireEvent.change(screen.getByLabelText(/^下限/), {
      target: { value: '3' },
    })
    fireEvent.change(screen.getByLabelText(/^上限/), {
      target: { value: '1' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))

    expect(await screen.findAllByText('下限不能大於上限')).not.toHaveLength(0)
    expect(screen.getByRole('alert')).toHaveTextContent('尚有')
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'POST'),
    ).toBe(false)
    // 焦點在 setTimeout(0) 裡設定，所以要等。
    await waitFor(() =>
      expect(document.getElementById('lower-0')).toHaveFocus(),
    )
    // 先把焦點移到錯誤按鈕（如同使用者點擊），才驗得出點擊後焦點回到欄位。
    const rangeError = screen.getByRole('button', {
      name: '下限不能大於上限',
    })
    rangeError.focus()
    expect(rangeError).toHaveFocus()
    fireEvent.click(rangeError)
    await waitFor(() =>
      expect(document.getElementById('lower-0')).toHaveFocus(),
    )
  })

  it('keeps unresolved errors while revalidating after the first save', async () => {
    const fetchMock = templateFetch({ items: [] })
    render(<TemplatesPage canManage />)
    await startNewItem()
    fireEvent.change(screen.getByLabelText(/欄位名稱/), {
      target: { value: '坡度' },
    })
    fireEvent.change(screen.getByLabelText(/^下限/), {
      target: { value: '3' },
    })
    fireEvent.change(screen.getByLabelText(/^上限/), {
      target: { value: '1' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))

    expect(await screen.findAllByText('請填寫單位')).not.toHaveLength(0)
    expect(screen.getAllByText('下限不能大於上限')).not.toHaveLength(0)
    fireEvent.change(screen.getByLabelText(/單位/), {
      target: { value: '%' },
    })
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('尚有 1 處要修正'),
    )
    expect(screen.getAllByText('下限不能大於上限')).not.toHaveLength(0)
    fireEvent.change(screen.getByLabelText(/^下限/), {
      target: { value: '1' },
    })
    await waitFor(() =>
      expect(screen.queryByRole('alert')).not.toBeInTheDocument(),
    )
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'POST'),
    ).toBe(false)
  })

  it('blocks empty point lists and blank text standards at their fields', async () => {
    const fetchMock = templateFetch({ items: [] })
    render(<TemplatesPage canManage />)
    await openSystem()
    fireEvent.click(screen.getByRole('button', { name: '新增檢查表' }))
    fireEvent.change(screen.getByLabelText(/檢查表名稱/), {
      target: { value: '空白標準測試' },
    })
    fireEvent.click(screen.getByRole('button', { name: '移除此檢查項目' }))
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
    expect(
      await screen.findAllByText('請至少新增一個檢查項目'),
    ).not.toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: '新增檢查項目' }))
    fireEvent.change(screen.getByLabelText(/檢查項目標題/), {
      target: { value: '外觀' },
    })
    fireEvent.click(screen.getByRole('radio', { name: '文字' }))
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
    expect(await screen.findAllByText('請填寫標準文字')).not.toHaveLength(0)
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'POST'),
    ).toBe(false)
  })

  it('shows all editor sections and inline validation errors', async () => {
    templateFetch({ items: [] })
    render(<TemplatesPage canManage />)
    await openSystem()
    fireEvent.click(screen.getByRole('button', { name: '新增檢查表' }))

    expect(
      screen.getByRole('heading', { name: '基本資料' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: '檢查項目' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: '要記錄什麼' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: '判定標準' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: '照片需求' }),
    ).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(/檢查表名稱/), {
      target: { value: '管線查核' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))

    expect(await screen.findAllByText('請填寫檢查項目標題')).toHaveLength(2)
    expect(screen.getByRole('alert')).toHaveTextContent('尚有')
    // 焦點在 setTimeout(0) 裡設定，所以要等。
    await waitFor(() =>
      expect(screen.getByLabelText(/檢查項目標題/)).toHaveFocus(),
    )
    expect(
      document.querySelector('.tpl-point-card > summary'),
    ).toHaveTextContent(/照片 1 張/)
    fireEvent.change(screen.getByLabelText(/檢查項目標題/), {
      target: { value: '橋面坡度' },
    })
    const pointSummary = document.querySelector(
      '.tpl-point-card > summary',
    ) as HTMLElement
    const pointCard = pointSummary.closest('details') as HTMLDetailsElement
    const pointSections = Array.from(
      pointCard.querySelectorAll('.tpl-point-section'),
    )
    expect(
      pointSections.map((section) => section.getAttribute('aria-label')),
    ).toEqual(['要記錄什麼', '判定標準', '照片需求'])
    expect(pointCard).toHaveAttribute('open')
    fireEvent.click(pointSummary as HTMLElement)
    expect(pointCard).not.toHaveAttribute('open')
    expect(pointSummary).toHaveTextContent('橋面坡度')
    expect(pointSummary).toHaveTextContent('標準未設定')
    fireEvent.click(pointSummary as HTMLElement)
    expect(screen.getByLabelText(/檢查項目標題/)).toHaveValue('橋面坡度')
  })

  it('keeps draft after 403 and switches to read-only', async () => {
    templateFetch({ items: [], writeError: 403 })
    render(<TemplatesPage canManage />)
    await startNewItem()
    fireEvent.change(screen.getByLabelText(/欄位名稱/), {
      target: { value: '坡度' },
    })
    fireEvent.change(screen.getByLabelText(/單位/), {
      target: { value: '%' },
    })
    fireEvent.click(screen.getByRole('radio', { name: '範圍' }))
    fireEvent.change(screen.getByLabelText(/^下限/), {
      target: { value: '1' },
    })
    fireEvent.change(screen.getByLabelText(/^上限/), {
      target: { value: '3' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '已切換為唯讀模式',
    )
    expect(screen.getByLabelText(/檢查表名稱/)).toHaveValue('管線查核')
    expect(screen.getByLabelText(/檢查表名稱/)).toBeDisabled()
    expect(screen.queryByRole('heading', { name: '無權限' })).toBeNull()
  })

  it('keeps the draft after a generic 422 without field paths', async () => {
    const fetchMock = templateFetch({ items: [], writeError: 422 })
    render(<TemplatesPage canManage />)
    await startNewItem()
    fireEvent.change(screen.getByLabelText(/欄位名稱/), {
      target: { value: '坡度' },
    })
    fireEvent.change(screen.getByLabelText(/單位/), {
      target: { value: '%' },
    })
    fireEvent.click(screen.getByRole('radio', { name: '範圍' }))
    fireEvent.change(screen.getByLabelText(/^下限/), {
      target: { value: '1' },
    })
    fireEvent.change(screen.getByLabelText(/^上限/), {
      target: { value: '3' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '範本未儲存，輸入內容已保留',
    )
    expect(screen.getByLabelText(/單位/)).toHaveValue('%')
    expect(screen.getByLabelText(/單位/)).not.toBeDisabled()
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'POST'),
    ).toBe(true)
    expect(screen.queryByText(/欄位路徑/)).not.toBeInTheDocument()
  })

  it('數值欄後端格式錯誤提供填寫範例並保留已輸入小數', async () => {
    const fetchMock = templateFetch({
      items: [],
      writeError: 422,
      writeFields: [
        {
          path: '/inspection_points/0/numeric_standard/lower_bound',
          code: 'field.invalid',
        },
      ],
    })
    render(<TemplatesPage canManage />)
    await startNewItem()
    fireEvent.change(screen.getByLabelText(/欄位名稱/), {
      target: { value: '坡度' },
    })
    fireEvent.change(screen.getByLabelText(/單位/), {
      target: { value: '%' },
    })
    fireEvent.change(screen.getByLabelText(/^下限/), {
      target: { value: '1.0' },
    })
    fireEvent.change(screen.getByLabelText(/^上限/), {
      target: { value: '3.0' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
    expect(
      await screen.findByText('請填數字，例如 1.0', {
        selector: '.field-error',
      }),
    ).toBeVisible()
    expect(screen.getByLabelText(/^下限/)).toHaveValue('1.0')
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'POST'),
    ).toBe(true)
  })

  it('maps server field errors, opens the affected point, and keeps the draft', async () => {
    const focusedErrorStates: Array<{
      open: boolean
      invalid: string | null
    }> = []
    const originalFocus = HTMLElement.prototype.focus
    const focusSpy = vi
      .spyOn(HTMLElement.prototype, 'focus')
      .mockImplementation(function (this: HTMLElement) {
        if (this.dataset.errorKey === 'point:0:title') {
          focusedErrorStates.push({
            open: this.closest('details')?.open ?? false,
            invalid: this.getAttribute('aria-invalid'),
          })
        }
        originalFocus.call(this)
      })
    templateFetch({
      items: [],
      writeError: 422,
      writeFields: [
        {
          path: '/inspection_points/1/title',
          code: 'field.required',
        },
        {
          path: '/inspection_points/0/title',
          code: 'field.required',
        },
        {
          path: '/inspection_points/0/measurement_fields/0/unit',
          code: 'template.numeric_unit_required',
        },
        {
          path: '/inspection_points/0/sequence',
          code: 'template.sequence_duplicate',
        },
        {
          path: '/inspection_points/0/measurement_fields/0/client_id',
          code: 'template.client_id_duplicate',
        },
        { path: '/unrecognized/path', code: 'field.invalid' },
      ],
    })
    render(<TemplatesPage canManage />)
    await startNewItem()
    fireEvent.change(screen.getByLabelText(/欄位名稱/), {
      target: { value: '坡度' },
    })
    fireEvent.change(screen.getByLabelText(/單位/), {
      target: { value: '%' },
    })
    fireEvent.change(screen.getByLabelText(/^下限/), {
      target: { value: '1' },
    })
    fireEvent.change(screen.getByLabelText(/^上限/), {
      target: { value: '3' },
    })
    fireEvent.click(screen.getByRole('button', { name: '新增檢查項目' }))
    fireEvent.change(screen.getAllByLabelText(/檢查項目標題/)[1], {
      target: { value: '寬度' },
    })
    const collapsedCards =
      document.querySelectorAll<HTMLDetailsElement>('.tpl-point-card')
    for (const card of collapsedCards) {
      if (card.open) fireEvent.click(card.querySelector('summary')!)
    }
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))

    expect(await screen.findAllByText('請填寫此欄位。')).toHaveLength(4)
    expect(screen.getAllByText('請填寫數字欄位的單位。')).toHaveLength(2)
    expect(
      screen
        .getAllByRole('alert')
        .some((alert) =>
          alert.textContent?.includes('範本未儲存，輸入內容已保留'),
        ),
    ).toBe(true)
    expect(screen.getByLabelText(/檢查表名稱/)).toHaveValue('管線查核')
    expect(screen.getByLabelText(/單位/)).toHaveValue('%')
    const cards = Array.from(
      document.querySelectorAll<HTMLDetailsElement>('.tpl-point-card'),
    )
    expect(cards[0].open).toBe(true)
    expect(cards[1].open).toBe(true)
    await waitFor(() =>
      expect(screen.getAllByLabelText(/檢查項目標題/)[0]).toHaveFocus(),
    )
    expect(focusSpy).toHaveBeenCalled()
    expect(focusedErrorStates).toContainEqual({ open: true, invalid: 'true' })
    focusSpy.mockRestore()
    expect(
      screen
        .getAllByRole('alert')
        .some((alert) => alert.textContent?.includes('尚有 3 處要修正')),
    ).toBe(true)
    expect(screen.queryByText(/unrecognized\/path/)).not.toBeInTheDocument()
    expect(
      screen.queryByText(/inspection_points\/0\/sequence/),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText(/measurement_fields\/0\/client_id/),
    ).not.toBeInTheDocument()
  })

  it('編輯範本的 422 展開錯誤檢查項目並聚焦首錯', async () => {
    const editedItem = structuredClone(sampleItem)
    const secondPoint = {
      ...structuredClone(editedItem.inspection_points[0]),
      id: 'point-2',
      sequence: 2,
      title: '第二項次',
    }
    secondPoint.measurement_fields = secondPoint.measurement_fields.map(
      (field, index) => ({ ...field, id: `point-2-field-${index + 1}` }),
    )
    secondPoint.numeric_standard = {
      ...secondPoint.numeric_standard!,
      measurement_field_id: 'point-2-field-1',
    }
    const thirdPoint = {
      ...structuredClone(editedItem.inspection_points[0]),
      id: 'point-3',
      sequence: 3,
      title: '第三項次',
    }
    thirdPoint.measurement_fields = thirdPoint.measurement_fields.map(
      (field, index) => ({ ...field, id: `point-3-field-${index + 1}` }),
    )
    thirdPoint.numeric_standard = {
      ...thirdPoint.numeric_standard!,
      measurement_field_id: 'point-3-field-1',
    }
    editedItem.inspection_points.push(secondPoint, thirdPoint)
    const fetchMock = templateFetch({
      items: [editedItem],
      writeError: 422,
      writeFields: [
        { path: '/inspection_points/0/title', code: 'field.required' },
        { path: '/inspection_points/2/title', code: 'field.required' },
      ],
    })
    render(<TemplatesPage canManage />)
    await openSystem()
    fireEvent.click(screen.getByRole('button', { name: '欄杆尺寸' }))
    fireEvent.click(screen.getByRole('button', { name: '編輯檢查表' }))
    const cards = () =>
      Array.from(
        document.querySelectorAll<HTMLDetailsElement>('.tpl-point-card'),
      )
    for (const card of cards()) {
      if (card.open) fireEvent.click(card.querySelector('summary')!)
    }
    fireEvent.change(screen.getByLabelText(/檢查表名稱/), {
      target: { value: '欄杆尺寸新版' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            String(url).endsWith('/templates/template-1') &&
            init?.method === 'PUT',
        ),
      ).toBe(true),
    )
    fireEvent.click(cards()[2].querySelector('summary')!)
    expect(cards()[2].open).toBe(false)
    fireEvent.change(screen.getAllByLabelText(/檢查項目標題/)[0], {
      target: { value: '修正第一項次' },
    })
    expect(cards()[2].open).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(
          ([url, init]) =>
            String(url).endsWith('/templates/template-1') &&
            init?.method === 'PUT',
        ),
      ).toHaveLength(2),
    )
    await waitFor(() => expect(cards()[2].open).toBe(true))
    await waitFor(() => {
      expect(cards()[0].open).toBe(true)
      expect(cards()[2].open).toBe(true)
    })
    expect(cards()[1].open).toBe(false)
    await waitFor(() =>
      expect(screen.getAllByLabelText(/檢查項目標題/)[0]).toHaveFocus(),
    )
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) =>
          String(url).endsWith('/templates/template-1') &&
          init?.method === 'PUT',
      ),
    ).toBe(true)
  })

  it('clears a server field error when its point is edited', async () => {
    templateFetch({
      items: [],
      writeError: 422,
      writeFields: [
        { path: '/inspection_points/0/title', code: 'field.required' },
      ],
    })
    render(<TemplatesPage canManage />)
    await startNewItem()
    fireEvent.change(screen.getByLabelText(/單位/), {
      target: { value: 'cm' },
    })
    fireEvent.change(screen.getByLabelText(/^下限/), {
      target: { value: '1' },
    })
    fireEvent.change(screen.getByLabelText(/^上限/), {
      target: { value: '3' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))

    expect(await screen.findAllByText('請填寫此欄位。')).toHaveLength(2)
    fireEvent.change(screen.getByLabelText(/檢查項目標題/), {
      target: { value: '已修正標題' },
    })
    await waitFor(() =>
      expect(screen.queryAllByText('請填寫此欄位。')).toHaveLength(0),
    )
  })

  it('clears photo count server errors after the count is corrected', async () => {
    templateFetch({ items: [], photoCountError: true })
    render(<TemplatesPage canManage />)
    await startNewItem()
    fireEvent.change(screen.getByLabelText(/單位/), {
      target: { value: 'mm' },
    })
    fireEvent.change(screen.getByLabelText(/^下限/), {
      target: { value: '1' },
    })
    fireEvent.change(screen.getByLabelText(/^上限/), {
      target: { value: '3' },
    })
    fireEvent.change(screen.getByLabelText(/至少照片數/), {
      target: { value: '1001' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))

    expect(await screen.findAllByText('數值超出允許範圍。')).toHaveLength(2)
    expect(screen.getByLabelText(/至少照片數/)).toHaveAttribute(
      'aria-invalid',
      'true',
    )

    fireEvent.change(screen.getByLabelText(/至少照片數/), {
      target: { value: '2' },
    })
    await waitFor(() =>
      expect(screen.queryAllByText('數值超出允許範圍。')).toHaveLength(0),
    )
    expect(screen.getByLabelText(/至少照片數/)).toHaveAttribute(
      'aria-invalid',
      'false',
    )
  })

  it('clears indexed server errors when removing their point', async () => {
    templateFetch({
      items: [],
      writeError: 422,
      writeFields: [
        { path: '/inspection_points/0/title', code: 'field.required' },
      ],
    })
    render(<TemplatesPage canManage />)
    await startNewItem()
    fireEvent.change(screen.getByLabelText(/單位/), {
      target: { value: 'cm' },
    })
    fireEvent.change(screen.getByLabelText(/^下限/), {
      target: { value: '1' },
    })
    fireEvent.change(screen.getByLabelText(/^上限/), {
      target: { value: '3' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))

    expect(await screen.findAllByText('請填寫此欄位。')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: '移除此檢查項目' }))
    await waitFor(() =>
      expect(screen.queryAllByText('請填寫此欄位。')).toHaveLength(0),
    )
  })

  it('rebinds numeric standard without disabling the unit input', async () => {
    const fetchMock = templateFetch()
    render(<TemplatesPage canManage />)
    await openSystem()
    const navigation = screen.getByRole('complementary', {
      name: '範本庫導覽',
    })
    fireEvent.click(
      await within(navigation).findByRole('button', {
        name: '欄杆尺寸',
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: '編輯檢查表' }))

    const unit = screen.getAllByLabelText(/單位/)[0]
    expect(unit).toHaveValue('cm')
    expect(unit).not.toBeDisabled()
    fireEvent.change(unit, { target: { value: 'm' } })
    expect(screen.getByText(/標準單位：m/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/用來判定的數字欄位/), {
      target: { value: 'field-2' },
    })
    const reboundUnit = document.getElementById(
      'field-0-1-unit',
    ) as HTMLInputElement
    expect(reboundUnit).not.toBeDisabled()
    fireEvent.change(reboundUnit, { target: { value: 'cm' } })
    expect(screen.getByText(/標準單位：cm/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))

    await screen.findByRole('status')
    const put = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url) === '/api/v1/templates/template-1' &&
        init?.method === 'PUT',
    )
    const body = JSON.parse(String(put?.[1]?.body)) as {
      inspection_points: Array<{
        measurement_fields: Array<{ unit: string | null }>
        numeric_standard: { unit: string }
      }>
    }
    expect(body.inspection_points[0].measurement_fields[1].unit).toBeNull()
    expect(body.inspection_points[0].numeric_standard.unit).toBe('cm')
    expect(body).not.toHaveProperty('id')
    expect(body.inspection_points[0].numeric_standard).toHaveProperty(
      'tolerance',
      null,
    )
  })

  it('replaces a blocked type-change message with the remove message', async () => {
    templateFetch()
    render(<TemplatesPage canManage />)
    await openSystem()
    const navigation = screen.getByRole('complementary', {
      name: '範本庫導覽',
    })
    fireEvent.click(
      await within(navigation).findByRole('button', {
        name: '欄杆尺寸',
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: '編輯檢查表' }))

    const typeMessage = '這個欄位用於數值標準；請先改綁其他欄位或移除標準。'
    fireEvent.change(screen.getAllByLabelText('欄位型別')[0], {
      target: { value: 'text' },
    })
    expect(screen.getByText(typeMessage)).toBeInTheDocument()

    fireEvent.click(screen.getAllByRole('button', { name: '移除欄位' })[0])
    expect(screen.queryByText(typeMessage)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '前往判定標準' })).toBeVisible()
    expect(
      screen.getByText('這個欄位仍綁定數值標準，請先解除綁定後再移除。'),
    ).toBeInTheDocument()
  })

  it('blocks deletion while a system has children', async () => {
    templateFetch()
    render(<TemplatesPage canManage />)
    await openSystem()
    fireEvent.click(screen.getByRole('button', { name: '刪除' }))
    expect(screen.getByRole('alert')).toHaveTextContent(
      '此系統還有檢查表，請先處理項目。',
    )
    expect(
      screen.getAllByRole('button', { name: '欄杆尺寸' }).length,
    ).toBeGreaterThan(0)
  })

  it('keeps expanded items visible for two loaded systems', async () => {
    const secondItem = {
      ...sampleItem,
      id: 'template-2',
      system_id: secondSystem.id,
      title: '排水查核',
    }
    templateFetch({
      systems: [system, secondSystem],
      items: [sampleItem, secondItem],
    })
    render(<TemplatesPage canManage />)
    await openSystem()
    const navigation = screen.getByRole('complementary', {
      name: '範本庫導覽',
    })
    fireEvent.click(
      await within(navigation).findByRole('button', { name: '排水' }),
    )
    expect(
      await within(navigation).findByRole('button', { name: '排水查核' }),
    ).toBeInTheDocument()
    expect(
      within(navigation).getByRole('button', { name: '欄杆尺寸' }),
    ).toBeInTheDocument()
    fireEvent.click(
      within(navigation).getByRole('button', { name: '欄杆尺寸' }),
    )
    fireEvent.click(within(navigation).getByRole('button', { name: '護欄' }))
    expect(await screen.findByText('檢查表（1）')).toBeInTheDocument()
  })

  it('shows the count on every node, including ones never opened (#492)', async () => {
    const drainageItem = {
      ...sampleItem,
      id: 'template-2',
      system_id: secondSystem.id,
      title: '排水查核',
    }
    templateFetch({
      categories: [
        { ...category, system_count: 2 },
        { ...otherCategory, system_count: 0 },
      ],
      systems: [
        { ...system, item_count: 1 },
        { ...secondSystem, item_count: 2 },
      ],
      items: [sampleItem, drainageItem],
    })
    render(<TemplatesPage canManage />)
    await openSystem()
    const navigation = screen.getByRole('complementary', {
      name: '範本庫導覽',
    })

    // 「排水」還沒點開過，仍顯示列表回應帶的數量。
    expect(
      await within(navigation).findByText('2 個檢查表'),
    ).toBeInTheDocument()
    expect(within(navigation).getByText('1 個檢查表')).toBeInTheDocument()
    expect(within(navigation).getByText('2 個系統')).toBeInTheDocument()
    expect(within(navigation).getByText('0 個系統')).toBeInTheDocument()

    // 點開「排水」載入實際項目後，數字改以實際資料為準。
    fireEvent.click(within(navigation).getByRole('button', { name: '排水' }))
    expect(
      await within(navigation).findByRole('button', { name: '排水查核' }),
    ).toBeInTheDocument()
    expect(within(navigation).getAllByText('1 個檢查表')).toHaveLength(2)
    expect(
      within(navigation).queryByText('2 個檢查表'),
    ).not.toBeInTheDocument()
  })

  it('guards a dirty draft when switching selection', async () => {
    templateFetch({ categories: [category, otherCategory] })
    render(<TemplatesPage canManage />)
    await openSystem()
    fireEvent.click(screen.getByRole('button', { name: '新增檢查表' }))
    fireEvent.change(screen.getByLabelText(/檢查表名稱/), {
      target: { value: '未儲存項目' },
    })
    fireEvent.click(screen.getByRole('button', { name: '建築工程' }))
    const guard = screen.getByRole('alertdialog', {
      name: '尚未儲存的變更',
    })
    // [取消][確認]：繼續編輯是次要，捨棄變更才是危險色（#500）。
    const guardButtons = within(guard).getAllByRole('button')
    expect(guardButtons.map((button) => button.textContent)).toEqual([
      '繼續編輯',
      '捨棄變更',
    ])
    expect(guardButtons[0]).not.toHaveClass('btn-primary', 'btn-danger')
    expect(guardButtons[1]).toHaveClass('btn-danger')
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
    expect(screen.getByLabelText(/檢查表名稱/)).toHaveValue('未儲存項目')
  })

  it('guards a dirty draft when adding a category from the nav', async () => {
    templateFetch({ categories: [category, otherCategory] })
    render(<TemplatesPage canManage />)
    await openSystem()
    fireEvent.click(screen.getByRole('button', { name: '新增檢查表' }))
    fireEvent.change(screen.getByLabelText(/檢查表名稱/), {
      target: { value: '未儲存項目' },
    })
    fireEvent.click(screen.getByRole('button', { name: '新增工程類別' }))

    // TPL-AC16：不能直接丟掉草稿，先提供保留或捨棄。
    expect(
      screen.getByRole('alertdialog', { name: '尚未儲存的變更' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: '新增工程類別' }),
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
    expect(screen.getByLabelText(/檢查表名稱/)).toHaveValue('未儲存項目')

    fireEvent.click(screen.getByRole('button', { name: '新增工程類別' }))
    fireEvent.click(screen.getByRole('button', { name: '捨棄變更' }))
    expect(
      screen.getByRole('heading', { name: '新增工程類別' }),
    ).toBeInTheDocument()
    expect(screen.getByLabelText(/名稱/)).toHaveValue('')
    expect(screen.queryByLabelText(/檢查表名稱/)).not.toBeInTheDocument()
  })

  it('does not ask again when adding a category from a clean state', async () => {
    templateFetch({ categories: [category, otherCategory] })
    render(<TemplatesPage canManage />)
    await screen.findByRole('button', { name: '建築工程' })
    fireEvent.click(screen.getByRole('button', { name: '新增工程類別' }))

    expect(
      screen.queryByRole('alertdialog', { name: '尚未儲存的變更' }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: '新增工程類別' }),
    ).toBeInTheDocument()
  })

  it('switches between mobile list and detail panes', async () => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 360,
    })
    templateFetch()
    render(<TemplatesPage canManage />)
    await openSystem()
    expect(document.querySelector('.tpl-layout')).toHaveAttribute(
      'data-pane',
      'detail',
    )
    const back = screen.getByRole('button', { name: '返回清單' })
    expect(back).toHaveClass('back-link')
    fireEvent.click(back)
    expect(document.querySelector('.tpl-layout')).toHaveAttribute(
      'data-pane',
      'list',
    )
  })

  it('手機從清單核對逾時草稿時，確認框可見且取消保留鎖定', async () => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 360,
    })
    const fetchMock = templateFetch({
      categories: [category, otherCategory],
      items: [],
    })
    const fallback = fetchMock.getMockImplementation()
    if (!fallback) throw new Error('template fixture missing implementation')
    render(<TemplatesPage canManage />)
    await startNewItem()
    fireEvent.change(screen.getByLabelText(/欄位名稱/), {
      target: { value: '坡度' },
    })
    fireEvent.change(screen.getByLabelText(/單位/), { target: { value: '%' } })
    fireEvent.click(screen.getByRole('radio', { name: '範圍' }))
    fireEvent.change(screen.getByLabelText(/^下限/), {
      target: { value: '1' },
    })
    fireEvent.change(screen.getByLabelText(/^上限/), {
      target: { value: '3' },
    })
    const postCalls = () =>
      fetchMock.mock.calls.filter(
        ([url, init]) =>
          init?.method === 'POST' && /\/templates$/.test(String(url)),
      )
    vi.useFakeTimers()
    fetchMock.mockImplementation(async (input, init) => {
      const path = new URL(String(input), 'http://localhost').pathname
      if (path === '/api/v1/templates' && init?.method === 'POST') {
        return new Promise<Response>(() => undefined)
      }
      return fallback(input, init)
    })

    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
    expect(screen.getByRole('button', { name: '儲存檢查表' })).toBeDisabled()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000)
    })
    expect(screen.getByText(/新增檢查表的結果還不確定/)).toBeVisible()
    expect(postCalls()).toHaveLength(1)
    vi.useRealTimers()

    fireEvent.click(screen.getByRole('button', { name: '返回清單' }))
    expect(document.querySelector('.tpl-layout')).toHaveAttribute(
      'data-pane',
      'list',
    )
    fireEvent.click(screen.getByRole('button', { name: '重新讀取並核對' }))
    await waitFor(() =>
      expect(
        screen.getByRole('alertdialog', {
          name: '尚未儲存的變更',
          hidden: true,
        }),
      ).toBeInTheDocument(),
    )
    const discardPrompt = screen.getByRole('alertdialog', {
      name: '尚未儲存的變更',
      hidden: true,
    })
    expect(document.querySelector('.tpl-layout')).toHaveAttribute(
      'data-pane',
      'detail',
    )
    expect(discardPrompt).toBeVisible()
    const continueEditing = within(discardPrompt).getByRole('button', {
      name: '繼續編輯',
    })
    expect(continueEditing).toBeVisible()
    expect(continueEditing).toBeEnabled()
    fireEvent.click(continueEditing)
    expect(screen.getByLabelText(/檢查表名稱/)).toHaveValue('管線查核')
    expect(screen.getByRole('button', { name: '儲存檢查表' })).toBeDisabled()
    expect(screen.getByText(/新增檢查表的結果還不確定/)).toBeVisible()
    expect(
      screen.getByRole('button', { name: '重新讀取並核對' }),
    ).toBeEnabled()
    expect(postCalls()).toHaveLength(1)
  })

  it('shows the unsaved-changes box in the detail pane on mobile', async () => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 360,
    })
    templateFetch()
    render(<TemplatesPage canManage />)
    await openSystem()
    fireEvent.click(screen.getByRole('button', { name: '新增檢查表' }))
    fireEvent.change(screen.getByLabelText(/檢查表名稱/), {
      target: { value: '未儲存項目' },
    })
    fireEvent.click(screen.getByRole('button', { name: '返回清單' }))
    expect(document.querySelector('.tpl-layout')).toHaveAttribute(
      'data-pane',
      'list',
    )
    fireEvent.click(screen.getByRole('button', { name: '土木工程' }))
    expect(
      screen.getByRole('alertdialog', { name: '尚未儲存的變更' }),
    ).toBeInTheDocument()
    expect(document.querySelector('.tpl-layout')).toHaveAttribute(
      'data-pane',
      'detail',
    )
  })

  it('keeps tolerance validation and previews the selected unit', async () => {
    const fetchMock = templateFetch({ items: [] })
    render(<TemplatesPage canManage />)
    await startNewItem()
    fireEvent.change(screen.getByLabelText(/欄位名稱/), {
      target: { value: '坡度' },
    })
    fireEvent.change(screen.getByLabelText(/單位/), {
      target: { value: '%' },
    })
    fireEvent.click(screen.getByRole('radio', { name: '標準值 ± 容許誤差' }))
    fireEvent.change(document.getElementById('value-0') as HTMLInputElement, {
      target: { value: '3' },
    })
    fireEvent.change(screen.getByLabelText(/^容許誤差/), {
      target: { value: '-1' },
    })
    expect(
      document.querySelector('.tpl-point-card > summary'),
    ).toHaveTextContent(/3 ± -1 %/)
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
    expect(await screen.findAllByText('容許誤差不能小於 0')).not.toHaveLength(
      0,
    )
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'POST'),
    ).toBe(false)
  })

  it('shows the shared denied page after the read API returns 403', async () => {
    templateFetch({ categoryError: 403 })
    render(<TemplatesPage canManage />)
    expect(
      await screen.findByRole('heading', { name: '無權限' }),
    ).toBeVisible()
    expect(await screen.findByRole('status')).toHaveTextContent(
      '你沒有使用這個頁面的權限',
    )
    expect(screen.getByRole('status')).toHaveClass('notice-info')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('link', { name: '前往我的首頁' })).toHaveAttribute(
      'href',
      '/welcome',
    )
  })

  it('keeps a read denial when another in-flight read later succeeds', async () => {
    const baseFetch = templateFetch({
      categories: [category, otherCategory],
      systems: [system, { ...secondSystem, category_id: otherCategory.id }],
    })
    let delayCategoryOneSystems = false
    let categoryOneSystemsCount = 0
    let delayedSystems: ((response: Response) => void) | undefined
    let delayedTemplates: ((response: Response) => void) | undefined
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const path = new URL(String(input), 'http://localhost').pathname
        if (
          delayCategoryOneSystems &&
          path === `/api/v1/template-categories/${category.id}/systems` &&
          (init?.method ?? 'GET') === 'GET' &&
          ++categoryOneSystemsCount === 1
        ) {
          return new Promise<Response>((resolve) => {
            delayedSystems = resolve
          })
        }
        if (
          delayCategoryOneSystems &&
          path === `/api/v1/template-systems/${system.id}/templates` &&
          (init?.method ?? 'GET') === 'GET'
        ) {
          return new Promise<Response>((resolve) => {
            delayedTemplates = resolve
          })
        }
        return baseFetch(input, init)
      }),
    )
    render(<TemplatesPage canManage />)
    const navigation = await screen.findByRole('complementary', {
      name: '範本庫導覽',
    })
    fireEvent.click(
      await within(navigation).findByRole('button', { name: '建築工程' }),
    )
    await within(navigation).findByRole('button', { name: '排水' })
    delayCategoryOneSystems = true
    fireEvent.click(
      within(navigation).getByRole('button', { name: '土木工程' }),
    )
    await waitFor(() => expect(delayedSystems).toBeTypeOf('function'))
    fireEvent.click(
      within(navigation).getByRole('button', { name: '土木工程' }),
    )
    fireEvent.click(
      await within(navigation).findByRole('button', { name: '護欄' }),
    )
    await waitFor(() => expect(delayedTemplates).toBeTypeOf('function'))

    await act(async () => {
      delayedSystems?.(
        Response.json(
          { error: { code: 'permission.denied' } },
          { status: 403 },
        ),
      )
    })
    expect(
      await screen.findByRole('heading', { name: '無權限' }),
    ).toBeVisible()

    await act(async () => {
      delayedTemplates?.(Response.json({ items: [], next_cursor: null }))
    })
    expect(screen.getByRole('heading', { name: '無權限' })).toBeVisible()
  })
})

describe('template forms guard (#507)', () => {
  const writeCalls = (
    fetchMock: ReturnType<typeof templateFetch>,
    method: string,
    pattern: RegExp,
  ) =>
    fetchMock.mock.calls.filter(
      ([url, init]) =>
        (init?.method ?? 'GET') === method && pattern.test(String(url)),
    )

  async function startRename() {
    render(<TemplatesPage canManage />)
    await screen.findByRole('button', { name: '土木工程' })
    fireEvent.click(screen.getByRole('button', { name: '重新命名' }))
    const input = await screen.findByLabelText(/名稱/)
    fireEvent.change(input, { target: { value: '土木工程新版' } })
    return input
  }

  it('renames once when Enter is pressed twice quickly', async () => {
    const fetchMock = templateFetch()
    const input = await startRename()
    const gate = holdRequests(fetchMock, 'PATCH', /template-categories/)

    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.keyDown(input, { key: 'Enter' })
    gate.resolve()

    await screen.findByText(/已重新命名為「土木工程新版」/)
    expect(writeCalls(fetchMock, 'PATCH', /template-categories/)).toHaveLength(
      1,
    )
  })

  it('accepts another save after a failed one', async () => {
    const fetchMock = templateFetch({ writeConflict: true })
    const input = await startRename()

    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() =>
      expect(
        writeCalls(fetchMock, 'PATCH', /template-categories/),
      ).toHaveLength(1),
    )
    await screen.findByRole('alert')
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() =>
      expect(
        writeCalls(fetchMock, 'PATCH', /template-categories/),
      ).toHaveLength(2),
    )
  })

  it('ignores IME Enter in the name form', async () => {
    const fetchMock = templateFetch()
    const input = await startRename()

    expectImeEnterIgnored(input)

    expect(writeCalls(fetchMock, 'PATCH', /template-categories/)).toHaveLength(
      0,
    )
    expect(input).toHaveValue('土木工程新版')
  })

  async function fillNewItem() {
    await startNewItem()
    await waitFor(() =>
      expect(screen.getByLabelText(/欄位名稱/)).toHaveFocus(),
    )
    fireEvent.change(screen.getByLabelText(/欄位名稱/), {
      target: { value: '坡度' },
    })
    fireEvent.change(screen.getByLabelText(/單位/), {
      target: { value: '%' },
    })
    fireEvent.click(screen.getByRole('radio', { name: '範圍' }))
    fireEvent.change(screen.getByLabelText(/^下限/), {
      target: { value: '1' },
    })
    fireEvent.change(screen.getByLabelText(/^上限/), {
      target: { value: '3' },
    })
    return screen
      .getByRole('button', { name: '儲存檢查表' })
      .closest('form') as HTMLFormElement
  }

  it('saves the item once when Enter is pressed twice quickly', async () => {
    const fetchMock = templateFetch({ items: [] })
    render(<TemplatesPage canManage />)
    const form = await fillNewItem()
    const gate = holdRequests(fetchMock, 'POST', /\/templates$/)

    fireEvent.submit(form)
    fireEvent.submit(form)
    gate.resolve()

    await screen.findByRole('status')
    expect(writeCalls(fetchMock, 'POST', /\/templates$/)).toHaveLength(1)
  })

  it('accepts another item save after a failed one', async () => {
    const fetchMock = templateFetch({ items: [], writeConflict: true })
    render(<TemplatesPage canManage />)
    const form = await fillNewItem()

    fireEvent.submit(form)
    await waitFor(() =>
      expect(writeCalls(fetchMock, 'POST', /\/templates$/)).toHaveLength(1),
    )
    await screen.findByRole('alert')
    fireEvent.submit(form)

    await waitFor(() =>
      expect(writeCalls(fetchMock, 'POST', /\/templates$/)).toHaveLength(2),
    )
  })

  it('ignores IME Enter in the item editor', async () => {
    const fetchMock = templateFetch({ items: [] })
    render(<TemplatesPage canManage />)
    await fillNewItem()

    expectImeEnterIgnored(screen.getByLabelText(/檢查表名稱/))
    expectImeEnterIgnored(screen.getByLabelText(/檢查項目標題/))

    expect(writeCalls(fetchMock, 'POST', /\/templates$/)).toHaveLength(0)
  })

  it('刪除逾時會關閉確認並在重新讀取前鎖定寫入', async () => {
    const fetchMock = templateFetch({ categories: [category, otherCategory] })
    const fallback = fetchMock.getMockImplementation()
    if (!fallback) throw new Error('template fixture missing implementation')
    fetchMock.mockImplementation(async (input, init) => {
      if (
        init?.method === 'DELETE' &&
        /template-categories/.test(String(input))
      ) {
        return new Promise<Response>(() => undefined)
      }
      return fallback(input, init)
    })
    render(<TemplatesPage canManage />)
    await screen.findByRole('button', { name: category.name })
    fireEvent.click(screen.getByRole('button', { name: otherCategory.name }))
    const detail = screen.getByRole('region', { name: '範本詳情' })
    fireEvent.click(within(detail).getByRole('button', { name: '刪除' }))
    expect(
      within(detail).getByRole('group', { name: '刪除確認' }),
    ).toBeVisible()
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: '確認刪除' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000)
    })
    expect(
      within(detail).queryByRole('group', { name: '刪除確認' }),
    ).not.toBeInTheDocument()
    expect(screen.getByText(/刪除工程類別的結果還不確定/)).toBeVisible()
    expect(
      fetchMock.mock.calls.filter(
        ([input, init]) =>
          init?.method === 'DELETE' &&
          /template-categories/.test(String(input)),
      ),
    ).toHaveLength(1)
    vi.useRealTimers()

    fireEvent.click(screen.getByRole('button', { name: '重新讀取並核對' }))
    expect(
      await screen.findByText('已重新讀取範本庫資料，請核對後再操作。'),
    ).toBeVisible()
    expect(
      fetchMock.mock.calls.filter(
        ([input, init]) =>
          init?.method === 'DELETE' &&
          /template-categories/.test(String(input)),
      ),
    ).toHaveLength(1)
  })

  it('deletes once when the confirmation is clicked twice', async () => {
    const fetchMock = templateFetch({
      categories: [category, otherCategory],
      items: [],
      deleteSuccess: true,
    })
    render(<TemplatesPage canManage />)
    const navigation = await screen.findByRole('complementary', {
      name: '範本庫導覽',
    })
    fireEvent.click(
      await within(navigation).findByRole('button', { name: '建築工程' }),
    )
    fireEvent.click(screen.getByRole('button', { name: '刪除' }))
    const confirm = screen.getByRole('button', { name: '確認刪除' })
    const gate = holdRequests(fetchMock, 'DELETE', /template-categories/)

    fireEvent.click(confirm)
    expect(confirm).toBeDisabled()
    fireEvent.click(confirm)
    gate.resolve()

    await screen.findByRole('status')
    expect(
      writeCalls(fetchMock, 'DELETE', /template-categories/),
    ).toHaveLength(1)
  })
})

describe('TPL-AC40 待審建議入口', () => {
  it('唯讀瀏覽者看不到入口，也不讀待審數量', async () => {
    const fetchMock = templateFetch()
    render(<TemplatesPage canManage={false} />)
    await screen.findByRole('heading', { name: '檢查表範本' })
    expect(screen.queryByRole('link', { name: /待審建議/ })).toBeNull()
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).includes('template-suggestions'),
      ),
    ).toBe(false)
  })
})

describe('系統代碼維護（TPL-AC62）', () => {
  it('新增、顯示、清空代碼並維持代碼草稿的離開保護', async () => {
    const fetchMock = templateFetch()
    render(<TemplatesPage canManage={true} />)
    await screen.findByRole('button', { name: category.name })
    fireEvent.click(screen.getByRole('button', { name: category.name }))
    fireEvent.click(
      await screen.findByRole('button', { name: /在「.+」新增系統/ }),
    )
    fireEvent.change(screen.getByLabelText(/名稱/), {
      target: { value: '示範系統' },
    })
    fireEvent.change(screen.getByLabelText(/代碼（選填）/), {
      target: { value: ' PIPE ' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    await screen.findByRole('heading', { name: 'PIPE 示範系統' })
    expect(screen.getByRole('button', { name: 'PIPE 示範系統' })).toBeVisible()
    expect(
      fetchMock.mock.calls.some(
        ([, init]) =>
          init?.method === 'POST' &&
          JSON.parse(String(init.body)).code === 'PIPE',
      ),
    ).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '重新命名' }))
    expect(screen.getByLabelText(/代碼（選填）/)).toHaveValue('PIPE')
    fireEvent.change(screen.getByLabelText(/代碼（選填）/), {
      target: { value: '' },
    })
    fireEvent.click(screen.getByRole('button', { name: category.name }))
    const dialogs = await screen.findAllByRole('alertdialog', {
      name: '尚未儲存的變更',
    })
    expect(dialogs[0]).toBeVisible()
    fireEvent.click(
      within(dialogs[0]).getByRole('button', { name: '繼續編輯' }),
    )
    fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    await screen.findByRole('heading', { name: '示範系統' })
    expect(
      fetchMock.mock.calls.some(
        ([, init]) =>
          init?.method === 'PATCH' &&
          JSON.parse(String(init.body)).code === null,
      ),
    ).toBe(true)
  })

  it.each([null, 'HVAC'])(
    '純改名省略未變動的代碼（原值 %s），保留伺服器新值',
    async (initialCode) => {
      const fetchMock = templateFetch({
        systems: [{ ...system, code: initialCode }],
      })
      const original = fetchMock.getMockImplementation()!
      fetchMock.mockImplementation(async (input, init) => {
        if (init?.method === 'PATCH') {
          const body = JSON.parse(String(init.body))
          return Response.json({ ...system, code: 'NEW', ...body })
        }
        return original(input, init)
      })
      render(<TemplatesPage canManage={true} />)
      fireEvent.click(
        await screen.findByRole('button', { name: category.name }),
      )
      fireEvent.click(
        await within(
          screen.getByRole('region', { name: '範本詳情' }),
        ).findByRole('button', {
          name: initialCode ? `${initialCode} ${system.name}` : system.name,
        }),
      )
      fireEvent.click(screen.getByRole('button', { name: '重新命名' }))
      fireEvent.change(screen.getByLabelText(/名稱/), {
        target: { value: '示範改名' },
      })
      // 前後空白會正規化，不應讓未變動的代碼覆蓋伺服器資料。
      fireEvent.change(screen.getByLabelText(/代碼（選填）/), {
        target: { value: ` ${initialCode ?? ''} ` },
      })
      fireEvent.click(screen.getByRole('button', { name: '儲存' }))
      await screen.findByRole('heading', { name: 'NEW 示範改名' })
      const patch = fetchMock.mock.calls.find(
        ([, init]) => init?.method === 'PATCH',
      )!
      expect(JSON.parse(String(patch[1]?.body))).toEqual({ name: '示範改名' })
    },
  )

  it.each(['create', 'rename'])(
    '%s 的伺服器 422 /code 錯誤會定位代碼並保留草稿',
    async (mode) => {
      const fetchMock = templateFetch({
        systems: [{ ...system, code: 'OLD' }],
      })
      const original = fetchMock.getMockImplementation()!
      fetchMock.mockImplementation(async (input, init) => {
        if (init?.method === 'POST' || init?.method === 'PATCH') {
          return Response.json(
            {
              error: {
                code: 'request.validation_failed',
                fields: [{ path: '/code', code: 'field.invalid' }],
              },
            },
            { status: 422 },
          )
        }
        return original(input, init)
      })
      render(<TemplatesPage canManage={true} />)
      fireEvent.click(
        await screen.findByRole('button', { name: category.name }),
      )
      if (mode === 'rename') {
        fireEvent.click(
          await within(
            screen.getByRole('region', { name: '範本詳情' }),
          ).findByRole('button', {
            name: `OLD ${system.name}`,
          }),
        )
        fireEvent.click(screen.getByRole('button', { name: '重新命名' }))
      } else {
        fireEvent.click(
          await screen.findByRole('button', {
            name: /在「.+」新增系統/,
          }),
        )
      }
      fireEvent.change(screen.getByLabelText(/名稱/), {
        target: { value: '示範改名' },
      })
      const code = screen.getByLabelText(/代碼（選填）/)
      fireEvent.change(code, { target: { value: 'VALID' } })
      fireEvent.click(screen.getByRole('button', { name: '儲存' }))
      expect(
        await screen.findByText('請填 1～16 個英文字母、數字、底線或連字號'),
      ).toBeVisible()
      await waitForFocus(code)
      expect(code).toHaveValue('VALID')
      expect(code).toHaveAttribute('aria-invalid', 'true')
      expect(screen.getByLabelText(/名稱/)).toHaveValue('示範改名')
    },
  )

  it('改名的代碼衝突依 409 錯誤碼定位，不需要 fields', async () => {
    const fetchMock = templateFetch({ systems: [{ ...system, code: 'OLD' }] })
    const original = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      if (init?.method === 'PATCH') {
        return Response.json(
          {
            error: {
              code: 'template_system.code_conflict',
            },
          },
          { status: 409 },
        )
      }
      return original(input, init)
    })
    render(<TemplatesPage canManage={true} />)
    fireEvent.click(await screen.findByRole('button', { name: category.name }))
    fireEvent.click(
      await within(
        screen.getByRole('region', { name: '範本詳情' }),
      ).findByRole('button', {
        name: `OLD ${system.name}`,
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: '重新命名' }))
    const code = screen.getByLabelText(/代碼（選填）/)
    fireEvent.change(code, { target: { value: 'TAKEN' } })
    fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    expect(await screen.findByText('此代碼已被其他系統使用')).toBeVisible()
    await waitForFocus(code)
    expect(code).toHaveValue('TAKEN')
    expect(screen.getByLabelText(/名稱/)).toHaveValue(system.name)
    const patch = fetchMock.mock.calls.find(
      ([, init]) => init?.method === 'PATCH',
    )!
    expect(JSON.parse(String(patch[1]?.body))).toEqual({
      name: system.name,
      code: 'TAKEN',
    })
  })

  it('分類與系統表單共用操作列，鍵盤縮小視窗時回到文流', async () => {
    const viewport = new EventTarget()
    Object.assign(viewport, { height: window.innerHeight })
    vi.stubGlobal('visualViewport', viewport)
    templateFetch()
    render(<TemplatesPage canManage={true} />)
    fireEvent.click(
      await screen.findByRole('button', { name: '新增工程類別' }),
    )
    const categoryBar = screen.getByRole('group', { name: '表單操作' })
    expect(categoryBar).toHaveAttribute('data-bottom-bar')
    expect(categoryBar).toHaveAttribute('data-actions', '2')
    expect(
      within(categoryBar)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['取消', '儲存'])
    fireEvent.click(within(categoryBar).getByRole('button', { name: '取消' }))
    fireEvent.click(screen.getByRole('button', { name: category.name }))
    fireEvent.click(
      await screen.findByRole('button', {
        name: /在「.+」新增系統/,
      }),
    )
    const systemBar = screen.getByRole('group', { name: '表單操作' })
    expect(systemBar).toHaveAttribute('data-bottom-bar')
    expect(systemBar).toHaveAttribute('data-keyboard-open', 'false')
    act(() => {
      Object.assign(viewport, { height: window.innerHeight * 0.5 })
      viewport.dispatchEvent(new Event('resize'))
    })
    expect(systemBar).toHaveAttribute('data-keyboard-open', 'true')
    act(() => {
      Object.assign(viewport, { height: window.innerHeight })
      viewport.dispatchEvent(new Event('resize'))
    })
    expect(systemBar).toHaveAttribute('data-keyboard-open', 'false')
  })

  it('格式與跨分類代碼衝突顯示在欄位旁且保留輸入', async () => {
    const fetchMock = templateFetch()
    const original = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      if (init?.method === 'POST' && String(input).endsWith('/systems')) {
        return Response.json(
          { error: { code: 'template_system.code_conflict' } },
          { status: 409 },
        )
      }
      return original(input, init)
    })
    render(<TemplatesPage canManage={true} />)
    fireEvent.click(await screen.findByRole('button', { name: category.name }))
    fireEvent.click(
      await screen.findByRole('button', { name: /在「.+」新增系統/ }),
    )
    fireEvent.change(screen.getByLabelText(/名稱/), {
      target: { value: '示範系統' },
    })
    const code = screen.getByLabelText(/代碼（選填）/)
    fireEvent.change(code, { target: { value: 'bad code' } })
    fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    expect(
      await screen.findByText('請填 1～16 個英文字母、數字、底線或連字號'),
    ).toBeVisible()
    await waitForFocus(code)
    fireEvent.change(code, { target: { value: 'HVAC' } })
    fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    expect(await screen.findByText('此代碼已被其他系統使用')).toBeVisible()
    expect(code).toHaveValue('HVAC')
    expect(code).toHaveAttribute('aria-invalid', 'true')
  })
})
