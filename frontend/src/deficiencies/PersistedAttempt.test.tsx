import { act, screen, within } from '@testing-library/react'
import { renderWithUploadQueue as render } from '../testing/renderWithUploadQueue'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { markSignedOut } from '../auth/sessionMemory'
import {
  deficienciesApi,
  disableSheetsMock,
  SheetsTimeoutError,
} from '../sheets'
import { DeficienciesTab } from './DeficienciesTab'
import { forgetDraftMemoryForReload } from './drafts'
import { setupDeficiencies } from './testSupport'

afterEach(() => {
  markSignedOut()
  disableSheetsMock()
  sessionStorage.clear()
  vi.restoreAllMocks()
})

async function openAddPlace(userId = 'demo') {
  const context = await setupDeficiencies('engineer')
  const view = render(
    <DeficienciesTab sheet={context.sheet} userId={userId} />,
  )
  const user = userEvent.setup()
  await screen.findAllByRole('button', { name: '再登記一次' })
  const open = async () => {
    await user.click(screen.getByRole('button', { name: '新增另一處缺失' }))
    return screen.findByRole('dialog')
  }
  return { ...context, view, user, open }
}

/** 模擬重新整理：卸載畫面，模組內的記憶體狀態不算數，只剩瀏覽器儲存。 */
function reload(
  view: ReturnType<typeof render>,
  sheet: Parameters<typeof DeficienciesTab>[0]['sheet'],
  userId = 'demo',
) {
  view.unmount()
  forgetDraftMemoryForReload()
  return render(<DeficienciesTab sheet={sheet} userId={userId} />)
}

async function fill(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
) {
  await user.type(
    within(dialog).getByRole('textbox', { name: /不符合說明/ }),
    '另一側也鬆脫',
  )
  await user.click(within(dialog).getByRole('radio', { name: '嚴重' }))
}

describe('新增另一處缺失：重新整理後仍以原鍵確認', () => {
  it('結果不明後重新整理：顯示還不確定，原鍵確認後只多一筆並清除儲存', async () => {
    const { user, open, sheet, view, controls } = await openAddPlace()
    const original = deficienciesApi.create
    const create = vi
      .spyOn(deficienciesApi, 'create')
      .mockImplementationOnce(async (...args) => {
        await original(...args)
        throw new SheetsTimeoutError('POST')
      })
    let dialog = await open()
    await fill(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: '確認新增' }))
    await screen.findByText(/還不確定有沒有登記到/)
    const firstKey = create.mock.calls[0]![3]
    const next = reload(view, sheet)
    await screen.findAllByRole('button', { name: '再登記一次' })
    await user.click(screen.getByRole('button', { name: '新增另一處缺失' }))
    dialog = await screen.findByRole('dialog')
    expect(screen.getByText(/還不確定有沒有登記到/)).toBeVisible()
    expect(
      within(dialog).getByRole('textbox', { name: /不符合說明/ }),
    ).toHaveValue('另一側也鬆脫')
    await user.click(within(dialog).getByRole('button', { name: '確認新增' }))
    await screen.findByText(/已新增另一處缺失/)
    expect(create.mock.calls[1]![3]).toBe(firstKey)
    expect(
      controls.calls.filter((call) => call.id === 'deficiencies.create'),
    ).toHaveLength(2)
    expect(
      Object.keys(sessionStorage).filter((key) => key.includes('add-place')),
    ).toEqual([])
    next.unmount()
  })

  it('瀏覽器存不進去時照樣能登記，同一次開啟內仍用記憶體鍵', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    const { user, open } = await openAddPlace()
    const create = vi
      .spyOn(deficienciesApi, 'create')
      .mockRejectedValueOnce(new SheetsTimeoutError('POST'))
    let dialog = await open()
    await fill(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: '確認新增' }))
    await screen.findByText(/還不確定有沒有登記到/)
    await user.click(within(dialog).getByRole('button', { name: '取消' }))
    dialog = await open()
    await user.click(within(dialog).getByRole('button', { name: '確認新增' }))
    await screen.findByText(/已新增另一處缺失/)
    expect(create.mock.calls[1]![3]).toBe(create.mock.calls[0]![3])
  })

  it('換人登入：看不到前一人的輸入與鍵', async () => {
    const { user, open, sheet, view } = await openAddPlace('person-a')
    vi.spyOn(deficienciesApi, 'create').mockRejectedValueOnce(
      new SheetsTimeoutError('POST'),
    )
    const dialog = await open()
    await fill(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: '確認新增' }))
    await screen.findByText(/還不確定有沒有登記到/)
    const next = reload(view, sheet, 'person-b')
    await screen.findAllByRole('button', { name: '再登記一次' })
    await user.click(screen.getByRole('button', { name: '新增另一處缺失' }))
    const other = await screen.findByRole('dialog')
    expect(screen.queryByText(/還不確定有沒有登記到/)).toBeNull()
    expect(
      within(other).getByRole('textbox', { name: /不符合說明/ }),
    ).toHaveValue('')
    next.unmount()
  })

  it('取消未送出的輸入、登出、逾期都會清掉', async () => {
    const { user, open } = await openAddPlace()
    let dialog = await open()
    await fill(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: '取消' }))
    dialog = await open()
    expect(
      within(dialog).getByRole('textbox', { name: /不符合說明/ }),
    ).toHaveValue('')
    // 結果不明後登出：儲存被清掉。
    vi.spyOn(deficienciesApi, 'create').mockRejectedValueOnce(
      new SheetsTimeoutError('POST'),
    )
    await fill(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: '確認新增' }))
    await screen.findByText(/還不確定有沒有登記到/)
    expect(
      Object.keys(sessionStorage).some((key) => key.includes('add-place')),
    ).toBe(true)
    act(() => markSignedOut())
    expect(
      Object.keys(sessionStorage).some((key) => key.includes('add-place')),
    ).toBe(false)
  })

  it('超過保留期限：不默默丟掉，仍先用原鍵確認一次，確認後才清除', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { user, open, sheet, view } = await openAddPlace()
    const create = vi
      .spyOn(deficienciesApi, 'create')
      .mockRejectedValueOnce(new SheetsTimeoutError('POST'))
    let dialog = await open()
    await fill(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: '確認新增' }))
    await screen.findByText(/還不確定有沒有登記到/)
    const firstKey = create.mock.calls[0]![3]
    vi.setSystemTime(Date.now() + 25 * 60 * 60 * 1000)
    const next = reload(view, sheet)
    await screen.findAllByRole('button', { name: '再登記一次' })
    await user.click(screen.getByRole('button', { name: '新增另一處缺失' }))
    dialog = await screen.findByRole('dialog')
    expect(screen.getByText(/超過一天前送出/)).toBeVisible()
    await user.click(within(dialog).getByRole('button', { name: '確認新增' }))
    await screen.findByText(/已新增另一處缺失/)
    expect(create.mock.calls[1]![3]).toBe(firstKey)
    expect(
      Object.keys(sessionStorage).filter((key) => key.includes('add-place')),
    ).toEqual([])
    next.unmount()
    vi.useRealTimers()
  })
})

describe('改善登記：重新整理後仍以原鍵確認', () => {
  it('結果不明後重新整理，再按確認登記沿用原冪等鍵', async () => {
    const context = await setupDeficiencies('engineer')
    const view = render(
      <DeficienciesTab sheet={context.sheet} userId="demo" />,
    )
    const user = userEvent.setup()
    await user.click(
      (await screen.findAllByRole('button', { name: '再登記一次' }))[0]!,
    )
    let dialog = screen.getByRole('dialog')
    const original = deficienciesApi.registerFollowUp
    const register = vi
      .spyOn(deficienciesApi, 'registerFollowUp')
      .mockImplementationOnce(async (...args) => {
        await original(...args)
        throw new SheetsTimeoutError('POST')
      })
    await user.click(within(dialog).getByRole('radio', { name: '改善中' }))
    await user.type(
      within(dialog).getByRole('textbox', { name: /說明/ }),
      '修復中',
    )
    await user.click(within(dialog).getByRole('button', { name: '確認登記' }))
    await screen.findByText(/尚未確認登記結果/)
    const firstKey = register.mock.calls[0]![3]
    view.unmount()
    forgetDraftMemoryForReload()
    render(<DeficienciesTab sheet={context.sheet} userId="demo" />)
    await user.click(
      (await screen.findAllByRole('button', { name: '處理缺失' }))[0]!,
    )
    dialog = screen.getByRole('dialog')
    expect(screen.getByText(/尚未確認登記結果/)).toBeVisible()
    await user.click(within(dialog).getByRole('button', { name: '確認登記' }))
    await screen.findByText('已登記：改善中')
    expect(register.mock.calls[1]![3]).toBe(firstKey)
  })
})
