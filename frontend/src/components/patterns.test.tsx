/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { useState } from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BottomBar,
  Button,
  DataTable,
  EmptyState,
  SegmentedFilter,
  Thumb,
} from './index'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('DataTable保留欄名、儲存格與資料列身分，重讀不拆掉同一列', () => {
  const columns = [
    {
      key: 'name',
      label: '成員',
      render: (row: { id: string; name: string }) => row.name,
    },
    { key: 'action', label: '操作', render: () => <Button>查看角色</Button> },
  ]
  const props = {
    label: '專案成員',
    columns,
    rowKey: (row: { id: string }) => row.id,
  }
  const view = render(
    <DataTable {...props} rows={[{ id: '1', name: '示範成員' }]} />,
  )
  const row = screen.getByText('示範成員').closest('tr')
  expect(screen.getByRole('table', { name: '專案成員' })).toBeInTheDocument()
  expect(screen.getByRole('columnheader', { name: '成員' })).toHaveAttribute(
    'scope',
    'col',
  )
  expect(screen.getByText('示範成員').closest('td')).toHaveAttribute(
    'data-label',
    '成員',
  )
  expect(within(row!).getByRole('button', { name: '查看角色' })).toBeEnabled()
  view.rerender(
    <DataTable {...props} rows={[{ id: '1', name: '更新成員' }]} />,
  )
  expect(screen.getByText('更新成員').closest('tr')).toBe(row)
})

it('DataTable的欄位className同時加在表頭與每個儲存格', () => {
  render(
    <DataTable
      label="紀錄"
      rows={[{ id: '1', name: '甲', note: '乙' }]}
      rowKey={(row) => row.id}
      columns={[
        {
          key: 'name',
          label: '名稱',
          className: 'wide',
          render: (row) => row.name,
        },
        {
          key: 'note',
          label: '備註',
          numeric: true,
          className: 'narrow',
          render: (row) => row.note,
        },
      ]}
    />,
  )

  expect(screen.getByRole('columnheader', { name: '名稱' })).toHaveClass(
    'wide',
  )
  expect(screen.getByText('甲').closest('td')).toHaveClass('wide')
  // numeric 與自訂 className 可並存。
  expect(screen.getByText('乙').closest('td')).toHaveClass(
    'data-table-number',
    'narrow',
  )
})

it('DataTable的renderDetail在該列下方加一列跨全部欄的明細，沒有明細時DOM不變', () => {
  const columns = [
    { key: 'a', label: 'A', render: (row: { id: string }) => row.id },
    { key: 'b', label: 'B', render: () => 'b' },
    { key: 'c', label: 'C', render: () => 'c' },
  ]
  const rows = [{ id: '1' }, { id: '2' }]
  const plain = render(
    <DataTable
      label="無明細"
      rows={rows}
      rowKey={(row) => row.id}
      columns={columns}
    />,
  )
  const plainHtml = plain.container.innerHTML
  plain.unmount()

  const none = render(
    <DataTable
      label="無明細"
      renderDetail={() => null}
      rows={rows}
      rowKey={(row) => row.id}
      columns={columns}
    />,
  )
  expect(none.container.innerHTML).toBe(plainHtml)
  none.unmount()

  const view = render(
    <DataTable
      label="有明細"
      renderDetail={(row) => (row.id === '2' ? <p>第二列明細</p> : null)}
      rows={rows}
      rowKey={(row) => row.id}
      columns={columns}
    />,
  )
  const detail = screen.getByText('第二列明細').closest('tr')
  expect(detail).toHaveClass('data-table-detail')
  expect(detail?.previousElementSibling).toBe(
    screen.getAllByRole('cell', { name: '2' })[0].closest('tr'),
  )
  expect(detail?.querySelector('td')).toHaveAttribute('colspan', '3')
  expect(view.container.querySelectorAll('.data-table-detail')).toHaveLength(1)
})

it('明細列的樣式只命中它自己的儲存格（子代選擇器），不漏進展開內容裡的巢狀表格', () => {
  const css = readFileSync('src/components/patterns.css', 'utf8')
  const selectors = [...css.matchAll(/([^{}]+)\{/g)]
    .map((match) => match[1].trim())
    .filter((selector) => selector.includes('data-table-detail'))
  expect(selectors.length).toBeGreaterThan(0)
  for (const selector of selectors) {
    expect(selector).not.toMatch(/data-table-detail\s+td/)
    expect(selector).not.toMatch(/data-table-detail\)\s+td/)
  }
})

it('DataTable的numeric欄表頭與儲存格同時帶靠右樣式，其他欄不帶', () => {
  render(
    <DataTable
      label="進度"
      rows={[{ id: '1', name: '示範專案', total: 6 }]}
      rowKey={(row) => row.id}
      columns={[
        { key: 'name', label: '專案', render: (row) => row.name },
        {
          key: 'total',
          label: '派出總數',
          numeric: true,
          render: (row) => row.total,
        },
      ]}
    />,
  )

  expect(screen.getByRole('columnheader', { name: '派出總數' })).toHaveClass(
    'data-table-number',
  )
  expect(screen.getByText('6').closest('td')).toHaveClass('data-table-number')
  expect(screen.getByRole('columnheader', { name: '專案' })).not.toHaveClass(
    'data-table-number',
  )
  expect(screen.getByText('示範專案').closest('td')).not.toHaveClass(
    'data-table-number',
  )
})

it('SegmentedFilter支援鍵盤、停用選項、pressed與可見勾選', () => {
  const changed = vi.fn()
  function Harness() {
    const [value, setValue] = useState('all')
    return (
      <SegmentedFilter
        label="狀態"
        value={value}
        options={[
          { value: 'all', label: '全部', count: 3 },
          { value: 'locked', label: '鎖定', disabled: true },
          { value: 'open', label: '啟用' },
        ]}
        onChange={(next) => {
          changed(next)
          setValue(next)
        }}
      />
    )
  }
  render(<Harness />)
  const all = screen.getByRole('button', { name: '全部 3' })
  all.focus()
  fireEvent.keyDown(all, { key: 'ArrowRight' })
  const open = screen.getByRole('button', { name: '啟用' })
  expect(open).toHaveFocus()
  expect(open).toHaveAttribute('aria-pressed', 'true')
  expect(open).toHaveTextContent('✓')
  fireEvent.click(screen.getByRole('button', { name: '鎖定' }))
  expect(changed).toHaveBeenCalledTimes(1)
  fireEvent.keyDown(open, { key: 'Home' })
  expect(all).toHaveFocus()
  expect(all).toHaveAttribute('aria-pressed', 'true')
})

it.each([
  ['empty', '還沒有任務'],
  ['filtered', '找不到符合的任務'],
  ['forbidden', '沒有權限查看任務'],
  ['error', '無法載入任務'],
  ['loading', '載入中…'],
] as const)('EmptyState %s有不同原因及至多一個補救動作', (kind, title) => {
  const action = vi.fn()
  render(
    <EmptyState
      kind={kind}
      subject="任務"
      description="請依提示繼續。"
      action={
        kind === 'loading' ? undefined : { label: '查看任務', onClick: action }
      }
    />,
  )
  expect(screen.getByRole('heading', { name: title })).toBeInTheDocument()
  if (kind === 'loading') {
    expect(screen.getByRole('status')).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
  } else {
    expect(screen.getAllByRole('button')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '查看任務' }))
    expect(action).toHaveBeenCalledTimes(1)
  }
})

it('Thumb保留原圖與圖下說明，原比例入口可由鍵盤啟動', async () => {
  const open = vi.fn()
  render(
    <Thumb
      src="/example.jpg"
      alt="示範查核照片"
      caption="圖下說明"
      onOpen={open}
    />,
  )
  const image = screen.getByRole('img', { name: '示範查核照片' })
  expect(image).toHaveAttribute('src', '/example.jpg')
  expect(screen.getByText('圖下說明').tagName).toBe('FIGCAPTION')
  const button = screen.getByRole('button', { name: '看原比例：示範查核照片' })
  button.focus()
  await userEvent.keyboard('{Enter}')
  expect(open).toHaveBeenCalledTimes(1)
})

describe('BottomBar', () => {
  it('共用實量列高且清理後恢復，鍵盤視窗縮小時改回文流', () => {
    const viewport = Object.assign(new EventTarget(), { height: 700 })
    vi.stubGlobal('visualViewport', viewport)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      height: 88,
    } as DOMRect)
    const root = document.documentElement
    root.style.setProperty('--field-action-bar-height', '80px')
    const view = render(
      <BottomBar aria-label="作答操作">
        <Button>返回清單</Button>
        <Button variant="primary">儲存結果</Button>
      </BottomBar>,
    )
    const bar = screen.getByLabelText('作答操作')
    expect(bar).toHaveAttribute('data-actions', '2')
    expect(root.style.getPropertyValue('--field-action-bar-height')).toBe(
      '88px',
    )
    viewport.height = 250
    act(() => viewport.dispatchEvent(new Event('resize')))
    expect(bar).toHaveAttribute('data-keyboard-open', 'true')
    viewport.height = 700
    act(() => viewport.dispatchEvent(new Event('resize')))
    expect(bar).toHaveAttribute('data-keyboard-open', 'false')
    view.unmount()
    expect(root.style.getPropertyValue('--field-action-bar-height')).toBe(
      '80px',
    )
    root.style.removeProperty('--field-action-bar-height')
  })
  it.each([true, false])('第三顆操作只在 DEV=%s 提示，不中斷畫面', (dev) => {
    vi.stubEnv('DEV', dev)
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <BottomBar aria-label="測試操作">
        <button>一</button>
        <button>二</button>
        <button>三</button>
      </BottomBar>,
    )
    expect(screen.getAllByRole('button')).toHaveLength(3)
    expect(error).toHaveBeenCalledTimes(dev ? 1 : 0)
    if (dev)
      expect(error).toHaveBeenCalledWith(
        'BottomBar 手機至多提供兩個操作（取消請用頁首返回）',
      )
    vi.unstubAllEnvs()
  })

  it('電腦側欄可以多一個只在電腦出現的操作，手機仍只有兩個', () => {
    vi.stubEnv('DEV', true)
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <BottomBar
        aria-label="開單操作"
        stacked
        desktopOnly={<button>取消</button>}
      >
        <button>先存草稿</button>
        <button>建立並派出</button>
      </BottomBar>,
    )
    expect(error).not.toHaveBeenCalled()
    const bar = screen.getByRole('group', { name: '開單操作' })
    // 手機看得到的操作數是兩個；只在電腦出現的那個包在 desktop-only 容器裡。
    expect(bar).toHaveAttribute('data-actions', '2')
    expect(bar.querySelector('.bottom-bar-desktop-only')?.textContent).toBe(
      '取消',
    )
    // DOM 順序就是視覺順序：退出類在前、主要鈕最後。
    expect(
      screen.getAllByRole('button').map((button) => button.textContent),
    ).toEqual(['取消', '先存草稿', '建立並派出'])
    vi.unstubAllEnvs()
  })

  it('desktopOnly 沒搭配 stacked 時在開發期提示', () => {
    vi.stubEnv('DEV', true)
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <BottomBar aria-label="錯誤配置" desktopOnly={<button>取消</button>}>
        <button>儲存</button>
      </BottomBar>,
    )
    expect(error).toHaveBeenCalledWith(
      'BottomBar 的 desktopOnly 只能搭配 stacked 使用',
    )
    vi.unstubAllEnvs()
  })

  it('說明行以 aria-describedby 關聯整組操作，且不算進操作數', () => {
    render(
      <BottomBar aria-label="開單操作" note="將建立 3 張查驗單" stacked>
        <button>先存草稿</button>
        <button>建立並派出</button>
      </BottomBar>,
    )
    const bar = screen.getByRole('group', { name: '開單操作' })
    expect(bar).toHaveAttribute('data-actions', '2')
    expect(bar).toHaveAttribute('data-stacked', 'true')
    expect(bar).toHaveAccessibleDescription('將建立 3 張查驗單')
  })
})

it.each([
  ['text', 'btn-text'],
  ['danger', 'btn-danger-outline'],
  ['dangerConfirm', 'btn-danger'],
  ['tertiary', 'btn-text'],
  ['destructiveOutline', 'btn-danger-outline'],
  ['destructive', 'btn-danger'],
] as const)('Button %s與舊別名共用%s外觀', (variant, className) => {
  render(<Button variant={variant}>查看資料</Button>)
  expect(screen.getByRole('button')).toHaveClass(className)
})

it('BottomBar不再觸發fixed頁尾留白，舊操作列仍保留保護', () => {
  const css = readFileSync('src/styles/site-footer.css', 'utf8')
  const selectors = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, , body]) => body.includes('padding-block-end: calc('))
    .map(([, selector]) => selector!.trim())
  expect(selectors.length).toBeGreaterThan(0)
  const view = render(
    <>
      <BottomBar className="field-result-actions">
        <Button>返回清單</Button>
        <Button variant="primary">儲存結果</Button>
      </BottomBar>
      <footer className="site-footer">頁尾</footer>
    </>,
  )
  expect(
    selectors.some((rule) => screen.getByRole('contentinfo').matches(rule)),
  ).toBe(false)
  view.rerender(
    <>
      <div className="field-result-actions">
        <button>儲存</button>
      </div>
      <footer className="site-footer">頁尾</footer>
    </>,
  )
  expect(
    selectors.some((rule) => screen.getByRole('contentinfo').matches(rule)),
  ).toBe(true)
})

it('危險觸發鈕在表單內不會成為預設提交鈕', () => {
  const submit = vi.fn((event) => event.preventDefault())
  const trigger = vi.fn()
  render(
    <form onSubmit={submit}>
      <Button variant="danger" onClick={trigger}>
        停用資料
      </Button>
    </form>,
  )
  const button = screen.getByRole('button', { name: '停用資料' })
  expect(button).toHaveAttribute('type', 'button')
  fireEvent.click(button)
  expect(trigger).toHaveBeenCalledTimes(1)
  expect(submit).not.toHaveBeenCalled()
})

it('BottomBar操作變空時移除整列，重新提供操作後仍可使用', () => {
  const view = render(<BottomBar aria-label="作答操作">{null}</BottomBar>)
  expect(screen.queryByRole('group', { name: '作答操作' })).toBeNull()
  view.rerender(
    <BottomBar aria-label="作答操作">
      <Button>儲存結果</Button>
    </BottomBar>,
  )
  expect(screen.getByRole('group', { name: '作答操作' })).toHaveAttribute(
    'data-actions',
    '1',
  )
  view.rerender(<BottomBar aria-label="作答操作">{null}</BottomBar>)
  expect(screen.queryByRole('group', { name: '作答操作' })).toBeNull()
})

it('EmptyState預設接續頁面h1，呼叫端也能指定巢狀層級', () => {
  const view = render(
    <>
      <h1>任務</h1>
      <EmptyState kind="empty" subject="任務" />
    </>,
  )
  expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
    '還沒有任務',
  )
  view.rerender(<EmptyState headingLevel={3} kind="empty" subject="照片" />)
  expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent(
    '還沒有照片',
  )
})

it.each(['altKey', 'ctrlKey', 'metaKey', 'shiftKey'])(
  'SegmentedFilter 放行 %s 快捷鍵且不移動焦點',
  (modifier) => {
    const changed = vi.fn()
    render(
      <SegmentedFilter
        label="狀態"
        value="all"
        options={[
          { value: 'all', label: '全部' },
          { value: 'open', label: '啟用' },
        ]}
        onChange={changed}
      />,
    )
    const all = screen.getByRole('button', { name: '全部' })
    all.focus()
    for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End']) {
      const event = new KeyboardEvent('keydown', {
        key,
        [modifier]: true,
        bubbles: true,
        cancelable: true,
      })
      fireEvent(all, event)
      expect(event.defaultPrevented).toBe(false)
      expect(all).toHaveFocus()
    }
    expect(changed).not.toHaveBeenCalled()
  },
)
