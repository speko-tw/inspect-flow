// 手冊與 Q&A 頁面（SUP-AC07、AC18、AC20、AC21）：經由 `<App />` 的真實
// 路由渲染，內容用第一批的實際 Markdown。

import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import App from '../../App'
import { resetSessionMemory } from '../../auth/sessionMemory'
import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import { waitForFocus } from '../../testing/focus'
import { preloadLazyRoutes } from '../../testing/preloadRoutes'
import { stubSupportBackend } from '../../testing/supportBackend'
import { getContent } from './content'
import ManualBlocks from './ManualBlocks'
import { parseMarkdown } from './markdown'

async function renderAt(
  path: string,
  state?: { from?: string; [key: string]: unknown },
) {
  await act(async () => {
    render(
      <DataMemoryRouter initialEntries={[{ pathname: path, state }]}>
        <App />
      </DataMemoryRouter>,
    )
  })
}

beforeAll(preloadLazyRoutes)
beforeEach(() => {
  resetSessionMemory()
  stubSupportBackend({ me: 'guest' })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('SUP-AC18：手冊首頁', () => {
  it('有三個分頁、依身分開始與章節目錄；沒有內容的章節不出現', async () => {
    await renderAt('/support/manual')
    await screen.findByRole('heading', { level: 1, name: '操作手冊' })
    const { manual } = getContent()
    const publishedSlugs = manual
      .filter((page) => !page.draft)
      .map((page) => page.slug)
    const draftLinks = new Set(
      manual
        .filter((page) => page.draft)
        .map((page) => `/support/manual/${page.slug}`),
    )
    expect(publishedSlugs).toEqual([
      'basics-overview',
      'basics-login',
      'role-field',
      'role-office',
      'role-manager',
      'role-viewer',
      'page-tasks',
      'page-open-sheet',
      'page-field-fill',
      'page-deficiency',
      'page-correct-void',
      'page-project-items',
      'page-zones-batches',
      'page-overview-numbers',
      'page-members-roles',
      'page-report-selection',
      'page-report-download',
      'page-close-project',
      'page-template-library',
      'page-report-templates',
      'page-people-companies',
      'page-overdue-email',
      'page-incoming-and-install',
      'terms-words',
    ])
    expect(manual.filter((page) => page.draft)).toEqual([])
    const tabs = screen.getByRole('navigation', { name: '說明分頁' })
    expect(
      within(tabs)
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['手冊', '/support/manual'],
      ['Q&A', '/support/faq'],
      ['聯絡與回報', '/support#contact'],
    ])
    expect(within(tabs).getByRole('link', { name: '手冊' })).toHaveAttribute(
      'aria-current',
      'page',
    )

    const start = screen
      .getByRole('heading', { name: '依身分開始' })
      .closest('section')!
    expect(
      within(start).getByRole('link', { name: /認識系統/ }),
    ).toHaveAttribute('href', '/support/manual/basics-overview')
    expect(
      within(start).getByRole('link', { name: /現場人員入門/ }),
    ).toHaveAttribute('href', '/support/manual/role-field')

    const toc = screen
      .getByRole('heading', { name: '章節目錄' })
      .closest('section')!
    expect(
      within(toc)
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(['A 開始使用', 'B 角色入門', 'C 頁面說明', 'D 名詞與狀態'])
    const publishedLinks = within(toc)
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'))
      .filter((href) => !draftLinks.has(href ?? ''))
    expect(publishedLinks).toEqual([
      '/support/manual/basics-overview',
      '/support/manual/basics-login',
      '/support/manual/role-field',
      '/support/manual/role-office',
      '/support/manual/role-manager',
      '/support/manual/role-viewer',
      '/support/manual/page-tasks',
      '/support/manual/page-open-sheet',
      '/support/manual/page-field-fill',
      '/support/manual/page-deficiency',
      '/support/manual/page-correct-void',
      '/support/manual/page-project-items',
      '/support/manual/page-zones-batches',
      '/support/manual/page-overview-numbers',
      '/support/manual/page-members-roles',
      '/support/manual/page-report-selection',
      '/support/manual/page-report-download',
      '/support/manual/page-close-project',
      '/support/manual/page-template-library',
      '/support/manual/page-report-templates',
      '/support/manual/page-people-companies',
      '/support/manual/page-overdue-email',
      '/support/manual/page-incoming-and-install',
      '/support/manual/terms-words',
    ])
  })

  it('Q&A 清單依分類列出十六則', async () => {
    await renderAt('/support/faq')
    await screen.findByRole('heading', { level: 1, name: '常見問題 Q&A' })
    expect(
      screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent),
    ).toEqual(['登入與密碼', '看不到功能', '現場查驗', '手機與回報'])
    expect(
      screen
        .getAllByRole('link')
        .filter((a) => a.getAttribute('href')?.startsWith('/support/faq/')),
    ).toHaveLength(16)
  })
})

describe('手冊文章版型（SUP-R23）', () => {
  it('標題、本頁目錄、章節目錄、文末求助與適用版本', async () => {
    await renderAt('/support/manual/basics-login')
    const title = await screen.findByRole('heading', {
      level: 1,
      name: '登入與第一次改密碼',
    })
    // 進文章後焦點在標題（焦點在 effect 交接，要等待）。
    await waitForFocus(title)
    expect(
      screen.getByText('第一次登入：設定自己的新密碼', { selector: 'h2' }),
    ).toBeVisible()
    const pageToc = screen.getByRole('navigation', { name: '本頁目錄' })
    expect(within(pageToc).getAllByRole('link').length).toBeGreaterThan(3)
    const chapters = screen.getByRole('navigation', { name: '手冊章節' })
    expect(
      within(chapters).getByRole('link', { name: '登入與第一次改密碼' }),
    ).toHaveAttribute('aria-current', 'page')
    expect(screen.getByText('本頁依 v0.8 的畫面整理。')).toBeVisible()

    const help = screen
      .getByRole('heading', { name: '這篇沒有解決你的問題？' })
      .closest('section')!
    expect(
      within(help).getByRole('link', { name: '找你們公司的窗口' }),
    ).toHaveAttribute('href', '/support#contact')
    expect(
      within(help).getByRole('link', { name: '回報給開發商' }),
    ).toHaveAttribute('href', '/support#report')
  })

  it('文內的 [[faq:...]] 連到 Q&A，保留來源頁', async () => {
    await renderAt('/support/manual/basics-login', { from: '/login' })
    const link = await screen.findByRole('link', {
      name: '我忘記密碼了，怎麼辦？',
    })
    expect(link).toHaveAttribute('href', '/support/faq/faq-forgot')
    fireEvent.click(link)
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: '我忘記密碼了，怎麼辦？',
      }),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: '返回登入頁' })).toBeVisible()
  })

  it('表格在自己的框內捲動，可用鍵盤聚焦', async () => {
    await renderAt('/support/manual/basics-overview')
    const tables = await screen.findAllByRole('group', {
      name: '手冊表格',
    })
    const table = tables[0]
    expect(table).toHaveAttribute('tabindex', '0')
    expect(within(table).getAllByRole('columnheader')).toHaveLength(4)
  })

  it('提示框是 note 區塊', async () => {
    await renderAt('/support/faq/faq-forgot')
    const note = await screen.findByRole('note')
    expect(note).toHaveTextContent('注意')
    expect(note).toHaveTextContent('請不要把密碼問題寄給開發商')
  })

  it('找不到的 slug 與 id 顯示說明與回目錄的連結', async () => {
    await renderAt('/support/manual/no-such-page')
    expect(
      await screen.findByRole('heading', { level: 1, name: '找不到這篇說明' }),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: '看手冊目錄' })).toHaveAttribute(
      'href',
      '/support/manual',
    )
  })
})

describe('手機版目錄（SUP-R23、R43）', () => {
  function stubMedia(matches: boolean) {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        matches,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    )
  }

  it('窄螢幕的目錄收成摺疊區，寬螢幕固定展開', async () => {
    stubMedia(false)
    await renderAt('/support/manual/basics-login')
    const summary = await screen.findByText('章節目錄', {
      selector: 'summary',
    })
    expect(summary.closest('details')).not.toHaveAttribute('open')
  })

  it('桌機寬度展開', async () => {
    stubMedia(true)
    await renderAt('/support/manual/basics-login')
    const summary = await screen.findByText('章節目錄', {
      selector: 'summary',
    })
    expect(summary.closest('details')).toHaveAttribute('open')
  })
})

describe('試用回饋：目錄狀態與手機表格語意', () => {
  it('手機目錄資料完整，原生開合、換篇後提示與 aria 一致', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    )
    await renderAt('/support/manual/basics-overview')
    const summary = await screen.findByText('章節目錄', {
      selector: 'summary',
    })
    const details = summary.closest('details')!
    expect(details.querySelectorAll('nav a')).toHaveLength(24)
    expect(summary).toHaveAttribute('aria-expanded', 'false')
    expect(within(summary).getByText('點選展開')).toBeInTheDocument()
    details.open = true
    fireEvent(details, new Event('toggle'))
    expect(summary).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(
      within(details).getByRole('link', {
        name: '報告（一）：挑查驗單、確認資料、產生預覽',
      }),
    )
    await screen.findByRole('heading', {
      level: 1,
      name: '報告（一）：挑查驗單、確認資料、產生預覽',
    })
    expect(details).toHaveAttribute('open')
    expect(summary).toHaveAttribute('aria-expanded', 'true')
    expect(within(summary).getByText('點選收合')).toBeInTheDocument()
    details.open = false
    fireEvent(details, new Event('toggle'))
    expect(summary).toHaveAttribute('aria-expanded', 'false')
  })

  it('斷點改變會同步目錄，桌機不允許原生事件收合', async () => {
    let notify = () => {}
    const media = {
      matches: false,
      addEventListener: (_type: string, callback: () => void) => {
        notify = callback
      },
      removeEventListener: vi.fn(),
    }
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) =>
        query.includes('60rem')
          ? media
          : {
              matches: false,
              addEventListener: vi.fn(),
              removeEventListener: vi.fn(),
            },
      ),
    )
    await renderAt('/support/manual/basics-overview')
    const summary = await screen.findByText('章節目錄', {
      selector: 'summary',
    })
    const details = summary.closest('details')!
    act(() => {
      media.matches = true
      notify()
    })
    expect(details.open).toBe(true)
    details.open = false
    fireEvent(details, new Event('toggle'))
    expect(details.open).toBe(true)
    act(() => {
      media.matches = false
      notify()
    })
    expect(details.open).toBe(false)
    expect(summary).toHaveAttribute('aria-expanded', 'false')
  })

  it('手機欄名副本正確且不重複輔助科技的表頭語意', () => {
    const { blocks } = parseMarkdown(
      '| 狀態 | 說明 |\n| --- | --- |\n| 完成 | 可以查看 |',
    )
    render(
      <MemoryRouter>
        <ManualBlocks blocks={blocks} state={undefined} />
      </MemoryRouter>,
    )
    const table = screen.getByRole('table')
    expect(within(table).getAllByRole('columnheader')).toHaveLength(2)
    const cells = within(table).getAllByRole('cell')
    expect(cells[0].querySelector('.manual-table__label')).toHaveTextContent(
      '狀態',
    )
    expect(cells[1].querySelector('.manual-table__label')).toHaveTextContent(
      '說明',
    )
    for (const cell of cells) {
      expect(cell.querySelector('.manual-table__label')).toHaveAttribute(
        'aria-hidden',
        'true',
      )
    }
  })
})

describe('SUP-AC20：搜尋', () => {
  it('結果標示類型、Q&A 優先、命中片段反白', async () => {
    await renderAt('/support/manual')
    const input = await screen.findByRole('searchbox', { name: '搜尋說明' })
    fireEvent.change(input, { target: { value: '密碼' } })
    const results = screen.getAllByRole('listitem')
    expect(results[0]).toHaveTextContent('Q&A')
    expect(results[0]).toHaveTextContent('我忘記密碼了')
    const kinds = results.map(
      (li) => li.querySelector('.support-tag')?.textContent,
    )
    expect(kinds.indexOf('手冊')).toBeGreaterThan(kinds.lastIndexOf('Q&A'))
    const marks = results[0].querySelectorAll('mark')
    expect(marks.length).toBeGreaterThan(0)
    expect(marks[0]).toHaveTextContent('密碼')
    expect(screen.getByText(/^找到 \d+ 筆（Q&A 優先）$/)).toBeVisible()
  })

  it('依別名與內文都找得到', async () => {
    await renderAt('/support/faq')
    const input = await screen.findByRole('searchbox', { name: '搜尋說明' })
    const results = () =>
      within(document.querySelector<HTMLElement>('.support-results')!)
    fireEvent.change(input, { target: { value: '重設密碼' } })
    expect(
      results().getByRole('link', { name: /我忘記密碼了/ }),
    ).toHaveAttribute('href', '/support/faq/faq-forgot')
    fireEvent.change(input, { target: { value: '看全部樓層' } })
    expect(
      results().getByRole('link', { name: /我的查驗單（現場的清單）/ }),
    ).toHaveAttribute('href', '/support/manual/page-tasks')
  })

  it('沒有結果時提示換個說法並連到窗口與回報', async () => {
    await renderAt('/support/manual')
    const input = await screen.findByRole('searchbox', { name: '搜尋說明' })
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

  it('`/` 聚焦搜尋框、`Esc` 清除；結果區是 aria-live=polite', async () => {
    await renderAt('/support/faq')
    const input = await screen.findByRole('searchbox', { name: '搜尋說明' })
    fireEvent.keyDown(document.body, { key: '/' })
    expect(input).toHaveFocus()
    fireEvent.change(input, { target: { value: '密碼' } })
    expect(document.querySelector('.support-results')).toHaveAttribute(
      'aria-live',
      'polite',
    )
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(input).toHaveValue('')
  })

  it('點進結果：退出搜尋、焦點在標題、可回到搜尋結果並恢復關鍵字', async () => {
    await renderAt('/support/manual', { from: '/sheets' })
    const input = await screen.findByRole('searchbox', { name: '搜尋說明' })
    fireEvent.change(input, { target: { value: '密碼' } })
    fireEvent.click(screen.getByRole('link', { name: /我忘記密碼了/ }))

    const title = await screen.findByRole('heading', {
      level: 1,
      name: '我忘記密碼了，怎麼辦？',
    })
    await waitForFocus(title)
    expect(screen.queryByRole('searchbox')).toBeNull()
    const back = screen.getByRole('link', { name: /回到搜尋結果「密碼」/ })
    expect(back).toHaveAttribute('href', '/support/manual')

    fireEvent.click(back)
    expect(
      await screen.findByRole('searchbox', { name: '搜尋說明' }),
    ).toHaveValue('密碼')
    expect(screen.getByRole('link', { name: /我忘記密碼了/ })).toBeVisible()
    // 來源頁沒有被搜尋吃掉。
    expect(
      screen.getByRole('link', { name: /返回我的任務|返回登入頁/ }),
    ).toBeVisible()
  })

  it('從支援頁區塊 ② 搜尋，回到的是區塊 ②', async () => {
    await renderAt('/support')
    const input = await screen.findByRole('searchbox', { name: '搜尋說明' })
    fireEvent.change(input, { target: { value: '忘記密碼' } })
    fireEvent.click(
      within(
        document.querySelector<HTMLElement>('.support-results')!,
      ).getAllByRole('link', { name: /我忘記密碼了/ })[0],
    )
    const back = await screen.findByRole('link', {
      name: /回到搜尋結果「忘記密碼」/,
    })
    expect(back).toHaveAttribute('href', '/support#help')
    fireEvent.click(back)
    expect(
      await screen.findByRole('searchbox', { name: '搜尋說明' }),
    ).toHaveValue('忘記密碼')
  })

  it('目錄與入口卡不帶搜尋紀錄，後面的文章不會誤顯示「回到搜尋結果」', async () => {
    await renderAt('/support/manual')
    const input = await screen.findByRole('searchbox', { name: '搜尋說明' })
    fireEvent.change(input, { target: { value: '密碼' } })
    fireEvent.click(screen.getByRole('link', { name: /我忘記密碼了/ }))
    await screen.findByRole('link', { name: /回到搜尋結果/ })
    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Q&A 分類' })).getByRole(
        'link',
        { name: /第一次登入為什麼要我改密碼/ },
      ),
    )
    await screen.findByRole('heading', {
      level: 1,
      name: '第一次登入為什麼要我改密碼？',
    })
    expect(screen.queryByRole('link', { name: /回到搜尋結果/ })).toBeNull()
  })
})

describe('SUP-AC07：區塊 ② 對應真實手冊頁', () => {
  it('已知來源頁時連到該頁；從登入頁來指名「登入與第一次改密碼」', async () => {
    await renderAt('/support', { from: '/sheets' })
    const here = await screen.findByRole('link', { name: '看這一頁的說明' })
    expect(here).toHaveAttribute('href', '/support/manual/page-tasks')
    fireEvent.click(here)
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: '我的查驗單（現場的清單）',
      }),
    ).toBeVisible()
  })

  it('從登入頁來', async () => {
    await renderAt('/support', { from: '/login' })
    expect(
      await screen.findByRole('link', { name: '看「登入與第一次改密碼」' }),
    ).toHaveAttribute('href', '/support/manual/basics-login')
  })

  it('沒有對應頁面的來源不顯示提示', async () => {
    await renderAt('/support', { from: '/projects' })
    await screen.findByRole('heading', { level: 1, name: '支援' })
    expect(screen.queryByText('看這一頁的說明')).toBeNull()
  })
})

describe('SUP-AC21：渲染不經過 HTML、連結白名單', () => {
  const hostile = [
    '## 標題',
    '',
    '<script>window.pwned = 1</script>',
    '',
    '<img src=x onerror="window.pwned = 2">',
    '',
    '[壞連結](javascript:window.pwned=3) 與 [資料](data:text/html,x)',
    '',
    '[好連結](https://example.test/doc) 與 [支援](/support#contact)',
    '',
    '[登入頁](/login) 與 [郵件](mailto:a@example.test)',
  ].join('\n')

  it('原始 HTML 只變成文字，非白名單連結沒有 href', () => {
    const { blocks, issues } = parseMarkdown(hostile)
    // 建置檢查會擋下這份內容；這裡驗證就算繞過檢查，渲染層仍然安全。
    expect(issues.length).toBeGreaterThan(0)
    const { container } = render(
      <MemoryRouter>
        <ManualBlocks blocks={blocks} state={undefined} />
      </MemoryRouter>,
    )
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('[onerror]')).toBeNull()
    expect(container.textContent).toContain(
      '<script>window.pwned = 1</script>',
    )
    expect(
      Array.from(container.querySelectorAll('a')).map((a) => [
        a.textContent,
        a.getAttribute('href'),
      ]),
    ).toEqual([
      ['好連結', 'https://example.test/doc'],
      ['支援', '/support#contact'],
    ])
    expect(container.querySelector('a[href^="https"]')).toHaveAttribute(
      'rel',
      'noopener noreferrer',
    )
    expect(container.textContent).toContain('壞連結')
    expect((window as unknown as { pwned?: number }).pwned).toBeUndefined()
  })
})

describe('本頁目錄目前段落（SUP-R45）', () => {
  afterEach(() => vi.restoreAllMocks())

  it('觀察文章標題，向下、跨段跳轉與向上捲動均只標一項', async () => {
    let notify!: IntersectionObserverCallback
    const observe = vi.fn()
    const disconnect = vi.fn()
    const observer = vi.fn(function (callback: IntersectionObserverCallback) {
      notify = callback
      return { observe, disconnect }
    })
    vi.stubGlobal('IntersectionObserver', observer)
    await renderAt('/support/manual/basics-overview')
    const toc = await screen.findByRole('navigation', { name: '本頁目錄' })
    const links = within(toc).getAllByRole('link')
    const targets = links.map((link) =>
      document.getElementById(link.getAttribute('href')!.split('#')[1])!,
    )
    expect(targets.length).toBeGreaterThan(2)
    // 觀察器在目錄顯示後的 effect 才建立，要等它建好再斷言。
    await waitFor(() => {
      expect(observer).toHaveBeenCalledWith(expect.any(Function), {
        rootMargin: `0px 0px -${window.innerHeight - 1}px 0px`,
      })
      expect(observe.mock.calls.map(([target]) => target)).toEqual(targets)
    })

    const positions = targets.map(() => 1000)
    targets.forEach((target, index) => {
      vi.spyOn(target, 'getBoundingClientRect').mockImplementation(
        () => ({ top: positions[index] }) as DOMRect,
      )
    })
    const update = () => act(() => notify([], {} as IntersectionObserver))
    const expectCurrent = (index: number) => {
      expect(toc.querySelectorAll('[aria-current="location"]')).toHaveLength(1)
      expect(links[index]).toHaveAttribute('aria-current', 'location')
    }
    positions[0] = 100
    update()
    expectCurrent(0)
    positions[0] = -1000
    positions[1] = 0
    update()
    expectCurrent(1)
    // 長段落中標題都在視窗上方時，仍保留最後經過的段落。
    positions[1] = -200
    update()
    expectCurrent(1)
    positions.fill(-1000)
    update()
    expectCurrent(links.length - 1)
    positions.fill(1000)
    positions[0] = -10
    // 短段落同時出現在視窗上方時，不提前選到尚未經過的標題。
    positions[1] = 100
    positions[2] = 200
    update()
    expectCurrent(0)
    fireEvent(window, new Event('resize'))
    expect(observer).toHaveBeenCalledTimes(2)
    expect(observe).toHaveBeenCalledTimes(targets.length * 2)
    fireEvent.click(screen.getByRole('link', { name: 'Q&A' }))
    expect(disconnect).toHaveBeenCalledTimes(2)
  })

  it('到達底部兩像素容差時標示最後可見標題，不提前或選到視窗外', async () => {
    let notify!: IntersectionObserverCallback
    vi.stubGlobal(
      'IntersectionObserver',
      vi.fn(function (callback: IntersectionObserverCallback) {
        notify = callback
        return { observe: vi.fn(), disconnect: vi.fn() }
      }),
    )
    vi.stubGlobal('innerHeight', 667)
    vi.stubGlobal('scrollY', 1330)
    vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(
      2000,
    )
    await renderAt('/support/manual/basics-overview')
    const toc = await screen.findByRole('navigation', { name: '本頁目錄' })
    const links = within(toc).getAllByRole('link')
    expect(links.length).toBeGreaterThan(2)
    const positions = links.map(() => 1000)
    positions[0] = -1000
    positions[links.length - 2] = 100
    positions[links.length - 1] = 200
    links.forEach((link, index) => {
      const target = document.getElementById(
        link.getAttribute('href')!.split('#')[1],
      )!
      vi.spyOn(target, 'getBoundingClientRect').mockImplementation(
        () =>
          ({
            top: positions[index],
            bottom: positions[index] + 30,
          }) as DOMRect,
      )
    })
    const update = () => act(() => notify([], {} as IntersectionObserver))
    const expectCurrent = (index: number) => {
      expect(toc.querySelectorAll('[aria-current="location"]')).toHaveLength(1)
      expect(links[index]).toHaveAttribute('aria-current', 'location')
    }
    update()
    expectCurrent(0)
    // 還差 3px 不算到底；進入 2px 容差才覆寫閱讀線的判定。
    vi.stubGlobal('scrollY', 1331)
    update()
    expectCurrent(links.length - 1)
    // 最後標題若在視窗下緣之外，只能標示前一個可見標題。
    positions[links.length - 1] = 667
    update()
    expectCurrent(links.length - 2)
    positions[links.length - 1] = 662
    update()
    expectCurrent(links.length - 1)
    vi.stubGlobal('scrollY', 1330)
    update()
    expectCurrent(0)
  })

  it('大幅跳捲略過交會通知時仍校正段落，離頁後清除排程', async () => {
    vi.stubGlobal(
      'IntersectionObserver',
      vi.fn(function () {
        return { observe: vi.fn(), disconnect: vi.fn() }
      }),
    )
    await renderAt('/support/manual/basics-overview')
    const toc = await screen.findByRole('navigation', { name: '本頁目錄' })
    const links = within(toc).getAllByRole('link')
    expect(links.length).toBeGreaterThan(2)
    const reads = links.map((link, index) => {
      const target = document.getElementById(
        link.getAttribute('href')!.split('#')[1],
      )!
      return vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
        top: index === links.length - 1 ? 1000 : -1000,
      } as DOMRect)
    })
    vi.useFakeTimers()
    try {
      fireEvent.scroll(window)
      act(() => vi.advanceTimersByTime(50))
      fireEvent.scroll(window)
      act(() => vi.advanceTimersByTime(99))
      expect(links[0]).toHaveAttribute('aria-current', 'location')
      act(() => vi.advanceTimersByTime(1))
      expect(links.at(-2)).toHaveAttribute('aria-current', 'location')
      expect(reads[0]).toHaveBeenCalledOnce()
      fireEvent.scroll(window)
      fireEvent.click(screen.getByRole('link', { name: 'Q&A' }))
      act(() => vi.advanceTimersByTime(100))
      fireEvent.scroll(window)
      act(() => vi.advanceTimersByTime(100))
      expect(reads[0]).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('無 observer 仍可點目錄，聚焦標題並沿用預設捲動', async () => {
    vi.stubGlobal('IntersectionObserver', undefined)
    await renderAt('/support/manual/basics-overview')
    const toc = await screen.findByRole('navigation', { name: '本頁目錄' })
    const link = within(toc).getAllByRole('link')[1]
    const target = document.getElementById(
      link.getAttribute('href')!.split('#')[1],
    )!
    const scroll = vi.fn()
    target.scrollIntoView = scroll
    fireEvent.click(link)
    await waitForFocus(target)
    expect(target).toHaveAttribute('tabindex', '-1')
    expect(scroll).toHaveBeenCalledWith({ block: 'start' })
    // 重複點同一錨點也要重新移焦與捲動。
    link.focus()
    fireEvent.click(link)
    await waitForFocus(target)
    expect(scroll).toHaveBeenCalledTimes(2)
  })
})

describe('本頁目錄點擊鎖定（SUP-R45）', () => {
  const slug = 'basics-overview'
  const headingIds = () =>
    getContent()
      .manual.find((page) => page.slug === slug)!
      .blocks.flatMap((block) => (block.t === 'h2' ? [block.id] : []))

  async function renderEntries(
    initialEntries: { hash?: string; pathname: string }[],
    initialIndex?: number,
  ) {
    const router = createMemoryRouter([{ path: '*', element: <App /> }], {
      initialEntries,
      initialIndex,
    })
    await act(async () => {
      render(<RouterProvider router={router} />)
    })
    return router
  }

  /** observer 在目錄顯示後的 effect 才建立，必須在 render 前先 stub。 */
  function stubObserver() {
    let notify: IntersectionObserverCallback | undefined
    vi.stubGlobal(
      'IntersectionObserver',
      vi.fn(function (callback: IntersectionObserverCallback) {
        notify = callback
        return { observe: vi.fn(), disconnect: vi.fn() }
      }),
    )
    return () => act(() => notify?.([], {} as IntersectionObserver))
  }

  /** 頁面已在最底：最後兩節都在視窗內，閱讀線規則會一直標最後一節。 */
  function stubBottom(ids: string[]) {
    vi.stubGlobal('innerHeight', 667)
    vi.stubGlobal('scrollY', 1333)
    vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(
      2000,
    )
    const tops = new Map(ids.map((id) => [id, -1000]))
    tops.set(ids[ids.length - 2], 300)
    tops.set(ids[ids.length - 1], 400)
    for (const id of ids) {
      vi.spyOn(
        document.getElementById(id)!,
        'getBoundingClientRect',
      ).mockImplementation(
        () => ({ top: tops.get(id), bottom: tops.get(id)! + 30 }) as DOMRect,
      )
    }
  }

  const current = (toc: HTMLElement) =>
    toc.querySelectorAll('[aria-current="location"]')

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('已在底部時點倒數第二節，標示移到該項並維持，重複點仍有效', async () => {
    const update = stubObserver()
    await renderAt(`/support/manual/${slug}`)
    const toc = await screen.findByRole('navigation', { name: '本頁目錄' })
    const links = within(toc).getAllByRole('link')
    const ids = headingIds()
    expect(links).toHaveLength(ids.length)
    stubBottom(ids)
    const second = links.length - 2
    update()
    expect(links.at(-1)).toHaveAttribute('aria-current', 'location')

    fireEvent.click(links[second])
    await waitFor(() =>
      expect(links[second]).toHaveAttribute('aria-current', 'location'),
    )
    expect(current(toc)).toHaveLength(1)
    // 閱讀線或到底規則的通知不得把標示改回最後一節。
    update()
    expect(links[second]).toHaveAttribute('aria-current', 'location')
    const heading = document.getElementById(ids[second])!
    await waitForFocus(heading)
    expect(heading).toHaveClass('manual-anchor-hit')

    // 同一項重複點：標示仍在、標題重新提示並再次取得焦點。
    ;(links[0] as HTMLElement).focus()
    heading.classList.remove('manual-anchor-hit')
    fireEvent.click(links[second])
    await waitForFocus(heading)
    await waitFor(() => expect(heading).toHaveClass('manual-anchor-hit'))
    update()
    expect(links[second]).toHaveAttribute('aria-current', 'location')

    // 改點別項，標示跟著移動。
    fireEvent.click(links[0])
    await waitFor(() =>
      expect(links[0]).toHaveAttribute('aria-current', 'location'),
    )
    expect(current(toc)).toHaveLength(1)
  })

  it('程式捲動期間的 scroll 不解除，使用者自己再捲動才回到到底規則', async () => {
    const update = stubObserver()
    await renderAt(`/support/manual/${slug}`)
    const toc = await screen.findByRole('navigation', { name: '本頁目錄' })
    const links = within(toc).getAllByRole('link')
    stubBottom(headingIds())
    const second = links.length - 2
    vi.useFakeTimers()
    fireEvent.click(links[second])
    // 錨點捲動造成的 scroll 事件（含延後的平滑捲動）都不算使用者。
    for (let i = 0; i < 4; i++) {
      fireEvent.scroll(window)
      act(() => vi.advanceTimersByTime(100))
    }
    update()
    expect(links[second]).toHaveAttribute('aria-current', 'location')
    // 捲動停止後，使用者的第一次捲動解除鎖定，改回原規則。
    act(() => vi.advanceTimersByTime(200))
    fireEvent.scroll(window)
    act(() => vi.advanceTimersByTime(100))
    expect(links.at(-1)).toHaveAttribute('aria-current', 'location')
    expect(current(toc)).toHaveLength(1)
  })

  it.each([
    ['滑鼠滾輪', () => fireEvent.wheel(window)],
    ['觸控滑動', () => fireEvent.touchMove(window)],
    ['捲動鍵', () => fireEvent.keyDown(window, { key: 'PageDown' })],
    ['拖曳捲軸', () => fireEvent.pointerDown(document.documentElement)],
  ])(
    '點擊後 40ms 內立刻自行操作（%s）：解除鎖定，不必等程式捲動停止',
    async (_name, act1) => {
      const update = stubObserver()
      await renderAt(`/support/manual/${slug}`)
      const toc = await screen.findByRole('navigation', { name: '本頁目錄' })
      const links = within(toc).getAllByRole('link')
      stubBottom(headingIds())
      vi.useFakeTimers()
      fireEvent.click(links[links.length - 2])
      fireEvent.scroll(window)
      act(() => vi.advanceTimersByTime(40))
      act1()
      // 緊接著的捲動（使用者造成）要結束後回到到底規則。
      fireEvent.scroll(window)
      act(() => vi.advanceTimersByTime(100))
      update()
      expect(links.at(-1)).toHaveAttribute('aria-current', 'location')
      expect(current(toc)).toHaveLength(1)
    },
  )

  it('點擊的導覽還沒落地就先有使用者操作：不被稍後落地的鎖定吞掉', async () => {
    const update = stubObserver()
    await renderAt(`/support/manual/${slug}`)
    const toc = await screen.findByRole('navigation', { name: '本頁目錄' })
    const links = within(toc).getAllByRole('link')
    stubBottom(headingIds())
    // 不包 act：路由更新還沒提交，就先收到捲動鍵。
    links[links.length - 2].dispatchEvent(
      new MouseEvent('click', { bubbles: true, button: 0, cancelable: true }),
    )
    fireEvent.keyDown(window, { key: 'PageUp' })
    await waitFor(() => expect(window.location.hash || 'x').toBeTruthy())
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    fireEvent.scroll(window)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150))
    })
    update()
    expect(links.at(-1)).toHaveAttribute('aria-current', 'location')
    expect(current(toc)).toHaveLength(1)
  })

  it('點目錄連結本身的滑鼠按下與 Enter 不算使用者捲動', async () => {
    const update = stubObserver()
    await renderAt(`/support/manual/${slug}`)
    const toc = await screen.findByRole('navigation', { name: '本頁目錄' })
    const links = within(toc).getAllByRole('link')
    stubBottom(headingIds())
    vi.useFakeTimers()
    fireEvent.pointerDown(links[links.length - 2])
    fireEvent.keyDown(links[links.length - 2], { key: 'Enter' })
    fireEvent.click(links[links.length - 2])
    act(() => vi.advanceTimersByTime(500))
    update()
    expect(links.at(-2)).toHaveAttribute('aria-current', 'location')
  })

  it('點擊後沒有任何捲動（已在底部）時，之後的第一次捲動即解除', async () => {
    const update = stubObserver()
    await renderAt(`/support/manual/${slug}`)
    const toc = await screen.findByRole('navigation', { name: '本頁目錄' })
    const links = within(toc).getAllByRole('link')
    stubBottom(headingIds())
    vi.useFakeTimers()
    fireEvent.click(links[links.length - 2])
    act(() => vi.advanceTimersByTime(1000))
    update()
    expect(links.at(-2)).toHaveAttribute('aria-current', 'location')
    fireEvent.scroll(window)
    act(() => vi.advanceTimersByTime(100))
    expect(links.at(-1)).toHaveAttribute('aria-current', 'location')
  })

  it('直接開網址帶錨點時標示該節，沒有錨點則維持原規則', async () => {
    const ids = headingIds()
    await renderEntries([
      { hash: `#${ids[1]}`, pathname: `/support/manual/${slug}` },
    ])
    const toc = await screen.findByRole('navigation', { name: '本頁目錄' })
    const links = within(toc).getAllByRole('link')
    await waitFor(() =>
      expect(links[1]).toHaveAttribute('aria-current', 'location'),
    )
    expect(current(toc)).toHaveLength(1)
    await waitForFocus(document.getElementById(ids[1])!)
  })

  it('上一頁、下一頁依各自的錨點重新標示，回到無錨點即解除', async () => {
    const ids = headingIds()
    // 沒有錨點時用閱讀線規則：第一節已經過、其餘還在下方。
    stubObserver()
    const entries = [
      { pathname: `/support/manual/${slug}` },
      { hash: `#${ids[1]}`, pathname: `/support/manual/${slug}` },
      { hash: `#${ids[2]}`, pathname: `/support/manual/${slug}` },
    ]
    const router = await renderEntries(entries, 2)
    const toc = await screen.findByRole('navigation', { name: '本頁目錄' })
    const links = within(toc).getAllByRole('link')
    await waitFor(() =>
      expect(links[2]).toHaveAttribute('aria-current', 'location'),
    )
    await act(() => router.navigate(-1))
    await waitFor(() =>
      expect(links[1]).toHaveAttribute('aria-current', 'location'),
    )
    await act(() => router.navigate(1))
    await waitFor(() =>
      expect(links[2]).toHaveAttribute('aria-current', 'location'),
    )
    // 無錨點：解除鎖定並立即依閱讀線重算。
    ids.forEach((id, index) =>
      vi
        .spyOn(document.getElementById(id)!, 'getBoundingClientRect')
        .mockReturnValue({ top: index === 0 ? -5 : 900 } as DOMRect),
    )
    await act(() => router.navigate(-2))
    await waitFor(() =>
      expect(links[0]).toHaveAttribute('aria-current', 'location'),
    )
    expect(current(toc)).toHaveLength(1)
  })

  it('Q&A 文章共用同一套鎖定行為', async () => {
    const item = getContent().faq.find(
      (faq) => faq.blocks.filter((block) => block.t === 'h2').length > 1,
    )
    expect(item).toBeDefined()
    const ids = item!.blocks.flatMap((b) => (b.t === 'h2' ? [b.id] : []))
    await renderAt(`/support/faq/${item!.id}`)
    const toc = await screen.findByRole('navigation', { name: '本頁目錄' })
    const links = within(toc).getAllByRole('link')
    fireEvent.click(links[ids.length - 1])
    await waitFor(() =>
      expect(links[ids.length - 1]).toHaveAttribute(
        'aria-current',
        'location',
      ),
    )
  })
})
