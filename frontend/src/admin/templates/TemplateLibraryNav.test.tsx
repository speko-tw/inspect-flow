import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { TemplateLibraryNav } from './TemplateLibraryNav'

describe('TemplateLibraryNav counts', () => {
  it('hides child counts until each collection has loaded', () => {
    render(
      <TemplateLibraryNav
        categories={[{ id: 'category-1', name: '土木工程' }]}
        systems={[{ id: 'system-1', category_id: 'category-1', name: '護欄' }]}
        items={[]}
        loadedCategoryIds={new Set()}
        loadedSystemIds={new Set()}
        selected={null}
        expanded={new Set(['category-1', 'system-1'])}
        onSelect={vi.fn()}
        onToggle={vi.fn()}
        onAddCategory={vi.fn()}
        readOnly={false}
        mobile={false}
        mode="manage"
      />,
    )

    expect(screen.queryByText(/個系統/)).not.toBeInTheDocument()
    expect(screen.queryByText(/個檢查表/)).not.toBeInTheDocument()
    expect(screen.getByText('載入中…')).toBeInTheDocument()
  })

  it('shows counts after the category and system requests complete', () => {
    render(
      <TemplateLibraryNav
        categories={[{ id: 'category-1', name: '土木工程' }]}
        systems={[{ id: 'system-1', category_id: 'category-1', name: '護欄' }]}
        items={[]}
        loadedCategoryIds={new Set(['category-1'])}
        loadedSystemIds={new Set(['system-1'])}
        selected={null}
        expanded={new Set(['category-1', 'system-1'])}
        onSelect={vi.fn()}
        onToggle={vi.fn()}
        onAddCategory={vi.fn()}
        readOnly={false}
        mobile={false}
        mode="manage"
      />,
    )

    expect(screen.getByText('1 個系統')).toBeInTheDocument()
    expect(screen.getByText('0 個檢查表')).toBeInTheDocument()
  })
})

describe('TemplateLibraryNav counts from the list responses', () => {
  const props = {
    selected: null,
    onSelect: vi.fn(),
    onToggle: vi.fn(),
    onAddCategory: vi.fn(),
    readOnly: false,
    mobile: false,
    mode: 'select' as const,
  }

  it('shows every node count, not only the visited ones (#492)', () => {
    render(
      <TemplateLibraryNav
        {...props}
        categories={[
          { id: 'category-1', name: '土木工程', system_count: 2 },
          { id: 'category-2', name: '建築工程', system_count: 0 },
        ]}
        systems={[
          {
            id: 'system-1',
            category_id: 'category-1',
            name: '給排水',
            item_count: 3,
          },
          {
            id: 'system-2',
            category_id: 'category-1',
            name: '電氣',
            item_count: 0,
          },
        ]}
        items={[
          {
            id: 'item-1',
            system_id: 'system-2',
            sequence: 1,
            title: '配電盤',
            instruction: '',
            inspection_points: [],
          },
        ]}
        loadedCategoryIds={new Set(['category-1'])}
        loadedSystemIds={new Set(['system-2'])}
        expanded={new Set(['category-1'])}
      />,
    )

    expect(screen.getByText('2 個系統')).toBeInTheDocument()
    expect(screen.getByText('0 個系統')).toBeInTheDocument()
    expect(screen.getByText('3 個檢查表')).toBeInTheDocument()
    expect(screen.getByText('1 個檢查表')).toBeInTheDocument()
  })

  it('prefers the loaded rows over the count from the list', () => {
    render(
      <TemplateLibraryNav
        {...props}
        categories={[{ id: 'category-1', name: '土木工程', system_count: 5 }]}
        systems={[
          {
            id: 'system-1',
            category_id: 'category-1',
            name: '電氣',
            item_count: 0,
          },
        ]}
        items={[
          {
            id: 'item-1',
            system_id: 'system-1',
            sequence: 1,
            title: '配電盤',
            instruction: '',
            inspection_points: [],
          },
        ]}
        loadedCategoryIds={new Set(['category-1'])}
        loadedSystemIds={new Set(['system-1'])}
        expanded={new Set(['category-1'])}
      />,
    )

    expect(screen.getByText('1 個系統')).toBeInTheDocument()
    expect(screen.getByText('1 個檢查表')).toBeInTheDocument()
  })
})

describe('TemplateLibraryNav item selection', () => {
  const props = {
    categories: [{ id: 'category-1', name: '土木工程' }],
    systems: [{ id: 'system-1', category_id: 'category-1', name: '護欄' }],
    items: [
      {
        id: 'item-1',
        system_id: 'system-1',
        sequence: 1,
        title: '檢查欄杆',
        instruction: '',
        inspection_points: [],
      },
    ],
    loadedCategoryIds: new Set(['category-1']),
    loadedSystemIds: new Set(['system-1']),
    selected: null,
    expanded: new Set(['category-1', 'system-1']),
    onSelect: vi.fn(),
    onToggle: vi.fn(),
    onAddCategory: vi.fn(),
    readOnly: false,
    mode: 'manage' as const,
  }

  it('omits the mobile-only detail cue on desktop', () => {
    render(<TemplateLibraryNav {...props} mobile={false} />)

    expect(screen.queryByText('開啟詳情')).not.toBeInTheDocument()
  })

  it('shows the mobile hint only while an openable item row exists', () => {
    const { rerender } = render(
      <TemplateLibraryNav
        {...props}
        expanded={new Set(['category-1'])}
        mobile
      />,
    )

    // 系統還收合時畫面上沒有「開啟詳情」，提示不能指向不存在的按鈕。
    expect(screen.queryByText('開啟詳情')).not.toBeInTheDocument()
    expect(
      screen.queryByText('點選「開啟詳情」查看內容'),
    ).not.toBeInTheDocument()

    rerender(<TemplateLibraryNav {...props} mobile />)

    expect(screen.getByText('開啟詳情')).toBeInTheDocument()
    expect(screen.getByText('點選「開啟詳情」查看內容')).toBeInTheDocument()
  })

  it('keeps the mobile detail cue and item selection', () => {
    render(<TemplateLibraryNav {...props} mobile />)

    expect(screen.getByText('開啟詳情')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '檢查欄杆' }))

    expect(props.onSelect).toHaveBeenCalledWith({
      type: 'item',
      id: 'item-1',
    })
  })

  it('marks applied items as unavailable without hiding their status', () => {
    const onSelect = vi.fn()
    render(
      <TemplateLibraryNav
        {...props}
        appliedItemIds={new Set(['item-1'])}
        onSelect={onSelect}
        mobile={false}
      />,
    )

    const appliedItem = screen.getByRole('button', {
      name: '檢查欄杆，已套用',
    })
    expect(appliedItem).toBeDisabled()
    expect(within(appliedItem).getByText('已套用')).toBeInTheDocument()
    fireEvent.click(appliedItem)
    expect(onSelect).not.toHaveBeenCalled()
  })
})

describe('TemplateLibraryNav manage presentation', () => {
  it('keeps the add action in the heading for empty and populated lists', () => {
    const base = {
      categories: [],
      systems: [],
      items: [],
      loadedCategoryIds: new Set<string>(),
      loadedSystemIds: new Set<string>(),
      selected: null,
      expanded: new Set<string>(),
      onSelect: vi.fn(),
      onToggle: vi.fn(),
      onAddCategory: vi.fn(),
      readOnly: false,
      mobile: true,
      mode: 'manage' as const,
    }
    const { rerender } = render(<TemplateLibraryNav {...base} />)
    const nav = screen.getByRole('complementary', { name: '範本庫導覽' })
    const emptyAction = within(nav).getByRole('button', {
      name: '新增工程類別',
    })
    expect(emptyAction.parentElement).toHaveClass('tpl-nav-heading')
    expect(
      within(nav).getAllByRole('button', { name: '新增工程類別' }),
    ).toHaveLength(1)
    expect(within(nav).getByText('還沒有工程類別。')).toBeVisible()

    rerender(
      <TemplateLibraryNav
        {...base}
        categories={[{ id: 'category-1', name: '土木工程', system_count: 1 }]}
      />,
    )
    const populatedAction = within(nav).getByRole('button', {
      name: '新增工程類別',
    })
    expect(populatedAction.parentElement).toHaveClass('tpl-nav-heading')
    expect(
      within(nav).getAllByRole('button', { name: '新增工程類別' }),
    ).toHaveLength(1)
  })

  it('leaves select-mode count styling and selected markers unchanged', () => {
    render(
      <TemplateLibraryNav
        categories={[{ id: 'category-1', name: '土木工程', system_count: 1 }]}
        systems={[
          {
            id: 'system-1',
            category_id: 'category-1',
            code: 'CIVIL-001',
            name: '護欄',
            item_count: 1,
          },
        ]}
        items={[]}
        loadedCategoryIds={new Set()}
        loadedSystemIds={new Set()}
        selected={{ type: 'category', id: 'category-1' }}
        expanded={new Set()}
        onSelect={vi.fn()}
        onToggle={vi.fn()}
        onAddCategory={vi.fn()}
        readOnly={false}
        mobile
        mode="select"
      />,
    )

    expect(screen.getByText('1 個系統')).toHaveClass('muted-text')
    expect(screen.getByRole('button', { name: '土木工程' })).not.toHaveClass(
      'tpl-category-row',
    )
    expect(screen.queryByText('✓ 已選取')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: '新增工程類別' }),
    ).not.toBeInTheDocument()
  })

  it('uses primary text counts and checkmarks for each selected manage node', () => {
    const props = {
      categories: [{ id: 'category-1', name: '土木工程', system_count: 1 }],
      systems: [
        {
          id: 'system-1',
          category_id: 'category-1',
          code: 'CIVIL-001',
          name: '護欄',
          item_count: 1,
        },
      ],
      items: [
        {
          id: 'item-1',
          system_id: 'system-1',
          sequence: 1,
          title: '欄杆尺寸',
          instruction: '',
          inspection_points: [],
        },
      ],
      loadedCategoryIds: new Set(['category-1']),
      loadedSystemIds: new Set(['system-1']),
      expanded: new Set(['category-1', 'system-1']),
      onSelect: vi.fn(),
      onToggle: vi.fn(),
      onAddCategory: vi.fn(),
      readOnly: false,
      mobile: false,
      mode: 'manage' as const,
    }
    const { rerender } = render(
      <TemplateLibraryNav
        {...props}
        selected={{ type: 'category', id: 'category-1' }}
      />,
    )
    expect(screen.getByText('1 個系統')).not.toHaveClass('muted-text')
    expect(screen.getByText('1 個檢查表')).not.toHaveClass('muted-text')
    expect(screen.getByText('✓ 已選取')).toBeVisible()
    expect(screen.getByRole('button', { name: '土木工程' })).toHaveClass(
      'tpl-category-row',
    )

    rerender(
      <TemplateLibraryNav
        {...props}
        selected={{ type: 'system', id: 'system-1' }}
      />,
    )
    expect(
      screen.getByRole('button', { name: 'CIVIL-001 護欄' }),
    ).toHaveAttribute('aria-current', 'true')
    expect(screen.getByText('✓ 已選取')).toBeVisible()

    rerender(
      <TemplateLibraryNav
        {...props}
        selected={{ type: 'item', id: 'item-1' }}
      />,
    )
    expect(screen.getByRole('button', { name: '欄杆尺寸' })).toHaveAttribute(
      'aria-current',
      'true',
    )
    expect(screen.getByText('✓ 已選取')).toBeVisible()
  })
})

describe('TemplateLibraryNav selected marker', () => {
  it('預設隱藏選取標記，只有明確啟用才顯示', () => {
    const props = {
      categories: [{ id: 'category-1', name: '土木工程' }],
      systems: [{ id: 'system-1', category_id: 'category-1', name: '護欄' }],
      items: [],
      loadedCategoryIds: new Set(['category-1']),
      loadedSystemIds: new Set(['system-1']),
      selected: { type: 'system' as const, id: 'system-1' },
      expanded: new Set(['category-1']),
      onSelect: vi.fn(),
      onToggle: vi.fn(),
      onAddCategory: vi.fn(),
      readOnly: true,
      mobile: false,
      mode: 'select' as const,
    }
    const { rerender } = render(<TemplateLibraryNav {...props} />)
    expect(screen.queryByText('✓ 已選取')).toBeNull()
    rerender(<TemplateLibraryNav {...props} showSelectedMarker />)
    expect(screen.getByText('✓ 已選取')).toBeVisible()
  })
})
