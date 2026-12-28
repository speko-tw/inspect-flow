import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { blankPointRow, type PointRow } from './batchRows'
import { PointGrid } from './PointGrid'

const MODE_KEY = 'inspect-flow:project-item-grid-mode'
const EMPTY_ERROR = '請至少填寫一個檢查項目（名稱與判定）'

// 本組只驗輸入流程；維持 callback 身分，才能沿用真實列元件的 memo。
const ignoreValidation = () => undefined

function Harness({
  initialRows = [blankPointRow('start')],
  errors = {},
}: {
  initialRows?: PointRow[]
  errors?: Record<string, string>
}) {
  const [rows, setRows] = useState(initialRows)
  return (
    <PointGrid
      rows={rows}
      errors={errors}
      onRowsChange={setRows}
      onBlurValidate={ignoreValidation}
      onFocusError={ignoreValidation}
    />
  )
}

function viewport(compact = false) {
  const queries = new Map<
    string,
    {
      matches: boolean
      listeners: Set<(event: MediaQueryListEvent) => void>
    }
  >()
  vi.stubGlobal('matchMedia', (query: string) => {
    const state = queries.get(query) ?? {
      matches: query.includes('40rem') ? compact : !compact,
      listeners: new Set<(event: MediaQueryListEvent) => void>(),
    }
    queries.set(query, state)
    return {
      get matches() {
        return state.matches
      },
      addEventListener: (
        _name: string,
        listener: (event: MediaQueryListEvent) => void,
      ) => state.listeners.add(listener),
      removeEventListener: (
        _name: string,
        listener: (event: MediaQueryListEvent) => void,
      ) => state.listeners.delete(listener),
    }
  })
  return (next: boolean) => {
    act(() => {
      for (const [query, state] of queries) {
        if (!query.includes('40rem')) continue
        state.matches = next
        state.listeners.forEach((listener) =>
          listener({ matches: next } as MediaQueryListEvent),
        )
      }
    })
  }
}

function filledRows(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    ...blankPointRow(`row-${index}`),
    title: `手打項次 ${index + 1}`,
    judgment: 'none' as const,
  }))
}

function useMode(mode: 'table' | 'strip') {
  localStorage.setItem(MODE_KEY, mode)
}

describe('PointGrid 定案輸入流程', () => {
  beforeEach(() => {
    localStorage.clear()
    viewport()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it.each(['table', 'strip'] as const)(
    '%s 的零項次有起始輸入，反覆新增只聚焦同一空白列',
    (mode) => {
      useMode(mode)
      render(<Harness />)
      const title = screen.getByRole('textbox', { name: /^檢查項目名稱/ })
      expect(screen.getByText('已填 0／200')).toBeVisible()
      expect(
        screen.getByText('逐項填寫，或從 Excel 複製後直接貼上。'),
      ).toBeVisible()
      for (let index = 0; index < 3; index += 1) {
        fireEvent.click(
          screen.getByRole('button', { name: '再填一個檢查項目' }),
        )
        expect(title).toHaveFocus()
        expect(
          screen.getAllByRole('textbox', { name: /^檢查項目名稱/ }),
        ).toEqual([title])
      }
      if (mode === 'strip') {
        fireEvent.click(screen.getByRole('button', { name: '複製第 1 項' }))
        expect(screen.getAllByRole('article')).toHaveLength(1)
        expect(title).toHaveFocus()
      }
      const judgment = screen.getByRole('combobox', { name: /^判定/ })
      judgment.focus()
      fireEvent.change(judgment, { target: { value: 'none' } })
      expect(judgment).toHaveFocus()
      expect(screen.queryByText(/目前 .*200/)).not.toBeInTheDocument()
    },
  )

  it.each([0, 1, 3, 200])('已填 %i 項的計數與兩顆動作按鈕上限', (count) => {
    const rows = filledRows(count)
    const { container } = render(
      <Harness initialRows={[...rows, blankPointRow('tail')]} />,
    )
    const heading = within(
      container.querySelector<HTMLElement>('.point-grid__heading')!,
    )
    const actions = within(
      container.querySelector<HTMLElement>('.point-grid__actions')!,
    )
    expect(heading.getByText(`已填 ${count}／200`)).toBeVisible()
    for (const name of ['再填一個檢查項目', '貼上表格資料']) {
      const button = actions.getByRole('button', { name })
      if (count === 200) expect(button).toBeDisabled()
      else expect(button).toBeEnabled()
    }
  })

  it('卡片 200 項時沒有空白續卡，新增與貼上停用', () => {
    useMode('strip')
    const { container } = render(<Harness initialRows={filledRows(200)} />)
    const heading = within(
      container.querySelector<HTMLElement>('.point-grid__heading')!,
    )
    const actions = within(
      container.querySelector<HTMLElement>('.point-grid__actions')!,
    )
    expect(heading.getByText('已填 200／200')).toBeVisible()
    expect(screen.getAllByRole('article')).toHaveLength(200)
    expect(
      actions.getByRole('button', { name: '再填一個檢查項目' }),
    ).toBeDisabled()
    expect(
      actions.getByRole('button', { name: '貼上表格資料' }),
    ).toBeDisabled()
  })

  it('標題有檢視切換，動作與摘要位於清單後，數值例在欄標題下', () => {
    render(<Harness errors={{ 'item:rows': EMPTY_ERROR }} />)
    const grid = screen.getByRole('region', { name: '檢查項目表格' })
    const heading = grid.querySelector('.point-grid__heading')!
    expect(
      within(heading as HTMLElement).getByText('已填 0／200'),
    ).toBeVisible()
    expect(
      within(heading as HTMLElement).getByRole('group', { name: '檢視' }),
    ).toBeVisible()
    const actions = screen.getByRole('button', {
      name: '再填一個檢查項目',
    }).parentElement!
    expect(
      screen.getByRole('table').compareDocumentPosition(actions) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(screen.getByText('還不能建立')).toBeVisible()
    expect(
      actions.compareDocumentPosition(screen.getByRole('alert')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      within(screen.getByRole('columnheader', { name: /標準內容/ })).getByText(
        '例：≥ 0.5、5～10、10 ± 0.5',
      ),
    ).toBeVisible()
    fireEvent.click(
      screen.getByRole('button', { name: `檢查項目：${EMPTY_ERROR}` }),
    )
    expect(screen.getByLabelText('檢查項目名稱 新檢查項目')).toHaveFocus()
  })

  it('移除最後一項後仍有一張可輸入的起始卡', () => {
    useMode('strip')
    render(<Harness initialRows={filledRows(1)} />)
    fireEvent.click(screen.getByRole('button', { name: '移除第 1 項' }))
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByLabelText('檢查項目名稱 第 1 項')).toHaveValue('')
    expect(screen.getByLabelText('檢查項目名稱 第 1 項')).toHaveFocus()
    expect(screen.getByText('已填 0／200')).toBeVisible()
  })

  it('卡片最後欄 Enter 新增下一卡，空卡與 IME Enter 不重複新增', () => {
    useMode('strip')
    render(<Harness initialRows={filledRows(1)} />)
    const instruction = screen.getByLabelText('說明 第 1 項')
    fireEvent.compositionStart(instruction)
    fireEvent.keyDown(instruction, { key: 'Enter', keyCode: 229 })
    expect(screen.getAllByRole('article')).toHaveLength(1)
    fireEvent.compositionEnd(instruction)
    fireEvent.keyDown(instruction, { key: 'Enter', isComposing: true })
    expect(screen.getAllByRole('article')).toHaveLength(1)
    fireEvent.keyDown(instruction, { key: 'Enter' })
    expect(screen.getAllByRole('article')).toHaveLength(2)
    expect(screen.getByLabelText('檢查項目名稱 第 2 項')).toHaveFocus()
    fireEvent.keyDown(screen.getByLabelText('說明 第 2 項'), { key: 'Enter' })
    expect(screen.getAllByRole('article')).toHaveLength(2)
  })

  it('切換保留未完成文字、穩定 ID 與錯誤，卡片數值例就地顯示', () => {
    const row = { ...blankPointRow('partial'), judgment: 'numeric' as const }
    render(
      <Harness
        initialRows={[row, blankPointRow('tail')]}
        errors={{ 'partial:title': '請填寫項次名稱' }}
      />,
    )
    fireEvent.change(screen.getByLabelText('標準內容 第 1 項'), {
      target: { value: '≥ 0.' },
    })
    fireEvent.click(screen.getByRole('button', { name: '卡片' }))
    expect(screen.getByLabelText('標準內容 第 1 項')).toHaveValue('≥ 0.')
    expect(screen.getByLabelText('檢查項目名稱 第 1 項')).toHaveAttribute(
      'data-point-row',
      'partial',
    )
    expect(
      screen.getByLabelText('檢查項目名稱 第 1 項'),
    ).toHaveAccessibleDescription('請填寫項次名稱')
    expect(screen.getByText('例：≥ 0.5、5～10、10 ± 0.5')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '表格' }))
    expect(screen.getByLabelText('標準內容 第 1 項')).toHaveValue('≥ 0.')
  })

  it.each(['table', 'strip'] as const)(
    '%s 手打 3 項後貼上 10 項，取代所有全空列並顯示加入結果',
    (mode) => {
      useMode(mode)
      render(
        <Harness
          initialRows={[
            ...filledRows(3),
            blankPointRow('unused-1'),
            blankPointRow('unused-2'),
          ]}
        />,
      )
      fireEvent.click(screen.getByRole('button', { name: '貼上表格資料' }))
      const dialog = screen.getByRole('dialog')
      const text = Array.from(
        { length: 10 },
        (_, index) => `貼上 ${index + 1}\t無\t\t\t1\t`,
      ).join('\n')
      fireEvent.change(within(dialog).getByRole('textbox'), {
        target: { value: text },
      })
      fireEvent.click(
        within(dialog).getByRole('button', { name: /加入(檢查項目|表格)/ }),
      )
      expect(screen.getByText('已填 13／200')).toBeVisible()
      expect(screen.getByRole('status')).toHaveTextContent(
        '已加入 10 個檢查項目',
      )
      const titles = screen.getAllByRole('textbox', { name: /^檢查項目名稱/ })
      expect(titles).toHaveLength(mode === 'table' ? 14 : 13)
      expect(titles[0]).toHaveValue('手打項次 1')
      expect(titles[3]).toHaveValue('貼上 1')
      expect(titles[3]).toHaveFocus()
    },
  )

  it.each(['table', 'strip'] as const)(
    '%s 貼上保留只有名稱的半填列，相同筆數再次加入仍更新播報',
    (mode) => {
      useMode(mode)
      render(
        <Harness
          initialRows={[
            { ...blankPointRow('partial'), title: '尚未選判定' },
            blankPointRow('tail'),
          ]}
        />,
      )
      let previous: HTMLElement | null = null
      for (let index = 0; index < 2; index += 1) {
        fireEvent.click(screen.getByRole('button', { name: '貼上表格資料' }))
        const dialog = screen.getByRole('dialog')
        fireEvent.change(within(dialog).getByRole('textbox'), {
          target: { value: '新項次\t無\t\t\t1\t' },
        })
        fireEvent.click(
          within(dialog).getByRole('button', {
            name: /加入(檢查項目|表格)/,
          }),
        )
        expect(screen.getByLabelText('檢查項目名稱 第 1 項')).toHaveValue(
          '尚未選判定',
        )
        expect(screen.getByLabelText('判定 第 1 項')).toHaveValue('')
        const notice = screen.getByRole('status')
        expect(notice).toHaveTextContent('已加入 1 個檢查項目')
        if (previous) expect(previous).not.toBeInTheDocument()
        previous = notice
      }
    },
  )

  it('卡片文字判定不顯示數值例', () => {
    useMode('strip')
    render(<Harness />)
    fireEvent.change(screen.getByLabelText('判定 第 1 項'), {
      target: { value: 'text' },
    })
    expect(
      screen.queryByText('例：≥ 0.5、5～10、10 ± 0.5'),
    ).not.toBeInTheDocument()
  })

  it('199 項貼上 1 項恰好達到上限', () => {
    render(<Harness initialRows={filledRows(199)} />)
    fireEvent.click(screen.getByText('貼上表格資料', { selector: 'button' }))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox'), {
      target: { value: '最後一項\t無\t\t\t1\t' },
    })
    const confirm = within(dialog).getByRole('button', { name: '加入表格' })
    expect(confirm).toBeEnabled()
    fireEvent.click(confirm)
    expect(screen.getByText('已填 200／200')).toBeVisible()
    expect(screen.getByLabelText('檢查項目名稱 第 200 項')).toHaveValue(
      '最後一項',
    )
    expect(
      screen.queryByLabelText('檢查項目名稱 新檢查項目'),
    ).not.toBeInTheDocument()
  })

  it('200 項卡片末欄 Enter 保持焦點並揭露上限，貼上不開預覽', () => {
    useMode('strip')
    render(<Harness initialRows={filledRows(200)} />)
    const hint = screen.getByText(/已達 200 個檢查項目上限/)
    const reveal = vi.fn()
    hint.scrollIntoView = reveal
    const last = screen.getByLabelText('說明 第 200 項')
    last.focus()
    fireEvent.keyDown(last, { key: 'Enter' })
    expect(last).toHaveFocus()
    expect(reveal).toHaveBeenCalledOnce()
    fireEvent.paste(last, {
      clipboardData: { getData: () => '新項次\t無' },
    })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(reveal).toHaveBeenCalledTimes(2)
    expect(last).toHaveFocus()
  })

  it('200 項的停用尾列關聯上限說明，且不再提示自動新增', () => {
    render(
      <Harness initialRows={[...filledRows(200), blankPointRow('tail')]} />,
    )
    const tail = screen.getByLabelText('檢查項目名稱 新檢查項目')
    expect(tail).toBeDisabled()
    expect(tail).toHaveAccessibleDescription(/已達 200 個檢查項目上限/)
    expect(tail).not.toHaveAttribute('placeholder')
  })

  it('卡片略過全空中間列後依可見順序編號，錯誤仍可定位', () => {
    const rows = filledRows(3)
    render(
      <Harness
        initialRows={[rows[0], blankPointRow('middle'), rows[2]]}
        errors={{ 'row-2:judgment': '請修正判定' }}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '卡片' }))
    expect(screen.getByLabelText('檢查項目名稱 第 2 項')).toHaveValue(
      '手打項次 3',
    )
    expect(
      screen.queryByLabelText('檢查項目名稱 第 3 項'),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '複製第 2 項' })).toBeVisible()
    expect(
      screen.getByRole('button', {
        name: '第 2 項・判定：請修正判定',
      }),
    ).toBeVisible()
  })

  it('小於 40rem 強制卡片並隱藏切換，不覆寫桌面偏好', () => {
    const resize = viewport(true)
    useMode('table')
    render(<Harness />)
    expect(
      screen.queryByRole('group', { name: '檢視' }),
    ).not.toBeInTheDocument()
    expect(screen.getByLabelText('檢查項目名稱 第 1 項')).toBeVisible()
    fireEvent.change(screen.getByLabelText('檢查項目名稱 第 1 項'), {
      target: { value: '手機輸入保留' },
    })
    expect(localStorage.getItem(MODE_KEY)).toBe('table')
    resize(false)
    expect(screen.getByRole('button', { name: '表格' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByLabelText('檢查項目名稱 第 1 項')).toHaveValue(
      '手機輸入保留',
    )
    expect(screen.getAllByLabelText('檢查項目名稱 新檢查項目')).toHaveLength(1)
  })
})
