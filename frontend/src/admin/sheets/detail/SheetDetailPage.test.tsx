import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { renderWithUploadQueue as render } from '../../../testing/renderWithUploadQueue'
import { listProjectMembers } from '../../projects/api'
import { DataMemoryRouter } from '../../../testing/DataMemoryRouter'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  setSheetsTransport,
  SheetsTimeoutError,
  sheetsApi,
  type SheetRole,
} from '../../../sheets'
import { createMockSheets, PROJECT_ID } from '../../../sheets/mock'
import SheetDetailPage from './SheetDetailPage'
import { deficiency } from '../../../deficiencies/testSupport'
import { ProjectLifecycleContext } from '../../projectHome/ProjectSectionShell'
import type { ProjectLifecycleState } from '../../../projects/lifecycle'

vi.mock('../../projects/api', () => ({
  listProjectMembers: vi.fn(async () => []),
}))
let restore: (() => void) | undefined

afterEach(() => {
  restore?.()
})

async function show(
  status: string,
  role: SheetRole = 'manager',
  setup?: (mock: ReturnType<typeof createMockSheets>, id: string) => void,
  lifecycle: ProjectLifecycleState = 'ACTIVE',
  expectLoaded = true,
  suffix = '',
  permissions: readonly string[] = role === 'viewer'
    ? []
    : ['inspection_task.inspect'],
) {
  const mock = createMockSheets({ role })
  const sheet = mock.controls.world().sheets.find((s) => s.status === status)!
  expect(sheet).toBeDefined()
  setup?.(mock, sheet.id)
  restore = setSheetsTransport(mock.transport)
  const path = `/projects/${PROJECT_ID}/sheets`
  render(
    <DataMemoryRouter initialEntries={[`${path}/${sheet.id}${suffix}`]}>
      <Routes>
        <Route
          path="/projects/:projectId/sheets/:sheetId/*"
          element={
            <ProjectLifecycleContext.Provider value={lifecycle}>
              <SheetDetailPage
                permissions={permissions}
                canCreate={role === 'manager'}
                canReadHistory={role !== 'viewer'}
                showMistakes={role !== 'viewer'}
              />
            </ProjectLifecycleContext.Provider>
          }
        />
        <Route
          path="/projects/:projectId/sheets"
          element={<p>清單返回點</p>}
        />
      </Routes>
    </DataMemoryRouter>,
  )
  if (expectLoaded) await screen.findByRole('heading', { name: sheet.name })
  return { ...mock, sheet }
}

describe('內業單頁的動作契約', () => {
  it('基本資料先於狀態句，沒資料的欄位不顯示也不列未填，分頁帶正確數量', async () => {
    const app = await show('PENDING')
    const detail = document.querySelector('.sheet-detail')!
    const info = detail.querySelector('.sheet-info')!
    // 原則 10：沒資料的欄位不顯示，也不另外列「未填」。
    expect(info).not.toHaveTextContent('未填')
    expect(info.querySelector('.sheet-missing')).toBeNull()
    expect(
      info.compareDocumentPosition(screen.getByText('這是').closest('dl')!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    const sheet = await import('../../../sheets').then((m) =>
      m.sheetsApi.get(app.sheet.id),
    )
    expect(
      screen.getByRole('tab', {
        name: `檢查項目（${sheet.progress.point_count}）`,
      }),
    ).toBeVisible()
    expect(
      screen.getByRole('tab', {
        name: `缺失與處置（${sheet.deficiency.total}）`,
      }),
    ).toBeVisible()
    expect(screen.getByRole('tab', { name: /^照片（\d+）$/ })).toBeVisible()
    expect(detail.querySelector('.page-header-action')).toHaveTextContent(
      sheet.system.name,
    )
  })

  it('人員欄位清楚命名，日期用斜線，沒有檢查人員就不顯示', async () => {
    await show('COMPLETED', 'manager', (mock, id) => {
      const sheet = mock.controls.world().sheets.find((s) => s.id === id)!
      sheet.actual_inspector = null
      sheet.started_by_user = { id: 'demo-starter', name_zh: '示範填寫人' }
      sheet.completed_by_user = { id: 'demo-finisher', name_zh: '示範完成人' }
      sheet.inspection_date = '2026-12-24'
      mock.controls
        .world()
        .reports.set(id, [
          { id: 'demo-report', number: 'DEMO-001', state: 'ISSUED' },
        ])
    })
    const info = document.querySelector('.sheet-info')!
    expect(info).toHaveTextContent('開始填寫的人示範填寫人')
    expect(info).toHaveTextContent('完成的人示範完成人')
    expect(info).toHaveTextContent('2026/12/24')
    expect(info).not.toHaveTextContent('檢查人員')
    expect(info).not.toHaveTextContent('未填')
    const wrong = screen.getByRole('region', { name: '弄錯了？' })
    expect(wrong).toHaveTextContent('更正不會改到已核發的報告')
  })

  it('唯讀動作集合不顯示任何寫入按鈕，提供找人指引（查核人員）', async () => {
    await show('PENDING', 'inspector')
    for (const name of [
      '刪除這張單',
      '作廢這張單',
      '恢復',
      '改派',
      '更正基本資料',
      '修改內容',
    ]) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    expect(screen.getByText(/要作廢這張單，請找/)).toBeVisible()
  })

  it('作廢已收錄的單，事前與成功後都說明移出未核發報告', async () => {
    await show('COMPLETED', 'manager', (mock, id) => {
      mock.controls.world().reports.set(id, [
        {
          id: '6c1f0e0a-0000-4000-8000-000000000099',
          number: 'DEMO-RELEASE',
          state: 'DRAFT',
        },
      ])
    })
    fireEvent.click(screen.getByRole('button', { name: '作廢這張單' }))
    expect(
      screen.getByText('作廢後會從未核發報告移出，相關預覽必須重新產生。'),
    ).toBeVisible()
    fireEvent.change(screen.getByLabelText('原因（必填）'), {
      target: { value: 'DEMO 開錯單' },
    })
    fireEvent.click(screen.getByRole('button', { name: '確認作廢' }))
    expect(
      await screen.findByText(
        '已作廢，並從未核發報告移出；相關預覽需重新產生。',
      ),
    ).toBeVisible()
    expect(screen.queryByRole('link', { name: /DEMO-RELEASE/ })).toBeNull()
  })

  it('作廢原因必填且限制200字，成功後可恢復原狀態', async () => {
    const app = await show('PENDING')
    fireEvent.click(screen.getByRole('button', { name: '作廢這張單' }))
    const reason = screen.getByLabelText('原因（必填）')
    expect(reason).toBeRequired()
    expect(reason).toHaveAttribute('maxlength', '200')
    fireEvent.change(reason, { target: { value: '示範：開錯位置' } })
    fireEvent.click(screen.getByRole('button', { name: '確認作廢' }))
    await screen.findByRole('button', { name: '恢復' })
    const cancel = app.controls.calls.find((c) => c.id === 'sheets.cancel')
    expect(cancel?.args.body).toEqual({ reason: '示範：開錯位置' })
    fireEvent.click(screen.getByRole('button', { name: '恢復' }))
    fireEvent.click(screen.getByRole('button', { name: '確認恢復' }))
    await screen.findByRole('button', { name: '作廢這張單' })
    expect(
      app.controls.world().sheets.find((s) => s.id === app.sheet.id)?.status,
    ).toBe('PENDING')
  })

  it('草稿刪除走資料層，成功返回清單', async () => {
    const app = await show('DRAFT')
    fireEvent.click(screen.getByRole('button', { name: '刪除這張單' }))
    expect(screen.getByText(/刪除後無法復原，操作紀錄會保留/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '確認刪除' }))
    await screen.findByText('清單返回點')
    expect(app.controls.calls.some((c) => c.id === 'sheets.delete')).toBe(true)
  })

  it('更正對話框說明範圍：判定與照片不在這裡改，並帶出是哪一張單', async () => {
    const { sheet } = await show('COMPLETED')
    fireEvent.click(screen.getByRole('button', { name: '更正基本資料' }))
    const dialog = screen.getByRole('dialog', { name: '更正基本資料' })
    expect(dialog).toHaveTextContent('判定與照片不在這裡改')
    expect(dialog).toHaveTextContent('舊的值會留在紀錄裡')
    expect(dialog).toHaveTextContent(`${sheet.name}｜${sheet.checklist.title}`)
  })

  it('更正只送變動欄位、原因與目前版本', async () => {
    const app = await show('COMPLETED')
    fireEvent.click(screen.getByRole('button', { name: '更正基本資料' }))
    fireEvent.change(screen.getByLabelText('分項名稱（必填）'), {
      target: { value: 'DEMO 更正名稱' },
    })
    fireEvent.change(screen.getByLabelText('原因（必填）'), {
      target: { value: '更正拼字' },
    })
    fireEvent.click(screen.getByRole('button', { name: '確認更正' }))
    await screen.findByRole('heading', { name: 'DEMO 更正名稱' })
    expect(
      app.controls.calls.find((c) => c.id === 'sheets.correct_basics')?.args
        .body,
    ).toEqual({
      expected_row_version: app.sheet.row_version - 1,
      reason: '更正拼字',
      changes: { name: 'DEMO 更正名稱' },
    })
  })

  it('沒有變動時保留確認框，不送更正', async () => {
    const app = await show('COMPLETED')
    fireEvent.click(screen.getByRole('button', { name: '更正基本資料' }))
    fireEvent.change(screen.getByLabelText('原因（必填）'), {
      target: { value: '示範原因' },
    })
    fireEvent.click(screen.getByRole('button', { name: '確認更正' }))
    await screen.findByText('沒有變動，請修改欄位後再確認。')
    expect(
      app.controls.calls.some((c) => c.id === 'sheets.correct_basics'),
    ).toBe(false)
  })

  it('已核發報告阻擋時保留原因並連到指定報告', async () => {
    const app = await show('COMPLETED')
    app.controls.failNext('sheets.cancel', {
      status: 409,
      code: 'inspection_task.in_issued_report',
      details: { report_id: 'demo-report', report_number: 'DEMO-R001' },
    })
    fireEvent.click(screen.getByRole('button', { name: '作廢這張單' }))
    fireEvent.change(screen.getByLabelText('原因（必填）'), {
      target: { value: '示範作廢' },
    })
    fireEvent.click(screen.getByRole('button', { name: '確認作廢' }))
    const link = await screen.findByRole('link', {
      name: '前往報告 DEMO-R001',
    })
    expect(link).toHaveAttribute(
      'href',
      `/projects/${PROJECT_ID}/reports/demo-report`,
    )
    expect(screen.getByLabelText('原因（必填）')).toHaveValue('示範作廢')
  })

  it('初載不讀紀錄，切換紀錄分頁才讀取', async () => {
    const app = await show('PENDING')
    expect(app.controls.calls.some((c) => c.id === 'sheets.events')).toBe(
      false,
    )
    fireEvent.click(screen.getByRole('tab', { name: '紀錄' }))
    await waitFor(() =>
      expect(app.controls.calls.some((c) => c.id === 'sheets.events')).toBe(
        true,
      ),
    )
    expect(
      within(screen.getByRole('tabpanel')).queryByRole('heading', {
        name: '檢查項目',
      }),
    ).toBeNull()
  })

  it.each(['COMPLETED', 'PENDING'])(
    '審查回歸：%s 版本衝突更新版本且保留欄位與原因後可重送',
    async (status) => {
      const app = await show(status)
      const action = status === 'COMPLETED' ? '更正基本資料' : '修改內容'
      const confirm = status === 'COMPLETED' ? '確認更正' : '儲存修改'
      const endpoint =
        status === 'COMPLETED' ? 'sheets.correct_basics' : 'sheets.update'
      fireEvent.click(screen.getByRole('button', { name: action }))
      fireEvent.change(screen.getByLabelText('分項名稱（必填）'), {
        target: { value: 'DEMO 衝突後保留' },
      })
      if (status === 'COMPLETED')
        fireEvent.change(screen.getByLabelText('原因（必填）'), {
          target: { value: '示範更正原因' },
        })
      const latest = app.controls
        .world()
        .sheets.find((sheet) => sheet.id === app.sheet.id)!
      latest.row_version += 1
      const version = latest.row_version
      const current = await sheetsApi.get(latest.id)
      Reflect.deleteProperty(current, 'points')
      app.controls.failNext(endpoint, {
        status: 409,
        code: 'inspection_task.version_conflict',
        current,
      })
      fireEvent.click(screen.getByRole('button', { name: confirm }))
      await screen.findByRole('alert')
      expect(screen.getByLabelText('分項名稱（必填）')).toHaveValue(
        'DEMO 衝突後保留',
      )
      if (status === 'COMPLETED')
        expect(screen.getByLabelText('原因（必填）')).toHaveValue(
          '示範更正原因',
        )
      fireEvent.click(screen.getByRole('button', { name: confirm }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(
        app.controls.calls.filter((c) => c.id === endpoint).at(-1)?.args.body
          ?.expected_row_version,
      ).toBe(version)
    },
  )

  it('審查回歸：開單者保留代填與照這張再開入口', async () => {
    const app = await show('PENDING')
    expect(screen.getByRole('link', { name: '代填' })).toHaveAttribute(
      'href',
      `/sheets/${app.sheet.id}?proxy=1`,
    )
    expect(screen.getByRole('link', { name: '照這張再開' })).toHaveAttribute(
      'href',
      `/projects/${PROJECT_ID}/sheets/new?from=${app.sheet.id}`,
    )
  })

  it('審查回歸：載入更多紀錄不重複送出，換分頁後舊回應失敗不污染新內容', async () => {
    const app = await show('COMPLETED', 'manager', (mock, id) => {
      const world = mock.controls.world()
      world.events.set(
        id,
        Array.from({ length: 60 }, (_, i) => ({
          id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
          event_type: 'inspection_task.assigned',
          occurred_at: world.clock.now,
          actor: { id: 'demo-actor', name_zh: '示範人員' },
          summary: {},
        })),
      )
    })
    const holds: Array<() => void> = []
    restore?.()
    restore = setSheetsTransport((async (id, args) => {
      if (
        id === 'sheets.events' &&
        (args.query as { cursor?: string } | undefined)?.cursor
      )
        await new Promise<void>((resolve) => holds.push(resolve))
      return app.transport(id, args)
    }) as typeof app.transport)
    fireEvent.click(screen.getByRole('tab', { name: '紀錄' }))
    const more = await screen.findByText('載入更多紀錄')
    fireEvent.click(more)
    fireEvent.click(more)
    await waitFor(() => expect(holds).toHaveLength(1))
    expect(holds).toHaveLength(1)
    fireEvent.click(screen.getByRole('tab', { name: /^照片（\d+）$/ }))
    fireEvent.click(screen.getByRole('tab', { name: '紀錄' }))
    await screen.findByText('載入更多紀錄')
    app.controls.failNext('sheets.events', {
      status: 503,
      code: 'server.busy',
    })
    holds[0]()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('載入更多紀錄')).toBeInTheDocument()
  })

  it.each(['success', 'failure'] as const)(
    '審查回歸：紀錄分頁 A→B→A 往返後，舊的載入更多延遲%s不污染新內容',
    async (outcome) => {
      const app = await show('COMPLETED', 'manager', (mock, id) => {
        const world = mock.controls.world()
        world.events.set(
          id,
          Array.from({ length: 60 }, (_, i) => ({
            id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
            event_type: 'inspection_task.assigned',
            occurred_at: world.clock.now,
            actor: { id: 'demo-actor', name_zh: '示範人員' },
            summary: {},
          })),
        )
      })
      const holds: Array<() => void> = []
      restore?.()
      restore = setSheetsTransport((async (id, args) => {
        if (
          id === 'sheets.events' &&
          (args.query as { cursor?: string } | undefined)?.cursor
        )
          await new Promise<void>((resolve) => holds.push(resolve))
        return app.transport(id, args)
      }) as typeof app.transport)
      const items = () => document.querySelectorAll('.sheet-events li').length
      fireEvent.click(screen.getByRole('tab', { name: '紀錄' }))
      await waitFor(() => expect(items()).toBe(50))
      fireEvent.click(screen.getByText('載入更多紀錄'))
      await waitFor(() => expect(holds).toHaveLength(1))
      fireEvent.click(screen.getByRole('tab', { name: /^照片（\d+）$/ }))
      fireEvent.click(screen.getByRole('tab', { name: '紀錄' }))
      await waitFor(() => expect(items()).toBe(50))
      if (outcome === 'failure')
        app.controls.failNext('sheets.events', {
          status: 503,
          code: 'server.busy',
        })
      holds[0]()
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(screen.queryByRole('alert')).toBeNull()
      expect(items()).not.toBeGreaterThan(50)
      expect(
        screen.getByText('載入更多紀錄').closest('button'),
      ).not.toHaveAttribute('aria-busy')
    },
  )

  it('原則 12：動作框裡打了原因還沒送出，離開前提醒；沒打字就不提醒', async () => {
    await show('PENDING')
    fireEvent.click(screen.getByRole('button', { name: '作廢這張單' }))
    const dialog = screen.getByRole('dialog', { name: '作廢這張查驗單？' })
    // 沒填任何東西：重新整理與站內離開都不提醒。
    const quiet = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(quiet)
    expect(quiet.defaultPrevented).toBe(false)
    fireEvent.change(within(dialog).getByLabelText('原因（必填）'), {
      target: { value: '寫到一半' },
    })
    // 重新整理與關閉分頁：瀏覽器原生確認。
    const unload = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(unload)
    expect(unload.defaultPrevented).toBe(true)
    // 站內連結：頁內確認框，「繼續編輯」保留輸入。
    fireEvent.click(screen.getByRole('link', { name: '返回查驗單清單' }))
    expect(
      await screen.findByRole('heading', { name: '有尚未儲存的變更' }),
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
    expect(screen.queryByText('清單返回點')).toBeNull()
    expect(within(dialog).getByLabelText('原因（必填）')).toHaveValue(
      '寫到一半',
    )
    // 「捨棄變更」才真的離開。
    fireEvent.click(screen.getByRole('link', { name: '返回查驗單清單' }))
    fireEvent.click(await screen.findByRole('button', { name: '捨棄變更' }))
    expect(await screen.findByText('清單返回點')).toBeVisible()
  })

  it('主要動作：電腦放在動作列最前面，手機放在固定底列', async () => {
    const initial = window.innerWidth
    await show('DRAFT')
    const actions = screen.getByRole('button', { name: '派出' }).parentElement!
    expect(actions).toHaveClass('data-table-actions')
    const labels = [...actions.children].map((e) => e.textContent)
    expect(labels[0]).toBe('派出')
    expect(labels).toContain('照這張再開')
    expect(document.querySelector('[data-bottom-bar]')).toBeNull()
    cleanup()
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 375,
    })
    try {
      await show('DRAFT')
      const bar = document.querySelector<HTMLElement>('[data-bottom-bar]')!
      expect(within(bar).getByRole('button', { name: '派出' })).toBeVisible()
      expect(
        document.querySelector('.data-table-actions')?.textContent,
      ).not.toContain('派出')
    } finally {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value: initial,
      })
    }
  })

  it('手機基本資料一行一筆，必看欄位直接顯示，其餘收進「更多資料」', async () => {
    const initial = window.innerWidth
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 375,
    })
    try {
      await show('COMPLETED', 'manager', (mock, id) => {
        const sheet = mock.controls.world().sheets.find((s) => s.id === id)!
        sheet.actual_inspector = '示範檢查人員'
        const zone = mock.controls.world().zones[0]
        sheet.zone = { ...zone }
      })
      const info = document.querySelector('.sheet-info')!
      const visible = info.querySelector(':scope > .sheet-info-grid')!
      for (const label of ['檢查表', '位置', '派給', '檢查人員', '檢查日期'])
        expect(visible).toHaveTextContent(label)
      const more = info.querySelector('details')!
      expect(more.querySelector('summary')).toHaveTextContent('更多資料')
      expect(more).toHaveTextContent('系統')
      expect(info).not.toHaveTextContent('未填')
    } finally {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value: initial,
      })
    }
  })

  it.each([
    ['兩項各有照片', [2, 1, 0, 0, 0]],
    ['只有一項有照片', [1, 0, 0, 0, 0]],
    ['刪除後回到沒有照片', [0, 0, 0, 0, 0]],
  ])('照片分頁標籤帶總張數：%s', async (_name, counts) => {
    const total = counts.reduce((sum, n) => sum + n, 0)
    await show('COMPLETED', 'manager', (mock, id) => {
      const sheet = mock.controls.world().sheets.find((s) => s.id === id)!
      sheet.points.forEach((point, i) => {
        point.photo_count = counts[i] ?? 0
      })
    })
    const tab = screen.getByRole('tab', { name: `照片（${total}）` })
    expect(tab).toBeVisible()
    expect(tab.textContent).toBe(`照片（${total}）`)
  })

  it('查閱人員的單頁不顯示「弄錯了？」；查核以上照舊', async () => {
    await show('COMPLETED', 'viewer')
    expect(screen.queryByRole('region', { name: '弄錯了？' })).toBeNull()
    expect(screen.queryByText('弄錯了？')).toBeNull()
  })

  it('分頁放不下時提示還能左右滑', async () => {
    await show('COMPLETED')
    const wrapper = document.querySelector<HTMLElement>('.sheet-tabs-hint')!
    const list = wrapper.querySelector<HTMLElement>('[role="tablist"]')!
    Object.defineProperty(list, 'clientWidth', { value: 300 })
    Object.defineProperty(list, 'scrollWidth', { value: 500 })
    list.scrollLeft = 0
    fireEvent.scroll(list)
    await waitFor(() => expect(wrapper).toHaveAttribute('data-more-end'))
    expect(wrapper).not.toHaveAttribute('data-more-start')
    list.scrollLeft = 200
    fireEvent.scroll(list)
    await waitFor(() => expect(wrapper).toHaveAttribute('data-more-start'))
    expect(wrapper).not.toHaveAttribute('data-more-end')
  })

  describe('寫入成功、接著讀取失敗：畫面不倒退', () => {
    const member = (app: Awaited<ReturnType<typeof show>>) => {
      const person = app.controls
        .world()
        .people.find((p) => p.role === 'inspector')!
      vi.mocked(listProjectMembers).mockResolvedValue([
        {
          id: 'demo-member',
          user_id: person.id,
          username: 'demo',
          role_id: 'inspector',
          role_name: '查核人員',
          name_zh: person.name_zh,
          company_id: null,
          company_name: null,
          is_active: true,
          is_effectively_active: true,
          is_deleted: false,
        },
      ])
      return person
    }
    const readFails = (app: Awaited<ReturnType<typeof show>>) =>
      app.controls.failNext('sheets.get', {
        status: 503,
        code: 'server.busy',
      })
    const stale = () =>
      expect(screen.getByText(/最新內容沒讀到，按重新載入/)).toBeVisible()

    it('派出：狀態與動作先跟著回應，不留「草稿」的派出鈕', async () => {
      const app = await show('DRAFT')
      const person = member(app)
      fireEvent.click(screen.getByRole('button', { name: '派出' }))
      const dialog = await screen.findByRole('dialog')
      await within(dialog).findByRole('option', { name: person.name_zh })
      fireEvent.change(within(dialog).getByLabelText('派給'), {
        target: { value: person.id },
      })
      readFails(app)
      fireEvent.click(within(dialog).getByRole('button', { name: '確認派出' }))
      await screen.findByText(/最新內容沒讀到/)
      expect(screen.queryByRole('button', { name: '派出' })).toBeNull()
      expect(screen.getByRole('button', { name: '改派' })).toBeVisible()
      expect(screen.getByText(person.name_zh)).toBeVisible()
      stale()
    })

    it('改派：派給的人先換成新的', async () => {
      const app = await show('PENDING')
      const people = app.controls
        .world()
        .people.filter((p) => p.role === 'inspector')
      const person = member(app)
      const other =
        people.find((p) => p.id !== app.sheet.assignee?.id) ?? person
      vi.mocked(listProjectMembers).mockResolvedValue(
        people.map((p) => ({
          id: `m-${p.id}`,
          user_id: p.id,
          username: p.name_zh,
          role_id: 'inspector',
          role_name: '查核人員',
          name_zh: p.name_zh,
          company_id: null,
          company_name: null,
          is_active: true,
          is_effectively_active: true,
          is_deleted: false,
        })),
      )
      fireEvent.click(screen.getByRole('button', { name: '改派' }))
      const dialog = await screen.findByRole('dialog')
      await within(dialog).findByRole('option', { name: other.name_zh })
      fireEvent.change(within(dialog).getByLabelText('派給'), {
        target: { value: other.id },
      })
      readFails(app)
      fireEvent.click(within(dialog).getByRole('button', { name: '確認改派' }))
      await screen.findByText(/最新內容沒讀到/)
      expect(document.querySelector('.sheet-info')!.textContent).toContain(
        other.name_zh,
      )
      stale()
    })

    it('作廢：已作廢的狀態先出現，作廢鈕不再可按', async () => {
      const app = await show('PENDING')
      fireEvent.click(screen.getByRole('button', { name: '作廢這張單' }))
      const dialog = screen.getByRole('dialog')
      fireEvent.change(within(dialog).getByLabelText('原因（必填）'), {
        target: { value: '示範原因' },
      })
      readFails(app)
      fireEvent.click(within(dialog).getByRole('button', { name: '確認作廢' }))
      await screen.findByText(/最新內容沒讀到/)
      expect(screen.queryByRole('button', { name: '作廢這張單' })).toBeNull()
      expect(screen.getByRole('button', { name: '恢復' })).toBeVisible()
      stale()
    })

    it('恢復：恢復後的狀態先出現，恢復鈕消失', async () => {
      const app = await show('CANCELLED')
      fireEvent.click(screen.getByRole('button', { name: '恢復' }))
      const dialog = screen.getByRole('dialog')
      readFails(app)
      fireEvent.click(within(dialog).getByRole('button', { name: '確認恢復' }))
      await screen.findByText(/最新內容沒讀到/)
      expect(screen.queryByRole('button', { name: '恢復' })).toBeNull()
      stale()
    })

    it('修改內容：新名稱與新版本先出現', async () => {
      const app = await show('PENDING')
      fireEvent.click(screen.getByRole('button', { name: '修改內容' }))
      const dialog = await screen.findByRole('dialog')
      fireEvent.change(within(dialog).getByLabelText('分項名稱（必填）'), {
        target: { value: 'DEMO 先更新' },
      })
      readFails(app)
      fireEvent.click(within(dialog).getByRole('button', { name: '儲存修改' }))
      await screen.findByText(/最新內容沒讀到/)
      expect(
        screen.getByRole('heading', { name: 'DEMO 先更新' }),
      ).toBeVisible()
      stale()
    })

    it('更正基本資料：新名稱先出現，不留舊值', async () => {
      const app = await show('COMPLETED')
      fireEvent.click(screen.getByRole('button', { name: '更正基本資料' }))
      const dialog = await screen.findByRole('dialog')
      fireEvent.change(within(dialog).getByLabelText('分項名稱（必填）'), {
        target: { value: 'DEMO 先更正' },
      })
      fireEvent.change(within(dialog).getByLabelText('原因（必填）'), {
        target: { value: '示範原因' },
      })
      readFails(app)
      fireEvent.click(within(dialog).getByRole('button', { name: '確認更正' }))
      await screen.findByText(/最新內容沒讀到/)
      expect(
        screen.getByRole('heading', { name: 'DEMO 先更正' }),
      ).toBeVisible()
      stale()
    })
  })

  it('寫入請求逾時：不說成功也不說失敗，只請重新載入核對', async () => {
    const app = await show('PENDING')
    restore?.()
    restore = setSheetsTransport((async (id, args) => {
      if (id === 'sheets.cancel') throw new SheetsTimeoutError('POST')
      return app.transport(id, args)
    }) as typeof app.transport)
    fireEvent.click(screen.getByRole('button', { name: '作廢這張單' }))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('原因（必填）'), {
      target: { value: '示範原因' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: '確認作廢' }))
    await within(dialog).findByText('還不確定有沒有成功，請重新載入確認。')
    expect(screen.queryByText(/已作廢。/)).toBeNull()
    expect(within(dialog).queryByRole('alert')).toBeNull()
    const gets = () =>
      app.controls.calls.filter((c) => c.id === 'sheets.get').length
    const before = gets()
    fireEvent.click(within(dialog).getByRole('button', { name: '重新載入' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(gets()).toBeGreaterThan(before))
  })

  it('審查回歸：查閱者沒有紀錄分頁，直接開紀錄也不發請求', async () => {
    const app = await show(
      'COMPLETED',
      'viewer',
      undefined,
      'ACTIVE',
      true,
      '/log',
    )
    expect(screen.queryByRole('tab', { name: '紀錄' })).toBeNull()
    expect(
      app.controls.calls.some((call) => call.id === 'sheets.events'),
    ).toBe(false)
    expect(
      within(screen.getByRole('tabpanel')).getByRole('heading', {
        name: '檢查項目',
      }),
    ).toBeVisible()
  })

  it('409 保留更正輸入，讓使用者重新處理', async () => {
    const app = await show('COMPLETED')
    app.controls.failNext('sheets.correct_basics', {
      status: 409,
      code: 'inspection_task.invalid_transition',
    })
    fireEvent.click(screen.getByRole('button', { name: '更正基本資料' }))
    fireEvent.change(screen.getByLabelText('分項名稱（必填）'), {
      target: { value: 'DEMO 尚未送出' },
    })
    fireEvent.change(screen.getByLabelText('原因（必填）'), {
      target: { value: '示範原因' },
    })
    fireEvent.click(screen.getByRole('button', { name: '確認更正' }))
    await screen.findByText(/資料已變動或目前狀態不能操作/)
    expect(screen.getByLabelText('分項名稱（必填）')).toHaveValue(
      'DEMO 尚未送出',
    )
  })
  it('保留開始與完成人員的事件姓名', async () => {
    await show('COMPLETED', 'manager', (mock, id) => {
      const row = mock.controls.world().sheets.find((s) => s.id === id)!
      row.started_by_user = { id: 'demo-start', name_zh: 'DEMO 開始人員' }
      row.completed_by_user = { id: 'demo-end', name_zh: 'DEMO 完成人員' }
    })
    expect(screen.getByText('DEMO 開始人員')).toBeVisible()
    expect(screen.getByText('DEMO 完成人員')).toBeVisible()
  })
  it('伺服器指出欄位時就地顯示並聚焦，保留輸入', async () => {
    const app = await show('COMPLETED')
    app.controls.failNext('sheets.correct_basics', {
      status: 422,
      code: 'request.validation_failed',
      fields: [{ path: '/changes/name', code: 'field.invalid' }],
    })
    fireEvent.click(screen.getByRole('button', { name: '更正基本資料' }))
    const input = screen.getByLabelText('分項名稱（必填）')
    fireEvent.change(input, { target: { value: 'DEMO 欄位錯誤' } })
    fireEvent.change(screen.getByLabelText('原因（必填）'), {
      target: { value: '示範原因' },
    })
    fireEvent.click(screen.getByRole('button', { name: '確認更正' }))
    await screen.findByText('這個欄位不完整或格式不正確。')
    await waitFor(() => expect(input).toHaveFocus())
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveValue('DEMO 欄位錯誤')
  })
  it('缺失與處置分頁用共用元件：內業可處理缺失、新增另一處，頁首「處理缺失」捲到第一筆未改善', async () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    const app = await show('COMPLETED', 'manager', (mock, id) => {
      const world = mock.controls.world()
      const target = world.sheets.find((s) => s.id === id)!
      target.deficiency = { total: 1, open: 1 }
      world.deficiencies.set(id, [
        deficiency('d-1', target.points[0].point_id, 1, 'OPEN'),
      ])
    })
    fireEvent.click(screen.getByRole('button', { name: '處理缺失' }))
    expect(
      await screen.findByRole('button', { name: '新增另一處缺失' }),
    ).toBeVisible()
    expect(screen.getAllByRole('button', { name: '處理缺失' }).length).toBe(2)
    await waitFor(() => expect(scroll).toHaveBeenCalled())
    expect(document.getElementById('first-open-deficiency')).not.toBeNull()
    expect(app.sheet.name).toBeTruthy()
  })

  it('內業缺失卡直接顯示初查縮圖，不叫人去照片分頁', async () => {
    const evidence = await import('../../evidence/api')
    const list = vi.spyOn(evidence, 'listOfficePhotos')
    await show('COMPLETED', 'manager', (mock, id) => {
      const world = mock.controls.world()
      const target = world.sheets.find((s) => s.id === id)!
      target.deficiency = { total: 1, open: 1 }
      world.deficiencies.set(id, [
        deficiency('d-1', target.points[0].point_id, 1, 'OPEN'),
      ])
      list.mockResolvedValue({
        items: [
          {
            id: 'photo-1',
            is_overview: false,
            point_ids: [target.points[0].point_id],
            caption: 'DEMO 初查照片',
            voided_at: null,
            deleted_at: null,
            variants: { field: { sha256: 'a'.repeat(64) } },
          },
        ],
        next_cursor: null,
      } as never)
    })
    fireEvent.click(screen.getByRole('button', { name: '處理缺失' }))
    expect(
      await screen.findByRole('img', { name: 'DEMO 初查照片' }),
    ).toBeVisible()
    expect(screen.queryByText(/請至照片分頁查看/)).toBeNull()
  })

  it('結案唯讀不暗示找高權限的人就能操作', async () => {
    await show(
      'PENDING',
      'manager',
      (mock) => {
        mock.controls.setLifecycle('CLOSED')
      },
      'CLOSED',
    )
    expect(screen.getByText('專案已結案，查驗資料唯讀。')).toBeVisible()
    expect(screen.queryByText(/要作廢這張單，請找/)).toBeNull()
    expect(screen.queryByRole('button', { name: '作廢這張單' })).toBeNull()
  })
  it.each([
    [403, 'permission.denied', '沒有操作權限'],
    [404, 'resource.not_found', '找不到這張查驗單'],
    [422, 'request.validation_failed', '資料不完整或沒有變動'],
  ] as const)(
    '初載 %s 不顯示查驗資料或寫入動作',
    async (status, code, text) => {
      const app = await show(
        'PENDING',
        'manager',
        (mock) => {
          mock.controls.failNext('sheets.get', { status, code })
        },
        'ACTIVE',
        false,
      )
      await screen.findByText(new RegExp(text))
      expect(
        screen.queryByRole('heading', { name: app.sheet.name }),
      ).toBeNull()
      expect(screen.queryByRole('button', { name: '作廢這張單' })).toBeNull()
    },
  )

  it('不顯示回應中屬於其他專案的單', async () => {
    const app = await show(
      'PENDING',
      'manager',
      (mock, id) => {
        mock.controls.world().sheets.find((s) => s.id === id)!.project_id =
          '6c1f0e0a-0001-4000-8000-000000000099'
      },
      'ACTIVE',
      false,
    )
    await screen.findByText('找不到這張查驗單。')
    expect(screen.queryByRole('heading', { name: app.sheet.name })).toBeNull()
    expect(screen.queryByRole('tab')).toBeNull()
  })
  it('未完成單修改系統、預定日與批次，使用 PATCH 的欄位形狀', async () => {
    const app = await show('PENDING')
    const version = app.sheet.row_version
    const batch = app.controls.world().batches[0]
    fireEvent.click(screen.getByRole('button', { name: '修改內容' }))
    await screen.findByRole('option', { name: batch.name })
    fireEvent.change(screen.getByLabelText(/系統（必填）/), {
      target: { value: 'DEMO 更正系統' },
    })
    fireEvent.change(screen.getByLabelText('預定完成日（選填）'), {
      target: { value: '2026-12-31' },
    })
    fireEvent.change(screen.getByLabelText('批次（選填）'), {
      target: { value: batch.id },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存修改' }))
    await waitFor(() =>
      expect(app.controls.calls.some((c) => c.id === 'sheets.update')).toBe(
        true,
      ),
    )
    expect(
      app.controls.calls.find((c) => c.id === 'sheets.update')?.args.body,
    ).toEqual({
      expected_row_version: version,
      system: { name: 'DEMO 更正系統' },
      due_date: '2026-12-31',
      batch_id: batch.id,
    })
  })
})

it('照片分頁切回項目時只有一個導覽守門，不覆蓋照片編修保護', async () => {
  const evidence = await import('../../evidence/api')
  const list = vi.spyOn(evidence, 'listOfficePhotos').mockResolvedValue({
    items: [],
    next_cursor: null,
  })
  const warn = vi.spyOn(console, 'warn')
  try {
    await show('COMPLETED', 'viewer', undefined, 'ACTIVE', true, '/photos', [
      'evidence.read',
    ])
    await screen.findByText('目前沒有有效照片。')
    fireEvent.click(screen.getByRole('tab', { name: /^檢查項目/ }))
    expect(warn.mock.calls.flat().join(' ')).not.toContain(
      'A router only supports one blocker at a time',
    )
  } finally {
    warn.mockRestore()
    list.mockRestore()
  }
})

it.each(
  (['manager', 'engineer', 'inspector', 'viewer'] as const).flatMap((role) =>
    (['ACTIVE', 'CLOSED', 'ARCHIVED'] as const).map((lifecycle) => ({
      role,
      lifecycle,
      writable: role !== 'viewer' && lifecycle === 'ACTIVE',
    })),
  ),
)(
  '缺失入口依 $role／$lifecycle 顯示可做的動作',
  async ({ role, lifecycle, writable }) => {
    await show(
      'COMPLETED',
      role,
      (mock, id) => {
        const target = mock.controls.world().sheets.find((s) => s.id === id)!
        target.deficiency = { total: 1, open: 1 }
        mock.controls
          .world()
          .deficiencies.set(id, [
            deficiency('d-1', target.points[0].point_id, 1, 'OPEN'),
          ])
      },
      lifecycle,
    )
    const action = screen.getByRole('button', {
      name: writable ? '處理缺失' : '看缺失',
    })
    expect(action).toHaveClass(writable ? 'btn-primary' : 'btn-secondary')
    expect(screen.getByText('有不符合，待處理')).toBeVisible()
    fireEvent.click(action)
    expect(
      await screen.findByRole('region', { name: '缺失與處置' }),
    ).toBeVisible()
    expect(
      screen.getByRole('tab', { name: '缺失與處置（1）' }),
    ).toHaveAttribute('aria-selected', 'true')
  },
)
