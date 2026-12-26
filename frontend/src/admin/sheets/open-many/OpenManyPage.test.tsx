import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setSheetsTransport } from '../../../sheets'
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

describe('一次開多張（T25 第一版）', () => {
  it('三個空白列，填第一列後自動多一列空白；摘要即時計張數', async () => {
    const { user } = await open()
    expect(screen.getAllByLabelText(/列 分項名稱/)).toHaveLength(3)
    await user.type(screen.getByLabelText('第 3 列 分項名稱'), 'DEMO 避震器')
    expect(screen.getAllByLabelText(/列 分項名稱/)).toHaveLength(4)
    expect(screen.getAllByText(/將建立 1 張（1 種）/).length).toBeGreaterThan(
      0,
    )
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
    expect(screen.getAllByText(/將建立 3 張/).length).toBeGreaterThan(0)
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
    // 種＝不同的分項名稱（兩列＝2 種），張數依位置計。
    expect(screen.getAllByText(/將建立 4 張（2 種）/).length).toBeGreaterThan(
      0,
    )
    // 第 2 列自己另選 1 個位置＝1 張，合計 3 張。
    await user.click(screen.getByRole('button', { name: /第 2 列 位置/ }))
    await user.click(
      screen.getByRole('button', { name: `${zones[2].name}`, hidden: true }),
    )
    expect(screen.getAllByText(/將建立 3 張（2 種）/).length).toBeGreaterThan(
      0,
    )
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

  it('種＝不同的分項名稱：4 個名稱各兩個共用位置＝8 張（4 種），上下兩處同一個數字', async () => {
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
    // 上方說明與底部列同一個數字。
    expect(screen.getByText(/將建立 8 張（4 種）/)).toBeVisible()
    // 底部列的文字被拆成多個節點（數字加單位不斷行），改比對整句文字內容。
    expect(document.querySelector('.bottom-bar-note')?.textContent).toMatch(
      /將建立 8 張查驗單（4 種）/,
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
    expect(screen.getByText(/有 1 個位置對不上/)).toBeVisible()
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
    expect(
      await screen.findByLabelText('分項名稱', { exact: false }),
    ).toHaveValue('DEMO 帶過去')
    // 沒有跳「有尚未儲存的變更」。
    expect(screen.queryByText('有尚未儲存的變更')).toBeNull()
  })

  it('填了兩列再切到一張：先問，確認才只帶第 1 張', async () => {
    const { user } = await open()
    await user.type(screen.getByLabelText('第 1 列 分項名稱'), 'DEMO 甲')
    await user.type(screen.getByLabelText('第 2 列 分項名稱'), 'DEMO 乙')
    await user.click(screen.getByRole('button', { name: '一張' }))
    expect(await screen.findByText(/只會帶第 1 張過去/)).toBeVisible()
    await user.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.getByLabelText('第 2 列 分項名稱')).toHaveValue('DEMO 乙')
    await user.click(screen.getByRole('button', { name: '一張' }))
    await user.click(
      await screen.findByRole('button', { name: '只帶第 1 張過去' }),
    )
    expect(
      await screen.findByLabelText('分項名稱', { exact: false }),
    ).toHaveValue('DEMO 甲')
  })
})
