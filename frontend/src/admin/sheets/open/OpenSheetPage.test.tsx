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
import type { MockControls } from '../../../sheets/mock'
import { waitForFocus } from '../../../testing/focus'
import { ProjectLifecycleContext } from '../../projectHome/ProjectSectionShell'
import OpenSheetPage from './OpenSheetPage'

let controls: MockControls
let restore: () => void
let pid: string

beforeEach(() => {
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
  render(<RouterProvider router={router} />)
  if (permission && !closed)
    await screen.findByLabelText('分項名稱', { exact: false })
  return { user: userEvent.setup(), router }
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
      document.querySelector('input[name="checklist"]:checked'),
    ).not.toBeNull()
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
    await screen.findByText(/你填的內容還在/)
    expect(controls.world().sheets.length).toBe(before + 1)
    await user.click(screen.getByRole('button', { name: '建立並派出' }))
    await screen.findByRole('region', { name: '開單結果' })
    expect(controls.world().sheets.length).toBe(before + 1)
  })

  it('修改失敗內容後改用新鍵', async () => {
    const { user } = await open()
    await fill(user)
    controls.failNext('sheets.create_batch', { status: 503 })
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
    expect(await screen.findByText(/同名同位置的單還沒做完/)).toBeVisible()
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
    await user.click(
      screen.getByRole('button', { name: '從檢查表範本挑一份' }),
    )
    const dialog = screen.getByRole('dialog')
    const options = await within(dialog).findAllByRole('radio')
    await user.click(options[0])
    await user.click(
      within(dialog).getByRole('button', { name: '加入並選用' }),
    )
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    )
    const apply = controls.calls.find(
      (c) => c.id === 'checklists.apply_template',
    )
    expect(apply).toBeDefined()
    expect(
      document.querySelector('input[name="checklist"]:checked'),
    ).not.toBeNull()
  })

  it('套用範本等待期間後填的名稱仍保留', async () => {
    const { user } = await open()
    const gate = pauseEndpoint('checklists.apply_template')
    await user.click(
      screen.getByRole('button', { name: '從檢查表範本挑一份' }),
    )
    const dialog = screen.getByRole('dialog')
    await user.click((await within(dialog).findAllByRole('radio'))[0])
    await user.click(
      within(dialog).getByRole('button', { name: '加入並選用' }),
    )
    await gate.called
    await user.type(
      screen.getByLabelText('分項名稱', { exact: false }),
      'DEMO 等待時填入',
    )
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
    await user.click(
      screen.getByRole('button', { name: '從檢查表範本挑一份' }),
    )
    const dialog = screen.getByRole('dialog')
    await user.click((await within(dialog).findAllByRole('radio'))[0])
    controls.failNext('checklists.list', { status: 503 })
    await user.click(
      within(dialog).getByRole('button', { name: '加入並選用' }),
    )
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
    await open(undefined, true, false, false)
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
      await screen.findByText(/請先不要改內容，直接再按一次，不會重複建立/),
    ).toBeVisible()
    expect(screen.queryByText(/沒有建立任何一張單/)).toBeNull()
    await user.click(screen.getByRole('button', { name: '建立並派出' }))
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
    expect(screen.queryByText(/無位置|未設定|尚未填寫/)).toBeNull()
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
    const checklist = screen
      .getAllByRole('radio', { name: /檢查表/ })
      .find((radio) => (radio as HTMLInputElement).checked)
    expect(checklist?.closest('label')).toHaveClass('tpl-radio-option')
    expect(
      within(checklist!.closest('label')!).getByText('✓'),
    ).toBeInTheDocument()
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

    it('401 交給全站的登入逾時處理，本頁不再說，輸入保留', async () => {
      const { user } = await open()
      await fill(user)
      controls.failNext('sheets.create_batch', {
        status: 401,
        code: 'auth.unauthenticated',
      })
      await user.click(screen.getByRole('button', { name: '建立並派出' }))
      await waitFor(() => expect(calls()).toHaveLength(1))
      expect(screen.queryByText(/沒有建立任何一張單/)).toBeNull()
      expect(screen.queryByText(/沒有開單的權限/)).toBeNull()
      expect(screen.getByLabelText('分項名稱', { exact: false })).toHaveValue(
        'DEMO 開單',
      )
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
      await user.click(screen.getByRole('button', { name: '建立並派出' }))
      await screen.findByRole('region', { name: '開單結果' })
      expect(calls()).toHaveLength(1)
    })
  })
})
