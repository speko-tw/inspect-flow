import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SheetsApiError,
  currentSheetsTransport,
  setSheetsTransport,
} from '../../../sheets'
import type { Transport, EndpointId } from '../../../sheets'
import { createMockSheets } from '../../../sheets/mock'
import {
  clearPendingOpen,
  readPendingOpen,
  savePendingOpen,
} from '../../../shared/pendingOpenStorage'
import type { MockControls } from '../../../sheets/mock'
import { waitForFocus } from '../../../testing/focus'
import { ProjectLifecycleContext } from '../../projectHome/ProjectSectionShell'
import OpenSheetPage from './OpenSheetPage'

let controls: MockControls
let restore: () => void
let pid: string

beforeEach(() => {
  window.sessionStorage.clear()
  const mock = createMockSheets({ role: 'engineer' })
  controls = mock.controls
  pid = controls.world().project.id
  restore = setSheetsTransport(mock.transport)
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    async () =>
      new Response(
        JSON.stringify({
          items: controls
            .world()
            .people.filter((p) => p.role !== 'viewer')
            .map((p) => ({ ...p, username: p.name_zh, is_active: true })),
          next_cursor: null,
        }),
      ),
  )
})

afterEach(() => {
  restore()
  vi.restoreAllMocks()
})

async function open(
  from?: string,
  permission = true,
  closed = false,
  canApplyTemplates = true,
  userId = 'user-1',
) {
  const router = createMemoryRouter(
    [
      {
        path: '/projects/:projectId/sheets/new',
        element: (
          <ProjectLifecycleContext.Provider
            value={closed ? 'CLOSED' : 'ACTIVE'}
          >
            <OpenSheetPage
              viewerPermissions={permission ? ['inspection_task.create'] : []}
              canApplyTemplates={canApplyTemplates}
              userId={userId}
            />
          </ProjectLifecycleContext.Provider>
        ),
      },
      {
        path: '*',
        element: <p>離開開單頁</p>,
      },
    ],
    {
      initialEntries: [
        `/projects/${pid}/sheets/new${from ? `?from=${from}` : ''}`,
      ],
    },
  )
  const { unmount } = render(<RouterProvider router={router} />)
  if (permission && !closed)
    await screen.findByLabelText('分項名稱', { exact: false })
  return { user: userEvent.setup(), router, unmount }
}

async function fill(
  user: ReturnType<typeof userEvent.setup>,
  dispatch = true,
) {
  await user.type(
    screen.getByLabelText('分項名稱', { exact: false }),
    'DEMO 開單',
  )
  if (dispatch) {
    const person = controls.world().people.find((p) => p.role !== 'viewer')!
    await user.selectOptions(screen.getByLabelText('派給'), person.id)
  }
}

/** 位置晶片是共用 ChipFilter 的切換鈕（aria-pressed）。 */
function chip(name: string) {
  // 就地新增位置的對話框開著時背景被隱藏，仍要能找到晶片。
  return screen.getByRole('button', { name, hidden: true })
}

function calls() {
  return controls.calls.filter((c) => c.id === 'sheets.create_batch')
}

/** 用可控制的回應閘門重現等待期間繼續編輯，不依靠計時猜測。 */
function pauseEndpoint(target: EndpointId) {
  let release!: () => void
  let entered!: () => void
  const waiting = new Promise<void>((resolve) => {
    release = resolve
  })
  const called = new Promise<void>((resolve) => {
    entered = resolve
  })
  const transport = currentSheetsTransport()
  setSheetsTransport((async (id, args) => {
    if (id === target) {
      entered()
      await waiting
    }
    return transport(id, args)
  }) as Transport)
  return { release, called }
}

describe('單張開單（AC20～AC31、AC94）', () => {
  it('依類型顯示問題、進場日預設與數量單位的選填說明', async () => {
    const { user } = await open()
    expect(screen.getByRole('heading', { name: /這次查的是/ })).toBeVisible()
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Taipei',
    }).format(new Date())
    expect(screen.getByLabelText('進場日（選填）')).toHaveValue(today)
    expect(screen.getByLabelText('進貨數量（選填）')).toBeVisible()
    expect(screen.getByLabelText('單位（選填）')).toBeVisible()
    expect(screen.getByText(/不印在報告/)).toBeVisible()
    expect(screen.getByText(/每個位置各開一張/)).toBeVisible()
    expect(screen.getByLabelText(/^系統/)).toBeVisible()
    expect(screen.getByText('進料：材料或設備進場時查')).toBeVisible()
    await user.click(screen.getByRole('button', { name: '測試' }))
    expect(
      screen.getByRole('heading', {
        name: /這次查的是/,
      }),
    ).toBeVisible()
    expect(screen.getByText(/測試：試水壓、試運轉/)).toBeVisible()
    expect(screen.queryByText(/進料：材料或設備/)).toBeNull()
    expect(screen.queryByLabelText('進場日（選填）')).toBeNull()
  })

  it('選擇其他系統後才顯示輸入欄', async () => {
    const { user } = await open()
    expect(screen.queryByLabelText(/^輸入系統名稱/)).toBeNull()
    const select = screen.getByLabelText(/^系統/) as HTMLSelectElement
    const existing = [...select.options].find(
      (option) => option.value && option.value !== '__other',
    )!
    await user.selectOptions(select, '__other')
    const input = screen.getByLabelText(/^輸入系統名稱/)
    expect(input).toBeVisible()
    await user.type(input, `${existing.value} DEMO 後綴`)
    expect(input).toBeVisible()
    expect(input).toHaveValue(`${existing.value} DEMO 後綴`)
  })

  it('位置超過 24 個時先顯示 24 個，搜尋與顯示全部可用', async () => {
    const world = controls.world()
    const template = world.zones.find((zone) => zone.kind === 'ZONE')!
    for (let index = 0; index < 6; index += 1) {
      world.zones.push({
        ...template,
        id: `DEMO-ZONE-${index}`,
        name: `DEMO 新增位置 ${index + 1}`,
        floor: '10F',
      })
    }
    const { user } = await open()
    const list = document.querySelector('#open-locations')!
    expect(list.querySelectorAll('button[aria-pressed]')).toHaveLength(24)
    expect(screen.getByLabelText('搜尋位置')).toBeVisible()
    await user.click(screen.getByRole('button', { name: '顯示全部' }))
    expect(list.querySelectorAll('button[aria-pressed]')).toHaveLength(26)
    await user.type(screen.getByLabelText('搜尋位置'), '新增位置 6')
    expect(list.querySelectorAll('button[aria-pressed]')).toHaveLength(1)
    expect(chip('DEMO 新增位置 6')).toBeVisible()
  })

  it('依最近使用自動選檢查表與預設系統，直接派出且同頁顯示結果', async () => {
    const { user, router } = await open()
    const recent = controls.calls.find((c) => c.id === 'checklists.list')!
    expect(recent.args.query).toMatchObject({
      sort: 'RECENT',
      is_active: true,
    })
    expect(
      screen.getByRole('group', {
        name: '檢查表（選一張，必填）',
      }),
    ).toHaveTextContent(/目前選用[\s\S]*個檢查項目/)
    expect(screen.getByLabelText(/^系統/)).not.toHaveValue('')
    await fill(user)
    await user.click(screen.getByRole('button', { name: '建立並派出' }))
    expect(
      await screen.findByRole('region', { name: '開單結果' }),
    ).toBeVisible()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(calls()).toHaveLength(1)
    expect(calls()[0].args.idempotencyKey).toBeTruthy()
    expect(router.state.location.pathname).toBe(`/projects/${pid}/sheets/new`)
    expect(screen.getByRole('link', { name: 'DEMO 開單' })).toBeVisible()
  })

  it('草稿不用指派人，稍後再指派時派出停用', async () => {
    const { user } = await open()
    await fill(user, false)
    await user.click(screen.getByLabelText('稍後再指派（存成草稿）'))
    expect(screen.getByRole('button', { name: '建立並派出' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: '先存草稿' }))
    expect(await screen.findByText(/已存成草稿/)).toBeVisible()
    expect(calls()[0].args.body).toMatchObject({ mode: 'DRAFT' })
  })

  it('施工位置必填，兩個位置各建立一張，WHOLE 可選', async () => {
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: '施工' }))
    await fill(user)
    await user.click(screen.getByRole('button', { name: '建立並派出' }))
    expect(await screen.findByText('施工查驗至少要選一個位置。')).toBeVisible()
    await waitForFocus(() => document.getElementById('open-locations'))
    expect(calls()).toHaveLength(0)
    const zones = controls
      .world()
      .zones.filter((z) => z.is_active)
      .slice(0, 2)
    for (const zone of zones) await user.click(chip(zone.name))
    await user.click(screen.getByRole('button', { name: '建立並派出' }))
    expect(await screen.findByText(/已建立並派出 2 張/)).toBeVisible()
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })

  it('測試單可無位置，只送測試專用資料', async () => {
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: '測試' }))
    await fill(user, false)
    await user.type(screen.getByLabelText('介質（選填）'), 'DEMO 介質')
    await user.type(screen.getByLabelText('測試壓力（選填）'), '10 bar')
    await user.click(screen.getByRole('button', { name: '先存草稿' }))
    await screen.findByRole('region', { name: '開單結果' })
    expect(calls()[0].args.body).toMatchObject({
      mode: 'DRAFT',
      rows: [
        {
          inspection_type: 'TEST',
          medium: 'DEMO 介質',
          test_pressure: '10 bar',
          arrival_date: null,
          delivery_no: null,
          locations: [{ zone_id: null }],
        },
      ],
    })
  })

  it('伺服器欄位錯誤保留輸入並聚焦；同內容重試沿用冪等鍵', async () => {
    const { user } = await open()
    await fill(user)
    controls.failNext('sheets.create_batch', {
      status: 422,
      code: 'request.validation_failed',
      fields: [{ path: '/rows/0/name', code: 'field.invalid' }],
    })
    await user.click(screen.getByRole('button', { name: '建立並派出' }))
    const input = screen.getByLabelText('分項名稱', { exact: false })
    await waitFor(() => expect(input).toHaveFocus())
    expect(input).toHaveValue('DEMO 開單')
    expect(screen.getByText(/你填的內容還在/)).toBeVisible()
    await user.click(screen.getByRole('button', { name: '建立並派出' }))
    await screen.findByRole('region', { name: '開單結果' })
    expect(calls()).toHaveLength(2)
    expect(calls()[1].args.idempotencyKey).toBe(calls()[0].args.idempotencyKey)
  })

  it('成功回應遺失後重試回放同一組結果，不重複建單', async () => {
    const mock = createMockSheets({ role: 'engineer' })
    controls = mock.controls
    let lost = false
    restore()
    restore = setSheetsTransport((async (id, args) => {
      const result = await mock.transport(id, args)
      if (id === 'sheets.create_batch' && !lost) {
        lost = true
        throw new SheetsApiError(503)
      }
      return result
    }) as Transport)
    const { user } = await open()
    await fill(user)
    const before = controls.world().sheets.length
    await user.click(screen.getByRole('button', { name: '建立並派出' }))
    await screen.findByText(/還不確定有沒有建立/)
    expect(controls.world().sheets.length).toBe(before + 1)
    await user.click(screen.getByRole('button', { name: '再確認一次' }))
    await screen.findByRole('region', { name: '開單結果' })
    expect(controls.world().sheets.length).toBe(before + 1)
  })

  it('明確被拒絕後修改內容，改用新鍵', async () => {
    const { user } = await open()
    await fill(user)
    controls.failNext('sheets.create_batch', {
      status: 422,
      code: 'request.validation_failed',
      fields: [{ path: '/rows/0/name', code: 'field.invalid' }],
    })
    await user.click(screen.getByRole('button', { name: '建立並派出' }))
    await screen.findByText(/你填的內容還在/)
    await user.type(
      screen.getByLabelText('分項名稱', { exact: false }),
      ' 更正',
    )
    await user.click(screen.getByRole('button', { name: '建立並派出' }))
    await screen.findByRole('region', { name: '開單結果' })
    expect(calls()[1].args.idempotencyKey).not.toBe(
      calls()[0].args.idempotencyKey,
    )
  })

  it('同名提醒不擋單', async () => {
    const { user } = await open()
    const source =
      controls
        .world()
        .sheets.find(
          (s) => ['PENDING', 'IN_PROGRESS'].includes(s.status) && !s.zone,
        ) ?? controls.world().sheets.find((s) => s.status === 'PENDING')!
    await user.type(
      screen.getByLabelText('分項名稱', { exact: false }),
      source.name,
    )
    if (source.zone) await user.click(chip(source.zone.name))
    expect(
      await screen.findByText(/已有同名同位置、還沒做完的單/),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: '看那張單' })).toHaveAttribute(
      'href',
      `/projects/${pid}/sheets/${source.id}`,
    )
    await user.selectOptions(
      screen.getByLabelText('派給'),
      source.assignee!.id,
    )
    await user.click(screen.getByRole('button', { name: '建立並派出' }))
    expect(
      await screen.findByRole('region', { name: '開單結果' }),
    ).toBeVisible()
  })

  it('新增位置不離頁並自動選上，保留分項名稱', async () => {
    const { user, router } = await open()
    await fill(user, false)
    await user.click(screen.getByRole('button', { name: '新增位置' }))
    const dialog = screen.getByRole('dialog', { name: '新增位置' })
    await user.type(within(dialog).getByLabelText(/位置名稱/), 'DEMO 新位置')
    await user.click(within(dialog).getByRole('button', { name: '新增位置' }))
    await waitFor(() =>
      expect(chip('DEMO 新位置')).toHaveAttribute('aria-pressed', 'true'),
    )
    expect(screen.getByLabelText('分項名稱', { exact: false })).toHaveValue(
      'DEMO 開單',
    )
    expect(router.state.location.pathname).toBe(`/projects/${pid}/sheets/new`)
  })

  it('就地挑範本後選好新增檢查表', async () => {
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: '換一張' }))
    await user.click(
      screen.getByRole('button', { name: '從檢查表範本挑一份' }),
    )
    const dialog = screen.getByRole('dialog')
    const options = await within(dialog).findAllByRole('radio')
    await user.click(options[0])
    await user.click(within(dialog).getByRole('button', { name: '用這份' }))
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    )
    const apply = controls.calls.find(
      (c) => c.id === 'checklists.apply_template',
    )
    expect(apply).toBeDefined()
    expect(
      screen.getByRole('group', {
        name: '檢查表（選一張，必填）',
      }),
    ).toHaveTextContent(/目前選用[\s\S]*個檢查項目/)
  })

  it('套用範本等待期間背景停用，既有名稱仍保留', async () => {
    const { user } = await open()
    await user.type(
      screen.getByLabelText('分項名稱', { exact: false }),
      'DEMO 等待時填入',
    )
    const gate = pauseEndpoint('checklists.apply_template')
    await user.click(screen.getByRole('button', { name: '換一張' }))
    await user.click(
      screen.getByRole('button', { name: '從檢查表範本挑一份' }),
    )
    const dialog = screen.getByRole('dialog')
    await user.click((await within(dialog).findAllByRole('radio'))[0])
    await user.click(within(dialog).getByRole('button', { name: '用這份' }))
    await gate.called
    expect(
      document.getElementById('open-name')?.closest('[inert]'),
    ).not.toBeNull()
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    await act(async () => gate.release())
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    )
    expect(screen.getByLabelText('分項名稱', { exact: false })).toHaveValue(
      'DEMO 等待時填入',
    )
  })

  it('範本已新增但重讀失敗，重試只讀清單、不再次新增', async () => {
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: '換一張' }))
    await user.click(
      screen.getByRole('button', { name: '從檢查表範本挑一份' }),
    )
    const dialog = screen.getByRole('dialog')
    await user.click((await within(dialog).findAllByRole('radio'))[0])
    controls.failNext('checklists.list', { status: 503 })
    await user.click(within(dialog).getByRole('button', { name: '用這份' }))
    await screen.findByText(/檢查表已加入，清單暫時無法載入/)
    await user.click(screen.getByRole('button', { name: '重新載入並選用' }))
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    )
    expect(
      controls.calls.filter((c) => c.id === 'checklists.apply_template'),
    ).toHaveLength(1)
  })

  it('新增位置等待期間新勾的另一個位置仍保留', async () => {
    const { user } = await open()
    const gate = pauseEndpoint('zones.create')
    await user.click(screen.getByRole('button', { name: '新增位置' }))
    const dialog = screen.getByRole('dialog')
    await user.type(
      within(dialog).getByLabelText(/位置名稱/),
      'DEMO 非同步位置',
    )
    await user.click(within(dialog).getByRole('button', { name: '新增位置' }))
    await gate.called
    const existing = controls.world().zones.find((zone) => zone.is_active)!
    await user.click(chip(existing.name))
    await act(async () => gate.release())
    await waitFor(() =>
      expect(chip('DEMO 非同步位置')).toHaveAttribute('aria-pressed', 'true'),
    )
    expect(chip(existing.name)).toHaveAttribute('aria-pressed', 'true')
  })

  it('復原等待期間鎖住取消、重開與返回操作', async () => {
    const { user } = await open()
    await fill(user)
    await user.click(screen.getByRole('button', { name: '建立並派出' }))
    await screen.findByRole('region', { name: '開單結果' })
    const gate = pauseEndpoint('sheets.undo_batch')
    await user.click(screen.getByRole('button', { name: '復原這批' }))
    await user.click(screen.getByRole('button', { name: '確認復原' }))
    await gate.called
    expect(screen.getByRole('button', { name: '取消' })).toBeDisabled()
    expect(
      screen.getByRole('button', { name: '再開一張同樣的' }),
    ).toBeDisabled()
    expect(screen.getByRole('link', { name: '回查驗單清單' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    await act(async () => gate.release())
    await screen.findByText('已復原這批，沒有留下查驗單。')
  })

  it('復原必須確認，取消不刪；確認後刪掉整批', async () => {
    const { user } = await open()
    await fill(user)
    await user.click(screen.getByRole('button', { name: '建立並派出' }))
    await screen.findByRole('region', { name: '開單結果' })
    await user.click(screen.getByRole('button', { name: '復原這批' }))
    await user.click(screen.getByRole('button', { name: '取消' }))
    expect(controls.calls.some((c) => c.id === 'sheets.undo_batch')).toBe(
      false,
    )
    await user.click(screen.getByRole('button', { name: '復原這批' }))
    await user.click(screen.getByRole('button', { name: '確認復原' }))
    expect(
      await screen.findByText('已復原這批，沒有留下查驗單。'),
    ).toBeVisible()
  })

  it('復原受阻顯示原因並隱藏入口，保持結果清單', async () => {
    const { user } = await open()
    await fill(user)
    await user.click(screen.getByRole('button', { name: '建立並派出' }))
    await screen.findByRole('region', { name: '開單結果' })
    controls.failNext('sheets.undo_batch', {
      status: 409,
      code: 'inspection_task.undo_blocked',
      details: { blocked: [{ reason: 'HAS_RECORD' }] },
    })
    await user.click(screen.getByRole('button', { name: '復原這批' }))
    await user.click(screen.getByRole('button', { name: '確認復原' }))
    expect(await screen.findByText(/沒有復原任何一張/)).toBeVisible()
    expect(
      screen.queryByRole('button', { name: '復原這批' }),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'DEMO 開單' })).toBeVisible()
  })

  it('照這張再開只帶基本資料，不帶指派或結果', async () => {
    const source = controls
      .world()
      .sheets.find((s) => s.status === 'COMPLETED')!
    const { user } = await open(source.id)
    expect(screen.getByLabelText('分項名稱', { exact: false })).toHaveValue(
      source.name,
    )
    expect(screen.getByLabelText('派給')).toHaveValue('')
    await user.click(screen.getByRole('button', { name: '先存草稿' }))
    await screen.findByRole('region', { name: '開單結果' })
    expect(calls()[0].args.body).toMatchObject({
      rows: [{ from_task_id: source.id }],
    })
    const created = controls.world().sheets.at(-1)!
    expect(created.assignee).toBeNull()
    expect(controls.world().results.get(created.id) ?? []).toEqual([])
  })

  it('照無位置的進料單再開，保留數量；新增位置只產生一個位置', async () => {
    const source = controls
      .world()
      .sheets.find((sheet) => sheet.inspection_type === 'INTAKE')!
    source.zone = null
    source.intake = {
      arrival_date: null,
      delivery_no: 'DEMO-001',
      storage_location: null,
      received_qty: '12',
      received_qty_unit: '組',
    }
    const { user } = await open(source.id)
    expect(screen.getByLabelText('進貨數量（選填）')).toHaveValue('12')
    await user.click(screen.getByRole('button', { name: '新增位置' }))
    const dialog = screen.getByRole('dialog')
    await user.type(within(dialog).getByLabelText(/位置名稱/), 'DEMO 接續位置')
    await user.click(within(dialog).getByRole('button', { name: '新增位置' }))
    await waitFor(() =>
      expect(chip('DEMO 接續位置')).toHaveAttribute('aria-pressed', 'true'),
    )
    await user.click(screen.getByRole('button', { name: '先存草稿' }))
    await screen.findByRole('region', { name: '開單結果' })
    const body = calls()[0].args.body as { rows: { locations: unknown[] }[] }
    expect(body.rows[0].locations).toHaveLength(1)
    expect(body.rows[0].locations[0]).toMatchObject({ received_qty: '12' })
  })

  it('無權限或結案專案不載入開單資料', async () => {
    await open(undefined, false)
    expect(screen.getByText(/目前無法開單/)).toBeVisible()
    expect(controls.calls).toHaveLength(0)
  })

  it('結案專案禁止開單', async () => {
    await open(undefined, true, true)
    expect(screen.getByText(/目前無法開單/)).toBeVisible()
    expect(controls.calls).toHaveLength(0)
  })

  it('取消離開先提示，繼續編輯不丟輸入', async () => {
    const { user } = await open()
    await fill(user, false)
    await user.click(screen.getByRole('link', { name: '取消' }))
    expect(await screen.findByText('有尚未儲存的變更')).toBeVisible()
    await user.click(screen.getByRole('button', { name: '繼續編輯' }))
    expect(screen.getByLabelText('分項名稱', { exact: false })).toHaveValue(
      'DEMO 開單',
    )
  })

  describe('就地新增位置的未儲存輸入', () => {
    async function openZoneDialog() {
      const result = await open()
      await result.user.click(screen.getByRole('button', { name: '新增位置' }))
      const dialog = screen.getByRole('dialog', { name: '新增位置' })
      return { ...result, dialog }
    }

    it('主表單沒改、只填位置名稱時離開先提示', async () => {
      const { user, router, dialog } = await openZoneDialog()
      await user.type(within(dialog).getByLabelText(/位置名稱/), 'DEMO 新位置')
      await act(() => router.navigate(`/projects/${pid}/sheets`))
      expect(await screen.findByText('有尚未儲存的變更')).toBeVisible()
      expect(screen.queryByText('離開開單頁')).toBeNull()
    })

    it('主表單沒改、只填樓層時離開先提示', async () => {
      const { user, router, dialog } = await openZoneDialog()
      await user.type(within(dialog).getByLabelText(/樓層/), '3F')
      await act(() => router.navigate(`/projects/${pid}/sheets`))
      expect(await screen.findByText('有尚未儲存的變更')).toBeVisible()
    })

    it('什麼都沒填就離開不提示；取消後輸入清除也不提示', async () => {
      const { user, router, dialog } = await openZoneDialog()
      await user.type(within(dialog).getByLabelText(/位置名稱/), 'DEMO 新位置')
      await user.click(within(dialog).getByRole('button', { name: '取消' }))
      await act(() => router.navigate(`/projects/${pid}/sheets`))
      expect(await screen.findByText('離開開單頁')).toBeVisible()
    })

    it('成功新增後輸入已清除，離開不提示', async () => {
      const { user, router, dialog } = await openZoneDialog()
      await user.type(within(dialog).getByLabelText(/位置名稱/), 'DEMO 新位置')
      await user.click(
        within(dialog).getByRole('button', { name: '新增位置' }),
      )
      await waitFor(() =>
        expect(chip('DEMO 新位置')).toHaveAttribute('aria-pressed', 'true'),
      )
      // 新勾的位置讓主表單有改動，先還原再驗證只有位置輸入不再擋。
      await user.click(chip('DEMO 新位置'))
      await act(() => router.navigate(`/projects/${pid}/sheets`))
      expect(await screen.findByText('離開開單頁')).toBeVisible()
    })
  })

  it('沒有套用範本權限時不顯示挑範本入口', async () => {
    const { user } = await open(undefined, true, false, false)
    await user.click(screen.getByRole('button', { name: '換一張' }))
    expect(
      screen.queryByRole('button', { name: '從檢查表範本挑一份' }),
    ).toBeNull()
    expect(
      screen.getByRole('link', { name: '自己建立新的檢查表' }),
    ).toBeVisible()
  })

  it('連線中斷時不說沒有建立，並沿用同一把冪等鍵重試', async () => {
    controls.failNext('sheets.create_batch', { status: 503 })
    const { user } = await open()
    await fill(user)
    await user.click(screen.getByRole('button', { name: '建立並派出' }))
    expect(
      await screen.findByText(/按「再確認一次」，不會重複開單/),
    ).toBeVisible()
    expect(screen.queryByText(/沒有建立任何一張單/)).toBeNull()
    await user.click(screen.getByRole('button', { name: '再確認一次' }))
    await screen.findByRole('region', { name: '開單結果' })
    expect(calls()[1].args.idempotencyKey).toBe(calls()[0].args.idempotencyKey)
  })

  it('位置說明在標題下面', async () => {
    await open()
    const legend = screen.getByText(/^位置（選填）$/)
    const hint = screen.getByText('可多選，每個位置各開一張查驗單。')
    expect(legend.closest('fieldset')).toBe(hint.closest('fieldset'))
    expect(
      legend.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('原則 8／10：返回用共用連結，沒有資料的欄位不顯示', async () => {
    const { user } = await open()
    const back = screen.getByRole('link', { name: '返回查驗單清單' })
    expect(back).toHaveClass('back-link')
    expect(screen.queryByText(/無位置|尚未填寫/)).toBeNull()
    // F17 的日期空值提示是裝飾；其他空資料仍不得冒出未設定文字。
    for (const hint of screen.queryAllByText(/未設定/)) {
      expect(hint).toHaveAttribute('aria-hidden', 'true')
    }
    await user.type(
      screen.getByLabelText('分項名稱', { exact: false }),
      'DEMO 預覽',
    )
    const zones = controls.world().zones
    await user.click(chip(zones[0].name))
    await user.click(chip(zones[1].name))
    // 摘要永遠一行：多個位置只寫個數，按鈕位置才不會跟著張數移動。
    expect(screen.getByText(/DEMO 預覽｜.*｜2 個位置/)).toBeVisible()
    expect(
      screen.getByRole('heading', { name: /將建立 2 張查驗單/ }),
    ).toBeVisible()
  })

  it('原則 3：選中的檢查表與位置有勾號標記', async () => {
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: '換一張' }))
    const checklist = screen
      .getAllByRole('radio', { name: /檢查表/ })
      .find((radio) => (radio as HTMLInputElement).checked)
    expect(checklist?.closest('label')).toHaveClass('tpl-radio-option')
    expect(
      within(checklist!.closest('label')!).getByText('✓'),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '關閉' }))
    const zone = controls.world().zones[0]
    await user.click(chip(zone.name))
    expect(chip(zone.name)).toHaveAttribute('aria-pressed', 'true')
  })

  describe('照這張再開：來源單已刪除', () => {
    function removeSource(id: string) {
      const world = controls.world()
      world.sheets = world.sheets.filter((sheet) => sheet.id !== id)
    }

    it.each([
      ['先存草稿', false],
      ['建立並派出', true],
    ])(
      '%s：就近說明，按「保留內容，另外開一張」後可重送',
      async (label, dispatch) => {
        const source = controls
          .world()
          .sheets.find((s) => s.status === 'COMPLETED')!
        const { user } = await open(source.id)
        if (dispatch) {
          const person = controls
            .world()
            .people.find((p) => p.role !== 'viewer')!
          await user.selectOptions(screen.getByLabelText('派給'), person.id)
        }
        removeSource(source.id)
        await user.click(screen.getByRole('button', { name: label }))
        expect(await screen.findByText(/原本那張單已經刪除/)).toBeVisible()
        expect(screen.queryByText(/沒有建立任何一張單/)).toBeNull()
        expect(
          screen.getByLabelText('分項名稱', { exact: false }),
        ).toHaveValue(source.name)
        await user.click(
          screen.getByRole('button', { name: '保留內容，另外開一張' }),
        )
        expect(screen.queryByText(/原本那張單已經刪除/)).toBeNull()
        await user.click(screen.getByRole('button', { name: label }))
        await screen.findByRole('region', { name: '開單結果' })
        expect(calls()).toHaveLength(2)
        expect(calls()[1].args.body).toMatchObject({
          rows: [{ from_task_id: null }],
        })
        expect(calls()[1].args.idempotencyKey).not.toBe(
          calls()[0].args.idempotencyKey,
        )
      },
    )

    it('模擬後端的欄位錯誤路徑 /rows/0/from_task_id 也走同一條', async () => {
      const source = controls
        .world()
        .sheets.find((s) => s.status === 'COMPLETED')!
      const { user } = await open(source.id)
      controls.failNext('sheets.create_batch', {
        status: 422,
        code: 'request.validation_failed',
        fields: [{ path: '/rows/0/from_task_id', code: 'field.invalid' }],
      })
      await user.click(screen.getByRole('button', { name: '先存草稿' }))
      expect(await screen.findByText(/原本那張單已經刪除/)).toBeVisible()
    })
  })

  describe('錯誤路徑掃描：每一種都有出口', () => {
    it('對不到欄位的錯誤列在送出鈕上方', async () => {
      const { user } = await open()
      await fill(user)
      controls.failNext('sheets.create_batch', {
        status: 422,
        code: 'request.validation_failed',
        fields: [{ path: '/rows/0/inspection_type', code: 'field.invalid' }],
      })
      await user.click(screen.getByRole('button', { name: '建立並派出' }))
      expect(await screen.findByText(/送出的內容有誤/)).toBeVisible()
      expect(screen.getByText(/依下方說明處理/)).toBeVisible()
    })

    it.each([
      ['project_inspection_item.inactive', 409, /已停用/],
      ['inspection_task.idempotency_conflict', 409, /請再送一次/],
      ['inspection_task.open_request_undone', 409, /已經復原/],
      ['inspection_task.batch_too_large', 422, /請減少位置/],
      ['auth.forbidden', 403, /沒有開單的權限/],
    ])('%s 顯示原因，保留輸入', async (code, status, text) => {
      const { user } = await open()
      await fill(user)
      controls.failNext('sheets.create_batch', { status, code })
      await user.click(screen.getByRole('button', { name: '建立並派出' }))
      expect(await screen.findByText(text)).toBeVisible()
      expect(screen.getByLabelText('分項名稱', { exact: false })).toHaveValue(
        'DEMO 開單',
      )
    })

    it('冪等鍵被佔用時換新鍵再送一次，不叫人重新整理', async () => {
      const { user } = await open()
      await fill(user)
      controls.failNext('sheets.create_batch', {
        status: 409,
        code: 'inspection_task.idempotency_conflict',
      })
      await user.click(screen.getByRole('button', { name: '建立並派出' }))
      expect(await screen.findByText(/請再送一次/)).toBeVisible()
      expect(screen.queryByText(/重新整理/)).toBeNull()
      await user.click(screen.getByRole('button', { name: '建立並派出' }))
      await screen.findByRole('region', { name: '開單結果' })
      expect(calls()).toHaveLength(2)
      expect(calls()[1].args.idempotencyKey).not.toBe(
        calls()[0].args.idempotencyKey,
      )
    })

    it('401（登入逾時）不算明確被拒絕：保留暫存，重新登入後再確認只有一批', async () => {
      const first = await open()
      await fill(first.user)
      const before = controls.world().sheets.length
      controls.failNext('sheets.create_batch', {
        status: 401,
        code: 'auth.unauthenticated',
      })
      await first.user.click(
        screen.getByRole('button', { name: '建立並派出' }),
      )
      expect(await screen.findByText(/還不確定有沒有建立/)).toBeVisible()
      expect(screen.queryByText(/沒有建立任何一張單/)).toBeNull()
      expect(readPendingOpen(pid, 'user-1')).not.toBeNull()
      // 重新登入（同一個人）後回到這頁：仍是未知狀態。
      first.unmount()
      const second = await open()
      await second.user.click(
        await screen.findByRole('button', { name: '再確認一次' }),
      )
      await screen.findByRole('region', { name: '開單結果' })
      expect(controls.world().sheets.length).toBe(before + 1)
    })

    it.each([408, 429])('%i 也是結果未知，保留暫存', async (status) => {
      const { user } = await open()
      await fill(user)
      controls.failNext('sheets.create_batch', { status, code: 'x' })
      await user.click(screen.getByRole('button', { name: '建立並派出' }))
      expect(await screen.findByText(/還不確定有沒有建立/)).toBeVisible()
      expect(readPendingOpen(pid, 'user-1')).not.toBeNull()
    })

    it('換人登入看不到上一個人的未確認內容，並清掉它', async () => {
      const first = await open()
      await fill(first.user)
      controls.failNext('sheets.create_batch', { status: 503 })
      await first.user.click(
        screen.getByRole('button', { name: '建立並派出' }),
      )
      await screen.findByText(/還不確定有沒有建立/)
      first.unmount()
      await open(undefined, true, false, true, 'user-2')
      expect(screen.queryByText(/還不確定有沒有建立/)).toBeNull()
      expect(screen.getByLabelText('分項名稱', { exact: false })).toHaveValue(
        '',
      )
      expect(screen.getByRole('button', { name: '建立並派出' })).toBeVisible()
      expect(readPendingOpen(pid, 'user-1')).toBeNull()
    })

    it('逾時（SheetsTimeoutError）說還不確定，重送沿用同一把冪等鍵', async () => {
      const mock = createMockSheets({ role: 'engineer' })
      controls = mock.controls
      let timedOut = false
      restore()
      restore = setSheetsTransport((async (id, args) => {
        if (id === 'sheets.create_batch' && !timedOut) {
          timedOut = true
          throw Object.assign(new Error('Sheets request timed out'), {
            name: 'SheetsTimeoutError',
          })
        }
        return mock.transport(id, args)
      }) as Transport)
      const { user } = await open()
      await fill(user)
      await user.click(screen.getByRole('button', { name: '建立並派出' }))
      expect(await screen.findByText(/還不確定有沒有建立/)).toBeVisible()
      expect(screen.queryByText(/沒有建立任何一張單/)).toBeNull()
      await user.click(screen.getByRole('button', { name: '再確認一次' }))
      await screen.findByRole('region', { name: '開單結果' })
      expect(calls()).toHaveLength(1)
    })
  })

  describe('結果未知：先核對，不得換內容再送', () => {
    type Step = 'commit-then-timeout' | 'timeout' | 'commit-then-corrupt'
    /** 依序決定每次 create_batch 的遭遇；用完就正常放行。 */
    function flaky(plan: Step[]) {
      const mock = createMockSheets({ role: 'engineer' })
      controls = mock.controls
      pid = controls.world().project.id
      const queue = [...plan]
      const seen: string[] = []
      restore()
      restore = setSheetsTransport((async (id, args) => {
        if (id !== 'sheets.create_batch') return mock.transport(id, args)
        seen.push(String(args.idempotencyKey))
        const step = queue.shift()
        if (step === 'timeout')
          throw Object.assign(new Error('Sheets request timed out'), {
            name: 'SheetsTimeoutError',
          })
        const result = await mock.transport(id, args)
        if (step === 'commit-then-timeout')
          throw Object.assign(new Error('Sheets request timed out'), {
            name: 'SheetsTimeoutError',
          })
        if (step === 'commit-then-corrupt') throw new SheetsApiError(201)
        return result
      }) as Transport)
      return seen
    }
    const created = () => controls.world().sheets.length

    it('已提交但回應逾時：表單鎖住，不能改名稱或切模式，核對後只有一批', async () => {
      flaky(['commit-then-timeout'])
      const { user } = await open()
      await fill(user)
      const before = created()
      await user.click(screen.getByRole('button', { name: '建立並派出' }))
      expect(await screen.findByText(/還不確定有沒有建立/)).toBeVisible()
      // 內容、模式都不能換：表單 inert，只剩核對與回清單。
      expect(
        document.querySelector('fieldset:disabled #open-name'),
      ).not.toBeNull()
      expect(screen.queryByRole('button', { name: '先存草稿' })).toBeNull()
      expect(screen.queryByRole('button', { name: '建立並派出' })).toBeNull()
      expect(screen.getByRole('link', { name: '回清單看看' })).toBeVisible()
      expect(created()).toBe(before + 1)
      await user.click(screen.getByRole('button', { name: '再確認一次' }))
      await screen.findByRole('region', { name: '開單結果' })
      expect(created()).toBe(before + 1)
      expect(calls()).toHaveLength(2)
      expect(calls()[1].args.idempotencyKey).toBe(
        calls()[0].args.idempotencyKey,
      )
      expect(calls()[1].args.body).toEqual(calls()[0].args.body)
    })

    it('成功回應（201）本文損毀：不說沒有建立，核對後只有一批', async () => {
      flaky(['commit-then-corrupt'])
      const { user } = await open()
      await fill(user)
      const before = created()
      await user.click(screen.getByRole('button', { name: '先存草稿' }))
      expect(await screen.findByText(/還不確定有沒有建立/)).toBeVisible()
      expect(screen.queryByText(/沒有建立任何一張單/)).toBeNull()
      await user.click(screen.getByRole('button', { name: '再確認一次' }))
      await screen.findByRole('region', { name: '開單結果' })
      expect(created()).toBe(before + 1)
    })

    it('核對時被明確拒絕（4xx）：解鎖表單，照一般錯誤處理', async () => {
      flaky(['timeout'])
      const { user } = await open()
      await fill(user)
      await user.click(screen.getByRole('button', { name: '建立並派出' }))
      await screen.findByText(/還不確定有沒有建立/)
      controls.failNext('sheets.create_batch', {
        status: 422,
        code: 'request.validation_failed',
        fields: [{ path: '/rows/0/name', code: 'field.invalid' }],
      })
      await user.click(screen.getByRole('button', { name: '再確認一次' }))
      expect(await screen.findByText(/你填的內容還在/)).toBeVisible()
      expect(document.querySelector('fieldset:disabled #open-name')).toBeNull()
      expect(screen.getByRole('button', { name: '建立並派出' })).toBeVisible()
      expect(screen.queryByRole('button', { name: '再確認一次' })).toBeNull()
    })

    it('已提交但逾時 → 重新整理 → 再確認：伺服器端只有一批', async () => {
      flaky(['commit-then-timeout'])
      const first = await open()
      await fill(first.user)
      const before = created()
      await first.user.click(
        screen.getByRole('button', { name: '建立並派出' }),
      )
      await screen.findByText(/還不確定有沒有建立/)
      expect(readPendingOpen(pid, 'user-1')).not.toBeNull()
      // 重新整理：整個畫面重來，只剩 sessionStorage。
      first.unmount()
      const second = await open()
      expect(await screen.findByText(/還不確定有沒有建立/)).toBeVisible()
      expect(screen.queryByRole('button', { name: '建立並派出' })).toBeNull()
      expect(screen.getByLabelText('分項名稱', { exact: false })).toHaveValue(
        'DEMO 開單',
      )
      await second.user.click(
        screen.getByRole('button', { name: '再確認一次' }),
      )
      await screen.findByRole('region', { name: '開單結果' })
      expect(created()).toBe(before + 1)
      expect(calls()[1].args.idempotencyKey).toBe(
        calls()[0].args.idempotencyKey,
      )
      expect(readPendingOpen(pid, 'user-1')).toBeNull()
    })

    it('被明確拒絕（4xx）後重新整理，不會再出現未知狀態', async () => {
      const first = await open()
      await fill(first.user)
      controls.failNext('sheets.create_batch', {
        status: 422,
        code: 'request.validation_failed',
        fields: [{ path: '/rows/0/name', code: 'field.invalid' }],
      })
      await first.user.click(
        screen.getByRole('button', { name: '建立並派出' }),
      )
      await screen.findByText(/你填的內容還在/)
      expect(readPendingOpen(pid, 'user-1')).toBeNull()
      first.unmount()
      await open()
      expect(screen.queryByText(/還不確定有沒有建立/)).toBeNull()
      expect(screen.getByRole('button', { name: '建立並派出' })).toBeVisible()
    })

    it('別的專案的暫存不影響這個專案，過期的也不用', () => {
      savePendingOpen({
        projectId: 'other-project',
        userId: 'user-1',
        mode: 'DRAFT',
        body: { mode: 'DRAFT', rows: [] },
        form: {},
        key: 'k1',
        savedAt: Date.now(),
      })
      expect(readPendingOpen('this-project', 'user-1')).toBeNull()
      expect(readPendingOpen('other-project', 'user-1')).not.toBeNull()
      expect(
        readPendingOpen(
          'other-project',
          'user-1',
          Date.now() + 25 * 3600 * 1000,
        ),
      ).toBeNull()
      clearPendingOpen('other-project')
      expect(readPendingOpen('other-project', 'user-1')).toBeNull()
    })

    it('sessionStorage 不能用時不壞，退回現行行為', async () => {
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('quota')
      })
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('denied')
      })
      const { user } = await open()
      await fill(user)
      await user.click(screen.getByRole('button', { name: '建立並派出' }))
      await screen.findByRole('region', { name: '開單結果' })
    })

    it('「我確定沒有要這批，重新填」先說明可能已建立，確認後才清除', async () => {
      flaky(['commit-then-timeout'])
      const first = await open()
      await fill(first.user)
      await first.user.click(
        screen.getByRole('button', { name: '建立並派出' }),
      )
      await screen.findByText(/還不確定有沒有建立/)
      await first.user.click(
        screen.getByRole('button', { name: '我確定沒有要這批，重新填' }),
      )
      expect(await screen.findByText(/請先到查驗單清單看看/)).toBeVisible()
      expect(readPendingOpen(pid, 'user-1')).not.toBeNull()
      await first.user.click(
        screen.getByRole('button', { name: '丟掉這批，重新填' }),
      )
      expect(readPendingOpen(pid, 'user-1')).toBeNull()
      expect(screen.getByLabelText('分項名稱', { exact: false })).toHaveValue(
        '',
      )
      expect(screen.getByRole('button', { name: '建立並派出' })).toBeVisible()
    })

    it('未知狀態：表單看得出已鎖住，上方說明改成下一步按再確認', async () => {
      flaky(['timeout'])
      const { user } = await open()
      await fill(user)
      await user.click(screen.getByRole('button', { name: '建立並派出' }))
      await screen.findByText(/還不確定有沒有建立/)
      expect(
        screen.getByText('已送出，下一步：按「再確認一次」'),
      ).toBeVisible()
      expect(screen.queryByText(/共三段/)).toBeNull()
      expect(
        screen.getByRole('heading', { name: /查什麼.*已鎖住/ }),
      ).toBeVisible()
      expect(
        document.querySelector('fieldset:disabled #open-name'),
      ).not.toBeNull()
      // 三短句分行，句間沒有多餘空格。
      expect(
        screen.getByText('內容先鎖住；要離開請先到清單看有沒有這張單。'),
      ).toBeVisible()
    })

    it('最後防線：丟棄後重填同名稱同位置，一定看到既有那張單與連結', async () => {
      flaky(['commit-then-timeout'])
      const first = await open()
      await fill(first.user)
      const zone = controls.world().zones[0]
      await first.user.click(chip(zone.name))
      await first.user.click(
        screen.getByRole('button', { name: '建立並派出' }),
      )
      await screen.findByText(/還不確定有沒有建立/)
      await first.user.click(
        screen.getByRole('button', { name: '我確定沒有要這批，重新填' }),
      )
      expect(
        await screen.findByText(/可以在那張單按復原或刪除草稿/),
      ).toBeVisible()
      await first.user.click(
        screen.getByRole('button', { name: '丟掉這批，重新填' }),
      )
      await first.user.type(
        screen.getByLabelText('分項名稱', { exact: false }),
        'DEMO 開單',
      )
      await first.user.click(chip(zone.name))
      const created = controls.world().sheets.at(-1)!
      expect(
        await screen.findByText(/已有同名同位置、還沒做完的單/),
      ).toBeVisible()
      expect(screen.getByRole('link', { name: '看那張單' })).toHaveAttribute(
        'href',
        `/projects/${pid}/sheets/${created.id}`,
      )
      expect(screen.getByText(/\d{4}\/\d{2}\/\d{2}/)).toBeVisible()
    })

    it('最後防線：重複檢查失敗要說「沒辦法確認有沒有重複」，不得靜默', async () => {
      const { user } = await open()
      controls.failNext('sheets.check_duplicates', { status: 500 })
      await user.type(
        screen.getByLabelText('分項名稱', { exact: false }),
        'DEMO 檢查失敗',
      )
      expect(await screen.findByText(/沒辦法確認有沒有重複/)).toBeVisible()
    })

    it('核對仍沒有回應：維持鎖住，可再按，也能先回清單', async () => {
      const seen = flaky(['timeout', 'timeout', 'commit-then-timeout'])
      const { user } = await open()
      await fill(user)
      const before = created()
      await user.click(screen.getByRole('button', { name: '建立並派出' }))
      await screen.findByText(/還不確定有沒有建立/)
      await user.click(screen.getByRole('button', { name: '再確認一次' }))
      await waitFor(() => expect(seen).toHaveLength(2))
      expect(screen.getByRole('button', { name: '再確認一次' })).toBeVisible()
      expect(
        document.querySelector('fieldset:disabled #open-name'),
      ).not.toBeNull()
      await user.click(screen.getByRole('button', { name: '再確認一次' }))
      await waitFor(() => expect(seen).toHaveLength(3))
      await user.click(screen.getByRole('button', { name: '再確認一次' }))
      await screen.findByRole('region', { name: '開單結果' })
      expect(created()).toBe(before + 1)
      expect(new Set(seen).size).toBe(1)
    })
  })
})

it('#1305：使用者先選系統再改類型，系統保留', async () => {
  const { user } = await open()
  const system = screen.getByRole('combobox', {
    name: /^系統/,
  }) as HTMLSelectElement
  const option = Array.from(system.options).find(
    (item) => item.value && item.value !== '__other',
  )!
  await user.selectOptions(system, option.value)
  await user.click(screen.getByRole('button', { name: '測試' }))
  expect(system).toHaveValue(option.value)
})
