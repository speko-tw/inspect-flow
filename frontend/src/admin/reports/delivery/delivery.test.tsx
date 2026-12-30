import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ReportEventDialog } from './ReportEventDialog'
import { ReportDeliveryPanel } from './ReportDeliveryPanel'
import { ReportDefaultsPanel } from './ReportDefaultsPanel'
import {
  exampleDefaults,
  exampleReport,
  exampleTemplates,
} from './testing/fixtures'

const today = '2026-12-26'

describe('登記確認', () => {
  it('送出紀錄顯示實際回覆人與方式，並區分登記人', () => {
    render(
      <ReportDeliveryPanel
        report={{
          ...exampleReport,
          sent_on: '2026-12-25',
          owner_response: {
            kind: 'OWNER_ACCEPTED',
            occurred_on: '2026-12-26',
            actor_name: '示範經理',
            responder_name: 'DEMO 業主代表',
            reply_channel: 'PHONE',
          },
        }}
        canManage
        onRegister={vi.fn()}
        historyHref="#history"
      />,
    )
    expect(screen.getByText(/由 示範經理 登記/)).toBeVisible()
    expect(screen.getByText('回覆人：DEMO 業主代表')).toBeVisible()
    expect(screen.getByText('回覆方式：電話')).toBeVisible()
  })

  it('登記使用 modal，背景不可互動；取消後還原背景與焦點', async () => {
    const { container } = render(
      <ReportDeliveryPanel
        report={exampleReport}
        canManage
        onRegister={vi.fn()}
        historyHref="#history"
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: '登記送出' }))
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true')
    expect(document.body.textContent ?? '').not.toMatch(
      /[，。；：！？、] [\p{Script=Han}]/u,
    )
    expect(container).toHaveAttribute('inert')
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(container).not.toHaveAttribute('inert')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '登記送出' })).toHaveFocus(),
    )
  })

  it('紙本退回僅保留規格說明，不混入不接受的規則', async () => {
    render(
      <ReportDeliveryPanel
        report={{ ...exampleReport, sent_on: today, is_latest_sent: true }}
        canManage
        onRegister={vi.fn()}
        historyHref="#history"
      />,
    )
    expect(screen.queryByText(/更正仍是/)).toBeNull()
    const trigger = screen.getByRole('button', { name: '登記紙本退回' })
    await userEvent.click(trigger)
    expect(trigger).not.toBeVisible()
    const dialog = screen.getByRole('dialog')
    expect(dialog).not.toHaveTextContent('更正仍是版次 A')
    expect(dialog).toHaveTextContent('只有業主高層退回紙本')
    expect(dialog).toHaveTextContent('新版會變成版次 B')
    expect(document.body.textContent ?? '').not.toMatch(
      /[，。；：！？、] [\p{Script=Han}]/u,
    )
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(trigger).toBeVisible()
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it('被取代的舊版不能事後補登送出', () => {
    render(
      <ReportDeliveryPanel
        report={{ ...exampleReport, lifecycle: 'SUPERSEDED_UNSENT' }}
        canManage
        onRegister={vi.fn()}
        historyHref="#history"
      />,
    )
    expect(
      screen.queryByRole('button', { name: '登記送出' }),
    ).not.toBeInTheDocument()
  })

  it('未送出且已被取代時明示已換掉，不引導在本份登記', () => {
    render(
      <ReportDeliveryPanel
        report={{
          ...exampleReport,
          status: 'SUPERSEDED',
          lifecycle: 'SUPERSEDED_UNSENT',
          sent_on: null,
        }}
        canManage
        onRegister={vi.fn()}
        historyHref="#history"
      />,
    )
    expect(screen.getByText(/未送出，已換掉/)).toBeVisible()
    expect(screen.queryByText(/在這裡登記/)).toBeNull()
    expect(screen.queryByRole('button', { name: '登記送出' })).toBeNull()
  })

  it('被取代且曾紙本退回的舊版不再指示依退回意見更正', () => {
    render(
      <ReportDeliveryPanel
        report={{
          ...exampleReport,
          status: 'SUPERSEDED',
          lifecycle: 'SUPERSEDED_SENT',
          sent_on: today,
          paper_returned_on: '2026-12-24',
          paper_return_note: 'DEMO 退回意見',
        }}
        canManage
        onRegister={vi.fn()}
        historyHref="#history"
      />,
    )
    expect(
      screen.getByText(/此版已被新版取代/).closest('div'),
    ).toHaveTextContent(/業主高層於\s*2026\/12\/24\s*退回紙本/)
    expect(screen.getByText(/12\/24/)).toBeVisible()
    expect(screen.getByText(/退回紙本。/)).toBeVisible()
    expect(screen.getByText('退回意見：DEMO 退回意見')).toBeVisible()
    expect(
      screen.queryByText(/退回紙本，請依退回意見更正；新版會是/),
    ).not.toBeInTheDocument()
  })

  it('不能登記時不把封存或其他限制錯說成只有經理有權', () => {
    render(
      <ReportDeliveryPanel
        report={exampleReport}
        canManage={false}
        onRegister={vi.fn()}
        historyHref="#history"
      />,
    )
    expect(
      screen.queryByText('只有專案經理可以登記。'),
    ).not.toBeInTheDocument()
  })

  it('送出用預設台北日期，取消不寫入', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const cancel = vi.fn()
    render(
      <ReportEventDialog
        action="sent"
        report={exampleReport}
        today={today}
        onSave={save}
        onCancel={cancel}
      />,
    )
    await userEvent.click(screen.getByText('取消'))
    expect(cancel).toHaveBeenCalledOnce()
    expect(save).not.toHaveBeenCalled()
    await userEvent.click(screen.getByText('確認登記'))
    expect(save).toHaveBeenCalledWith({ kind: 'SENT', occurred_on: today })
  })

  it('業主回覆群組用日期欄相同的必填標記並對齊欄位', () => {
    render(
      <ReportEventDialog
        action="response"
        report={{ ...exampleReport, sent_on: today, is_latest_sent: true }}
        today={today}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    )

    const group = screen.getByRole('group', {
      name: '業主回覆（必填）',
    })
    expect(group).toHaveClass('delivery-response-options')
    expect(group.querySelector('legend .required-mark')).toBeInTheDocument()
    expect(group.querySelector('legend .visually-hidden')).toHaveTextContent(
      '（必填）',
    )
    expect(
      within(group)
        .getAllByRole('radio')
        .every((radio) => radio.hasAttribute('required')),
    ).toBe(true)
    expect(screen.getByLabelText(/回覆日期/)).toBeRequired()
  })

  it('業主回覆選中項沿用原生單選樣式', async () => {
    render(
      <ReportEventDialog
        action="response"
        report={{ ...exampleReport, sent_on: today, is_latest_sent: true }}
        today={today}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    )
    const option = screen.getByRole('radio', { name: '業主接受查驗' })
    await userEvent.click(option)
    expect(option).toBeChecked()
    expect(option.closest('label')?.querySelector('strong')).toBeNull()
  })

  it.each(['2026-12-21', '2026-12-27', ''])(
    '日期 %s 不在核發日至今天之間，不寫入',
    async (date) => {
      const save = vi.fn()
      render(
        <ReportEventDialog
          action="sent"
          report={exampleReport}
          today={today}
          onSave={save}
          onCancel={vi.fn()}
        />,
      )
      fireEvent.change(screen.getByLabelText(/送出日期/), {
        target: { value: date },
      })
      await userEvent.click(screen.getByText('確認登記'))
      expect(await screen.findByRole('alert')).toHaveTextContent('之間的日期')
      expect(save).not.toHaveBeenCalled()
    },
  )

  it('不接受必填原因；回覆不得早於送出日', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    render(
      <ReportEventDialog
        action="response"
        report={{ ...exampleReport, sent_on: '2026-12-25' }}
        today={today}
        onSave={save}
        onCancel={vi.fn()}
      />,
    )
    await userEvent.click(screen.getByLabelText('業主不接受查驗'))
    await userEvent.click(screen.getByText('確認登記'))
    expect(save).not.toHaveBeenCalled()
    expect(await screen.findByRole('alert')).toHaveTextContent('請填寫原因')
    fireEvent.change(screen.getByLabelText('原因（必填）'), {
      target: { value: '少了位置圖' },
    })
    fireEvent.change(screen.getByLabelText(/回覆日期/), {
      target: { value: '2026-12-24' },
    })
    await userEvent.click(screen.getByText('確認登記'))
    expect(save).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText(/回覆日期/), {
      target: { value: today },
    })
    await userEvent.click(screen.getByText('確認登記'))
    expect(save).toHaveBeenCalledWith({
      kind: 'OWNER_REJECTED',
      occurred_on: today,
      note: '少了位置圖',
    })
  })

  it('接受只需選項及確認；錯誤留在原框並提供最新送出連結', async () => {
    render(
      <ReportEventDialog
        action="response"
        report={{ ...exampleReport, sent_on: '2026-12-25' }}
        today={today}
        onSave={vi.fn().mockRejectedValue(new Error('NOT_LATEST_SENT'))}
        onCancel={vi.fn()}
      />,
    )
    await userEvent.click(screen.getByLabelText('業主接受查驗'))
    await userEvent.click(screen.getByText('確認登記'))
    expect(await screen.findByRole('alert')).toHaveTextContent('最新那份')
    expect(screen.getByRole('link')).toHaveAttribute('href', '#latest-sent')
    expect(screen.getByRole('dialog')).toBeVisible()
  })

  it('紙本退回先說明版次後果；意見選填且防止重複送出', async () => {
    let finish!: () => void
    const save = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    render(
      <ReportEventDialog
        action="paper"
        report={{ ...exampleReport, sent_on: '2026-12-25' }}
        today={today}
        onSave={save}
        onCancel={vi.fn()}
      />,
    )
    expect(screen.getByRole('dialog')).toHaveTextContent('新版會變成版次 B')
    await userEvent.dblClick(screen.getByText('確認登記'))
    expect(save).toHaveBeenCalledOnce()
    expect(save).toHaveBeenCalledWith({
      kind: 'PAPER_RETURNED',
      occurred_on: today,
    })
    finish()
    await waitFor(() => expect(screen.getByText('確認登記')).toBeEnabled())
  })

  it('非經理沒有寫入入口；不是最近已送出版本只提供連結', () => {
    const { rerender } = render(
      <ReportDeliveryPanel
        report={exampleReport}
        canManage={false}
        onRegister={vi.fn()}
        historyHref="#history"
      />,
    )
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    rerender(
      <ReportDeliveryPanel
        report={{ ...exampleReport, sent_on: '2026-12-25' }}
        canManage
        onRegister={vi.fn()}
        historyHref="#history"
      />,
    )
    expect(screen.queryByText('登記業主回覆')).not.toBeInTheDocument()
    expect(screen.getByText('請到最新送出的那份登記')).toBeVisible()
  })
})

describe('專案設定', () => {
  it.each([
    [0, 100, 100],
    [100, 100, 101],
    [120, 100, 121],
    [120, 200, 200],
  ])(
    '高水位 %s、起始號 %s，下一份從 %s 開始',
    (highestAssigned, start, next) => {
      render(
        <ReportDefaultsPanel
          value={{ ...exampleDefaults, report_number_start: start }}
          templates={exampleTemplates}
          highestAssigned={highestAssigned}
          canManage
          onSave={vi.fn()}
        />,
      )
      expect(screen.getByRole('note')).toHaveTextContent(
        `下一份會從第 ${next} 號開始`,
      )
    },
  )

  it('序號用盡不顯示不存在的下一號，超出起始號上限不送出', async () => {
    const save = vi.fn()
    render(
      <ReportDefaultsPanel
        value={{ ...exampleDefaults, report_number_start: 2147483647 }}
        templates={exampleTemplates}
        highestAssigned={2147483647}
        canManage
        onSave={save}
      />,
    )
    expect(screen.getByRole('note')).toHaveTextContent('無法再自動配號')
    expect(screen.queryByText(/下一份會從第/)).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('編號起始號（選填）'), {
      target: { value: '2147483648' },
    })
    await userEvent.click(screen.getByText('儲存設定'))
    expect(screen.getByRole('alert')).toHaveTextContent('不可超過 2147483647')
    expect(save).not.toHaveBeenCalled()
  })

  it('編輯即更新下一號，取消還原設定與配號預覽', async () => {
    const save = vi.fn()
    const dirty = vi.fn()
    render(
      <ReportDefaultsPanel
        value={exampleDefaults}
        templates={exampleTemplates}
        highestAssigned={100}
        canManage
        onSave={save}
        onDirtyChange={dirty}
      />,
    )
    fireEvent.change(screen.getByLabelText('編號起始號（選填）'), {
      target: { value: '200' },
    })
    expect(screen.getByRole('note')).toHaveTextContent('第 200 號')
    expect(dirty).toHaveBeenLastCalledWith(true)
    await userEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.getByRole('note')).toHaveTextContent('第 101 號')
    expect(dirty).toHaveBeenLastCalledWith(false)
    expect(save).not.toHaveBeenCalled()
  })

  it('無法定位的一般失敗不錯標成編號錯誤，保留輸入', async () => {
    render(
      <ReportDefaultsPanel
        value={exampleDefaults}
        templates={exampleTemplates}
        highestAssigned={0}
        canManage
        onSave={vi.fn().mockRejectedValue(new Error('network'))}
      />,
    )
    await userEvent.click(screen.getByText('儲存設定'))
    expect(await screen.findByRole('alert')).toHaveTextContent('結果尚未確認')
    expect(screen.getByRole('button', { name: '儲存設定' })).toBeDisabled()
    expect(screen.getByLabelText('編號起始號（選填）')).not.toHaveAttribute(
      'aria-invalid',
      'true',
    )
    expect(screen.getByLabelText('編號起始號（選填）')).toHaveValue(100)
  })

  it('可以清除預設樣板，改用系統最新內建版面', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    render(
      <ReportDefaultsPanel
        value={exampleDefaults}
        templates={exampleTemplates}
        highestAssigned={0}
        canManage
        onSave={save}
      />,
    )
    await userEvent.selectOptions(
      screen.getByLabelText('預設報告樣板（選填）'),
      '',
    )
    await userEvent.click(screen.getByText('儲存設定'))
    expect(save).toHaveBeenCalledWith({
      default_template_id: null,
    })
  })

  it('拒絕低於現值或最高已配發號，合法設定才寫入', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    render(
      <ReportDefaultsPanel
        value={exampleDefaults}
        templates={exampleTemplates}
        highestAssigned={120}
        canManage
        onSave={save}
      />,
    )
    fireEvent.change(screen.getByLabelText('編號起始號（選填）'), {
      target: { value: '110' },
    })
    await userEvent.click(screen.getByText('儲存設定'))
    expect(save).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('至少為 120')
    fireEvent.change(screen.getByLabelText('編號起始號（選填）'), {
      target: { value: '121' },
    })
    await userEvent.click(screen.getByText('儲存設定'))
    expect(save).toHaveBeenCalledWith({
      report_number_start: 121,
    })
    expect(await screen.findByRole('status')).toHaveTextContent('已儲存')
  })

  it('不可用預設樣板有退回提示，唯讀者不能提交', () => {
    render(
      <ReportDefaultsPanel
        value={exampleDefaults}
        templates={[]}
        highestAssigned={0}
        canManage={false}
        onSave={vi.fn()}
      />,
    )
    expect(screen.getByRole('status')).toHaveTextContent('系統最新內建版面')
    expect(screen.getByText('儲存設定').closest('button')).toBeDisabled()
  })
})
