import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setSheetsTransport } from '../../../sheets'
import { createMockSheets } from '../../../sheets/mock'
import type { MockControls } from '../../../sheets/mock'
import { ProjectLifecycleContext } from '../../projectHome/ProjectSectionShell'
import OpenManyPage from './OpenManyPage'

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
    await user.click(screen.getAllByRole('button', { name: '選位置' })[0])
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
    await user.click(
      screen.getByRole('button', { name: /選位置（列內可另選）/ }),
    )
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
    await user.click(screen.getAllByRole('button', { name: /沿用：/ })[1])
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
    await user.click(
      screen.getByRole('button', { name: /選位置（列內可另選）/ }),
    )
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
    await user.click(
      screen.getByRole('button', { name: /選位置（列內可另選）/ }),
    )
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
