import { act, fireEvent, screen, within } from '@testing-library/react'
import { renderWithUploadQueue as render } from '../testing/renderWithUploadQueue'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { markSignedOut } from '../auth/sessionMemory'
import {
  deficienciesApi,
  disableSheetsMock,
  SheetsTimeoutError,
} from '../sheets'
import { ContractError } from '../sheets/contract'
import { DeficienciesTab } from './DeficienciesTab'
import { setupDeficiencies } from './testSupport'

afterEach(() => {
  markSignedOut()
  disableSheetsMock()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function openAddPlace(onChanged = vi.fn()) {
  const context = await setupDeficiencies('engineer')
  const view = render(
    <DeficienciesTab
      sheet={context.sheet}
      userId="demo"
      onChanged={onChanged}
    />,
  )
  const user = userEvent.setup()
  await screen.findAllByRole('button', { name: '再登記一次' })
  const open = async () => {
    await user.click(screen.getByRole('button', { name: '新增另一處缺失' }))
    return screen.findByRole('dialog')
  }
  return { ...context, view, user, open, onChanged }
}

async function fillAddPlace(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
) {
  await user.type(
    within(dialog).getByRole('textbox', { name: /不符合說明/ }),
    '另一側也鬆脫',
  )
  await user.click(within(dialog).getByRole('radio', { name: '嚴重' }))
}

describe('新增另一處缺失：結果不明時不換鍵、不重複登記', () => {
  it('回應遺失（逾時）：說還不確定，取消再開保留輸入，重送沿用原冪等鍵', async () => {
    const { user, open, controls } = await openAddPlace()
    const original = deficienciesApi.create
    const create = vi
      .spyOn(deficienciesApi, 'create')
      .mockImplementationOnce(async (...args) => {
        await original(...args)
        throw new SheetsTimeoutError('POST')
      })
    let dialog = await open()
    await fillAddPlace(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: '確認新增' }))
    expect(await screen.findByText(/還不確定有沒有登記到/)).toBeVisible()
    // 不確定期間內容鎖住，不能改成另一份再送。
    expect(
      within(dialog).getByRole('textbox', { name: /不符合說明/ }),
    ).toBeDisabled()
    await user.click(within(dialog).getByRole('button', { name: '取消' }))
    dialog = await open()
    expect(
      within(dialog).getByRole('textbox', { name: /不符合說明/ }),
    ).toHaveValue('另一側也鬆脫')
    expect(screen.getByText(/還不確定有沒有登記到/)).toBeVisible()
    await user.click(within(dialog).getByRole('button', { name: '確認新增' }))
    await screen.findByText(/已新增另一處缺失/)
    expect(create).toHaveBeenCalledTimes(2)
    expect(create.mock.calls[1]![3]).toBe(create.mock.calls[0]![3])
    expect(create.mock.calls[1]![2]).toEqual(create.mock.calls[0]![2])
    // 兩次呼叫是同一把鍵：伺服器端只會建立一筆（同鍵回放）。
    expect(
      controls.calls.filter((call) => call.id === 'deficiencies.create'),
    ).toHaveLength(2)
  })

  it('明確被拒（4xx）：說沒登記成功，內容仍可改', async () => {
    const { user, open } = await openAddPlace()
    const { SheetsApiError } = await import('../sheets')
    vi.spyOn(deficienciesApi, 'create').mockRejectedValueOnce(
      new SheetsApiError(422, 'field.required'),
    )
    const dialog = await open()
    await fillAddPlace(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: '確認新增' }))
    expect(await screen.findByText(/沒有登記成功/)).toBeVisible()
    expect(
      within(dialog).getByRole('textbox', { name: /不符合說明/ }),
    ).toBeEnabled()
  })
})

describe('寫入成功但回應形狀不對：不當掉、不說失敗、不自動重送', () => {
  it.each([
    ['回應缺 allowed_actions', 'shape'],
    ['嚴格契約檢查拋 ContractError', 'contract'],
  ])('新增另一處缺失：%s', async (_name, kind) => {
    const { user, open, onChanged } = await openAddPlace()
    const list = vi.spyOn(deficienciesApi, 'list')
    const create = vi.spyOn(deficienciesApi, 'create')
    if (kind === 'shape')
      create.mockResolvedValueOnce({
        id: 'demo-new',
        seq: 9,
      } as never)
    else
      create.mockRejectedValueOnce(new ContractError('DeficiencyOut', ['x']))
    const dialog = await open()
    await fillAddPlace(user, dialog)
    const before = list.mock.calls.length
    await user.click(within(dialog).getByRole('button', { name: '確認新增' }))
    expect(await screen.findByText(/已登記，(正在|已)重新讀取/)).toBeVisible()
    expect(screen.queryByText(/沒有登記成功/)).toBeNull()
    expect(create).toHaveBeenCalledTimes(1)
    expect(list.mock.calls.length).toBeGreaterThan(before)
    expect(
      screen.getAllByRole('button', { name: '再登記一次' }).length,
    ).toBeGreaterThan(0)
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('改善登記：回應缺欄位時不當掉，重讀清單、只送一次', async () => {
    const context = await setupDeficiencies('engineer')
    render(<DeficienciesTab sheet={context.sheet} userId="demo" />)
    const user = userEvent.setup()
    await user.click(
      (await screen.findAllByRole('button', { name: '再登記一次' }))[0]!,
    )
    const dialog = screen.getByRole('dialog')
    const register = vi
      .spyOn(deficienciesApi, 'registerFollowUp')
      .mockResolvedValueOnce({ data: { id: 'x' } as never, replayed: false })
    const list = vi.spyOn(deficienciesApi, 'list')
    await user.click(within(dialog).getByRole('radio', { name: '改善中' }))
    await user.type(
      within(dialog).getByRole('textbox', { name: /說明/ }),
      '修復中',
    )
    const before = list.mock.calls.length
    await user.click(within(dialog).getByRole('button', { name: '確認登記' }))
    expect(await screen.findByText(/已登記，(正在|已)重新讀取/)).toBeVisible()
    expect(register).toHaveBeenCalledTimes(1)
    expect(list.mock.calls.length).toBeGreaterThan(before)
  })
})

it.each(['reject', 'timeout'])(
  '#1305：已登記後重讀清單 %s，保留結果並停止更新中提示',
  async (failure) => {
    const { user, open, onChanged } = await openAddPlace()
    const dialog = await open()
    await fillAddPlace(user, dialog)
    const create = vi
      .spyOn(deficienciesApi, 'create')
      .mockResolvedValueOnce({ id: 'DEMO-created' } as never)
    const list = vi.spyOn(deficienciesApi, 'list')
    if (failure === 'reject') list.mockRejectedValueOnce(new Error('DEMO'))
    else list.mockImplementationOnce(() => new Promise(() => {}))
    vi.useFakeTimers()
    fireEvent.click(within(dialog).getByRole('button', { name: '確認新增' }))
    await act(async () => {})
    if (failure === 'timeout') {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(14999)
      })
      expect(
        screen.queryByText('已登記，但最新缺失清單尚未讀到，請重新載入。'),
      ).toBeNull()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1)
      })
    }
    expect(
      screen.getByText('已登記，但最新缺失清單尚未讀到，請重新載入。'),
    ).toHaveClass('notice-warning')
    expect(screen.queryByText('已登記，正在重新讀取。')).toBeNull()
    expect(create).toHaveBeenCalledTimes(1)
    expect(onChanged).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
    fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
    expect(
      await screen.findByText('已登記，已重新讀取最新的缺失清單。'),
    ).toBeVisible()
    expect(create).toHaveBeenCalledTimes(1)
  },
)
