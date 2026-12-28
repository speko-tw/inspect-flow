import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../../../http'
import {
  createSuggestion,
  listMySuggestions,
  type SuggestionSummary,
} from './api'
import { SuggestionWriteTimeoutError } from './deadline'
import { IDS, makeSummary } from './fixtures'
import { ProjectSuggestionLink } from './ProjectSuggestionLink'
import { ProposeSuggestion } from './ProposeSuggestion'
import { SettingsSuggestionsSection } from './SettingsSuggestionsSection'
import { waitForFocus } from '../../../testing/focus'

vi.mock('./api')

function page(items: SuggestionSummary[], total = items.length) {
  return { items, next_cursor: null, total_count: total }
}

beforeEach(() => {
  window.sessionStorage.clear()
  vi.mocked(listMySuggestions).mockResolvedValue(page([]))
})
afterEach(() => {
  vi.useRealTimers()
  // 先卸載畫面，避免還在跑的效果在 mock 被重設後呼叫到空實作。
  cleanup()
  vi.resetAllMocks()
})

function renderInRouter(ui: React.ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>)
}

describe('TPL-AC33 專案頁「我的範本建議（本案共 N 件）」', () => {
  it('N 是本人在本專案所有狀態的件數，連到預設篩選本案的清單', async () => {
    vi.mocked(listMySuggestions).mockResolvedValue(page([], 3))
    renderInRouter(<ProjectSuggestionLink projectId="p1" refreshKey={0} />)
    const link = await screen.findByRole('link', {
      name: '我的範本建議（本案共 3 件）',
    })
    expect(link).toHaveAttribute(
      'href',
      '/settings/template-suggestions?project=p1',
    )
    expect(listMySuggestions).toHaveBeenCalledWith({
      source_project_id: 'p1',
      limit: 1,
    })
  })

  it('N 為 0 仍可進入清單', async () => {
    renderInRouter(<ProjectSuggestionLink projectId="p1" refreshKey={0} />)
    expect(
      await screen.findByRole('link', { name: '我的範本建議（本案共 0 件）' }),
    ).toBeVisible()
  })

  it('讀不到件數時仍可進入，只是不顯示數字', async () => {
    vi.mocked(listMySuggestions).mockRejectedValue(new HttpError(500))
    renderInRouter(<ProjectSuggestionLink projectId="p1" refreshKey={0} />)
    await waitFor(() => expect(listMySuggestions).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('link', { name: '我的範本建議' })).toBeVisible()
  })

  it('refreshKey 改變時重讀件數', async () => {
    vi.mocked(listMySuggestions).mockResolvedValue(page([], 1))
    const { rerender } = renderInRouter(
      <ProjectSuggestionLink projectId="p1" refreshKey={0} />,
    )
    await screen.findByText('我的範本建議（本案共 1 件）')
    vi.mocked(listMySuggestions).mockResolvedValue(page([], 2))
    rerender(
      <MemoryRouter>
        <ProjectSuggestionLink projectId="p1" refreshKey={1} />
      </MemoryRouter>,
    )
    expect(
      await screen.findByText('我的範本建議（本案共 2 件）'),
    ).toBeVisible()
  })
})

describe('TPL-AC40 設定頁「我的範本建議」區塊只給曾提議者', () => {
  it('曾提議者看到區塊，連到個人清單且錨點可用', async () => {
    vi.mocked(listMySuggestions).mockResolvedValue(page([], 2))
    renderInRouter(<SettingsSuggestionsSection />)
    const section = await screen.findByRole('region', {
      name: '我的範本建議',
    })
    expect(section).toHaveAttribute('id', 'template-suggestions')
    expect(
      within(section).getByRole('link', { name: '開啟我的範本建議' }),
    ).toHaveAttribute('href', '/settings/template-suggestions')
    expect(listMySuggestions).toHaveBeenCalledWith({ limit: 1 })
  })

  it('從未提議、或讀取失敗時不顯示任何區塊', async () => {
    const { container, rerender } = renderInRouter(
      <SettingsSuggestionsSection />,
    )
    await waitFor(() => expect(listMySuggestions).toHaveBeenCalledTimes(1))
    expect(container).toBeEmptyDOMElement()
    vi.mocked(listMySuggestions).mockRejectedValue(new HttpError(403))
    rerender(
      <MemoryRouter key="again">
        <SettingsSuggestionsSection />
      </MemoryRouter>,
    )
    await waitFor(() => expect(listMySuggestions).toHaveBeenCalledTimes(2))
    expect(container).toBeEmptyDOMElement()
  })
})

describe('TPL-AC42 提出建議的事前確認', () => {
  function renderPropose(onProposed = vi.fn()) {
    renderInRouter(
      <ProposeSuggestion
        itemId={IDS.sourceItem}
        itemTitle="鋼筋綁紮"
        onProposed={onProposed}
        projectId={IDS.project}
      />,
    )
    return onProposed
  }

  it('先說明對象、複製內容、不改來源與待審限制，取消不送出', async () => {
    renderPropose()
    fireEvent.click(screen.getByRole('button', { name: /建議.*加入範本庫/ }))
    const box = await screen.findByRole('group', { name: '確認提出建議' })
    expect(within(box).getByText('對象：「鋼筋綁紮」')).toBeVisible()
    expect(box).toHaveTextContent('不改來源、不複製查核結果或照片')
    expect(box).toHaveTextContent(
      '待審期間不能修改，只能撤回；撤回後不能再重送。',
    )
    // 先聚焦取消，避免 Enter 直接送出。
    await waitForFocus(() => within(box).getByRole('button', { name: '取消' }))
    fireEvent.click(within(box).getByRole('button', { name: '取消' }))
    expect(createSuggestion).not.toHaveBeenCalled()
    expect(screen.queryByRole('group', { name: '確認提出建議' })).toBeNull()
  })

  it('成功後留言、提供直達本案清單的連結並通知重讀件數', async () => {
    vi.mocked(createSuggestion).mockResolvedValue({} as never)
    const onProposed = renderPropose()
    fireEvent.click(screen.getByRole('button', { name: /建議.*加入範本庫/ }))
    fireEvent.click(await screen.findByRole('button', { name: '確認提出' }))
    const notice = await screen.findByRole('status')
    expect(notice).toHaveTextContent('「鋼筋綁紮」已送審')
    expect(notice).not.toHaveFocus()
    expect(
      within(notice).getByRole('link', { name: '查看我的範本建議' }),
    ).toHaveAttribute(
      'href',
      `/settings/template-suggestions?project=${IDS.project}`,
    )
    expect(createSuggestion).toHaveBeenCalledWith(IDS.project, IDS.sourceItem)
    expect(onProposed).toHaveBeenCalledTimes(1)
  })

  it('同一來源已有待審或退回件時提醒但不阻擋', async () => {
    vi.mocked(listMySuggestions).mockResolvedValue(
      page([makeSummary({ status: 'RETURNED' })]),
    )
    vi.mocked(createSuggestion).mockResolvedValue({} as never)
    renderPropose()
    fireEvent.click(screen.getByRole('button', { name: /建議.*加入範本庫/ }))
    expect(
      await screen.findByText(/同一來源項目已有待審或退回件/),
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '確認提出' }))
    await screen.findByText(/已送審/)
  })

  it('已撤回或已核准的件不觸發提醒', async () => {
    vi.mocked(listMySuggestions).mockResolvedValue(
      page([
        makeSummary({ status: 'WITHDRAWN' }),
        makeSummary({ status: 'APPROVED' }),
      ]),
    )
    renderPropose()
    fireEvent.click(screen.getByRole('button', { name: /建議.*加入範本庫/ }))
    await screen.findByRole('group', { name: '確認提出建議' })
    await waitFor(() => expect(listMySuggestions).toHaveBeenCalled())
    expect(screen.queryByText(/同一來源項目已有/)).toBeNull()
  })

  it('逾時後完整讀取分頁並找到同來源項目，顯示已提出且不重送', async () => {
    window.sessionStorage.clear()
    vi.mocked(createSuggestion).mockRejectedValueOnce(
      new SuggestionWriteTimeoutError(),
    )
    renderPropose()
    const trigger = screen.getByRole('button', {
      name: /建議.*加入範本庫/,
    })
    fireEvent.click(trigger)
    fireEvent.click(await screen.findByRole('button', { name: '確認提出' }))
    expect(await screen.findByRole('alert')).toBeVisible()
    expect(createSuggestion).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(trigger).toBeDisabled()

    vi.mocked(listMySuggestions)
      .mockResolvedValueOnce({
        items: [],
        next_cursor: 'cursor-next',
        total_count: 101,
      })
      .mockResolvedValueOnce({
        items: [
          makeSummary({
            last_submitted_at: new Date(Date.now() + 1000).toISOString(),
          }),
        ],
        next_cursor: null,
        total_count: 101,
      })
    fireEvent.click(
      screen.getByRole('button', { name: '重新讀取我的建議清單' }),
    )
    expect(
      await screen.findByText(/已在完整清單找到同一來源項目的建議/),
    ).toBeVisible()
    expect(listMySuggestions).toHaveBeenLastCalledWith({
      source_project_id: IDS.project,
      limit: 100,
      cursor: 'cursor-next',
    })
    expect(trigger).toBeEnabled()
    expect(createSuggestion).toHaveBeenCalledTimes(1)
    window.sessionStorage.clear()
  })

  it('完整分頁沒有同來源項目後只在再次確認時手動提出', async () => {
    window.sessionStorage.clear()
    vi.mocked(createSuggestion)
      .mockRejectedValueOnce(new SuggestionWriteTimeoutError())
      .mockResolvedValueOnce({} as never)
    renderPropose()
    const trigger = screen.getByRole('button', {
      name: /建議.*加入範本庫/,
    })
    fireEvent.click(trigger)
    fireEvent.click(await screen.findByRole('button', { name: '確認提出' }))
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(trigger).toBeDisabled()
    expect(createSuggestion).toHaveBeenCalledTimes(1)

    vi.mocked(listMySuggestions)
      .mockResolvedValueOnce({
        items: [],
        next_cursor: 'cursor-next',
        total_count: 0,
      })
      .mockResolvedValueOnce({
        items: [],
        next_cursor: null,
        total_count: 0,
      })
    fireEvent.click(
      screen.getByRole('button', { name: '重新讀取我的建議清單' }),
    )
    expect(
      await screen.findByText(/完整讀取清單後未找到同一來源項目/),
    ).toBeVisible()
    expect(listMySuggestions).toHaveBeenLastCalledWith({
      source_project_id: IDS.project,
      limit: 100,
      cursor: 'cursor-next',
    })
    expect(trigger).toBeDisabled()
    expect(createSuggestion).toHaveBeenCalledTimes(1)

    fireEvent.click(
      screen.getByRole('button', { name: '我已查看清單，仍要提出' }),
    )
    const retryBox = await screen.findByRole('group', {
      name: '確認提出建議',
    })
    expect(retryBox).toBeVisible()
    expect(retryBox).toHaveTextContent(
      '剛才那次可能已經送出，再送會多一件待審',
    )
    expect(createSuggestion).toHaveBeenCalledTimes(1)
    fireEvent.click(await screen.findByRole('button', { name: '確認提出' }))
    await screen.findByText(/已送審/)
    expect(createSuggestion).toHaveBeenCalledTimes(2)
    window.sessionStorage.clear()
  })

  it('清單讀取失敗後，使用者仍可看過清單再確認手動提出', async () => {
    window.sessionStorage.clear()
    vi.mocked(createSuggestion)
      .mockRejectedValueOnce(new SuggestionWriteTimeoutError())
      .mockResolvedValueOnce({} as never)
    renderPropose()
    const trigger = screen.getByRole('button', {
      name: /建議.*加入範本庫/,
    })
    fireEvent.click(trigger)
    fireEvent.click(await screen.findByRole('button', { name: '確認提出' }))
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(trigger).toBeDisabled()

    cleanup()
    renderPropose()
    const lockedTrigger = screen.getByRole('button', {
      name: /建議.*加入範本庫/,
    })
    expect(lockedTrigger).toBeDisabled()
    fireEvent.click(screen.getByRole('link', { name: '查看我的範本建議' }))
    vi.mocked(listMySuggestions).mockRejectedValueOnce(new HttpError(500))
    fireEvent.click(
      screen.getByRole('button', { name: '重新讀取我的建議清單' }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '重新讀取失敗，結果仍不確定。',
    )
    expect(lockedTrigger).toBeDisabled()
    const continueButton = screen.getByRole('button', {
      name: '我已查看清單，仍要提出',
    })
    fireEvent.click(continueButton)
    expect(
      await screen.findByRole('group', { name: '確認提出建議' }),
    ).toBeVisible()
    expect(lockedTrigger).toBeDisabled()
    expect(createSuggestion).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('group', { name: '確認提出建議' })).toBeNull()
    expect(lockedTrigger).toBeDisabled()
    expect(
      screen.getByRole('button', { name: '我已查看清單，仍要提出' }),
    ).toBeEnabled()

    cleanup()
    renderPropose()
    const remountedTrigger = screen.getByRole('button', {
      name: /建議.*加入範本庫/,
    })
    expect(remountedTrigger).toBeDisabled()
    fireEvent.click(
      screen.getByRole('button', { name: '我已查看清單，仍要提出' }),
    )
    expect(
      await screen.findByRole('group', { name: '確認提出建議' }),
    ).toBeVisible()
    expect(createSuggestion).toHaveBeenCalledTimes(1)
    fireEvent.click(await screen.findByRole('button', { name: '確認提出' }))
    await screen.findByText(/已送審/)
    expect(createSuggestion).toHaveBeenCalledTimes(2)
    window.sessionStorage.clear()
  })

  it.each(['APPROVED', 'WITHDRAWN'] as const)(
    '逾時前已存在的來源建議（%s）不算本次提出成功',
    async (status) => {
      const old = makeSummary({ id: `old-${status}`, status })
      vi.mocked(listMySuggestions).mockResolvedValue(page([old]))
      vi.mocked(createSuggestion).mockRejectedValueOnce(
        new SuggestionWriteTimeoutError(),
      )
      renderPropose()
      fireEvent.click(screen.getByRole('button', { name: /建議.*加入範本庫/ }))
      fireEvent.click(await screen.findByRole('button', { name: '確認提出' }))
      await screen.findByRole('alert')
      fireEvent.click(screen.getByRole('button', { name: '取消' }))

      fireEvent.click(
        screen.getByRole('button', { name: '重新讀取我的建議清單' }),
      )
      expect(
        await screen.findByText(/完整讀取清單後未找到同一來源項目/),
      ).toBeVisible()
      expect(
        screen.queryByText(/已在完整清單找到同一來源項目的建議/),
      ).toBeNull()
      expect(createSuggestion).toHaveBeenCalledTimes(1)
    },
  )

  it('再次提出逾時後清除已核對狀態，必須重新讀取清單', async () => {
    vi.mocked(createSuggestion)
      .mockRejectedValueOnce(new SuggestionWriteTimeoutError())
      .mockRejectedValueOnce(new SuggestionWriteTimeoutError())
    renderPropose()
    const trigger = screen.getByRole('button', {
      name: /建議.*加入範本庫/,
    })
    fireEvent.click(trigger)
    fireEvent.click(await screen.findByRole('button', { name: '確認提出' }))
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: '取消' }))

    fireEvent.click(
      screen.getByRole('button', { name: '重新讀取我的建議清單' }),
    )
    await screen.findByText(/完整讀取清單後未找到同一來源項目/)
    fireEvent.click(
      screen.getByRole('button', { name: '我已查看清單，仍要提出' }),
    )
    fireEvent.click(await screen.findByRole('button', { name: '確認提出' }))
    await screen.findByRole('alert')
    expect(createSuggestion).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: '取消' }))

    expect(
      screen.queryByRole('button', { name: '我已查看清單，仍要提出' }),
    ).toBeNull()
    expect(
      window.sessionStorage.getItem(
        `template-suggestion-create:${IDS.project}:${IDS.sourceItem}:reviewed`,
      ),
    ).toBeNull()
    expect(trigger).toBeDisabled()

    cleanup()
    renderPropose()
    expect(
      screen.queryByRole('button', { name: '我已查看清單，仍要提出' }),
    ).toBeNull()
    expect(
      window.sessionStorage.getItem(
        `template-suggestion-create:${IDS.project}:${IDS.sourceItem}:reviewed`,
      ),
    ).toBeNull()
    expect(createSuggestion).toHaveBeenCalledTimes(2)
  })

  it('本人清單核對逾時會解除讀取忙碌並保留人工確認入口', async () => {
    window.sessionStorage.clear()
    vi.mocked(createSuggestion).mockRejectedValueOnce(
      new SuggestionWriteTimeoutError(),
    )
    renderPropose()
    fireEvent.click(screen.getByRole('button', { name: /建議.*加入範本庫/ }))
    fireEvent.click(await screen.findByRole('button', { name: '確認提出' }))
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    fireEvent.click(screen.getByRole('link', { name: '查看我的範本建議' }))
    vi.mocked(listMySuggestions).mockImplementationOnce(
      () => new Promise(() => {}),
    )

    vi.useFakeTimers()
    fireEvent.click(
      screen.getByRole('button', { name: '重新讀取我的建議清單' }),
    )
    expect(screen.getByRole('button', { name: '重新讀取中…' })).toBeDisabled()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000)
    })
    vi.useRealTimers()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '重新讀取失敗，結果仍不確定。',
    )
    expect(
      screen.getByRole('button', { name: '我已查看清單，仍要提出' }),
    ).toBeEnabled()
    expect(createSuggestion).toHaveBeenCalledTimes(1)
    window.sessionStorage.clear()
  })

  it('失權時錯誤就近顯示在確認框內，確認框保持開啟', async () => {
    vi.mocked(createSuggestion).mockRejectedValue(
      new HttpError(403, 'permission.denied'),
    )
    const onProposed = renderPropose()
    fireEvent.click(screen.getByRole('button', { name: /建議.*加入範本庫/ }))
    fireEvent.click(await screen.findByRole('button', { name: '確認提出' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('沒有修改這個專案檢查表的權限')
    expect(screen.getByRole('group', { name: '確認提出建議' })).toBeVisible()
    expect(onProposed).not.toHaveBeenCalled()
  })
})
