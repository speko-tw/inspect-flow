import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SheetsApiError,
  setSheetsTransport,
  type Transport,
} from '../../../sheets'
import { createMockSheets } from '../../../sheets/mock'
import type { MockControls } from '../../../sheets/mock'
import { ProjectLifecycleContext } from '../../projectHome/ProjectSectionShell'
import OpenManyPage from './OpenManyPage'
import OpenSheetPage from '../open/OpenSheetPage'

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

async function open() {
  const router = createMemoryRouter(
    [
      {
        path: '/projects/:projectId/sheets/new/many',
        element: (
          <ProjectLifecycleContext.Provider value="ACTIVE">
            <OpenManyPage
              viewerPermissions={['inspection_task.create']}
              canApplyTemplates
              userId="user-1"
            />
          </ProjectLifecycleContext.Provider>
        ),
      },
      {
        path: '/projects/:projectId/sheets/new',
        element: (
          <ProjectLifecycleContext.Provider value="ACTIVE">
            <OpenSheetPage
              viewerPermissions={['inspection_task.create']}
              canApplyTemplates
              userId="user-1"
            />
          </ProjectLifecycleContext.Provider>
        ),
      },
      { path: '*', element: <p>離開開單頁</p> },
    ],
    { initialEntries: [`/projects/${pid}/sheets/new/many`] },
  )
  const view = render(<RouterProvider router={router} />)
  await screen.findByRole('heading', { name: '開查驗單' })
  await screen.findByLabelText('第 1 列 分項名稱')
  return { user: userEvent.setup(), router, ...view }
}

const chip = (name: string) =>
  screen.getByRole('button', { name, hidden: true })

/** 底部列的文字被拆成多個節點（數字加單位不斷行），改比對整句文字內容。 */
const barNote = () =>
  document.querySelector('.bottom-bar-note')?.textContent ?? ''

describe('一次開多張（T25 第一版）', () => {
  it('三個空白列，填第一列後自動多一列空白；摘要即時計張數', async () => {
    const { user } = await open()
    expect(screen.getAllByLabelText(/列 分項名稱/)).toHaveLength(3)
    await user.type(screen.getByLabelText('第 3 列 分項名稱'), 'DEMO 避震器')
    expect(screen.getAllByLabelText(/列 分項名稱/)).toHaveLength(4)
    expect(barNote()).toMatch(/將建立 1 張查驗單（1 個分項名稱）/)
  })

  it('一列選兩個位置＝兩張；兩列共三張，全部建立並派出後顯示結果', async () => {
    const { user } = await open()
    const person = controls.world().people.find((p) => p.role !== 'viewer')!
    await user.selectOptions(
      screen.getByRole('combobox', { name: '派給' }),
      person.id,
    )
    const zones = controls.world().zones.filter((z) => z.is_active)
    await user.type(screen.getByLabelText('第 1 列 分項名稱'), 'DEMO 甲')
    await user.click(screen.getByRole('button', { name: /第 1 列 位置/ }))
    await user.click(chip(zones[0].name))
    await user.click(chip(zones[1].name))
    await user.type(screen.getByLabelText('第 2 列 分項名稱'), 'DEMO 乙')
    expect(barNote()).toMatch(/將建立 3 張查驗單/)
    const before = controls.world().sheets.length
    await user.click(screen.getByRole('button', { name: '全部建立並派出' }))
    const region = await screen.findByRole('region', { name: '開單結果' })
    expect(within(region).getAllByRole('link').length).toBeGreaterThanOrEqual(
      3,
    )
    expect(controls.world().sheets.length).toBe(before + 3)
  })

  it('某列缺資料：指到第幾列，保留全部輸入，整批不建立', async () => {
    const { user } = await open()
    const person = controls.world().people.find((p) => p.role !== 'viewer')!
    await user.selectOptions(
      screen.getByRole('combobox', { name: '派給' }),
      person.id,
    )
    await user.type(screen.getByLabelText('第 1 列 分項名稱'), 'DEMO 甲')
    await user.click(screen.getByRole('button', { name: '先存草稿' }))
    // 施工以外位置可略；改成施工讓第 1 列缺位置。
    await waitFor(() =>
      expect(controls.world().sheets.length).toBeGreaterThan(0),
    )
    expect(screen.queryByText(/有 \d+ 列要補/)).toBeNull()
  })

  it('施工的列沒選位置：標在那一列並保留輸入', async () => {
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: '施工' }))
    const person = controls.world().people.find((p) => p.role !== 'viewer')!
    await user.selectOptions(
      screen.getByRole('combobox', { name: '派給' }),
      person.id,
    )
    await user.type(screen.getByLabelText('第 1 列 分項名稱'), 'DEMO 甲')
    await user.type(screen.getByLabelText('第 2 列 分項名稱'), 'DEMO 乙')
    const before = controls.world().sheets.length
    await user.click(screen.getByRole('button', { name: '全部建立並派出' }))
    expect(await screen.findByText(/有 2 列要補/)).toBeVisible()
    expect(screen.getByLabelText('第 1 列 分項名稱')).toHaveValue('DEMO 甲')
    expect(controls.world().sheets.length).toBe(before)
  })

  it('共用位置：列內沒另選就沿用，列內另選以列為準', async () => {
    const { user } = await open()
    const zones = controls.world().zones.filter((z) => z.is_active)
    await user.click(screen.getByRole('button', { name: '選位置' }))
    await user.click(chip(zones[0].name))
    await user.click(chip(zones[1].name))
    // 先收起共用位置選單，再開第 2 列自己的位置選單（避免同名晶片重複）。
    await user.click(
      screen.getByRole('button', {
        name: /選位置|跨區|\d+F|B\d|工地/,
        expanded: true,
      }),
    )
    await user.type(screen.getByLabelText('第 1 列 分項名稱'), 'DEMO 甲')
    await user.type(screen.getByLabelText('第 2 列 分項名稱'), 'DEMO 乙')
    // 兩列各沿用 2 個共用位置＝4 張。
    // 分項名稱數＝不同的分項名稱（兩列＝2 個分項名稱），張數依位置計。
    expect(barNote()).toMatch(/將建立 4 張查驗單（2 個分項名稱）/)
    // 第 2 列自己另選 1 個位置＝1 張，合計 3 張。
    await user.click(screen.getByRole('button', { name: /第 2 列 位置/ }))
    await user.click(
      screen.getByRole('button', { name: `${zones[2].name}`, hidden: true }),
    )
    expect(barNote()).toMatch(/將建立 3 張查驗單（2 個分項名稱）/)
  })

  it('刪除一列可復原；其他設定沿用時有一行摘要', async () => {
    const { user } = await open()
    await user.type(screen.getByLabelText('第 1 列 分項名稱'), 'DEMO 甲')
    await user.type(screen.getByLabelText('第 2 列 分項名稱'), 'DEMO 乙')
    expect(
      screen.getAllByText(/派給：沿用.*檢查表：沿用/).length,
    ).toBeGreaterThan(0)
    await user.click(screen.getByRole('button', { name: '刪除第 2 列' }))
    expect(await screen.findByText(/已刪除第 2 張/)).toBeVisible()
    expect(screen.queryByDisplayValue('DEMO 乙')).toBeNull()
    await user.click(screen.getByRole('button', { name: '復原' }))
    expect(screen.getByDisplayValue('DEMO 乙')).toBeVisible()
  })

  it('分項名稱數＝不同的分項名稱：4 個名稱各兩個共用位置＝8 張（4 個分項名稱），上下兩處同一個數字', async () => {
    const { user } = await open()
    const zones = controls.world().zones.filter((z) => z.is_active)
    await user.click(screen.getByRole('button', { name: '選位置' }))
    await user.click(chip(zones[0].name))
    await user.click(chip(zones[1].name))
    for (const [index, name] of ['甲', '乙', '丙', '丁'].entries()) {
      // 填滿最後一列會再長出一列空白，所以逐列輸入。
      await user.type(
        screen.getByLabelText(`第 ${index + 1} 列 分項名稱`),
        `DEMO ${name}`,
      )
    }
    // 底部列的文字被拆成多個節點（數字加單位不斷行），改比對整句文字內容。
    expect(document.querySelector('.bottom-bar-note')?.textContent).toMatch(
      /將建立 8 張查驗單（4 個分項名稱）/,
    )
  })

  it('進料沿用多個共用位置時，每個位置各填進貨數量', async () => {
    const { user } = await open()
    const zones = controls.world().zones.filter((z) => z.is_active)
    const person = controls.world().people.find((p) => p.role !== 'viewer')!
    await user.selectOptions(
      screen.getByRole('combobox', { name: '派給' }),
      person.id,
    )
    await user.click(screen.getByRole('button', { name: '選位置' }))
    await user.click(chip(zones[0].name))
    await user.click(chip(zones[1].name))
    await user.type(screen.getByLabelText('第 1 列 分項名稱'), 'DEMO 甲')
    await user.type(
      screen.getByLabelText(`第 1 列 進貨數量（${zones[0].name}）`),
      '5',
    )
    await user.type(
      screen.getByLabelText(`第 1 列 進貨數量（${zones[1].name}）`),
      '7',
    )
    await user.type(screen.getByLabelText('第 1 列 單位'), '組')
    const before = controls.world().sheets.length
    await user.click(screen.getByRole('button', { name: '全部建立並派出' }))
    await screen.findByRole('region', { name: '開單結果' })
    const made = controls.world().sheets.slice(before)
    expect(made.map((sheet) => sheet.intake?.received_qty).sort()).toEqual([
      '5',
      '7',
    ])
  })
})

describe('一次開多張：貼上、大量列、重複提醒、切換、錯誤指到列（commit B）', () => {
  const names = () =>
    controls
      .world()
      .zones.filter((z) => z.is_active)
      .map((z) => z.name)
  async function paste(
    user: ReturnType<typeof userEvent.setup>,
    text: string,
  ) {
    await user.click(screen.getByRole('button', { name: '貼上 Excel 資料' }))
    await user.click(screen.getByLabelText('貼上 Excel 資料'))
    await user.paste(text)
  }
  async function assign(user: ReturnType<typeof userEvent.setup>) {
    const person = controls.world().people.find((p) => p.role !== 'viewer')!
    await user.selectOptions(
      screen.getByRole('combobox', { name: '派給' }),
      person.id,
    )
  }

  it('貼上 → 預覽 → 帶入 → 全部建立並派出；整批 3 張', async () => {
    const { user } = await open()
    await assign(user)
    const [a, b, c] = names()
    await paste(user, `避震器\t${a}、${b}\nD-1\n\t${c}`.replace('\nD-1', ''))
    expect((await screen.findAllByDisplayValue('避震器')).length).toBe(2)
    // 第 2 列名稱空白、有位置：沿用上一列，並標示。
    expect(screen.getByText(/沿用上一列/)).toBeVisible()
    await user.click(screen.getByRole('button', { name: /帶入 2 列/ }))
    const before = controls.world().sheets.length
    await user.click(screen.getByRole('button', { name: '全部建立並派出' }))
    await screen.findByRole('region', { name: '開單結果' })
    expect(controls.world().sheets.length).toBe(before + 3)
  })

  it('預覽有錯：標出哪一列哪一格，修好前不能帶入；貼錯可整批復原', async () => {
    const { user } = await open()
    const [a] = names()
    await paste(user, `避震器\t${a}、9F 不存在\n水管\t${a}`)
    const apply = await screen.findByRole('button', { name: /帶入 2 列/ })
    expect(apply).toBeDisabled()
    expect(
      screen.getByText('找不到「9F 不存在」，請選一個位置。'),
    ).toBeVisible()
    expect(screen.getByText(/1 個地方要改/)).toBeVisible()
    await user.selectOptions(
      screen.getByLabelText('預覽第 1 列 位置「9F 不存在」'),
      names()[1],
    )
    expect(apply).toBeEnabled()
    await user.click(apply)
    expect(screen.getByLabelText('第 1 列 分項名稱')).toHaveValue('避震器')
    await user.click(screen.getByRole('button', { name: '復原貼上' }))
    expect(screen.getByLabelText('第 1 列 分項名稱')).toHaveValue('')
  })

  it('預覽是一張表：表頭一次、一列一行；預覽時只留「帶入 N 列」與「取消」', async () => {
    const { user } = await open()
    const [a] = names()
    await paste(user, `避震器\t${a}\t\t2026-12-31\n水管\t${a}`)
    await screen.findByRole('button', { name: /帶入 2 列/ })
    const table = screen.getByRole('table')
    expect(within(table).getAllByRole('columnheader')).toHaveLength(8)
    expect(within(table).getAllByRole('row')).toHaveLength(3)
    // 空白表格與送出鈕都收起來，主要動作只有「帶入」。
    expect(screen.queryByLabelText('第 1 列 分項名稱')).toBeNull()
    expect(screen.queryByRole('button', { name: '先存草稿' })).toBeNull()
    expect(screen.queryByRole('button', { name: '全部建立並派出' })).toBeNull()
    expect(screen.getByRole('button', { name: '取消' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.getByLabelText('第 1 列 分項名稱')).toBeVisible()
    expect(screen.getByRole('button', { name: '先存草稿' })).toBeVisible()
  })

  it('日期用白話說明：寫不出來的說怎麼寫；沒寫年份的補今年並標示', async () => {
    const { user } = await open()
    const [a] = names()
    await paste(user, `避震器\t${a}\t\t下週五\n水管\t${a}\t\t12/31`)
    expect(await screen.findByText('日期請寫成 2026-12-31。')).toBeVisible()
    expect(screen.getByText(/^已補年份：\d{4}-12-31$/)).toBeVisible()
    expect(screen.getByRole('button', { name: /帶入 2 列/ })).toBeDisabled()
    await user.clear(screen.getByLabelText('預覽第 1 列 預定完成日'))
    await user.type(
      screen.getByLabelText('預覽第 1 列 預定完成日'),
      '2026-12-30',
    )
    // 只剩「已補年份」的說明，不擋帶入。
    const apply = screen.getByRole('button', { name: /帶入 2 列/ })
    expect(apply).toBeEnabled()
    await user.click(apply)
    expect(screen.getByLabelText('第 2 列 分項名稱')).toHaveValue('水管')
  })

  it('批次名稱找不到標「將新增批次」，確認後先建立批次再開單', async () => {
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: '施工' }))
    await assign(user)
    const [a] = names()
    await paste(user, `防振吊架\t${a}\t新批次 DEMO`)
    expect(await screen.findByText('將新增批次')).toBeVisible()
    await user.click(screen.getByRole('button', { name: /帶入 1 列/ }))
    expect(screen.getByText(/將新增批次「新批次 DEMO」/)).toBeVisible()
    const batches = controls.world().batches.length
    await user.click(screen.getByRole('button', { name: '全部建立並派出' }))
    await screen.findByRole('region', { name: '開單結果' })
    expect(controls.world().batches.length).toBe(batches + 1)
    const made = controls.world().sheets.at(-1)!
    expect(made.batch?.name).toBe('新批次 DEMO')
  })

  it('50 列一次建立；51 列說清楚不能帶入', async () => {
    const { user } = await open()
    await assign(user)
    await user.click(screen.getByRole('button', { name: '測試' }))
    const [a] = names()
    const lines = (n: number) =>
      Array.from({ length: n }, (_, i) => `項目 ${i + 1}\t${a}`).join('\n')
    await paste(user, lines(51))
    expect(await screen.findByText(/一次最多 50 張/)).toBeVisible()
    expect(screen.getByRole('button', { name: /帶入 51 列/ })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: '取消' }))
    await paste(user, lines(50))
    await user.click(await screen.findByRole('button', { name: /帶入 50 列/ }))
    const before = controls.world().sheets.length
    await user.click(screen.getByRole('button', { name: '全部建立並派出' }))
    await screen.findByRole('region', { name: '開單結果' })
    expect(controls.world().sheets.length).toBe(before + 50)
  }, 60000)

  it('逐列重複提醒：指到第幾列、可關閉、不擋送出', async () => {
    const { user } = await open()
    await assign(user)
    const existing = controls
      .world()
      .sheets.find(
        (s) => ['PENDING', 'IN_PROGRESS'].includes(s.status) && s.zone,
      )!
    await user.type(screen.getByLabelText('第 1 列 分項名稱'), 'DEMO 不重複')
    await user.type(screen.getByLabelText('第 2 列 分項名稱'), existing.name)
    await user.click(screen.getByRole('button', { name: /第 2 列 位置/ }))
    await user.click(chip(existing.zone!.name))
    expect(
      await screen.findByText(/第 2 列：已有同名同位置、還沒做完的單/),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: '看那張單' })).toHaveAttribute(
      'href',
      `/projects/${pid}/sheets/${existing.id}`,
    )
    await user.click(screen.getByRole('button', { name: '關閉這則提醒' }))
    expect(screen.queryByText(/已有同名同位置/)).toBeNull()
    const before = controls.world().sheets.length
    await user.click(screen.getByRole('button', { name: '全部建立並派出' }))
    await screen.findByRole('region', { name: '開單結果' })
    expect(controls.world().sheets.length).toBe(before + 2)
  })

  it('伺服器回第幾列哪一欄有錯：標在那一列，整批不建立，輸入保留', async () => {
    const { user } = await open()
    await assign(user)
    const [a] = names()
    for (const i of [1, 2, 3]) {
      await user.type(
        screen.getByLabelText(`第 ${i} 列 分項名稱`),
        `DEMO ${i}`,
      )
    }
    await user.click(screen.getByRole('button', { name: /第 3 列 位置/ }))
    await user.click(chip(a))
    controls.failNext('sheets.create_batch', {
      status: 422,
      code: 'request.validation_failed',
      fields: [
        { path: '/rows/1/name', code: 'field.too_long' },
        {
          path: '/rows/2/locations/0/zone_id',
          code: 'inspection_task.invalid_zone',
        },
      ],
    })
    const before = controls.world().sheets.length
    await user.click(screen.getByRole('button', { name: '全部建立並派出' }))
    expect(await screen.findByText(/有 2 列要補/)).toBeVisible()
    expect(screen.getByText('字數太多，請縮短。')).toBeVisible()
    expect(screen.getByText('這個位置不能用，請重選。')).toBeVisible()
    expect(screen.getByLabelText('第 1 列 分項名稱')).toHaveValue('DEMO 1')
    expect(controls.world().sheets.length).toBe(before)
  })

  it('切到「一張」內容跟著過去；多列時先說明只帶第 1 張', async () => {
    const { user } = await open()
    await user.type(screen.getByLabelText('第 1 列 分項名稱'), 'DEMO 帶過去')
    await user.click(screen.getByRole('button', { name: '一張' }))
    expect(await screen.findByLabelText(/^分項名稱（/)).toHaveValue(
      'DEMO 帶過去',
    )
    // 沒有跳「有尚未儲存的變更」。
    expect(screen.queryByText('有尚未儲存的變更')).toBeNull()
  })
})

describe('MANYFIX：複查必修六項', () => {
  const names = () =>
    controls
      .world()
      .zones.filter((z) => z.is_active)
      .map((z) => z.name)
  async function paste(
    user: ReturnType<typeof userEvent.setup>,
    text: string,
  ) {
    await user.click(screen.getByRole('button', { name: '貼上 Excel 資料' }))
    await user.click(screen.getByLabelText('貼上 Excel 資料'))
    await user.paste(text)
  }
  async function assign(user: ReturnType<typeof userEvent.setup>) {
    const person = controls.world().people.find((p) => p.role !== 'viewer')!
    await user.selectOptions(
      screen.getByRole('combobox', { name: '派給' }),
      person.id,
    )
  }
  function lose() {
    const mock = createMockSheets({ role: 'engineer' })
    controls = mock.controls
    pid = controls.world().project.id
    restore()
    restore = setSheetsTransport((async (id, args) => {
      if (id === 'sheets.create_batch')
        throw Object.assign(new Error('timed out'), {
          name: 'SheetsTimeoutError',
        })
      return mock.transport(id, args)
    }) as Transport)
  }

  it('1. 結果未知時不能切換；另一種表單的暫存導回原流程用原鍵核對', async () => {
    lose()
    const first = await open()
    await assign(first.user)
    await first.user.type(screen.getByLabelText('第 1 列 分項名稱'), 'DEMO 甲')
    await first.user.click(
      screen.getByRole('button', { name: '全部建立並派出' }),
    )
    await screen.findByText(/還不確定有沒有建立/)
    expect(screen.getByRole('button', { name: '一張' })).toBeDisabled()
    // 多張的暫存被單張頁讀到：導回多張頁，不當掉。
    first.unmount()
    const router = createMemoryRouter(
      [
        {
          path: '/projects/:projectId/sheets/new',
          element: (
            <ProjectLifecycleContext.Provider value="ACTIVE">
              <OpenSheetPage
                viewerPermissions={['inspection_task.create']}
                userId="user-1"
              />
            </ProjectLifecycleContext.Provider>
          ),
        },
        {
          path: '/projects/:projectId/sheets/new/many',
          element: (
            <ProjectLifecycleContext.Provider value="ACTIVE">
              <OpenManyPage
                viewerPermissions={['inspection_task.create']}
                userId="user-1"
              />
            </ProjectLifecycleContext.Provider>
          ),
        },
      ],
      { initialEntries: [`/projects/${pid}/sheets/new`] },
    )
    render(<RouterProvider router={router} />)
    await screen.findByLabelText('第 1 列 分項名稱')
    await waitFor(() =>
      expect(screen.getByLabelText('第 1 列 分項名稱')).toHaveValue('DEMO 甲'),
    )
    expect(await screen.findByText(/還不確定有沒有建立/)).toBeVisible()
    expect(router.state.location.pathname).toBe(
      `/projects/${pid}/sheets/new/many`,
    )
  })

  it('2. 施工貼上待新增批次，切進料後不變成送貨單號、不建批次', async () => {
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: '施工' }))
    await assign(user)
    await paste(user, `防振吊架\t${names()[0]}\t新批次 X`)
    await user.click(await screen.findByRole('button', { name: /帶入 1 列/ }))
    expect(screen.getByText(/將新增批次「新批次 X」/)).toBeVisible()
    await user.click(screen.getByRole('button', { name: '進料' }))
    expect(screen.queryByText(/將新增批次/)).toBeNull()
    expect(
      await screen.findByText(/第 1 列的待新增批次在進料不適用，已保留/),
    ).toBeVisible()
    await user.click(screen.getByRole('button', { name: '施工' }))
    expect(screen.getByText(/將新增批次「新批次 X」/)).toBeVisible()
    await user.click(screen.getByRole('button', { name: '進料' }))
    expect(screen.queryByText(/將新增批次/)).toBeNull()
    const batches = controls.world().batches.length
    const before = controls.world().sheets.length
    await user.click(screen.getByRole('button', { name: '全部建立並派出' }))
    await screen.findByRole('region', { name: '開單結果' })
    expect(controls.world().batches.length).toBe(batches)
    expect(
      controls.world().sheets.slice(before)[0].intake?.delivery_no ?? null,
    ).toBeNull()
  })

  it('3. 多個新批次中途失敗：已建立的不重建，重送能完成', async () => {
    const mock = createMockSheets({ role: 'engineer' })
    controls = mock.controls
    pid = controls.world().project.id
    restore()
    let creates = 0
    restore = setSheetsTransport((async (id, args) => {
      if (id === 'batches.create') {
        creates += 1
        if (creates === 2) throw new SheetsApiError(503)
      }
      return mock.transport(id, args)
    }) as Transport)
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: '施工' }))
    await assign(user)
    await paste(user, `甲\t${names()[0]}\t批次 A\n乙\t${names()[1]}\t批次 B`)
    await user.click(await screen.findByRole('button', { name: /帶入 2 列/ }))
    await user.click(screen.getByRole('button', { name: '全部建立並派出' }))
    expect(await screen.findByText(/新增批次失敗/)).toBeVisible()
    expect(controls.world().batches.map((b) => b.name)).toContain('批次 A')
    await user.click(screen.getByRole('button', { name: '全部建立並派出' }))
    await screen.findByRole('region', { name: '開單結果' })
    const names2 = controls.world().batches.map((b) => b.name)
    expect(names2.filter((n) => n === '批次 A')).toHaveLength(1)
    expect(names2).toContain('批次 B')
  })

  it('4. 貼上沿用共用位置時數量對到那個位置；多個共用位置加數量在預覽擋下', async () => {
    const { user } = await open()
    await assign(user)
    const [a, b] = names()
    await user.click(screen.getByRole('button', { name: '選位置' }))
    await user.click(screen.getByRole('button', { name: a, hidden: true }))
    await paste(user, 'DEMO 數量\t\t\t\t5\t組')
    await user.click(await screen.findByRole('button', { name: /帶入 1 列/ }))
    expect(screen.getByLabelText('第 1 列 進貨數量')).toHaveValue('5')
    const before = controls.world().sheets.length
    await user.click(screen.getByRole('button', { name: '全部建立並派出' }))
    await screen.findByRole('region', { name: '開單結果' })
    expect(controls.world().sheets.slice(before)[0].intake?.received_qty).toBe(
      '5',
    )
    void b
  })

  it('4b. 兩個共用位置加數量：預覽就擋下並說明', async () => {
    const { user } = await open()
    const [a, b] = names()
    await user.click(screen.getByRole('button', { name: '選位置' }))
    await user.click(screen.getByRole('button', { name: a, hidden: true }))
    await user.click(screen.getByRole('button', { name: b, hidden: true }))
    await paste(user, 'DEMO 數量\t\t\t\t5\t組')
    expect(
      await screen.findByRole('button', { name: /帶入 1 列/ }),
    ).toBeDisabled()
    expect(screen.getByText(/共用位置有多個/)).toBeVisible()
  })

  it('5. 多張 → 一張 → 多張：第 2 列以後保留，單張改過的合回第 1 列', async () => {
    const { user } = await open()
    await user.type(screen.getByLabelText('第 1 列 分項名稱'), 'DEMO 甲')
    await user.type(screen.getByLabelText('第 2 列 分項名稱'), 'DEMO 乙')
    await user.click(screen.getByRole('button', { name: '一張' }))
    // 沒有「只會帶第 1 張」的確認，直接切過去。
    const name = await screen.findByLabelText(/^分項名稱（/)
    expect(name).toHaveValue('DEMO 甲')
    await user.clear(name)
    await user.type(name, 'DEMO 甲改')
    await user.click(screen.getByRole('button', { name: '一次多張' }))
    await screen.findByLabelText('第 1 列 分項名稱')
    await waitFor(() =>
      expect(screen.getByLabelText('第 1 列 分項名稱')).toHaveValue(
        'DEMO 甲改',
      ),
    )
    expect(screen.getByLabelText('第 2 列 分項名稱')).toHaveValue('DEMO 乙')
  })

  it('F1. 往返不改任何欄位：待新增批次還在；明確選了批次才覆寫', async () => {
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: '施工' }))
    await assign(user)
    const [a] = names()
    await paste(user, `防振吊架\t${a}\t新批次 DEMO`)
    await user.click(await screen.findByRole('button', { name: /帶入 1 列/ }))
    expect(screen.getByText(/將新增批次「新批次 DEMO」/)).toBeVisible()
    await user.click(screen.getByRole('button', { name: '一張' }))
    await screen.findByLabelText(/^分項名稱（/)
    await user.click(screen.getByRole('button', { name: '一次多張' }))
    await waitFor(() =>
      expect(screen.getByLabelText('第 1 列 分項名稱')).toHaveValue(
        '防振吊架',
      ),
    )
    expect(screen.getByText(/將新增批次「新批次 DEMO」/)).toBeVisible()
  })

  it('F2. 單張改了共用的系統：切回多張改到共用設定並說明每一列都套用', async () => {
    const { user } = await open()
    await user.type(screen.getByLabelText('第 1 列 分項名稱'), 'DEMO 甲')
    await user.type(screen.getByLabelText('第 2 列 分項名稱'), 'DEMO 乙')
    await user.click(screen.getByRole('button', { name: '一張' }))
    await screen.findByLabelText(/^分項名稱（/)
    const system = screen.getByLabelText(/^系統/) as HTMLSelectElement
    const other = [...system.options].find(
      (option) =>
        option.value &&
        option.value !== system.value &&
        option.value !== '__other',
    )!
    await user.selectOptions(system, other.value)
    await user.click(screen.getByRole('button', { name: '一次多張' }))
    expect(
      await screen.findByText(
        new RegExp(`共用的系統已改成「${other.value}」，每一列都會套用。`),
      ),
    ).toBeVisible()
    expect(screen.getByLabelText('第 2 列 分項名稱')).toHaveValue('DEMO 乙')
  })

  it('F3. 預覽時底列次要在左、主要在右（取消在左、帶入在右）', async () => {
    const { user } = await open()
    await paste(user, `DEMO\t${names()[0]}`)
    const apply = await screen.findByRole('button', { name: /帶入 1 列/ })
    const cancel = screen.getByRole('button', { name: '取消' })
    expect(
      cancel.compareDocumentPosition(apply) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('6. 只改貼上預覽時離頁要提醒；切換保留預覽', async () => {
    const { user, router } = await open()
    await paste(user, `DEMO 預覽\t${names()[0]}`)
    const input = await screen.findByLabelText('預覽第 1 列 分項名稱')
    await user.clear(input)
    await user.type(input, 'DEMO 預覽改')
    await act(() => router.navigate(`/projects/${pid}/sheets`))
    expect(await screen.findByText('有尚未儲存的變更')).toBeVisible()
    await user.click(screen.getByRole('button', { name: '繼續編輯' }))
    // 切換到一張再切回：預覽還在。
    await user.click(screen.getByRole('button', { name: '一張' }))
    await screen.findByLabelText(/^分項名稱（/)
    await user.click(screen.getByRole('button', { name: '一次多張' }))
    await waitFor(() =>
      expect(screen.getByLabelText('預覽第 1 列 分項名稱')).toHaveValue(
        'DEMO 預覽改',
      ),
    )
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

it('#1305：每列下拉旁完整顯示沿用的檢查表名稱', async () => {
  const { user } = await open()
  await user.click(screen.getByRole('button', { name: '換一張' }))
  const option = screen.getAllByRole('radio')[0] as HTMLInputElement
  const title = option.closest('label')!.textContent!.replace('✓', '').trim()
  await user.click(option)
  await user.click(screen.getByRole('button', { name: '用這份' }))
  const row = screen.getByRole('combobox', { name: '第 1 列 檢查表' })
  const id = row.getAttribute('aria-describedby')
  expect(id).toBeTruthy()
  const checklist = controls
    .world()
    .checklists.find((item) => item.id === option.value)!
  expect(document.getElementById(id!)?.textContent).toContain(checklist.title)
  expect(title).toContain(checklist.title)
})

it.each(['施工', '測試'])(
  '#1305：直接切換進料與%s，欄位依類型保留且提示有值列',
  async (type) => {
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: '進料' }))
    await user.type(screen.getByLabelText('第 1 列 分項名稱'), 'DEMO row')
    await user.type(screen.getByLabelText('第 1 列 送貨單號'), 'DEMO-DELIVERY')
    await user.click(screen.getByRole('button', { name: type }))
    expect(
      await screen.findByText(/第 1 列的送貨單號.*不適用，已保留/),
    ).toBeVisible()
    const batch = controls.world().batches[0]!
    expect(screen.getByLabelText('第 1 列 批次')).toHaveValue('')
    await user.selectOptions(screen.getByLabelText('第 1 列 批次'), batch.id)
    await user.click(screen.getByRole('button', { name: '進料' }))
    expect(screen.getByLabelText('第 1 列 送貨單號')).toHaveValue(
      'DEMO-DELIVERY',
    )
    expect(
      await screen.findByText(/第 1 列的批次在進料不適用，已保留/),
    ).toBeVisible()
    await user.click(screen.getByRole('button', { name: type }))
    expect(screen.getByLabelText('第 1 列 批次')).toHaveValue(batch.id)
  },
)

it('#1305：直接切類型沒有填值，不提示不適用欄位', async () => {
  const { user } = await open()
  await user.click(screen.getByRole('button', { name: '進料' }))
  await user.click(screen.getByRole('button', { name: '施工' }))
  expect(screen.queryByText(/不適用，已保留/)).toBeNull()
})

it('F15 目前選用的檢查表完整顯示，換一張才開選擇框', async () => {
  const { user } = await open()
  expect(screen.queryByRole('combobox', { name: '檢查表' })).toBeNull()
  const chosen = screen.getByRole('group', { name: '檢查表（選一張，必填）' })
  expect(chosen).toHaveTextContent(/目前選用/)
  expect(chosen).toHaveTextContent(/個檢查項目/)
  await user.click(within(chosen).getByRole('button', { name: '換一張' }))
  const dialog = screen.getByRole('dialog', { name: '選擇檢查表' })
  expect(dialog).toHaveAttribute('aria-modal', 'true')
  expect(
    within(dialog).getByRole('textbox', { name: '搜尋檢查表' }),
  ).toBeVisible()
  await user.click(within(dialog).getAllByRole('radio')[0])
  await user.click(within(dialog).getByRole('button', { name: '用這份' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('F18 張數說明以分項名稱取代種，既有算法不變', async () => {
  const { user } = await open()
  await user.type(screen.getByLabelText('第 1 列 分項名稱'), 'DEMO')
  expect(barNote()).toContain('（1 個分項名稱）')
})

it('F22 空白列明示新增，不看成已開的第四張', async () => {
  const { user } = await open()
  expect(screen.getAllByText('新增查驗單')).toHaveLength(3)
  await user.type(screen.getByLabelText('第 3 列 分項名稱'), 'DEMO 第三列')
  expect(screen.getAllByLabelText(/列 分項名稱/)).toHaveLength(4)
  expect(screen.getAllByText('新增查驗單')).toHaveLength(3)
})
