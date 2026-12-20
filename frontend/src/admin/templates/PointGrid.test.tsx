import { isInaccessible } from '@testing-library/dom'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { blankPointRow, type PointRow } from './batchRows'
import { PointGrid } from './PointGrid'

let testRowSequence = 0

function testBlankPointRow() {
  testRowSequence += 1
  return blankPointRow(`test-row-${testRowSequence}`)
}

function Harness({
  initialRows = [testBlankPointRow()],
  onBlurValidate = vi.fn(),
  errors = {},
}: {
  initialRows?: PointRow[]
  onBlurValidate?: (row: PointRow) => void
  errors?: Record<string, string>
}) {
  const [rows, setRows] = useState(initialRows)
  return (
    <PointGrid
      rows={rows}
      errors={errors}
      onRowsChange={setRows}
      onBlurValidate={onBlurValidate}
      onFocusError={vi.fn()}
    />
  )
}

const GRID_MODE_KEY = 'inspect-flow:project-item-grid-mode'

function stubMedia(matches: boolean) {
  const listeners = new Set<(event: MediaQueryListEvent) => void>()
  const query = {
    matches,
    media: '(min-width: 900px) and (pointer: fine)',
    onchange: null,
    addEventListener: (
      _type: string,
      listener: (event: MediaQueryListEvent) => void,
    ) => listeners.add(listener),
    removeEventListener: (
      _type: string,
      listener: (event: MediaQueryListEvent) => void,
    ) => listeners.delete(listener),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  } as unknown as MediaQueryList
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn((text: string) =>
      text.includes('40rem')
        ? {
            ...query,
            matches: false,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
          }
        : query,
    ),
  })
  return {
    change(next: boolean) {
      Object.defineProperty(query, 'matches', {
        configurable: true,
        value: next,
      })
      listeners.forEach((listener) =>
        listener({ matches: next } as MediaQueryListEvent),
      )
    },
  }
}

describe('PointGrid', () => {
  beforeEach(() => window.localStorage.removeItem(GRID_MODE_KEY))
  afterEach(() => {
    window.localStorage.removeItem(GRID_MODE_KEY)
    Reflect.deleteProperty(window, 'matchMedia')
    vi.restoreAllMocks()
  })

  it('卡片零項次預設一張可輸入卡片與操作說明，仍計為零', () => {
    stubMedia(false)
    render(<Harness />)

    expect(screen.getByLabelText('項次名稱 第 1 項')).toHaveValue('')
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByText('已填 0／200')).toBeVisible()
    expect(
      screen.getByText('逐項填寫，或從 Excel 複製後直接貼上。'),
    ).toBeVisible()
  })

  it('零項次切換後重用空卡，填寫後新增下一卡且保留原資料', () => {
    stubMedia(true)
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: '卡片' }))
    const first = screen.getByLabelText('項次名稱 第 1 項')
    fireEvent.click(screen.getByRole('button', { name: '＋ 新增項次' }))
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(first).toHaveFocus()
    fireEvent.change(first, { target: { value: '第一列' } })
    fireEvent.click(screen.getByRole('button', { name: '＋ 新增項次' }))
    expect(screen.getAllByRole('article')).toHaveLength(2)
    expect(screen.getByLabelText('項次名稱 第 2 項')).toHaveFocus()
    fireEvent.change(screen.getByLabelText('項次名稱 第 2 項'), {
      target: { value: '第二列' },
    })
    expect(screen.getByLabelText('項次名稱 第 1 項')).toBe(first)
    fireEvent.click(screen.getByRole('button', { name: '表格' }))
    fireEvent.click(screen.getByRole('button', { name: '卡片' }))
    expect(screen.getByLabelText('項次名稱 第 2 項')).toHaveValue('第二列')
  })

  it('寬桌面預設表格、窄觸控預設卡片，未手選時跟隨媒體變化', () => {
    const media = stubMedia(false)
    const { rerender } = render(<Harness />)
    expect(screen.getByRole('button', { name: '卡片' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.queryByLabelText('項次名稱 新項次')).not.toBeInTheDocument()

    act(() => media.change(true))
    expect(screen.getByRole('button', { name: '表格' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    act(() => media.change(false))
    expect(screen.getByRole('button', { name: '卡片' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    act(() => media.change(true))
    expect(screen.getByRole('button', { name: '表格' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    rerender(<Harness />)
    cleanup()
    stubMedia(true)
    render(<Harness />)
    expect(screen.getByRole('button', { name: '表格' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('手動切換記住偏好且不遺失列值，卡片不顯示自動空卡', () => {
    const media = stubMedia(true)
    const first = {
      ...testBlankPointRow(),
      title: '留存項次',
      judgment: 'none' as const,
    }
    render(<Harness initialRows={[first, testBlankPointRow()]} />)
    fireEvent.click(screen.getByRole('button', { name: '卡片' }))
    expect(window.localStorage.getItem(GRID_MODE_KEY)).toBe('strip')
    act(() => media.change(true))
    act(() => media.change(false))
    act(() => media.change(true))
    expect(screen.getByRole('button', { name: '卡片' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByLabelText('項次名稱 第 1 項')).toHaveValue('留存項次')
    expect(screen.queryByLabelText('項次名稱 新項次')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '＋ 新增項次' }))
    expect(screen.getByLabelText('項次名稱 第 2 項')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('項次名稱 第 2 項'), {
      target: { value: '第二項' },
    })
    expect(screen.queryByLabelText('項次名稱 新項次')).not.toBeInTheDocument()
    expect(screen.getByText('已填 2／200')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '表格' }))
    expect(screen.getByLabelText('項次名稱 第 1 項')).toHaveValue('留存項次')
    expect(screen.getByLabelText('項次名稱 第 2 項')).toHaveValue('第二項')
    expect(screen.getByLabelText('項次名稱 新項次')).toBeInTheDocument()
  })

  it('卡片模式使用共同貼上預覽並顯示加入項次', () => {
    stubMedia(false)
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: '貼上表格資料' }))
    const dialog = screen.getByRole('dialog', { name: '預覽貼上的表格資料' })
    fireEvent.change(within(dialog).getByLabelText('貼上表格資料內容'), {
      target: { value: '壓力\t數值\t>= 0.5\tMPa\t1\t記錄' },
    })
    expect(within(dialog).getByText('偵測格式：Tab 分隔')).toBeVisible()
    expect(
      within(dialog).getByRole('button', { name: '加入項次' }),
    ).toBeEnabled()
    fireEvent.click(within(dialog).getByRole('button', { name: '加入項次' }))
    expect(screen.getByLabelText('項次名稱 第 1 項')).toHaveValue('壓力')
  })

  it('有效白話預覽與錯誤預覽使用不同語意狀態', () => {
    const valid = {
      ...testBlankPointRow(),
      title: '壓力',
      judgment: 'numeric' as const,
      standard: '≥ 0.5',
      unit: 'MPa',
    }
    const invalid = {
      ...testBlankPointRow(),
      title: '錯誤標準',
      judgment: 'numeric' as const,
      standard: '不是數值標準',
      unit: 'MPa',
    }
    render(<Harness initialRows={[valid, invalid]} />)

    expect(screen.getByText('→ 0.5 以上 MPa')).toHaveClass(
      'point-grid__standard-preview',
    )
    expect(screen.getByText('數值格式需修正')).toHaveClass(
      'point-grid__standard-preview',
      'is-invalid',
    )
  })

  it('卡片明確新增的卡片清空後仍保留到使用者移除', () => {
    stubMedia(false)
    render(<Harness />)
    fireEvent.change(screen.getByLabelText('項次名稱 第 1 項'), {
      target: { value: '保留第一項' },
    })
    fireEvent.click(screen.getByRole('button', { name: '＋ 新增項次' }))
    const title = screen.getByLabelText('項次名稱 第 2 項')
    fireEvent.change(title, { target: { value: '暫填項次' } })
    fireEvent.change(title, { target: { value: '' } })

    expect(title).toHaveValue('')
    expect(screen.getByRole('button', { name: '移除第 2 列' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '移除第 2 列' }))
    expect(title).not.toBeInTheDocument()
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByLabelText('項次名稱 第 1 項')).toHaveFocus()
  })

  it('卡片貼上有錯但全空的列仍可見並可修正', () => {
    stubMedia(false)
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: '貼上表格資料' }))
    const dialog = screen.getByRole('dialog', { name: '預覽貼上的表格資料' })
    fireEvent.change(within(dialog).getByLabelText('貼上表格資料內容'), {
      target: { value: '\t\t\t\t1\t\r\n' },
    })
    expect(within(dialog).getByText('1 列需修正')).toBeVisible()
    fireEvent.click(within(dialog).getByRole('button', { name: '加入項次' }))

    const title = screen.getByLabelText('項次名稱 第 1 項')
    expect(title).toBeVisible()
    fireEvent.change(title, { target: { value: '可修正的貼上項次' } })
    expect(screen.getByLabelText('項次名稱 第 1 項')).toHaveValue(
      '可修正的貼上項次',
    )
  })

  it('卡片 Enter 移到下一個可見欄位', () => {
    stubMedia(false)
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: '＋ 新增項次' }))
    const title = screen.getByLabelText('項次名稱 第 1 項')
    title.focus()
    fireEvent.keyDown(title, { key: 'Enter' })
    expect(screen.getByLabelText('判定 第 1 項')).toHaveFocus()
  })

  it('末列輸入即保留原列並建立新的空白尾列', () => {
    render(<Harness />)
    const tail = screen.getByLabelText('項次名稱 新項次')
    fireEvent.change(tail, { target: { value: '外觀檢查' } })
    expect(screen.getByLabelText('項次名稱 第 1 項')).toHaveValue('外觀檢查')
    expect(screen.getByLabelText('項次名稱 新項次')).toHaveValue('')
  })

  it('按 Enter 移到下一列同欄，IME 組字時不跳列', () => {
    const first = { ...testBlankPointRow(), title: '第一列' }
    const second = { ...testBlankPointRow(), title: '第二列' }
    render(<Harness initialRows={[first, second, testBlankPointRow()]} />)
    const title = screen.getByLabelText('項次名稱 第 1 項')
    const next = screen.getByLabelText('項次名稱 第 2 項')
    title.focus()
    fireEvent.compositionStart(title)
    fireEvent.keyDown(title, { key: 'Enter' })
    expect(title).toHaveFocus()
    fireEvent.compositionEnd(title)
    fireEvent.keyDown(title, { key: 'Enter' })
    expect(next).toHaveFocus()
  })

  it('原生 IME composing 與 keyCode 229 時保留 Enter 給輸入法', () => {
    const first = { ...testBlankPointRow(), title: '第一列' }
    const second = { ...testBlankPointRow(), title: '第二列' }
    render(<Harness initialRows={[first, second, testBlankPointRow()]} />)
    const title = screen.getByLabelText('項次名稱 第 1 項')
    const next = screen.getByLabelText('項次名稱 第 2 項')
    title.focus()
    fireEvent.keyDown(title, {
      key: 'Enter',
      keyCode: 229,
      nativeEvent: { isComposing: true },
    })
    expect(title).toHaveFocus()
    expect(next).not.toHaveFocus()
  })

  it('只在焦點離開整列時驗證，並以 textarea 保留說明換行', () => {
    const onBlurValidate = vi.fn()
    const first = { ...testBlankPointRow(), title: '第一列' }
    render(
      <Harness
        initialRows={[first, testBlankPointRow()]}
        onBlurValidate={onBlurValidate}
      />,
    )
    const title = screen.getByLabelText('項次名稱 第 1 項')
    const judgment = screen.getByLabelText('判定 第 1 項')
    const instruction = screen.getByLabelText('說明 第 1 項')

    fireEvent.blur(title, { relatedTarget: judgment })
    expect(onBlurValidate).not.toHaveBeenCalled()
    fireEvent.change(instruction, {
      target: { value: '第一行\r\n第二行' },
    })
    expect(instruction.tagName).toBe('TEXTAREA')
    expect(instruction).toHaveValue('第一行\n第二行')
    fireEvent.blur(instruction, { relatedTarget: document.body })
    expect(onBlurValidate).toHaveBeenCalledWith({
      ...first,
      instruction: '第一行\n第二行',
    })
  })

  it('離開列後更新錯誤摘要不搶走下一列的焦點', () => {
    const first = { ...testBlankPointRow(), title: '第一列' }
    const second = { ...testBlankPointRow(), title: '第二列' }
    const initialRows = [first, second, testBlankPointRow()]
    const { rerender } = render(
      <Harness initialRows={initialRows} errors={{}} />,
    )
    const firstInstruction = screen.getByLabelText('說明 第 1 項')
    const nextTitle = screen.getByLabelText('項次名稱 第 2 項')
    nextTitle.focus()
    fireEvent.blur(firstInstruction, { relatedTarget: nextTitle })

    rerender(
      <Harness
        initialRows={initialRows}
        errors={{ [`${first.id}:title`]: '請輸入項次名稱。' }}
      />,
    )

    expect(nextTitle).toHaveFocus()
    expect(screen.getByRole('alert')).toHaveTextContent('請輸入項次名稱')
  })

  it('IME native composing/keyCode 229 時不取消 Enter 或移動焦點', () => {
    const first = { ...testBlankPointRow(), title: '第一列' }
    const second = { ...testBlankPointRow(), title: '第二列' }
    render(<Harness initialRows={[first, second, testBlankPointRow()]} />)
    const title = screen.getByLabelText('項次名稱 第 1 項')
    const next = screen.getByLabelText('項次名稱 第 2 項')
    title.focus()
    fireEvent.keyDown(title, {
      key: 'Enter',
      keyCode: 229,
      nativeEvent: { isComposing: true },
    })
    expect(title).toHaveFocus()
    expect(next).not.toHaveFocus()
  })

  it('只有焦點離開整列時才驗證，且說明欄保留引號換行', () => {
    const onBlurValidate = vi.fn()
    const first = { ...testBlankPointRow(), title: '第一列' }
    render(
      <Harness
        initialRows={[first, testBlankPointRow()]}
        onBlurValidate={onBlurValidate}
      />,
    )
    const title = screen.getByLabelText('項次名稱 第 1 項')
    const judgment = screen.getByLabelText('判定 第 1 項')
    const instruction = screen.getByLabelText('說明 第 1 項')

    fireEvent.blur(title, { relatedTarget: judgment })
    expect(onBlurValidate).not.toHaveBeenCalled()
    fireEvent.change(instruction, { target: { value: '第一行\r\n第二行' } })
    expect(instruction).toHaveValue('第一行\n第二行')
    fireEvent.blur(instruction, { relatedTarget: document.body })
    expect(onBlurValidate).toHaveBeenCalledWith({
      ...first,
      instruction: '第一行\n第二行',
    })
  })

  it('貼上預覽顯示格式、表頭、欄數基準與分級問題，確認後才加入', () => {
    render(<Harness />)
    const open = screen.getByText('貼上表格資料', { selector: 'button' })
    expect(open).toHaveRole('button')
    expect(open).toHaveAccessibleName('貼上表格資料')
    expect(open).toBeVisible()
    expect(isInaccessible(open)).toBe(false)
    fireEvent.click(open)
    const dialog = screen.getByRole('dialog', {
      name: '預覽貼上的表格資料',
    })
    fireEvent.change(within(dialog).getByLabelText('貼上表格資料內容'), {
      target: {
        value:
          '項次名稱\t判定\t標準內容\t單位\t照片至少\t說明\n' +
          '壓力\t數值\t≥ 0.5\tMPa\t1\t記錄\n' +
          '標示\t待確認\t\t\t0',
      },
    })
    expect(screen.getByText('偵測格式：Tab 分隔')).toBeVisible()
    expect(screen.getByText('已略過第一列表頭')).toBeVisible()
    expect(screen.getByText('欄數基準：6 欄')).toBeVisible()
    expect(screen.getByText('1 列需修正')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '加入表格' }))
    expect(screen.getByLabelText('項次名稱 第 1 項')).toHaveValue('壓力')
    expect(screen.getByLabelText('項次名稱 第 2 項')).toHaveValue('標示')
  })

  it('貼上解析錯誤更新時保留預覽輸入焦點', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: '貼上表格資料' }))
    const dialog = screen.getByRole('dialog', { name: '預覽貼上的表格資料' })
    const textarea = within(dialog).getByLabelText('貼上表格資料內容')
    textarea.focus()
    fireEvent.change(textarea, {
      target: { value: '項次名稱\t判定\n"未關閉\t文字' },
    })

    expect(within(dialog).getByRole('alert')).toHaveTextContent('引號未成對')
    expect(textarea).toHaveFocus()
  })

  it('重複貼上相同資料時為每次加入配置不同列 ID', () => {
    render(<Harness />)
    const text = '同一項次\t無\t\t\t1\t'
    for (let index = 0; index < 2; index += 1) {
      fireEvent.click(screen.getByText('貼上表格資料', { selector: 'button' }))
      const dialog = screen.getByRole('dialog', {
        name: '預覽貼上的表格資料',
      })
      fireEvent.change(within(dialog).getByLabelText('貼上表格資料內容'), {
        target: { value: text },
      })
      fireEvent.click(within(dialog).getByRole('button', { name: '加入表格' }))
    }
    const firstId = screen
      .getByLabelText('項次名稱 第 1 項')
      .getAttribute('data-point-row')
    const secondId = screen
      .getByLabelText('項次名稱 第 2 項')
      .getAttribute('data-point-row')
    expect(firstId).toBeTruthy()
    expect(secondId).toBeTruthy()
    expect(firstId).not.toBe(secondId)
  })

  it('新增貼上列超過 200 項次時停用加入', () => {
    const rows = [
      ...Array.from({ length: 199 }, (_, index) => ({
        ...testBlankPointRow(),
        title: `項次 ${index + 1}`,
        judgment: 'none' as const,
      })),
      testBlankPointRow(),
    ]
    render(<Harness initialRows={rows} />)
    const open = screen.getByText('貼上表格資料', { selector: 'button' })
    expect(open).toHaveRole('button')
    expect(open).toHaveAccessibleName('貼上表格資料')
    expect(open).toBeVisible()
    expect(isInaccessible(open)).toBe(false)
    fireEvent.click(open)
    const dialog = screen.getByRole('dialog', {
      name: '預覽貼上的表格資料',
    })
    fireEvent.change(within(dialog).getByLabelText('貼上表格資料內容'), {
      target: { value: '新增一\t無\t\t\t1\t\n新增二\t無\t\t\t1\t' },
    })
    expect(
      within(dialog).getByRole('button', { name: '加入表格' }),
    ).toBeDisabled()
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      '超過 200 個項次',
    )
  })

  it('複製與移除使用穩定列 ID 操作', () => {
    const first = { ...testBlankPointRow(), title: '一列' }
    render(<Harness initialRows={[first, testBlankPointRow()]} />)
    fireEvent.click(screen.getByRole('button', { name: '複製第 1 列' }))
    expect(screen.getByLabelText('項次名稱 第 2 項')).toHaveValue('一列')
    fireEvent.click(screen.getByRole('button', { name: '移除第 2 列' }))
    expect(screen.queryByLabelText('項次名稱 第 2 項')).not.toBeInTheDocument()
    expect(screen.getByLabelText('項次名稱 新項次')).toBeInTheDocument()
  })

  it('照片至少欄位限制在既有 API 接受的 1 到 20', () => {
    render(<Harness />)
    const photos = screen.getByLabelText('照片至少 新項次')
    expect(photos).toHaveAttribute('min', '1')
    expect(photos).toHaveAttribute('max', '20')
  })

  it('建立第 200 個項次後仍可編輯並移除，不把它當成停用尾列', () => {
    const rows = [
      ...Array.from({ length: 199 }, (_, index) => ({
        ...testBlankPointRow(),
        title: `項次 ${index + 1}`,
        judgment: 'none' as const,
      })),
      testBlankPointRow(),
    ]
    render(<Harness initialRows={rows} />)
    fireEvent.change(screen.getByLabelText('項次名稱 新項次'), {
      target: { value: '最後一個項次' },
    })

    const lastTitle = screen.getByLabelText('項次名稱 第 200 項')
    const lastRow = lastTitle.closest('tr')
    expect(lastRow).not.toBeNull()
    expect(lastTitle).toHaveValue('最後一個項次')
    expect(lastTitle).toBeEnabled()
    expect(
      within(lastRow!).getByRole('button', { name: '移除第 200 列' }),
    ).toBeEnabled()
    expect(screen.queryByLabelText('項次名稱 新項次')).not.toBeInTheDocument()
  })

  it('尾列照片欄清空後成為可修正的第 200 列', () => {
    const rows = [
      ...Array.from({ length: 199 }, (_, index) => ({
        ...testBlankPointRow(),
        title: `項次 ${index + 1}`,
        judgment: 'none' as const,
      })),
      testBlankPointRow(),
    ]
    render(<Harness initialRows={rows} />)
    const tailPhotos = screen.getByLabelText('照片至少 新項次')
    expect(tailPhotos).toBeEnabled()
    fireEvent.change(tailPhotos, { target: { value: '' } })

    const lastPhotos = screen.getByLabelText('照片至少 第 200 項')
    const lastRow = lastPhotos.closest('tr')
    expect(lastRow).not.toBeNull()
    expect(lastPhotos).toBeEnabled()
    expect(
      within(lastRow!).getByRole('button', { name: '移除第 200 列' }),
    ).toBeEnabled()
  })

  it('真正空白尾列輸入空白不會多長出一列', () => {
    render(<Harness />)
    fireEvent.change(screen.getByLabelText('項次名稱 新項次'), {
      target: { value: '   ' },
    })
    expect(screen.getAllByLabelText(/項次名稱/)).toHaveLength(1)
    expect(screen.getByLabelText('項次名稱 新項次')).toHaveValue('   ')
  })

  function pasteInto(element: HTMLElement, text: string) {
    return fireEvent.paste(element, {
      clipboardData: { getData: () => text },
    })
  }

  it('單格或單行文字交還原生貼上，含 Tab 或多行才開預覽', () => {
    render(<Harness />)
    const title = screen.getByLabelText('項次名稱 新項次')

    // fireEvent 回傳 false 代表預設動作被取消（有攔截）。
    expect(pasteInto(title, '管路無滲漏')).toBe(true)
    expect(pasteInto(title, '壓力, 0.5, MPa')).toBe(true)
    expect(pasteInto(title, '單列\n')).toBe(true)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    expect(pasteInto(title, '名稱\t文字\t無滲漏')).toBe(false)
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
  })

  it('說明欄無 Tab 的多行文字走原生貼上，有 Tab 仍開預覽；單行輸入欄多行仍攔截', () => {
    render(<Harness />)
    const instruction = screen.getByLabelText('說明 新項次')
    const title = screen.getByLabelText('項次名稱 新項次')

    expect(pasteInto(instruction, '第一行\n第二行')).toBe(true)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    expect(pasteInto(title, '甲\n乙')).toBe(false)
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
  })

  it('說明欄貼上含 Tab 的資料仍開預覽', () => {
    render(<Harness />)

    expect(pasteInto(screen.getByLabelText('說明 新項次'), '甲\t無')).toBe(
      false,
    )
    expect(screen.getByRole('dialog')).toBeVisible()
  })

  it('只有一層貼上監聽：兩行資料開一個預覽並以貼上內容填入', () => {
    render(<Harness />)
    pasteInto(screen.getByLabelText('說明 新項次'), '甲\t無\n乙\t無')

    const dialog = screen.getByRole('dialog', { name: '預覽貼上的表格資料' })
    expect(within(dialog).getByLabelText('貼上表格資料內容')).toHaveValue(
      '甲\t無\n乙\t無',
    )
    expect(screen.getByText('將加入 2 列')).toBeVisible()
  })

  it('取消預覽會清掉貼上內容，重開不殘留', () => {
    render(<Harness />)
    pasteInto(screen.getByLabelText('項次名稱 新項次'), '甲\t無\n乙\t無')
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '貼上表格資料' }))
    const dialog = screen.getByRole('dialog', { name: '預覽貼上的表格資料' })
    expect(within(dialog).getByLabelText('貼上表格資料內容')).toHaveValue('')
    expect(screen.queryByText(/將加入/)).not.toBeInTheDocument()
  })

  it('預覽只逐列顯示前 50 列，其餘以計數說明且仍可全部加入', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: '貼上表格資料' }))
    const dialog = screen.getByRole('dialog', { name: '預覽貼上的表格資料' })
    const lines = Array.from(
      { length: 60 },
      (_, index) => `項次${index + 1}\t無\t\t\t1\t`,
    )
    lines[59] = '\t無\t\t\t1\t'
    fireEvent.change(within(dialog).getByLabelText('貼上表格資料內容'), {
      target: { value: lines.join('\n') },
    })

    expect(within(dialog).getAllByRole('listitem')).toHaveLength(50)
    expect(within(dialog).getByText(/其餘 10 列未逐列顯示/)).toHaveTextContent(
      '其中 1 列需修正',
    )
    expect(within(dialog).getByText('將加入 60 列')).toBeVisible()
    fireEvent.click(within(dialog).getByRole('button', { name: '加入表格' }))
    expect(screen.getByLabelText('項次名稱 第 60 項')).toHaveValue('')
    expect(screen.getByLabelText('項次名稱 第 59 項')).toHaveValue('項次59')
  })

  it('預覽對話框：初始焦點在輸入框、背景 inert、Esc 取消並還焦點', () => {
    render(
      <div data-testid="app">
        <Harness />
      </div>,
    )
    const open = screen.getByRole('button', { name: '貼上表格資料' })
    open.focus()
    fireEvent.click(open)

    const dialog = screen.getByRole('dialog', { name: '預覽貼上的表格資料' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(within(dialog).getByLabelText('貼上表格資料內容')).toHaveFocus()
    expect(screen.getByTestId('app').parentElement).toHaveAttribute('inert')
    expect(
      within(dialog).getByRole('button', { name: '加入表格' }),
    ).toBeDisabled()
    expect(within(dialog).getByText('請先貼上或輸入表格資料。')).toBeVisible()

    fireEvent.keyDown(dialog, { key: 'Escape' })
    return Promise.resolve().then(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.getByTestId('app').parentElement).not.toHaveAttribute(
        'inert',
      )
      expect(open).toHaveFocus()
    })
  })

  it('已達 200 項次：新增與複製停用並以說明關聯', () => {
    const rows = [
      ...Array.from({ length: 200 }, (_, index) => ({
        ...testBlankPointRow(),
        title: `項次 ${index + 1}`,
        judgment: 'none' as const,
      })),
      testBlankPointRow(),
    ]
    render(<Harness initialRows={rows} />)
    // 200 列的畫面用 role 查詢很慢，改用 label 與屬性查詢。
    const hint = screen.getByText(/已達 200 個項次上限/)
    const add = document.querySelector<HTMLElement>('[data-point-add-row]')!
    const copy = screen.getByLabelText('複製第 1 列')

    expect(add).toBeDisabled()
    expect(copy).toBeDisabled()
    expect(add).toHaveAccessibleDescription(hint.textContent ?? '')
    expect(copy).toHaveAccessibleDescription(hint.textContent ?? '')
  })

  it('＋ 新增項次、複製、移除後焦點交給對應列，不掉到頁面', () => {
    const first = { ...testBlankPointRow(), title: '一列' }
    render(<Harness initialRows={[first, testBlankPointRow()]} />)

    fireEvent.click(screen.getByRole('button', { name: '＋ 新增項次' }))
    expect(screen.getByLabelText('項次名稱 新項次')).toHaveFocus()

    fireEvent.click(screen.getByRole('button', { name: '複製第 1 列' }))
    expect(screen.getByLabelText('項次名稱 第 2 項')).toHaveFocus()
    expect(screen.getByLabelText('項次名稱 第 2 項')).toHaveValue('一列')

    fireEvent.click(screen.getByRole('button', { name: '移除第 2 列' }))
    expect(document.activeElement).not.toBe(document.body)
    expect(document.activeElement).toHaveAttribute('data-point-field', 'title')
  })

  it('卡片卡片的標籤以 for 關聯輸入欄，必填與錯誤說明可被讀出', () => {
    window.localStorage.setItem(GRID_MODE_KEY, 'strip')
    const row = { ...testBlankPointRow(), title: '壓力' }
    render(
      <Harness
        initialRows={[row]}
        errors={{ [`${row.id}:judgment`]: '請明確選擇無、文字或數值' }}
      />,
    )

    const title = screen.getByLabelText('項次名稱 第 1 項')
    expect(title).toHaveAttribute('aria-required', 'true')
    const label = document.querySelector(`label[for="${title.id}"]`)
    expect(label).toHaveTextContent('項次名稱')
    const judgment = screen.getByLabelText('判定 第 1 項')
    expect(judgment).toHaveAccessibleDescription('請明確選擇無、文字或數值')
  })

  it('模式切換按鈕選中時有 ✓ 標記，不只靠底色', () => {
    render(<Harness />)
    const table = screen.getByRole('button', { name: /表格$/ })
    expect(table).toHaveAttribute('aria-pressed', 'true')
    expect(table).toHaveTextContent('✓')
  })
})
