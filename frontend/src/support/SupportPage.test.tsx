import ContactSection from './ContactSection'
import type { DeploymentProfileState } from '../deployment/useDeploymentProfile'
// 支援頁（SUP-AC01～AC06、AC10）：路由與身分、三區塊、窗口卡與空狀態、
// 失敗重試、惡意字串。寄信工具另見 ReportSection.test.tsx。

import { act, fireEvent, render, screen, within } from '@testing-library/react'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import App from '../App'
import { resetSessionMemory } from '../auth/sessionMemory'
import { DataMemoryRouter } from '../testing/DataMemoryRouter'
import { currentUserFixture } from '../testing/contractFixtures'
import { preloadLazyRoutes } from '../testing/preloadRoutes'
import {
  FULL_PROFILE_BODY,
  GENERIC_PROFILE_BODY,
  stubSupportBackend,
} from '../testing/supportBackend'

async function renderAt(path: string, state?: { from?: string }) {
  await act(async () => {
    render(
      <DataMemoryRouter initialEntries={[{ pathname: path, state }]}>
        <App />
      </DataMemoryRouter>,
    )
  })
}

beforeAll(preloadLazyRoutes)
beforeEach(resetSessionMemory)
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('SUP-AC01：公開路由', () => {
  it.each([
    ['/support', '支援'],
    ['/support/manual', '操作手冊'],
    ['/support/manual/basics-login', '登入與第一次改密碼'],
    ['/support/faq', '常見問題 Q&A'],
    ['/support/faq/faq-forgot', '我忘記密碼了，怎麼辦？'],
  ])('未登入開啟 %s 顯示頁面，不導向登入', async (path, heading) => {
    stubSupportBackend({ me: 'guest' })
    await renderAt(path)
    expect(
      await screen.findByRole('heading', { level: 1, name: heading }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '登入' })).toBeNull()
  })
})

describe('SUP-AC02：可選登入外殼', () => {
  it('首次設定尚未完成的訪客仍看得到支援頁，不導向 /setup', async () => {
    stubSupportBackend({ me: 'guest', setupRequired: true })
    await renderAt('/support')
    expect(
      await screen.findByRole('heading', { level: 1, name: '支援' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '首次設定' })).toBeNull()
  })

  it('必須改密碼的帳號可開支援頁，選單仍有「設定」「支援」「登出」', async () => {
    stubSupportBackend({
      me: currentUserFixture({ must_change_password: true }),
    })
    await renderAt('/support')
    expect(
      await screen.findByRole('heading', { level: 1, name: '支援' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '個人設定' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /示範使用者/ }))
    const menu = screen.getByRole('group', { name: '個人選單' })
    expect(
      Array.from(menu.querySelectorAll('a, button')).map(
        (item) => item.textContent,
      ),
    ).toEqual(['設定', '支援', '登出'])
  })

  it.each([
    ['401', 'guest' as const],
    ['網路錯誤', 'network-error' as const],
    ['5xx', 'server-error' as const],
  ])('查目前使用者失敗（%s）一律當訪客，沒有錯誤訊息', async (_n, me) => {
    stubSupportBackend({ me })
    await renderAt('/support')
    expect(
      await screen.findByRole('heading', { level: 1, name: '支援' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('link', { name: /返回登入頁/ })).toHaveAttribute(
      'href',
      '/login',
    )
  })

  it('已登入時除 /auth/me 與公開 profile 外沒有其他 API 呼叫', async () => {
    const backend = stubSupportBackend({
      me: currentUserFixture({ is_admin: true, name_zh: '示範管理員' }),
      profile: FULL_PROFILE_BODY,
    })
    await renderAt('/support', { from: '/overview' })
    await screen.findByRole('heading', { level: 1, name: '支援' })
    expect([...new Set(backend.requested)].sort()).toEqual([
      '/api/v1/auth/me',
      '/api/v1/deployment/profile',
    ])
    // 已登入：返回來源頁、有共用頁首。
    expect(screen.getByRole('link', { name: /返回全部專案/ })).toHaveAttribute(
      'href',
      '/overview',
    )
    expect(screen.getByText('Admin')).toBeInTheDocument()
  })
})

describe('SUP-AC03：不含專案、公司或使用者資料', () => {
  it('訪客只呼叫公開端點與外殼的 /auth/me', async () => {
    const backend = stubSupportBackend({ me: 'guest' })
    await renderAt('/support')
    await screen.findByRole('heading', { level: 1, name: '支援' })
    expect([...new Set(backend.requested)].sort()).toEqual([
      '/api/v1/auth/me',
      '/api/v1/deployment/profile',
    ])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('已登入者的姓名與 email 只在頁首，不進頁面內容與回報信', async () => {
    stubSupportBackend({
      me: currentUserFixture({
        name_zh: '機密姓名甲乙',
        email: 'secret.person@example.test',
        username: 'secret.person',
      }),
      profile: FULL_PROFILE_BODY,
    })
    await renderAt('/support', { from: '/tasks' })
    await screen.findByRole('heading', { level: 1, name: '支援' })
    const content = document.querySelector('main')!
    expect(content.textContent).not.toMatch(/機密姓名甲乙|secret\.person/)
    const mail = screen.getByRole('link', { name: '用郵件 App 寫信' })
    const href = decodeURIComponent(mail.getAttribute('href')!)
    expect(href).not.toMatch(/機密姓名甲乙|secret\.person/)
    expect(
      Array.from(content.querySelectorAll('[href]')).map((a) =>
        decodeURIComponent(a.getAttribute('href')!),
      ),
    ).not.toContainEqual(expect.stringMatching(/secret\.person/))
  })
})

describe('SUP-AC04：來源頁只存 pathname', () => {
  it('從帶 query、hash 與實際 ID 的網址進來，信件只有路由樣板', async () => {
    stubSupportBackend({
      me: currentUserFixture({ has_project_access: true }),
    })
    await renderAt('/support', { from: '/projects/abc-123?x=1#h' })
    const link = await screen.findByRole('link', { name: '用郵件 App 寫信' })
    const body = new URLSearchParams(
      link.getAttribute('href')!.split('?')[1],
    ).get('body')!
    expect(body.split('\r\n')).toContain('頁面：/projects/:projectId')
    expect(body).not.toMatch(/abc-123|x=1|#h/)
    expect(screen.getByRole('link', { name: /返回概況/ })).toHaveAttribute(
      'href',
      '/projects/abc-123',
    )
  })

  it('直接開啟：信件頁面寫 /support，已登入回自己的首頁', async () => {
    stubSupportBackend({ me: currentUserFixture({ is_admin: true }) })
    await renderAt('/support')
    const link = await screen.findByRole('link', { name: '用郵件 App 寫信' })
    const body = new URLSearchParams(
      link.getAttribute('href')!.split('?')[1],
    ).get('body')!
    expect(body.split('\r\n')).toContain('頁面：/support')
    expect(screen.getByRole('link', { name: '返回我的首頁' })).toBeVisible()
  })
})

describe('SUP-AC05：區塊與窗口卡', () => {
  it('三個編號區塊由上到下、底部是未編號的開源授權區，窗口卡呈現各欄位與分流句', async () => {
    stubSupportBackend({ profile: FULL_PROFILE_BODY })
    await renderAt('/support')
    const contactCards = await screen.findAllByRole('article')
    expect(contactCards).toHaveLength(2)

    const headings = screen
      .getAllByRole('heading', { level: 2 })
      .map((h) => h.textContent)
    expect(headings).toEqual([
      '1先找你們公司的窗口',
      '2自己找答案：操作手冊與 Q&A',
      '3回報問題給開發商（SPEKO）',
      // SUP-R44：未編號，不算 SUP-R06 的三個區塊。
      '開源授權',
    ])
    expect(
      screen.getByText('，才回報給開發商。', { exact: false }),
    ).toBeInTheDocument()
    expect(document.getElementById('report')?.textContent).toContain(
      '帳號、密碼、權限、不知道怎麼操作，請先找上面 ① 的窗口；畫面錯誤、系統壞了，才回報給開發商。',
    )

    const [first, second] = contactCards
    // 有 tel：撥號按鈕（href 以 encodeURIComponent 編碼）。
    expect(
      within(first).getByRole('link', { name: '(02) 0000-0000 分機 101' }),
    ).toHaveAttribute('href', 'tel:%2B886200000000%2C101')
    expect(
      within(first).getByRole('link', { name: 'it-admin@example.test' }),
    ).toHaveAttribute('href', 'mailto:it-admin%40example.test')
    expect(within(first).getByText('週一至週五 08:30–17:30')).toBeVisible()
    expect(within(first).getByText('帳號與密碼、權限、加入專案')).toBeVisible()
    // 沒有 tel：只顯示 phone 文字，不提供撥號鈕。
    expect(
      within(second).queryByRole('link', { name: /0000-0000 分機 205/ }),
    ).toBeNull()
    expect(within(second).getByText('(02) 0000-0000 分機 205')).toBeVisible()
    expect(within(second).getByText('現場緊急狀況請直接來電')).toBeVisible()
    expect(
      screen.getByText('聯絡資料如果有誤或已不通', { exact: false }),
    ).toBeInTheDocument()
    // 一般窗口區不放技術指令。
    expect(contactCards[0].textContent).not.toMatch(/docker|make |toml/i)
  })

  it('複製窗口信箱：就地顯示「已複製」，剪貼簿失敗時提示手動選取', async () => {
    stubSupportBackend({ profile: FULL_PROFILE_BODY })
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    await renderAt('/support')
    const [first, second] = await screen.findAllByRole('article')
    await act(async () => {
      fireEvent.click(within(first).getByRole('button', { name: '複製' }))
    })
    expect(writeText).toHaveBeenCalledWith('it-admin@example.test')
    expect(within(first).getByRole('status')).toHaveTextContent('已複製')

    writeText.mockRejectedValueOnce(new Error('denied'))
    await act(async () => {
      fireEvent.click(within(second).getByRole('button', { name: '複製' }))
    })
    expect(within(second).getByRole('alert')).toHaveTextContent(
      '無法自動複製，請長按信箱文字手動選取',
    )
    expect(within(second).getByRole('alert')).toHaveFocus()
    expect(window.getSelection()?.toString()).toBe('site-office@example.test')
  })
})

describe('SUP-R07、R43：版面規則（樣式檔檢查，實際版面見截圖）', () => {
  const css = readFileSync('src/support/support.css', 'utf8')

  it('窗口格線手機 1 欄、≥42rem 固定 2 欄，不用 auto-fit', () => {
    const grid = css.slice(css.indexOf('.support-grid {'))
    expect(grid).not.toMatch(/auto-fit|auto-fill/)
    expect(css).toMatch(
      /@media \(min-width: 42rem\) \{\s*\.support-grid \{\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/,
    )
  })

  it('role=status 容器空的時候不用 display:none，留在無障礙樹', () => {
    const rule = css.slice(css.indexOf('.support-feedback:empty'))
    expect(rule.slice(0, rule.indexOf('}'))).not.toMatch(/display:\s*none/)
  })
})

describe('SUP-AC06：空狀態與失敗重試', () => {
  it('通用模式顯示指定空狀態，且畫面沒有設定檔或環境變數字眼', async () => {
    stubSupportBackend({ profile: GENERIC_PROFILE_BODY })
    await renderAt('/support')
    expect(
      await screen.findByText('你們公司尚未提供支援窗口資料。'),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        '請先問你的主管或系統管理員。如果是系統本身的錯誤，可以直接回報給開發商。',
      ),
    ).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/設定檔|環境變數/)
    // 「回報系統問題」跳到區塊 ③ 並把焦點移過去。
    fireEvent.click(screen.getByRole('button', { name: '回報系統問題' }))
    await act(async () => {})
    expect(document.activeElement).toBe(document.getElementById('report'))
  })

  it.each([
    ['500', 'server-error'],
    ['格式不符', { identity: 'oops' }],
  ])('profile %s：區塊顯示失敗與重試，② ③ 仍可用', async (_n, profile) => {
    const backend = stubSupportBackend({ profile })
    await renderAt('/support')
    expect(
      await screen.findByText('暫時無法載入聯絡窗口資料。'),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('searchbox', { name: '搜尋說明' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: '用郵件 App 寫信' }),
    ).toBeInTheDocument()

    backend.set({ profile: FULL_PROFILE_BODY })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
    })
    expect(await screen.findAllByRole('article')).toHaveLength(2)
    expect(screen.queryByText('暫時無法載入聯絡窗口資料。')).toBeNull()
  })

  it('profile 逾時視同失敗，顯示重試', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    stubSupportBackend({ profile: 'hang' })
    await renderAt('/support')
    expect(screen.getByText('載入窗口資料中…')).toBeInTheDocument()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8100)
    })
    expect(screen.getByText('暫時無法載入聯絡窗口資料。')).toBeInTheDocument()
  })
})

describe('SUP-AC10：設定檔內容是不可信輸入', () => {
  it('特殊字元的窗口資料只以純文字顯示，不產生危險連結', async () => {
    const evil = '<script>alert(1)</script>'
    stubSupportBackend({
      profile: {
        ...FULL_PROFILE_BODY,
        support: {
          contacts: [
            {
              title: evil,
              name: null,
              scope: '<img src=x onerror=alert(1)>',
              phone: 'javascript:alert(1)',
              tel: 'javascript:alert(1)',
              email: 'javascript:alert(1)//@x.test',
              hours: null,
              note: null,
            },
            {
              title: '帶特殊字元',
              name: null,
              scope: null,
              phone: '0000',
              tel: '+886 0',
              email: 'a b@example.test',
              hours: null,
              note: null,
            },
          ],
        },
      },
    })
    await renderAt('/support')
    expect(await screen.findByText(evil)).toBeInTheDocument()
    expect(document.querySelector('script')).toBeNull()
    expect(document.querySelector('img[src="x"]')).toBeNull()
    const hrefs = Array.from(document.querySelectorAll('a[href]')).map(
      (a) => a.getAttribute('href') ?? '',
    )
    expect(hrefs.filter((href) => /^javascript:/i.test(href))).toEqual([])
    expect(hrefs.filter((href) => href.startsWith('tel:'))).toEqual([])
    expect(
      hrefs.filter(
        (href) =>
          href.startsWith('mailto:') &&
          !href.startsWith('mailto:support@speko.tw'),
      ),
    ).toEqual([])
  })

  it('支援、部署與登入外殼原始碼沒有 dangerouslySetInnerHTML', () => {
    // 遞迴掃描整個目錄（含日後新增的子資料夾），另外加上共用外殼。
    const files: string[] = []
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) walk(path)
        else if (
          /\.(ts|tsx)$/.test(entry.name) &&
          !/\.test\./.test(entry.name)
        )
          files.push(path)
      }
    }
    walk('src/support')
    walk('src/deployment')
    files.push('src/auth/AuthLayout.tsx', 'src/auth/OptionalSession.tsx')
    expect(files.length).toBeGreaterThan(10)
    for (const file of files) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(
        /dangerouslySetInnerHTML|innerHTML/,
      )
    }
  })
})

it('窗口初載失敗不搶焦點，主動重試同文失敗每次都聚焦', async () => {
  stubSupportBackend({ profile: 'server-error' })
  await renderAt('/support')
  expect(
    (await screen.findByText('暫時無法載入聯絡窗口資料。')).closest(
      '[role="alert"]',
    ),
  ).not.toHaveFocus()
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
    })
    expect(screen.getByRole('alert')).toHaveFocus()
  }
})

it('窗口手動失敗後的外部背景 loading 不沿用手動資格', () => {
  const viewFor = (state: DeploymentProfileState) => (
    <DataMemoryRouter>
      <button>其他操作</button>
      <ContactSection
        state={state}
        onRetry={vi.fn()}
        isAdmin={false}
        hasAdminManual={false}
        onReport={vi.fn()}
      />
    </DataMemoryRouter>
  )
  const view = render(viewFor({ status: 'error' }))
  fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
  view.rerender(viewFor({ status: 'loading' }))
  view.rerender(viewFor({ status: 'error' }))
  expect(screen.getByRole('alert')).toHaveFocus()
  const other = screen.getByRole('button', { name: '其他操作' })
  other.focus()
  view.rerender(viewFor({ status: 'loading' }))
  view.rerender(viewFor({ status: 'error' }))
  expect(other).toHaveFocus()
})
