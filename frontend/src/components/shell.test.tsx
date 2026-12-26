import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { waitForFocus } from '../testing/focus'
import { Notice } from '../ui/Notice'
import {
  SHEET_STATUS_BADGES,
  overdueLabel,
  STATUS_BADGES,
} from '../ui/statusBadge'
import {
  Badge,
  BadgeRow,
  BottomBar,
  Button,
  ChipFilter,
  CountCards,
  DangerAction,
  DangerZone,
  DataTable,
  EmptyState,
  FloorFilter,
  JudgeButtons,
  NoBreak,
  ProgressMatrix,
  RowActions,
  StatusLine,
  StatusSentences,
  Tag,
  WizardLayout,
  WizardPreview,
  WizardSection,
  compareFloors,
  keepTogether,
  sumCells,
  type Judgement,
} from './index'

function renderWithRouter(ui: ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>)
}

describe('CountCards', () => {
  const items = [
    { key: 'a', label: '現場待填', count: 7, to: '/a' },
    { key: 'b', label: '缺失待處理', count: 2, tone: 'danger', to: '/b' },
    { key: 'c', label: '逾期', count: 0, tone: 'danger', to: '/c' },
  ] as const

  it('每一格是一個連結，名稱帶數字與標籤', () => {
    renderWithRouter(<CountCards label="進度摘要" items={items} />)
    const list = screen.getByRole('list', { name: '進度摘要' })
    expect(within(list).getAllByRole('link')).toHaveLength(3)
    expect(screen.getByRole('link', { name: /7\s*現場待填/ })).toHaveAttribute(
      'href',
      '/a',
    )
  })

  it('用 onSelect 時是按鈕，沒有目的地時是不可點的純數字', async () => {
    const onSelect = vi.fn()
    renderWithRouter(
      <CountCards
        label="摘要"
        items={[
          { key: 'a', label: '待填', count: 1, onSelect },
          { key: 'b', label: '只讀', count: 2 },
        ]}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: /待填/ }))
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(screen.queryAllByRole('link')).toHaveLength(0)
    expect(screen.getByText('只讀')).toBeInTheDocument()
  })

  it('載入中標示 aria-busy，並以文字說明', () => {
    renderWithRouter(
      <CountCards
        label="摘要"
        items={[{ key: 'a', label: '待填', count: null, to: '/a' }]}
      />,
    )
    expect(screen.getByRole('list', { name: '摘要' })).toHaveAttribute(
      'aria-busy',
      'true',
    )
    expect(screen.getByText('載入中')).toBeInTheDocument()
  })

  it('只有可點的數字有底線，純數字沒有底線也沒有箭頭', () => {
    renderWithRouter(
      <CountCards
        label="摘要"
        items={[
          { key: 'a', label: '待填', count: 7, to: '/a' },
          { key: 'b', label: '按鈕', count: 8, onSelect: () => {} },
          { key: 'c', label: '只讀', count: 9 },
        ]}
      />,
    )
    expect(screen.getByText('7').className).toContain('countLinked')
    expect(screen.getByText('8').className).toContain('countLinked')
    expect(screen.getByText('9').className).not.toContain('countLinked')
    const staticCell = screen.getByText('只讀').closest('li')!
    expect(staticCell.querySelector('[aria-hidden="true"]')).toBeNull()
  })

  it('千位數加逗號，0 張的危險卡不變紅', () => {
    renderWithRouter(
      <CountCards
        label="摘要"
        items={[
          { key: 'a', label: '全部', count: 1234, to: '/a' },
          { key: 'b', label: '逾期', count: 0, tone: 'danger', to: '/b' },
          { key: 'c', label: '缺失', count: 3, tone: 'danger', to: '/c' },
        ]}
      />,
    )
    expect(screen.getByText('1,234')).toBeInTheDocument()
    const zero = screen.getByText('0')
    const three = screen.getByText('3')
    expect(three.className).toContain('countDanger')
    expect(zero.className).not.toContain('countDanger')
  })
})

describe('ProgressMatrix', () => {
  const columns = [
    { key: 'intake', label: '進料' },
    { key: 'build', label: '施工' },
  ]
  const rows = [
    {
      key: 'hvac',
      label: '空調系統',
      cells: {
        intake: { done: 5, total: 8, defects: 1 },
        build: { done: 9, total: 14 },
      },
    },
    {
      key: 'power',
      label: '電氣系統',
      cells: { intake: { done: 3, total: 5 } },
    },
  ]

  it('加總每列、每欄與全部，缺格顯示「—」', () => {
    renderWithRouter(
      <ProgressMatrix label="進度" columns={columns} rows={rows} />,
    )
    const table = screen.getByRole('table', { name: '進度' })
    const body = within(table)
    // 空調列合計 14/22、缺失 1；進料欄合計 8/13、施工欄 9/14；全部 17/27。
    expect(body.getByText('14/22')).toBeInTheDocument()
    expect(body.getByText('8/13')).toBeInTheDocument()
    expect(body.getAllByText('9/14')).toHaveLength(2)
    expect(body.getByText('17/27')).toBeInTheDocument()
    expect(
      body.getByRole('img', { name: '電氣系統沒有施工查驗單' }),
    ).toBeInTheDocument()
  })

  it('每格以 aria-label 說明完成張數與缺失，連結帶入目的地', () => {
    renderWithRouter(
      <ProgressMatrix
        label="進度"
        columns={columns}
        rows={rows}
        cellTo={(row, column) => `/sheets?s=${row.key}&t=${column.key}`}
      />,
    )
    const link = screen.getByRole('link', {
      name: '空調系統 進料：8 張裡完成 5 張，缺失 1 張',
    })
    expect(link).toHaveAttribute('href', '/sheets?s=hvac&t=intake')
  })

  it('零筆時顯示空狀態，載入中顯示載入中', () => {
    const { rerender } = renderWithRouter(
      <ProgressMatrix label="進度" columns={columns} rows={[]} />,
    )
    expect(
      screen.getByRole('heading', { name: '還沒有查驗單' }),
    ).toBeInTheDocument()
    rerender(
      <MemoryRouter>
        <ProgressMatrix label="進度" columns={columns} rows={[]} loading />
      </MemoryRouter>,
    )
    expect(screen.getByRole('status')).toHaveTextContent('載入中…')
  })

  it('sumCells 不計入空格，全空回 undefined', () => {
    expect(sumCells([undefined, undefined])).toBeUndefined()
    expect(
      sumCells([
        { done: 1, total: 2 },
        undefined,
        { done: 2, total: 2, defects: 1 },
      ]),
    ).toEqual({
      done: 3,
      total: 4,
      defects: 1,
    })
  })
})

describe('狀態句', () => {
  it('一行：缺資料時只留下一步', () => {
    render(<StatusLine next="按「＋ 開查驗單」。" />)
    expect(screen.queryByText('現在：')).toBeNull()
    expect(screen.getByText('下一步：')).toBeInTheDocument()
  })

  it('完全沒有內容就不輸出', () => {
    const { container } = render(<StatusLine />)
    expect(container).toBeEmptyDOMElement()
  })

  it('數量加單位自動不可斷行', () => {
    const { container } = render(
      <StatusLine now="共 42 張，7 張等現場填，2026/12/24 到期。" />,
    )
    const together = [...container.querySelectorAll('span span')].map(
      (el) => el.textContent,
    )
    expect(together).toEqual(['42 張', '7 張', '2026/12/24'])
  })

  it('三句用 description list：這是、現在、下一步', () => {
    render(
      <StatusSentences is="施工查驗單" now="已填 3/4 項" next="補完 1 項" />,
    )
    const terms = screen.getAllByRole('term').map((el) => el.textContent)
    expect(terms).toEqual(['這是', '現在', '下一步'])
    expect(screen.getAllByRole('definition')).toHaveLength(3)
  })
})

describe('DangerZone', () => {
  it('沒有內容時整區不出現', () => {
    const { container } = render(<DangerZone />)
    expect(container).toBeEmptyDOMElement()
  })

  it('標題命名整區，每項操作一列並有自己的按鈕', () => {
    render(
      <DangerZone description="這張單還沒派出。">
        <DangerAction
          description="刪除後無法復原。"
          action={<Button variant="danger">刪除這張單</Button>}
        />
        <DangerAction
          description="作廢後仍可恢復。"
          action={<Button variant="danger">作廢這張單</Button>}
        />
      </DangerZone>,
    )
    const region = screen.getByRole('region', { name: '弄錯了？' })
    expect(within(region).getAllByRole('listitem')).toHaveLength(2)
    expect(
      within(region).getByRole('button', { name: '刪除這張單' }),
    ).toHaveClass('btn-danger-outline')
  })
})

describe('精靈', () => {
  it('區段以標題命名，已完成的編號換成 ✓ 並以文字說明', () => {
    render(
      <WizardSection step={1} title="查什麼" done>
        內容
      </WizardSection>,
    )
    const section = screen.getByRole('region', { name: /查什麼/ })
    expect(section).toHaveAttribute('data-done', 'true')
    expect(section).toHaveTextContent('已填好')
  })

  it('預覽與動作並排，動作是一個有名稱的群組並含說明行', () => {
    render(
      <WizardLayout
        preview={<WizardPreview title="將建立 3 張查驗單" />}
        actionsLabel="開單操作"
        actionsNote="還差一個欄位"
        asideAction={<Button>取消</Button>}
        actions={
          <>
            <Button>先存草稿</Button>
            <Button variant="primary">建立並派出</Button>
          </>
        }
      >
        <WizardSection step={1} title="查什麼">
          x
        </WizardSection>
      </WizardLayout>,
    )
    const bar = screen.getByRole('group', { name: '開單操作' })
    expect(bar).toHaveAttribute('data-actions', '2')
    expect(
      screen.getAllByRole('button').map((button) => button.textContent),
    ).toEqual(['取消', '先存草稿', '建立並派出'])
    expect(bar).toHaveAttribute('data-stacked', 'true')
    expect(bar).toHaveAccessibleDescription('還差一個欄位')
    expect(
      screen.getByRole('heading', { name: '將建立 3 張查驗單' }),
    ).toBeInTheDocument()
  })
})

describe('ChipFilter', () => {
  const options = [
    { value: 'all', label: '全部', count: 12 },
    { value: 'pending', label: '待填', count: 7 },
    { value: 'done', label: '完成', count: 0 },
    { value: 'off', label: '停用', count: 2, disabled: true },
  ]

  it('單選：點擊切換、aria-pressed 與帶張數的名稱', async () => {
    const onChange = vi.fn()
    render(
      <ChipFilter
        label="狀態"
        value="all"
        options={options}
        onChange={onChange}
      />,
    )
    const group = screen.getByRole('group', { name: '狀態' })
    expect(
      within(group).getByRole('button', {
        name: '全部，12 張',
        pressed: true,
      }),
    ).toBeInTheDocument()
    await userEvent.click(
      within(group).getByRole('button', { name: '待填，7 張' }),
    )
    expect(onChange).toHaveBeenCalledWith('pending')
    expect(
      within(group).getByRole('button', { name: '停用，2 張' }),
    ).toBeDisabled()
  })

  it('多選：重複點同一顆就取消', async () => {
    const onChange = vi.fn()
    render(
      <ChipFilter
        mode="multi"
        label="類型"
        values={['pending']}
        options={options}
        onChange={onChange}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: '待填，7 張' }))
    expect(onChange).toHaveBeenLastCalledWith([])
    await userEvent.click(screen.getByRole('button', { name: '全部，12 張' }))
    expect(onChange).toHaveBeenLastCalledWith(['pending', 'all'])
  })

  it('方向鍵只移動焦點（跳過停用），Home／End 到頭尾', async () => {
    render(
      <ChipFilter
        label="狀態"
        value="all"
        options={options}
        onChange={() => {}}
      />,
    )
    const [all, pending, done] = screen
      .getAllByRole('button')
      .filter((button) => !(button as HTMLButtonElement).disabled)
    all!.focus()
    await userEvent.keyboard('{ArrowRight}')
    await waitForFocus(pending!)
    await userEvent.keyboard('{End}')
    await waitForFocus(done!)
    await userEvent.keyboard('{ArrowRight}')
    await waitForFocus(all!)
    await userEvent.keyboard('{ArrowLeft}')
    await waitForFocus(done!)
  })
})

describe('FloorFilter', () => {
  it('compareFloors：地下→地上（依數字）→屋頂→其他', () => {
    const sorted = ['屋頂', '10F', '2F', 'B1', '1F', 'B2', '會議室'].toSorted(
      compareFloors,
    )
    expect(sorted).toEqual(['B2', 'B1', '1F', '2F', '10F', '屋頂', '會議室'])
  })

  it('全部樓層在最前、其他在最後，NONE 對應「其他」', async () => {
    const onChange = vi.fn()
    render(
      <FloorFilter
        total={9}
        value=""
        onChange={onChange}
        floors={[
          { floor: 'NONE', count: 1 },
          { floor: '2F', count: 3 },
          { floor: 'B1', count: 5 },
        ]}
      />,
    )
    const names = screen
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label'))
    expect(names).toEqual([
      '全部樓層，9 張',
      'B1，5 張',
      '2F，3 張',
      '其他，1 張',
    ])
    await userEvent.click(screen.getByRole('button', { name: '其他，1 張' }))
    expect(onChange).toHaveBeenCalledWith('NONE')
    await userEvent.click(screen.getByRole('button', { name: '2F，3 張' }))
    expect(onChange).toHaveBeenLastCalledWith('2F')
  })

  it('零筆時只剩「全部樓層」且張數為 0', () => {
    render(<FloorFilter total={0} value="" onChange={() => {}} floors={[]} />)
    expect(screen.getAllByRole('button')).toHaveLength(1)
    expect(
      screen.getByRole('button', { name: '全部樓層，0 張' }),
    ).toBeInTheDocument()
  })
})

describe('JudgeButtons', () => {
  it('初始三顆都未選，群組以 legend 命名', () => {
    render(<JudgeButtons onChange={() => {}} />)
    const group = screen.getByRole('group', { name: '判定結果' })
    const radios = within(group).getAllByRole('radio')
    expect(radios).toHaveLength(3)
    expect(radios.every((radio) => !(radio as HTMLInputElement).checked)).toBe(
      true,
    )
  })

  it('符號加文字，點選與方向鍵都會回報判定', async () => {
    const onChange = vi.fn<(value: Judgement) => void>()
    render(<JudgeButtons onChange={onChange} />)
    expect(screen.getByText('不符合')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: /不符合/ }))
    expect(onChange).toHaveBeenLastCalledWith('FAIL')
    screen.getByRole('radio', { name: '符合' }).focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(onChange).toHaveBeenLastCalledWith('FAIL')
    await userEvent.click(screen.getByRole('radio', { name: /不適用/ }))
    expect(onChange).toHaveBeenLastCalledWith('NA')
  })

  it('已選的那顆 checked，錯誤文字以 aria-describedby 關聯，停用時不可操作', () => {
    const { rerender } = render(
      <JudgeButtons value="PASS" error="請選一個判定" onChange={() => {}} />,
    )
    expect(screen.getByRole('radio', { name: '符合' })).toBeChecked()
    expect(
      screen.getByRole('group', { name: '判定結果' }),
    ).toHaveAccessibleDescription('請選一個判定')
    rerender(<JudgeButtons value="PASS" disabled onChange={() => {}} />)
    expect(screen.getByRole('radio', { name: /不符合/ })).toBeDisabled()
  })
})

describe('BottomBar（v0.8.0）', () => {
  it('把 Fragment 攤平再數操作數', () => {
    render(
      <BottomBar aria-label="開單操作">
        <>
          <button>先存草稿</button>
        </>
        <button>建立並派出</button>
      </BottomBar>,
    )
    expect(screen.getByRole('group', { name: '開單操作' })).toHaveAttribute(
      'data-actions',
      '2',
    )
  })

  it('split=content 只標在兩個操作的列上，預設維持 1:2', () => {
    render(
      <>
        <BottomBar aria-label="填寫操作" split="content">
          <button>暫存離開</button>
          <button>完成查驗（還剩 2 項）</button>
        </BottomBar>
        <BottomBar aria-label="預設操作">
          <button>取消</button>
          <button>儲存</button>
        </BottomBar>
      </>,
    )
    expect(screen.getByRole('group', { name: '填寫操作' })).toHaveAttribute(
      'data-split',
      'content',
    )
    expect(
      screen.getByRole('group', { name: '預設操作' }),
    ).not.toHaveAttribute('data-split')
  })

  it('說明行數字不斷行，停用鈕可另以 noteId 關聯同一段文字', () => {
    render(
      <BottomBar aria-label="完成" note="還差 2 項才能完成" noteId="why">
        <Button disabled aria-describedby="why">
          完成查驗
        </Button>
      </BottomBar>,
    )
    expect(
      screen.getByRole('button', { name: '完成查驗' }),
    ).toHaveAccessibleDescription('還差 2 項才能完成')
    expect(screen.getByText('2 項')).toHaveClass(NoBreakClass())
  })
})

function NoBreakClass() {
  return render(<NoBreak>x</NoBreak>).container.firstElementChild!.className
}

describe('成對清單（DataTable 擴充）', () => {
  const rows = [{ id: '1', name: '防振吊架', tag: '施工', note: '' }]
  const columns = [
    {
      key: 'name',
      label: '分項名稱',
      card: 'title' as const,
      render: (r: (typeof rows)[0]) => r.name,
    },
    {
      key: 'tag',
      label: '類型',
      card: 'tags' as const,
      render: (r: (typeof rows)[0]) => r.tag,
    },
    {
      key: 'note',
      label: '備註',
      card: 'note' as const,
      render: (r: (typeof rows)[0]) => r.note,
    },
    {
      key: 'date',
      label: '日期',
      card: 'hidden' as const,
      render: () => '2026/12/24',
    },
  ]

  it('欄位指定列卡位置時標出 data-card-layout 與每格的位置，空格標為空', () => {
    render(
      <DataTable
        label="查驗單"
        rows={rows}
        columns={columns}
        rowKey={(r) => r.id}
      />,
    )
    const table = screen.getByRole('table', { name: '查驗單' })
    expect(table).toHaveAttribute('data-card-layout', 'true')
    const cells = within(table).getAllByRole('cell')
    expect(cells.map((c) => c.getAttribute('data-card-area'))).toEqual([
      'title',
      'tags',
      'note',
      'hidden',
    ])
    expect(cells[2]).toHaveAttribute('data-empty', 'true')
    expect(cells[0]).not.toHaveAttribute('data-empty')
  })

  it('沒有指定列卡位置時維持舊的欄名加值列卡', () => {
    render(
      <DataTable
        label="舊表"
        rows={rows}
        rowKey={(r) => r.id}
        columns={[{ key: 'name', label: '名稱', render: (r) => r.name }]}
      />,
    )
    expect(screen.getByRole('table', { name: '舊表' })).not.toHaveAttribute(
      'data-card-layout',
    )
  })

  it('零筆時換成空狀態、載入中時換成載入中', () => {
    const { rerender } = render(
      <DataTable
        label="查驗單"
        rows={[] as typeof rows}
        columns={columns}
        rowKey={(r) => r.id}
        emptyState={<EmptyState kind="empty" subject="查驗單" />}
      />,
    )
    expect(screen.queryByRole('table')).toBeNull()
    expect(
      screen.getByRole('heading', { name: '還沒有查驗單' }),
    ).toBeInTheDocument()
    rerender(
      <DataTable
        label="查驗單"
        rows={[] as typeof rows}
        columns={columns}
        rowKey={(r) => r.id}
        loading
      />,
    )
    expect(screen.getByRole('status')).toHaveTextContent('載入中…')
  })

  it('fit 欄標在表頭與儲存格上，分組標題列插在換組的那一列之前', () => {
    const data = [
      { id: '1', system: '空調系統', name: '防振吊架' },
      { id: '2', system: '空調系統', name: '風管' },
      { id: '3', system: '電氣系統', name: '電纜線' },
    ]
    render(
      <DataTable
        label="查驗單"
        rows={data}
        rowKey={(r) => r.id}
        columns={[
          { key: 'name', label: '名稱', render: (r) => r.name },
          { key: 'sys', label: '系統', fit: true, render: (r) => r.system },
        ]}
        groupHeader={(row, index) =>
          index > 0 && data[index - 1]!.system === row.system
            ? null
            : `${row.system} · 組標題`
        }
      />,
    )
    const table = screen.getByRole('table', { name: '查驗單' })
    expect(
      within(table).getByRole('columnheader', { name: '系統' }),
    ).toHaveClass('data-table-fit')
    const headings = table.querySelectorAll('tr.data-table-group > th')
    expect([...headings].map((th) => th.textContent)).toEqual([
      '空調系統 · 組標題',
      '電氣系統 · 組標題',
    ])
    // 標題列跨全部欄、在該組第一列之前。
    expect(headings[0]).toHaveAttribute('colspan', '2')
    expect(headings[0]).toHaveAttribute('scope', 'row')
    // fit 欄的表頭與儲存格標成「必須單行」，版面量測不論字數都會檢查。
    const fitCells = table.querySelectorAll('[data-audit-single]')
    expect(fitCells).toHaveLength(1 + data.length)
    const order = [...table.querySelectorAll('tbody tr')].map(
      (tr) => tr.textContent,
    )
    expect(order[0]).toContain('空調系統 · 組標題')
    expect(order[1]).toContain('防振吊架')
    expect(order[3]).toContain('電氣系統 · 組標題')
  })

  it('BadgeRow 把並排的徽章包成有間距的一組', () => {
    render(
      <BadgeRow>
        <span>待填</span>
        <span>逾期 3 天</span>
      </BadgeRow>,
    )
    expect(screen.getByText('待填').parentElement).toHaveClass('badge-row')
  })

  it('RowActions 讓列內小鈕並排', () => {
    render(
      <RowActions>
        <button>派出</button>
        <button>刪除草稿</button>
      </RowActions>,
    )
    expect(screen.getAllByRole('button')[0]!.parentElement).toHaveClass(
      'data-table-actions',
    )
  })
})

describe('keepTogether', () => {
  it('包住日期、n/m、編號、版次與數量加單位，其餘字原樣', () => {
    const { container } = render(
      <p>
        {keepTogether('DEMO-001 第 2 次送出，6/8 完成，12/24 前補 3 項。')}
      </p>,
    )
    const marked = [...container.querySelectorAll('span')].map(
      (el) => el.textContent,
    )
    expect(marked).toEqual(['DEMO-001', '第 2 次', '6/8', '12/24', '3 項'])
    expect(container.textContent).toBe(
      'DEMO-001 第 2 次送出，6/8 完成，12/24 前補 3 項。',
    )
  })

  it('單一字母開頭的報告編號（R-0009）也包起來', () => {
    const { container } = render(
      <p>{keepTogether('已收進報告 R-0009，另有 RPT-2026-0012。')}</p>,
    )
    const marked = [...container.querySelectorAll('span')].map(
      (el) => el.textContent,
    )
    expect(marked).toEqual(['R-0009', 'RPT-2026-0012'])
  })

  it('沒有需要保護的內容或不是字串時原樣回傳', () => {
    expect(keepTogether('沒有數字')).toBe('沒有數字')
    const element = <b>x</b>
    expect(keepTogether(element)).toBe(element)
  })
})

describe('Tag 與 Badge 被截斷時才補 title', () => {
  it('文字被刪節（scrollWidth 大於 clientWidth）時加上完整文字的 title', () => {
    const scroll = vi
      .spyOn(HTMLElement.prototype, 'scrollWidth', 'get')
      .mockReturnValue(200)
    const client = vi
      .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
      .mockReturnValue(100)
    render(
      <>
        <Tag>地下二層冷凍機房</Tag>
        <Badge>已查完，缺失待處理</Badge>
      </>,
    )
    expect(screen.getByText('地下二層冷凍機房')).toHaveAttribute(
      'title',
      '地下二層冷凍機房',
    )
    expect(screen.getByText('已查完，缺失待處理')).toHaveAttribute(
      'title',
      '已查完，缺失待處理',
    )
    scroll.mockRestore()
    client.mockRestore()
  })

  it('Tag 與 Badge 標成必須單行，供版面量測使用', () => {
    render(
      <>
        <Tag>阿偉</Tag>
        <Badge>待填</Badge>
      </>,
    )
    expect(screen.getByText('阿偉')).toHaveAttribute('data-audit-single')
    expect(screen.getByText('待填')).toHaveAttribute('data-audit-single')
  })

  it('沒被截斷就不加 title', () => {
    render(<Tag>阿偉</Tag>)
    expect(screen.getByText('阿偉')).not.toHaveAttribute('title')
  })
})

describe('Notice warning', () => {
  it('警告款是 notice-warning，只播報（status）、不搶焦點', () => {
    render(<Notice variant="warning">實測 4.2 mm 超出標準。</Notice>)
    const notice = screen.getByRole('status')
    expect(notice).toHaveClass('notice', 'notice-warning')
    expect(notice).not.toHaveAttribute('tabindex')
    fireEvent.blur(notice)
    expect(document.activeElement).not.toBe(notice)
  })
})

describe('查驗單狀態徽章', () => {
  it('新表的用語與顏色：待填外框、缺失待處理橙黃、逾期紅、作廢灰；舊表不被改動', () => {
    expect(SHEET_STATUS_BADGES.PENDING).toEqual({
      label: '待填',
      variant: 'outline',
    })
    expect(SHEET_STATUS_BADGES.DEFICIENCY_OPEN).toEqual({
      label: '已查完，缺失待處理',
      variant: 'warning',
    })
    expect(SHEET_STATUS_BADGES.OVERDUE.variant).toBe('danger')
    expect(SHEET_STATUS_BADGES.IN_PROGRESS.variant).toBe('info')
    expect(SHEET_STATUS_BADGES.VOIDED).toEqual({
      label: '已作廢',
      variant: 'neutral',
    })
    expect(STATUS_BADGES.PENDING.label).toBe('待開始')
    expect(STATUS_BADGES.CANCELLED.label).toBe('已取消')
  })

  it('逾期標籤取整數天、至少 1 天', () => {
    expect(overdueLabel(3)).toBe('逾期 3 天')
    expect(overdueLabel(0)).toBe('逾期 1 天')
    expect(overdueLabel(2.9)).toBe('逾期 2 天')
  })
})
