import { act, screen, waitFor, within } from '@testing-library/react'
import { renderWithUploadQueue as render } from '../testing/renderWithUploadQueue'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { markSignedOut, rememberUser } from '../auth/sessionMemory'
import { deficienciesApi, disableSheetsMock } from '../sheets'
import { sortDeficiencies } from './copy'
import { DeficienciesTab } from './DeficienciesTab'
import { deficiency, setupDeficiencies } from './testSupport'

afterEach(() => {
  disableSheetsMock()
  markSignedOut()
  vi.restoreAllMocks()
})

async function openDialog() {
  const user = userEvent.setup()
  const buttons = await screen.findAllByRole('button', { name: '再登記一次' })
  await user.click(buttons[0])
  return { user, dialog: screen.getByRole('dialog') }
}

describe('缺失與處置共用分頁', () => {
  it('未改善先排，接著按檢查項目順序與同項處次，不改原陣列', () => {
    const items = [
      deficiency('done', 'p1', 1, 'IMPROVED'),
      deficiency('p2', 'p2', 1),
      deficiency('second', 'p1', 2),
      deficiency('first', 'p1', 1, 'IMPROVING'),
    ]
    expect(sortDeficiencies(items, ['p1', 'p2']).map((row) => row.id)).toEqual(
      ['first', 'second', 'p2', 'done'],
    )
    expect(items[0].id).toBe('done')
  })

  it('每處一張卡，嚴重度與歷史皆顯示，不提供修改或刪除紀錄', async () => {
    const { sheet, items } = await setupDeficiencies()
    const { container } = render(
      <DeficienciesTab sheet={sheet} userId="demo" />,
    )
    await screen.findAllByRole('button', { name: '再登記一次' })
    expect(container.querySelectorAll('[data-deficiency-card]')).toHaveLength(
      items.length,
    )
    expect(screen.getAllByText(/輕微|一般|嚴重/).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: /修改|刪除/ })).toBeNull()
  })

  it('卡片的 DOM 順序等於讀取順序：標題、說明、按鈕、內容（#1305）', async () => {
    const { sheet } = await setupDeficiencies()
    const { container } = render(
      <DeficienciesTab sheet={sheet} userId="demo" />,
    )
    await screen.findAllByRole('button', { name: '再登記一次' })
    const card = container.querySelector<HTMLElement>(
      '[data-deficiency-card]',
    )!
    const parts = [
      '.deficiency-card-heading',
      '.deficiency-card-summary',
      '.deficiency-card-action',
      '.deficiency-card-body',
    ].map((selector) => card.querySelector<HTMLElement>(selector)!)
    parts.forEach((part, index) => {
      expect(part).not.toBeNull()
      if (index === 0) return
      expect(
        parts[index - 1].compareDocumentPosition(part) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    })
    // 標題與標籤同一個區塊；按鈕在這個區塊之外，窄卡片才排得到說明後面。
    const heading = parts[0]
    expect(within(heading).getByRole('heading', { level: 3 })).toBeVisible()
    expect(within(heading).queryByRole('button')).toBeNull()
    expect(
      within(parts[2]).getByRole('button', {
        name: '再登記一次',
      }),
    ).toBeVisible()
    // 兩個內容區塊都在 body 內，由 CSS 決定並排或單欄。
    expect(within(parts[3]).getAllByRole('region')).toHaveLength(2)
  })

  it.each([
    ['OPEN', 'engineer', '處理缺失'],
    ['IMPROVING', 'engineer', '處理缺失'],
    ['IMPROVED', 'engineer', '再登記一次'],
    ['IMPROVED', 'inspector', '登記改善中／補拍照片'],
  ] as const)(
    '卡片按鈕文字：缺失 %s、%s → %s（已改善後不再叫處理缺失，#1305）',
    async (state, role, label) => {
      const { sheet, items } = await setupDeficiencies(role)
      vi.spyOn(deficienciesApi, 'list').mockResolvedValue({
        items: [{ ...items[0], state }],
      })
      render(<DeficienciesTab sheet={sheet} userId="demo" />)
      expect(await screen.findByRole('button', { name: label })).toBeVisible()
    },
  )

  it('沒有處理權限時卡片不留按鈕區塊，其餘內容照常', async () => {
    const { sheet, items } = await setupDeficiencies()
    vi.spyOn(deficienciesApi, 'list').mockResolvedValue({
      items: [{ ...items[0], allowed_actions: [] }],
    })
    const { container } = render(
      <DeficienciesTab sheet={sheet} userId="demo" />,
    )
    await screen.findByRole('region', { name: /初查照片/ })
    expect(container.querySelector('.deficiency-card-action')).toBeNull()
    expect(
      container.querySelector('.deficiency-card-layout[data-actionable]'),
    ).toBeNull()
    expect(screen.queryByRole('button', { name: '處理缺失' })).toBeNull()
    expect(screen.queryByRole('button', { name: '再登記一次' })).toBeNull()
    expect(screen.getByRole('region', { name: '歷次改善紀錄' })).toBeVisible()
  })

  it('處理視窗的必填沿用紅色 * 與隱藏的「必填」，選填維持文字', async () => {
    const { sheet } = await setupDeficiencies()
    render(<DeficienciesTab sheet={sheet} userId="demo" />)
    const { user, dialog } = await openDialog()
    const result = within(dialog).getByRole('group', { name: '結果（必填）' })
    const mark = result.querySelector('legend .required-mark')
    expect(mark).toHaveAttribute('aria-hidden', 'true')
    // 同一視窗不再混用「（必填）」文字：只有輔助科技讀得到。
    expect(result.querySelector('legend')).toHaveTextContent('結果（必填）')
    expect(within(dialog).getByRole('combobox')).toHaveAccessibleName(
      '處置方式（選填）',
    )
    const photos = () =>
      within(dialog).getByRole('group', { name: /改善後照片/ })
    expect(photos().querySelector('.required-mark')).toBeNull()
    expect(photos()).toHaveAccessibleName('改善後照片（選填）')
    await user.click(within(dialog).getByRole('radio', { name: '已改善' }))
    expect(photos().querySelector('legend .required-mark')).toHaveAttribute(
      'aria-hidden',
      'true',
    )
    expect(photos()).toHaveAccessibleName('改善後照片（必填）')
  })

  it.each(['engineer', 'inspector'] as const)(
    '%s 多筆缺失只有第一筆可處理的未改善缺失是主要動作',
    async (role) => {
      const { sheet, items } = await setupDeficiencies(role)
      const first = { ...items[0], state: 'OPEN' as const, seq: 1 }
      vi.spyOn(deficienciesApi, 'list').mockResolvedValue({
        items: [
          { ...first, id: 'demo-second', seq: 2 },
          first,
          { ...first, id: 'demo-done', state: 'IMPROVED', seq: 3 },
        ],
      })
      const view = render(<DeficienciesTab sheet={sheet} userId="demo" />)
      const buttons = await screen.findAllByRole('button', {
        name: role === 'engineer' ? '處理缺失' : '登記改善中／補拍照片',
      })
      expect(buttons[0]).toHaveClass('btn-primary')
      expect(
        buttons
          .slice(1)
          .every((button) => button.classList.contains('btn-secondary')),
      ).toBe(true)
      expect(view.container.querySelectorAll('.btn-primary')).toHaveLength(1)
    },
  )

  it.each([false, true])(
    '跳過無處理權限的首筆，全部已改善時沒有主要動作：%s',
    async (allImproved) => {
      const { sheet, items } = await setupDeficiencies()
      const first = items[0]
      vi.spyOn(deficienciesApi, 'list').mockResolvedValue({
        items: [
          ...(allImproved
            ? []
            : [
                {
                  ...first,
                  state: 'OPEN' as const,
                  allowed_actions: [],
                  seq: 1,
                },
              ]),
          {
            ...first,
            id: 'demo-next',
            seq: 2,
            state: allImproved ? 'IMPROVED' : 'IMPROVING',
          },
        ],
      })
      const view = render(<DeficienciesTab sheet={sheet} userId="demo" />)
      const button = await screen.findByRole('button', {
        name: allImproved ? '再登記一次' : '處理缺失',
      })
      expect(button).toHaveClass(allImproved ? 'btn-secondary' : 'btn-primary')
      expect(view.container.querySelectorAll('.btn-primary')).toHaveLength(
        allImproved ? 0 : 1,
      )
    },
  )

  it('開啟不預選結果，先選結果才驗證說明，照片常駐且只有已改善必填', async () => {
    const { sheet, controls } = await setupDeficiencies()
    render(<DeficienciesTab sheet={sheet} userId="demo" />)
    const { user, dialog } = await openDialog()
    const improving = within(dialog).getByRole('radio', { name: '改善中' })
    const improved = within(dialog).getByRole('radio', { name: '已改善' })
    expect(improving).not.toBeChecked()
    expect(improved).not.toBeChecked()
    expect(
      within(dialog).getByRole('group', { name: '改善後照片（選填）' }),
    ).toBeVisible()
    await user.type(
      within(dialog).getByRole('textbox', { name: /說明/ }),
      '修復',
    )
    await user.click(within(dialog).getByRole('button', { name: '確認登記' }))
    expect(within(dialog).getByRole('alert')).toHaveTextContent('請選擇結果')
    // focus-sync: 確認處理函式在回傳前同步聚焦第一個結果選項。
    expect(improving).toHaveFocus()
    expect(
      controls.calls.filter((call) => call.id === 'follow_ups.create'),
    ).toHaveLength(0)
    await user.click(improving)
    expect(
      within(dialog).getByRole('group', { name: '改善後照片（選填）' }),
    ).toBeVisible()
    await user.click(improved)
    expect(
      within(dialog).getByRole('group', { name: '改善後照片（必填）' }),
    ).toBeVisible()
    expect(within(dialog).getByRole('combobox')).toHaveAccessibleName(
      '處置方式（選填）',
    )
    await user.click(improving)
    expect(
      within(dialog).getByRole('group', { name: '改善後照片（選填）' }),
    ).toBeVisible()
  })

  it('標題使用檢查項次，同項有多處時才顯示處次', async () => {
    const { sheet, items } = await setupDeficiencies()
    const point = sheet.points.find(
      (row) => row.point_id === items[0].point_id,
    )!
    const first = { ...items[0], seq: 1 }
    const list = vi
      .spyOn(deficienciesApi, 'list')
      .mockResolvedValue({ items: [first] })
    const view = render(<DeficienciesTab sheet={sheet} userId="demo" />)
    await screen.findByRole('heading', {
      name: `#${point.sequence} ${point.title}`,
    })
    expect(screen.queryByRole('heading', { name: /第 1 處/ })).toBeNull()
    view.unmount()
    list.mockResolvedValue({
      items: [first, { ...first, id: 'demo-second', seq: 2 }],
    })
    render(<DeficienciesTab sheet={sheet} userId="demo" />)
    for (const seq of [1, 2]) {
      await screen.findByRole('heading', {
        name: `#${point.sequence} ${point.title}（第 ${seq} 處）`,
      })
    }
  })

  it('處置對話框保留原缺失說明，不以背景卡片取代', async () => {
    const { sheet, items } = await setupDeficiencies()
    render(<DeficienciesTab sheet={sheet} userId="demo" />)
    const { dialog } = await openDialog()
    expect(within(dialog).getByText(items[0].description)).toBeVisible()
  })

  it.each(['INTAKE', 'BUILD', 'TEST'] as const)(
    '%s 只顯示該類型合法的處置方式及其他，不預設必選',
    async (inspectionType) => {
      const { sheet } = await setupDeficiencies()
      render(
        <DeficienciesTab
          sheet={{ ...sheet, inspection_type: inspectionType }}
          userId="demo"
        />,
      )
      const { dialog } = await openDialog()
      const options = within(dialog).getAllByRole('option')
      const expected = {
        INTAKE: ['不指定', '退貨', '換貨', '複驗', '其他'],
        BUILD: ['不指定', '修復', '拆除重做', '其他'],
        TEST: ['不指定', '修復後重測', '其他'],
      }
      expect(options.map((option) => option.textContent)).toEqual(
        expected[inspectionType],
      )
      expect(within(dialog).getByRole('combobox')).toHaveValue('')
    },
  )

  it('查核人員只看得到改善中，以 allowed_actions 決定按鈕', async () => {
    const { sheet } = await setupDeficiencies('inspector')
    render(<DeficienciesTab sheet={sheet} userId="demo" />)
    const buttons = await screen.findAllByRole('button', {
      name: '登記改善中／補拍照片',
    })
    await userEvent.click(buttons[0])
    expect(screen.queryByRole('radio', { name: '已改善' })).toBeNull()
    expect(screen.getByText('已改善要由工程師確認')).toBeVisible()
    expect(screen.getByRole('button', { name: '拍照 +' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '從相簿選' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: '新增另一處缺失' })).toBeNull()
  })

  it('查閱人員可看紀錄，沒有處置按鈕', async () => {
    const { sheet } = await setupDeficiencies('viewer')
    render(<DeficienciesTab sheet={sheet} userId="demo" />)
    await screen.findAllByRole('heading', { name: '歷次改善紀錄' })
    expect(screen.queryByRole('button', { name: /登記/ })).toBeNull()
  })

  it.each(['CLOSED', 'ARCHIVED'] as const)(
    '%s 專案不顯示動作並說明原因，即使傳入的舊權限仍允許寫入',
    async (lifecycle) => {
      const { sheet } = await setupDeficiencies()
      render(
        <DeficienciesTab
          sheet={{ ...sheet, project_lifecycle_state: lifecycle }}
          userId="demo"
        />,
      )
      await screen.findAllByRole('heading', { name: '歷次改善紀錄' })
      expect(screen.queryByRole('button', { name: /登記|新增/ })).toBeNull()
      expect(screen.getByText(/僅供查看，無法處理缺失/)).toBeVisible()
    },
  )

  it('未完成單顯示引導；已完成零筆顯示沒有缺失', async () => {
    const { sheet, controls } = await setupDeficiencies()
    const view = render(
      <DeficienciesTab
        sheet={{ ...sheet, status: 'IN_PROGRESS' }}
        userId="demo"
      />,
    )
    await screen.findByText('完成查驗後，不符合的項目會在這裡處理缺失。')
    const empty = controls
      .world()
      .sheets.find(
        (row) =>
          row.status === 'COMPLETED' &&
          !controls.world().deficiencies.get(row.id)?.length,
      )!
    view.rerender(
      <DeficienciesTab sheet={{ ...sheet, id: empty.id }} userId="demo" />,
    )
    await screen.findByText('沒有缺失。')
    expect(screen.queryByRole('button', { name: /登記/ })).toBeNull()
  })

  it('說明不可空白，改善中不要求照片；成功即時出現新紀錄與提示', async () => {
    const { sheet, controls } = await setupDeficiencies()
    const changed = vi.fn()
    render(<DeficienciesTab sheet={sheet} userId="demo" onChanged={changed} />)
    const { user, dialog } = await openDialog()
    await user.click(within(dialog).getByRole('radio', { name: '改善中' }))
    const note = within(dialog).getByRole('textbox', { name: /說明/ })
    await user.type(note, '   ')
    await user.click(within(dialog).getByRole('button', { name: '確認登記' }))
    expect(screen.getByText('請填寫說明')).toBeVisible()
    // focus-sync: 確認處理函式在回傳前同步聚焦說明欄。
    expect(note).toHaveFocus()
    expect(
      controls.calls.filter((call) => call.id === 'follow_ups.create'),
    ).toHaveLength(0)
    await user.clear(note)
    await user.type(note, '示範：已安排修復')
    await user.click(within(dialog).getByRole('button', { name: '確認登記' }))
    await screen.findByText('已登記：改善中')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText('示範：已安排修復')).toBeVisible()
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['改善中', 'IMPROVING', false],
    ['已改善', 'IMPROVED', true],
  ] as const)(
    '處置方式在「%s」也能填並送出（INTEG P6：兩種結果都可填，後端放寬）',
    async (label, state, needsPhoto) => {
      const { sheet, controls } = await setupDeficiencies()
      render(
        <DeficienciesTab
          sheet={{ ...sheet, inspection_type: 'BUILD' }}
          userId="demo"
        />,
      )
      const { user, dialog } = await openDialog()
      await user.click(within(dialog).getByRole('radio', { name: label }))
      // 選了結果之後，處置方式欄位仍在、可選，不因結果而隱藏或停用。
      const method = within(dialog).getByRole('combobox')
      expect(method).toBeVisible()
      expect(method).toBeEnabled()
      await user.selectOptions(method, '修復')
      await user.type(
        within(dialog).getByRole('textbox', { name: /說明/ }),
        '已處理',
      )
      if (needsPhoto) return
      await user.click(
        within(dialog).getByRole('button', { name: '確認登記' }),
      )
      await screen.findByText(`已登記：${label}`)
      const request = controls.calls.find(
        (call) => call.id === 'follow_ups.create',
      )
      expect(request?.args.body).toMatchObject({ state, method: 'REPAIR' })
    },
  )

  it('工程師以上可「新增另一處缺失」（已完成的單）：選項目、說明、嚴重度，成功後出現新的一處', async () => {
    const { sheet, items, controls } = await setupDeficiencies('engineer')
    const onChanged = vi.fn()
    render(
      <DeficienciesTab sheet={sheet} userId="demo" onChanged={onChanged} />,
    )
    await screen.findAllByRole('button', { name: '再登記一次' })
    await userEvent.click(
      screen.getByRole('button', { name: '新增另一處缺失' }),
    )
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(
      within(dialog).getByRole('button', { name: '確認新增' }),
    )
    // 說明與嚴重度必填，沒填不送出。
    expect(within(dialog).getByText('請填寫說明')).toBeVisible()
    expect(
      controls.calls.filter((call) => call.id === 'deficiencies.create'),
    ).toHaveLength(0)
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: /不符合說明/ }),
      '另一側也鬆脫',
    )
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: /位置說明/ }),
      '西側第 3 跨',
    )
    await userEvent.click(within(dialog).getByRole('radio', { name: '嚴重' }))
    await userEvent.click(
      within(dialog).getByRole('button', { name: '確認新增' }),
    )
    await screen.findByText(/已新增另一處缺失/)
    const call = controls.calls.find((c) => c.id === 'deficiencies.create')!
    expect(call.args.body).toMatchObject({
      description: '另一側也鬆脫',
      severity: 'SEVERE',
      place_note: '西側第 3 跨',
    })
    expect(call.args.idempotencyKey).toBeTruthy()
    expect(screen.getAllByText('另一側也鬆脫').length).toBeGreaterThan(0)
    expect(onChanged).toHaveBeenCalledTimes(1)
    expect(
      screen.getAllByRole('button', { name: '再登記一次' }).length,
    ).toBeGreaterThanOrEqual(items.length)
  })

  it('查核人員看不到「新增另一處缺失」', async () => {
    const { sheet } = await setupDeficiencies('inspector')
    render(<DeficienciesTab sheet={sheet} userId="demo" />)
    await screen.findAllByRole('button', { name: /登記改善中／補拍照片/ })
    expect(screen.queryByRole('button', { name: '新增另一處缺失' })).toBeNull()
  })

  it('頁首「處理缺失」進來（revealFirstOpen）會捲到第一筆還沒改善的缺失', async () => {
    const { sheet, controls } = await setupDeficiencies('engineer')
    // 示範單的缺失已改善；這裡要有一筆還沒改善的。
    for (const item of controls.world().deficiencies.get(sheet.id) ?? []) {
      item.state = 'OPEN'
      item.follow_ups = []
    }
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    render(<DeficienciesTab sheet={sheet} userId="demo" revealFirstOpen />)
    await screen.findAllByRole('button', { name: '處理缺失' })
    await waitFor(() => expect(scroll).toHaveBeenCalled())
    const target = document.getElementById('first-open-deficiency')
    expect(target).not.toBeNull()
    expect(scroll.mock.contexts.at(-1)).toBe(target)
  })

  it('已改善缺照片時欄旁提示且不呼叫 API', async () => {
    const { sheet, controls } = await setupDeficiencies()
    render(<DeficienciesTab sheet={sheet} userId="demo" />)
    const { user, dialog } = await openDialog()
    await user.click(within(dialog).getByRole('radio', { name: '已改善' }))
    await user.type(
      within(dialog).getByRole('textbox', { name: /說明/ }),
      '修復',
    )
    await user.click(within(dialog).getByRole('button', { name: '確認登記' }))
    expect(screen.getByText('請至少附一張改善後照片')).toBeVisible()
    expect(within(dialog).getByText(/還沒好可先登記「改善中」/)).toBeVisible()
    expect(
      within(dialog).getByRole('button', { name: '拍照 +' }),
    ).toBeEnabled()
    expect(
      controls.calls.filter((call) => call.id === 'follow_ups.create'),
    ).toHaveLength(0)
  })

  it('載入錯誤提供重試，成功後恢復卡片', async () => {
    const { sheet, controls } = await setupDeficiencies()
    controls.failNext('deficiencies.list', { status: 503 })
    render(<DeficienciesTab sheet={sheet} userId="demo" />)
    const retry = await screen.findByRole('button', { name: '重新載入' })
    await userEvent.click(retry)
    await screen.findAllByRole('button', { name: '再登記一次' })
  })

  it('取消與卸載再進入仍保留輸入，切帳號與主動登出清空', async () => {
    const { sheet } = await setupDeficiencies()
    const view = render(<DeficienciesTab sheet={sheet} userId="demo" />)
    const { user, dialog } = await openDialog()
    await user.type(
      within(dialog).getByRole('textbox', { name: /說明/ }),
      '保留',
    )
    await user.click(within(dialog).getByRole('button', { name: '取消' }))
    await openDialog()
    expect(screen.getByRole('textbox', { name: /說明/ })).toHaveValue('保留')
    view.unmount()
    render(<DeficienciesTab sheet={sheet} userId="demo" />)
    await openDialog()
    expect(screen.getByRole('textbox', { name: /說明/ })).toHaveValue('保留')
    act(() => rememberUser('another-demo'))
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: /說明/ })).toHaveValue(''),
    )
    await user.type(screen.getByRole('textbox', { name: /說明/ }), '另一筆')
    act(() => markSignedOut())
    expect(screen.getByRole('textbox', { name: /說明/ })).toHaveValue('')
  })
})
