// 支援頁區塊 ② 搜尋與說明提示（SUP-AC07）。手冊索引屬 #971，這裡用
// 替身驗證支援頁與索引介面的接縫；索引內容本身不在這個測試的範圍。

import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import HelpSection from './HelpSection'

vi.mock('./manualIndex', () => ({
  hasManualPage: () => false,
  manualPageForRoute: (route: string) =>
    route === '/tasks'
      ? { title: '任務清單', path: '/support/manual/page-tasks' }
      : route === '/login'
        ? {
            title: '登入與第一次改密碼',
            path: '/support/manual/basics-login',
          }
        : null,
  searchSupportContent: (query: string) =>
    query === '密碼'
      ? [
          {
            kind: 'faq',
            path: '/support/faq/faq-forgot',
            title: '我忘記密碼了，怎麼辦？',
            snippet: '請聯絡你們公司的系統管理員',
          },
          {
            kind: 'manual',
            path: '/support/manual/basics-login',
            title: '登入與第一次改密碼',
            snippet: '第一次登入怎麼做',
          },
        ]
      : [],
}))

function renderHelp(props: {
  routePattern: string | null
  fromTitle: string | null
  fromLogin: boolean
}) {
  return render(
    <MemoryRouter initialEntries={['/support']}>
      <HelpSection {...props} />
    </MemoryRouter>,
  )
}

describe('SUP-R05：站內連結保留來源頁', () => {
  function Probe() {
    const location = useLocation()
    return (
      <p data-testid="probe">
        {location.pathname}|{JSON.stringify(location.state)}
      </p>
    )
  }

  it.each([
    ['操作手冊入口', /操作手冊/, '/support/manual'],
    ['Q&A 入口', /常見問題 Q&A/, '/support/faq'],
    ['看這一頁的說明', '看這一頁的說明', '/support/manual/page-tasks'],
  ])('%s 帶著 location.state', (_name, label, path) => {
    render(
      <MemoryRouter
        initialEntries={[{ pathname: '/support', state: { from: '/tasks' } }]}
      >
        <HelpSection
          fromLogin={false}
          fromTitle="任務"
          routePattern="/tasks"
        />
        <Probe />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('link', { name: label }))
    expect(screen.getByTestId('probe')).toHaveTextContent(
      `${path}|{"from":"/tasks"}`,
    )
  })

  it('搜尋結果連結也帶 location.state，並記下搜尋詞與位置（SUP-R23）', () => {
    render(
      <MemoryRouter
        initialEntries={[{ pathname: '/support', state: { from: '/tasks' } }]}
      >
        <HelpSection fromLogin={false} fromTitle={null} routePattern={null} />
        <Probe />
      </MemoryRouter>,
    )
    fireEvent.change(screen.getByRole('searchbox', { name: '搜尋說明' }), {
      target: { value: '密碼' },
    })
    fireEvent.click(screen.getByRole('link', { name: /我忘記密碼了，怎麼辦/ }))
    expect(screen.getByTestId('probe')).toHaveTextContent(
      '/support/faq/faq-forgot|' +
        '{"from":"/tasks","searchQuery":"密碼","searchReturn":"/support#help"}',
    )
  })
})

describe('SUP-AC07：區塊 ②', () => {
  it('有搜尋框與兩張入口卡', () => {
    renderHelp({ routePattern: null, fromTitle: null, fromLogin: false })
    expect(screen.getByRole('searchbox', { name: '搜尋說明' })).toBeVisible()
    expect(screen.getByRole('link', { name: /操作手冊/ })).toHaveAttribute(
      'href',
      '/support/manual',
    )
    expect(screen.getByRole('link', { name: /常見問題 Q&A/ })).toHaveAttribute(
      'href',
      '/support/faq',
    )
    expect(screen.queryByText('看這一頁的說明')).toBeNull()
  })

  it('已知來源頁時顯示「看這一頁的說明」並連到對應頁', () => {
    renderHelp({
      routePattern: '/tasks',
      fromTitle: '我的任務',
      fromLogin: false,
    })
    expect(screen.getByText('你剛才在「我的任務」頁')).toBeVisible()
    expect(
      screen.getByRole('link', { name: '看這一頁的說明' }),
    ).toHaveAttribute('href', '/support/manual/page-tasks')
  })

  it('未登入從登入頁來時顯示「看『登入與第一次改密碼』」', () => {
    renderHelp({ routePattern: '/login', fromTitle: '登入', fromLogin: true })
    expect(
      screen.getByRole('link', { name: '看「登入與第一次改密碼」' }),
    ).toHaveAttribute('href', '/support/manual/basics-login')
  })

  it('搜尋結果標示類型，無結果提示換個說法並引導找窗口或回報', () => {
    renderHelp({ routePattern: null, fromTitle: null, fromLogin: false })
    const input = screen.getByRole('searchbox', { name: '搜尋說明' })
    fireEvent.change(input, { target: { value: '密碼' } })
    expect(screen.getByText('找到 2 筆（Q&A 優先）')).toBeVisible()
    const results = screen.getAllByRole('listitem')
    expect(results[0]).toHaveTextContent('Q&A')
    expect(results[1]).toHaveTextContent('手冊')

    fireEvent.change(input, { target: { value: '完全沒有的詞' } })
    expect(
      screen.getByText('找不到「完全沒有的詞」。換個說法試試，或直接', {
        exact: false,
      }),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: '找窗口' })).toHaveAttribute(
      'href',
      '/support#contact',
    )
    expect(screen.getByRole('link', { name: '回報' })).toHaveAttribute(
      'href',
      '/support#report',
    )
  })

  it('`/` 聚焦搜尋框、`Esc` 清除；輸入欄內的 `/` 不被攔截', () => {
    renderHelp({ routePattern: null, fromTitle: null, fromLogin: false })
    const input = screen.getByRole('searchbox', { name: '搜尋說明' })
    fireEvent.keyDown(document.body, { key: '/' })
    expect(input).toHaveFocus()
    fireEvent.change(input, { target: { value: '密碼' } })
    const slash = fireEvent.keyDown(input, { key: '/' })
    expect(slash).toBe(true)
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(input).toHaveValue('')
    expect(screen.queryByText(/找到/)).toBeNull()
  })
})
