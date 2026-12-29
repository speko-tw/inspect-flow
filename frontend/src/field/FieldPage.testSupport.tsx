import { render } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { vi } from 'vitest'

import type { CurrentUser } from '../auth/api'
import { CurrentUserProvider } from '../auth/useCurrentUser'
import { fieldApi, resultsApi, sheetsApi } from '../sheets'
import { UploadQueueRoot } from './uploadQueue/UploadQueueProvider'
import type { FieldSheetDetail, FieldSheetPage } from '../sheets'
import metadataFixture from '../sheets/fixtures/sheets.get.response.json'
import startFixture from '../sheets/fixtures/sheets.start.response.json'
import fixture from '../sheets/fixtures/field.sheets.get.response.json'

/** T31 的 DEMO 契約資料；個人與專案名稱不依賴共用 fixture 文案。 */
export function detail(
  changes: Partial<FieldSheetDetail> = {},
): FieldSheetDetail {
  return {
    ...(structuredClone(fixture) as FieldSheetDetail),
    name: 'DEMO 查驗單',
    project_name: 'DEMO 工程',
    assignee: { id: 'demo-user', name_zh: 'DEMO 查核員' },
    ...(changes.status === 'PENDING' ? { allowed_actions: ['start'] } : {}),
    ...changes,
  }
}

/** 表頭數量故意不同於已載入列數，避免畫面自行算錯分頁計數。 */
export function listing(
  items: FieldSheetDetail[] = [detail()],
): FieldSheetPage {
  return {
    items,
    next_cursor: null,
    header: {
      counts: { WAITING: 4, INCOMPLETE: 3, DONE: 12 },
      floors: [
        { floor: '10F', count: 1 },
        { floor: '2F', count: 2 },
        { floor: 'B1', count: 1 },
        { floor: null, count: 2 },
      ],
      needs_after_photos: 2,
    },
  }
}

/** 掛載有真實登入上下文與 Router 的元件，驗證導航後的完整網址。 */
export function mountField(
  element: React.ReactNode,
  path = '/sheets',
  overrides: Partial<CurrentUser> = {},
) {
  const user = {
    id: 'demo-user',
    username: 'demo',
    name_zh: 'DEMO 查核員',
    is_admin: false,
    must_change_password: false,
    can_inspect_tasks: true,
    project_roles: ['inspector'],
    management_rights: {
      people: false,
      all_projects: false,
      templates: false,
    },
    management_grants: {
      people: false,
      all_projects: false,
      templates: false,
    },
    ...overrides,
  } as CurrentUser
  const router = createMemoryRouter(
    [
      {
        path: '*',
        element: (
          <CurrentUserProvider value={{ user, clear: vi.fn() }}>
            {element}
          </CurrentUserProvider>
        ),
      },
    ],
    { initialEntries: [path] },
  )
  return {
    ...render(
      <UploadQueueRoot currentUserId={async () => user.id}>
        <RouterProvider router={router} />
      </UploadQueueRoot>,
    ),
    router,
  }
}

/** 每案用具名資料層設定成功基線；錯誤案例僅覆寫正在驗證的端點。 */
export function mockApis() {
  const sheet = detail()
  vi.spyOn(sheetsApi, 'get').mockResolvedValue(
    metadataFixture as Awaited<ReturnType<typeof sheetsApi.get>>,
  )
  const list = vi.spyOn(fieldApi, 'list').mockResolvedValue(listing())
  const get = vi.spyOn(fieldApi, 'get').mockResolvedValue(sheet)
  const start = vi.spyOn(sheetsApi, 'start').mockResolvedValue({
    ...startFixture,
  } as Awaited<ReturnType<typeof sheetsApi.start>>)
  const check = vi.spyOn(resultsApi, 'completionCheck').mockResolvedValue({
    ready: false,
    problems: [
      {
        kind: 'photos_insufficient',
        item_id: null,
        point_id: sheet.points[0].point_id,
      },
    ],
    summary: {
      point_count: 2,
      answered_count: 1,
      pass_count: 0,
      fail_count: 1,
      na_count: 0,
    },
  })
  return { sheet, list, get, start, check }
}
