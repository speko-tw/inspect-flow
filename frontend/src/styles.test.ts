/// <reference types="node" />
import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

const css = readFileSync('src/styles.css', 'utf8')
const tokens = readFileSync('src/styles/tokens.css', 'utf8')
const consoleCss = readFileSync(
  'src/admin/dashboard/ProjectsConsole.css',
  'utf8',
)

const shellCss = readFileSync('src/styles/g7-shell.css', 'utf8')
const pageTabsCss = readFileSync('src/components/PageTabs.module.css', 'utf8')

// 取出頂層規則（行首的選擇器）的宣告，轉成 屬性 -> 值；比對值而不是原始
// 字串，格式或宣告順序調整時測試不會誤報。
function declarationsOf(selector: string, source = css) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`).exec(source)
  expect(match, `找不到規則 ${selector}`).not.toBeNull()
  return Object.fromEntries(
    (match?.[1] ?? '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split(';')
      .map((line) => line.split(/:(.*)/s))
      .filter(([name, value]) => name.trim() && value)
      .map(([name, value]) => [name.trim(), value.trim()]),
  )
}

function declarationsIn(rule: string) {
  const match = /\{([^}]*)/.exec(rule)
  expect(match, '找不到 CSS 宣告區塊').not.toBeNull()
  return Object.fromEntries(
    // 先去掉註解：註解裡的冒號與分號會讓宣告名稱錯位。
    (match?.[1] ?? '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split(';')
      .map((line) => line.split(/:(.*)/s))
      .filter(([name, value]) => name.trim() && value)
      .map(([name, value]) => [name.trim(), value.trim()]),
  )
}

describe('required field markers', () => {
  it('keeps a direct required mark beside its label text', () => {
    expect(
      declarationsOf(
        'label:has(> .required-mark):not(:has(input, select, textarea))',
      ).display,
    ).toBe('block')
    expect(declarationsOf('.required-label').display).toBe('inline-flex')
  })
})

describe('setup page line breaks (#317, UDS-R13)', () => {
  const narrowRules = css.slice(css.indexOf('@media (max-width: 40rem)'))

  it('keeps step labels intact with a safe overflow break', () => {
    expect(declarationsOf('.steps-label')).toMatchObject({
      'word-break': 'keep-all',
      'overflow-wrap': 'anywhere',
    })
  })

  it('keeps setup descriptions intact with a safe overflow break', () => {
    expect(declarationsOf('.auth-card:has(> .steps) .lead')).toMatchObject({
      'word-break': 'keep-all',
      'overflow-wrap': 'anywhere',
    })
  })

  it('stacks steps and labels vertically on narrow screens', () => {
    expect(narrowRules).toMatch(/\.steps \{[^}]*flex-direction: column;/)
    expect(narrowRules).toMatch(/\.steps li \{[^}]*flex-direction: row;/)
  })
})

describe('trial feedback card actions', () => {
  it('keeps card actions content-sized and allows wrapping', () => {
    expect(declarationsOf('.card-actions')).toMatchObject({
      display: 'flex',
      'flex-wrap': 'wrap',
      gap: 'var(--space-2)',
    })
    expect(css).toContain('.card-actions > button:not(.btn-primary),')
    expect(css).toContain('.card-actions > .btn:not(.btn-primary) {')
    expect(css).not.toContain('.card-actions > button,')
    expect(css).toContain('flex: 0 0 auto;')
    expect(css).toContain('min-height: 44px;')
    expect(declarationsOf('.card-action').width).toBe('fit-content')
  })

  it('keeps progress cards readable with compact status badges', () => {
    expect(declarationsOf('.progress-card').color).toBe('var(--text)')
    expect(declarationsOf('.progress-card')['text-decoration']).toBe('none')
    expect(declarationsOf('.progress-card > .badge')['justify-self']).toBe(
      'start',
    )
  })
})

// #517 的管理頁與專案頁都在共用 main 內，表單和分區列沿用共用間距。
describe('page and zone spacing', () => {
  it('keeps the same main inset for admin and project sections', () => {
    expect(declarationsOf('main').padding).toBe(
      'var(--space-5) var(--space-4)',
    )
  })

  it('separates the zone label from its action and row buttons', () => {
    expect(declarationsOf('form').gap).toBe('var(--space-4) var(--space-3)')
    expect(declarationsOf('.named-row-actions').gap).toBe('var(--space-2)')
  })
})

// Field 桌機內容沿用全站最大寬度，手機繼續使用原本窄欄。
describe('field content alignment', () => {
  it('keeps the narrow column by default', () => {
    expect(declarationsOf('.field-shell').width).toBe('min(100%, 440px)')
  })

  it('expands only on desktop to align with the shared header', () => {
    const media = /@media \(min-width: 64rem\) \{([\s\S]*?\n\})/.exec(
      css.slice(css.indexOf('.field-shell {')),
    )
    expect(media).not.toBeNull()
    expect(declarationsOf('  .field-shell', media?.[1] ?? '').width).toBe(
      'min(100%, var(--content-width))',
    )
  })
})

// jsdom 不套用版面，所以只守住規則本身：token 存在，且窄螢幕那一段
// 列出所有要 >= 44px 的元件。實際尺寸以真瀏覽器 360px 量測為準。
describe('touch target rules', () => {
  const section = css.slice(css.indexOf('觸控目標：窄螢幕'))
  const declaration = section.indexOf('min-height: var(--touch-target)')
  const selectors = section.slice(section.indexOf('{') + 1, declaration)
  const labelRule = section.slice(declaration)

  it('defines --touch-target as 2.75rem (44px)', () => {
    expect(css).toMatch(/--touch-target:\s*2\.75rem;/)
  })

  it('applies the token inside the 40rem media query', () => {
    expect(section).toContain('@media (max-width: 40rem)')
    expect(declaration).toBeGreaterThan(0)
  })

  it('gives account name links a 44px target on narrow screens', () => {
    const mobile = section.slice(section.indexOf('@media (max-width: 40rem)'))
    const rule = /\.users-account-name-link \{[^}]*\}/.exec(mobile)
    expect(declarationsIn(rule?.[0] ?? '')).toMatchObject({
      display: 'inline-flex',
      'align-items': 'center',
      'min-height': 'var(--touch-target)',
    })
  })

  it.each([
    'button,',
    'select,',
    '.btn,',
    'td button,',
    '.app-header-account button,',
    '.tpl-tree-row,',
    'summary',
  ])('raises %s to the touch target on narrow screens', (selector) => {
    expect(selectors).toContain(selector)
  })

  it('makes checkbox and radio labels the click area', () => {
    expect(labelRule).toContain("label:has(> input[type='checkbox'])")
    expect(labelRule).toContain("label:has(> input[type='radio'])")
  })
})

// 提示框（#494）：role 只給預設，不再把所有 status 畫成成功；
// 種類由 .notice-* 決定。
describe('notice rules', () => {
  const statusRule = css.slice(
    css.indexOf(":where([role='status']) {"),
    css.indexOf(":where([role='status']) h2"),
  )

  it('draws role=status neutral, not as a success box', () => {
    expect(declarationsIn(statusRule).background).toBe('var(--surface-alt)')
  })

  it.each(['success', 'info', 'warning', 'error'])(
    'defines .notice-%s with its own colours',
    (kind) => {
      const start = css.indexOf(`\n.notice-${kind} {\n  border-color`)
      expect(start).toBeGreaterThan(0)
      const declarations = declarationsIn(
        css.slice(start, css.indexOf('}', start)),
      )
      expect(declarations.background).toBe(`var(--${kind}-bg)`)
      // #1305：內文是主文字色；語意色只留在框、底與前綴符號。
      expect(declarations.color).toBeUndefined()
      expect(declarations['--message-prefix-color']).toBe(
        `var(--${kind}-text)`,
      )
      expect(declarations['border-color']).toBe(`var(--${kind}-border)`)
    },
  )

  it('keeps notice body text in the primary colour at regular weight', () => {
    const start = css.indexOf('\n.notice-success,\n.notice-info,')
    expect(start).toBeGreaterThan(0)
    const base = declarationsIn(css.slice(start, css.indexOf('}', start)))
    expect(base.color).toBe('var(--text)')
    expect(base['font-weight']).toBe('400')
  })
})

// 按鈕（#500）：button 與 .btn 共用基底；主要按鈕要明講，submit 不再
// 自動變主要；危險色只給 .btn-danger。
describe('button rules', () => {
  const buttons = css.slice(
    css.indexOf('/* ---- 按鈕：button 與 .btn'),
    css.indexOf('/* ---- 表格 ---- */'),
  )

  it('shares one base between button and .btn', () => {
    expect(buttons).toMatch(/\nbutton,\n\.btn \{/)
    expect(
      declarationsIn(buttons.match(/\nbutton,\n\.btn \{[^}]*\}/)?.[0] ?? '')[
        'text-decoration'
      ],
    ).toBe('none')
  })

  it('does not turn type=submit buttons into primary buttons', () => {
    expect(css).not.toContain("button[type='submit']")
    expect(css).not.toContain('button[type="submit"]')
  })

  it.each([
    ['.btn-primary', '--primary'],
    ['.btn-danger', '--danger'],
  ])('colours %s with its own token', (selector, token) => {
    const start = buttons.indexOf(`\n${selector} {`)
    expect(start).toBeGreaterThan(0)
    const rule = buttons.slice(start, buttons.indexOf('}', start))
    expect(
      Object.values(declarationsIn(rule)).some(
        (value) => value === `var(${token})`,
      ),
    ).toBe(true)
  })

  it('defines the small size and the back link', () => {
    expect(buttons).toContain('\n.btn-sm {')
    expect(buttons).toContain('\n.back-link {')
  })

  it('no longer defines the old link-button classes', () => {
    expect(css).not.toContain('.button-link')
    expect(css).not.toContain('.standalone-link')
    expect(css).not.toContain('.tpl-return-project')
    expect(css).not.toContain('.field-back')
  })
})

// 主要按鈕的層級（#534 裁定、UDS-R04）：只靠顏色「不太明顯」，所以尺寸、
// 字重、留白都要比次要按鈕大。jsdom 不排版，這裡驗證宣告值；實際像素
// 由真瀏覽器矩陣量測。
describe('button hierarchy geometry', () => {
  const buttons = css.slice(
    css.indexOf('/* ---- 按鈕：button 與 .btn'),
    css.indexOf('/* ---- 表格 ---- */'),
  )
  const rule = (selector: string) => {
    const start = buttons.indexOf(`\n${selector} {`)
    expect(start, `找不到 ${selector}`).toBeGreaterThan(0)
    return declarationsIn(buttons.slice(start, buttons.indexOf('}', start)))
  }

  it('makes the primary taller, wider and bolder than secondary', () => {
    expect(css).toContain('--control-primary-height: 3rem;')
    expect(css).toContain('--control-primary-min-width: 8rem;')
    expect(css).toContain('--touch-target: 2.75rem;')
    const primary = rule('.btn-primary')
    const secondary = declarationsIn(
      buttons.match(/\nbutton,\n\.btn \{[^}]*\}/)?.[0] ?? '',
    )
    expect(primary['min-height']).toBe('var(--control-primary-height)')
    expect(primary['min-width']).toContain('var(--control-primary-min-width)')
    expect(primary.padding).toBe('var(--space-2) var(--space-6)')
    expect(secondary['min-height']).toBe('var(--touch-target)')
    expect(Number(primary['font-weight'])).toBeGreaterThanOrEqual(700)
    expect(Number(secondary['font-weight'])).toBeLessThanOrEqual(500)
  })

  it('keeps the primary height on narrow screens', () => {
    const narrow = css.slice(css.indexOf('觸控目標：窄螢幕一律'))
    const start = narrow.indexOf('.btn-primary {')
    expect(start).toBeGreaterThan(0)
    // 必須排在 .btn 的 min-height 之後，同特異性才不會被壓回 44px。
    expect(start).toBeGreaterThan(narrow.indexOf('.btn,'))
    expect(
      declarationsIn(narrow.slice(start, narrow.indexOf('}', start)))[
        'min-height'
      ],
    ).toBe('var(--control-primary-height)')
  })

  it('has no card-level override that flattens the primary button', () => {
    expect(css).not.toContain('.project-workspace-card .btn')
    expect(css).not.toContain('.page-load-error .btn-primary')
  })

  it('gives card and danger triggers outline-only variants', () => {
    expect(rule('.btn-emphasis')).toMatchObject({
      'border-color': 'var(--primary)',
      color: 'var(--primary)',
    })
    expect(rule('.btn-danger-outline')).toMatchObject({
      'border-color': 'var(--danger)',
      color: 'var(--error-text)',
    })
    expect(rule('.btn-danger-outline').background).toBeUndefined()
  })
})

describe('page-level rules that must not flatten the primary button', () => {
  const read = (file: string) => readFileSync(file, 'utf8')

  it('keeps 44px page rules off the 48px primary button', () => {
    expect(read('src/admin/projects/ProjectMembers.css')).toContain(
      '.member-add-form button:not(.btn-primary)',
    )
  })

  it('leaves horizontal padding to the outer main on all admin pages', () => {
    // 外層 main 已提供左右內縮；頁面再加會讓左緣與 h1 起點各頁不一致。
    expect(declarationsOf('.projects-console', consoleCss).padding).toMatch(
      /^0 0 /,
    )
    expect(
      declarationsOf(
        '.dashboard-task-page',
        read('src/admin/dashboard/DashboardTaskPage.css'),
      ).padding,
    ).toMatch(/^0 0 /)
    const field = read('src/field/__fixtures__/legacy-field.css')
    expect(
      declarationsOf('.field-shell.field-redesign', field).padding,
    ).toMatch(/^0 0 /)
    expect(
      declarationsOf('.field-redesign .field-heading', field)['font-size'],
    ).toBe('var(--font-size-heading)')
  })
})

describe('field fixed action surfaces', () => {
  const read = (file: string) => readFileSync(file, 'utf8')

  it('T31 清單外殼保留兩行篩選與可觸控搜尋欄', () => {
    const source = read('src/field/FieldPage.module.css')
    expect(source).toMatch(/\.filters\s*\{[^}]*flex-direction:\s*column/s)
    expect(source).toMatch(
      /\.filters\s*>\s*:last-child\s*\{[^}]*width:\s*100%/s,
    )
    expect(source).toMatch(/\.search input\s*\{[^}]*min-height:\s*44px/s)
    expect(source).toMatch(
      /\.cards\s*\{[^}]*grid-template-columns:[^}]*minmax\(0, 1fr\)/s,
    )
  })

  it('uses an existing opaque surface token for mobile fixed rows', () => {
    const sources = [
      read('src/field/__fixtures__/legacy-field.css'),
      read('src/field/evidence/evidence.css'),
    ]
    for (const source of sources) {
      expect(source).not.toMatch(/background:\s*var\(--color-bg\s*\)/)
      expect(source).toContain('background: var(--color-bg-surface)')
    }
    expect(tokens).toContain('--color-bg-surface:')
  })

  it('現場操作列都是文流內 BottomBar，樣式不再有 fixed 列', () => {
    for (const file of [
      'src/field/__fixtures__/legacy-field.css',
      'src/field/evidence/evidence.css',
    ]) {
      expect(read(file), file).not.toMatch(/position:\s*fixed/)
    }
  })

  it('把停用原因放在底部列上方、列只有兩顆按鈕', () => {
    const source = read('src/field/__fixtures__/legacy-field.css')
    // 原因是列外的段落，不再靠 grid 區域塞進固定列。
    expect(source).not.toMatch(/grid-template-areas:[\s\S]*?'hint hint'/)
    expect(source).toMatch(
      /\.field-redesign \.field-correction-unchanged,\s*\.field-redesign \.field-result-reason\s*\{[^}]*margin:/,
    )
    expect(source).toMatch(
      /\.field-redesign \.field-result-actions\[hidden\]\s*\{\s*display: none;/,
    )
  })

  it('左側具名返回在 360 寬不折行，約 200% 放大時改上下排', () => {
    const source = read('src/field/__fixtures__/legacy-field.css')
    expect(source).toMatch(
      /@media \(max-width: 40rem\)[\s\S]*?grid-template-columns: minmax\(8\.5rem, 1fr\) minmax\(0, 2fr\)/,
    )
    expect(source).toMatch(
      /@media \(max-width: 20rem\)[\s\S]*?grid-template-columns: minmax\(0, 1fr\)/,
    )
  })
})

describe('second design review layout rules', () => {
  const read = (file: string) => readFileSync(file, 'utf8')

  it('centres rows that mix 44px and 48px buttons', () => {
    expect(declarationsOf('.card-actions')['align-items']).toBe('center')
    expect(declarationsOf('.named-row-actions')['align-items']).toBe('center')
    expect(
      declarationsOf(
        '.member-actions',
        read('src/admin/projects/ProjectMembers.css'),
      )['align-items'],
    ).toBe('center')
  })

  it('aligns narrow page content with the header at 16px', () => {
    const narrow = css.slice(css.indexOf('/* ---- 窄螢幕 ---- */'))
    const rule = narrow.slice(
      narrow.indexOf('  main {'),
      narrow.indexOf('}', narrow.indexOf('  main {')),
    )
    expect(declarationsIn(rule).padding).toBe('var(--space-4)')
  })

  it('keeps the project code and name as separate inline blocks', () => {
    expect(declarationsOf('.project-title-code')).toMatchObject({
      display: 'inline-block',
      'white-space': 'nowrap',
    })
    expect(declarationsOf('.project-title-name').display).toBe('inline-block')
  })

  it('removes the margin of the name-cell hint without touching global p', () => {
    expect(
      declarationsOf('.users-account-table tbody th > .field-hint'),
    ).toMatchObject({
      margin: '0',
    })
  })

  it('keeps the account selection column narrow on wide screens', () => {
    expect(css).toMatch(
      /@media \(min-width: 601px\) \{\s+\.users-account-table thead th:first-child,\s+\.users-account-table tbody td:first-child \{\s+width: 3\.75rem;/,
    )
  })
})

describe('shared component button geometry', () => {
  const components = readFileSync(
    'src/components/components.module.css',
    'utf8',
  )
  const rule = (selector: string) => {
    const source = `\n${components}`
    const start = source.indexOf(`\n${selector} {`)
    expect(start, `找不到 ${selector}`).toBeGreaterThanOrEqual(0)
    return declarationsIn(source.slice(start))
  }

  it('matches the global primary button size', () => {
    const primary = rule('.primary')
    expect(primary.composes).toBe('btn-primary from global')
    expect(rule('.button').composes).toBe('btn from global')
    const canonical = declarationsOf('.btn-primary')
    expect(canonical['min-height']).toBe('var(--control-primary-height)')
    expect(canonical['min-width']).toContain('--control-primary-min-width')
    expect(canonical.padding).toContain('var(--space-6)')
    expect(Number(canonical['font-weight'])).toBeGreaterThan(
      Number(declarationsOf('button,\n.btn')['font-weight']),
    )
  })
})

describe('named plan and template choices', () => {
  it('uses the control-border token for both clickable lists', () => {
    expect(declarationsOf('.tpl-detail-list button').border).toBe(
      '1px solid var(--border-strong)',
    )
    expect(declarationsOf('.plan-list button')['border-color']).toBe(
      'var(--border-strong)',
    )
  })
})

// 目前選取（#500）：側欄、計畫清單、範本樹共用同一種 selected 樣式，
// 由 aria-current 驅動，值是 "false" 不算選取。
describe('selected rules', () => {
  const start = css.indexOf(':is(\n    .project-section-nav a')
  const rule = css.slice(start, css.indexOf('}', start))

  it('uses one rule for sidebar, plan list and template tree', () => {
    expect(start).toBeGreaterThan(0)
    expect(rule).toContain('.project-section-nav a')
    expect(rule).toContain('.plan-list button')
    expect(rule).toContain('.tpl-tree-row')
    expect(rule).toContain("[aria-current='false']")
    const declarations = declarationsIn(rule)
    expect(declarations['border-left-color']).toBe('var(--primary)')
    expect(declarations['font-weight']).toBe('700')
  })

  it('has no second selected style left on the tree or the sidebar', () => {
    expect(css).not.toContain(".tpl-tree-row[aria-current='true']")
    expect(css).not.toContain(".project-section-nav a[aria-current='page']")
  })
})

// 頁首導覽（#500）：單列、放不下時列內橫向滑動，不讓頁面橫向捲動。
describe('app header navigation', () => {
  it('keeps the tabs on one scrollable row', () => {
    const declarations = declarationsOf('.app-header-nav')
    expect(declarations['flex-wrap']).toBe('nowrap')
    expect(declarations['overflow-x']).toBe('auto')
  })

  it('fades the edge that still has hidden tabs, only when scrollable', () => {
    expect(css).toContain('.app-header [data-more-end] {')
    expect(css).toContain('.app-header [data-more-start] {')
    expect(css).toContain('.app-header [data-more-start][data-more-end] {')
    const start = css.indexOf('.app-header [data-more-end] {')
    expect(
      Object.keys(declarationsIn(css.slice(start, css.indexOf('}', start)))),
    ).toContain('mask-image')
  })
})

describe('Shared brand header interaction tokens', () => {
  it('shares the approved neutral values across light and dark themes', () => {
    const root = tokens.slice(0, tokens.indexOf("\n:root[data-theme='dark']"))
    expect(root).toContain(
      '--color-header-nav-hover: rgba(255, 255, 255, 0.11);',
    )
    expect(root).toContain(
      '--color-header-nav-pressed: rgba(255, 255, 255, 0.19);',
    )
    expect(root).toContain(
      '--color-header-nav-current: rgba(255, 255, 255, 0.15);',
    )
    expect(
      tokens.slice(tokens.indexOf("\n:root[data-theme='dark']")),
    ).not.toMatch(/--color-header-nav-(?:hover|pressed|current):/)
  })

  it('styles only the personal menu trigger, never its items (#713)', () => {
    // 選單項目畫在淺色面板上，若吃到白字會變成白底白字。
    expect(shellCss).not.toMatch(/\.app-header-account button/)
    expect(shellCss).toContain('.app-header .app-header-personal-trigger {')
    expect(shellCss).not.toMatch(/app-header-personal-menu/)
  })

  it('loads branding from AppHeader without an overview ancestor', () => {
    const header = readFileSync('src/layout/AppHeader.tsx', 'utf8')
    expect(header).toContain("import '../styles/g7-shell.css'")
    expect(declarationsOf('header.app-header', shellCss).background).toBe(
      'var(--color-brand-primary)',
    )
    expect(shellCss).not.toContain('dashboard-shell')
    expect(consoleCss).not.toContain('.app-header')
  })

  it('keeps both AdminPage shells independent of overview routing', () => {
    const admin = readFileSync('src/admin/AdminPage.tsx', 'utf8')
    expect(admin).not.toContain('dashboard-shell')
    expect(admin.match(/<div className="app-shell">/g)).toHaveLength(2)
  })

  it('keeps brand hover, focus and locked text readable (#737)', () => {
    expect(css).toContain(
      'a.topbar-brand:hover {\n    color: var(--color-text-inverse);',
    )
    expect(shellCss).toContain('outline: 3px solid var(--color-header-focus);')
    const locked = declarationsOf(
      '.app-header .app-header-locked-note',
      shellCss,
    )
    expect(locked.color).toBe('var(--color-text-inverse)')
  })

  it('keeps the locked header on one row on desktop (AC18)', () => {
    const block = /@media \(min-width: 40\.0625rem\) \{([\s\S]*?)\n\}/.exec(
      shellCss,
    )?.[1]
    expect(block, '找不到桌機鎖定導覽規則').toBeDefined()
    // 實際 56px 高度由 Playwright 在 1280 量測；這裡只防規則被拿掉。
    expect(block).toMatch(
      /\.app-header \.app-header-nav-locked \{[^}]*flex-wrap: nowrap;/,
    )
    expect(block).toMatch(
      /\.app-header \.app-header-locked-note \{[^}]*white-space: nowrap;/,
    )
  })

  it('preserves muted locked tabs with AA contrast (UDS-R11)', () => {
    const locked = declarationsOf(
      '.app-header .app-header-nav-locked .app-header-tab',
      shellCss,
    )
    expect(locked.color.replace(/\s/g, '')).toBe(
      'color-mix(insrgb,var(--color-text-inverse)70%,' +
        'var(--color-brand-primary))',
    )
    expect(locked.color).not.toBe('var(--color-text-inverse)')
    expect(locked.opacity).toBe('1')
    // 由實際 token 算 sRGB 混色，再依 WCAG 相對亮度驗算。
    const tokenColor = (name: string) => {
      const value = tokens.match(new RegExp(`${name}: (#\\w{6});`))?.[1]
      expect(value).toBeDefined()
      return [1, 3, 5].map((offset) =>
        Number.parseInt(value!.slice(offset, offset + 2), 16),
      )
    }
    const brand = tokenColor('--color-brand-primary')
    const inverse = tokenColor('--color-text-inverse')
    const muted = inverse.map((v, i) => v * 0.7 + brand[i] * 0.3)
    const linear = (value: number) =>
      value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
    const luminance = (color: number[]) =>
      color
        .map((v) => linear(v / 255))
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
    const contrast = (luminance(muted) + 0.05) / (luminance(brand) + 0.05)
    expect(contrast).toBeGreaterThanOrEqual(4.5)
    expect(muted).not.toEqual(inverse)
  })

  it('keeps hover borders and feedback scoped to interactive controls', () => {
    expect(shellCss).toContain(
      '.app-header .app-header-personal-trigger:hover {\n' +
        '    border-color: var(--color-brand-accent);',
    )
    const management =
      'button.app-header-management-trigger' +
      ":not([aria-current='page']):hover"
    expect(shellCss).toContain(
      `${management} {\n    border-bottom-color: transparent;`,
    )
    expect(shellCss).toContain('.app-header a.app-header-tab:hover,')
    expect(shellCss).toContain('.app-header a.app-header-tab:active,')
    expect(shellCss).not.toMatch(
      /\.app-header \.app-header-tab:(hover|active)/,
    )
    const currentLinkSelector = String.raw`\.app-header a\.app-header-tab`
    const currentStateSelectors = [
      String.raw`${currentLinkSelector}\[aria-current='page'\]:hover,`,
      String.raw`${currentLinkSelector}\[aria-current='page'\]:active,`,
      String.raw`\.app-header \.app-header-management-trigger` +
        String.raw`\[aria-current='page'\]:hover,`,
      String.raw`\.app-header \.app-header-management-trigger` +
        String.raw`\[aria-current='page'\]:active`,
    ].join(String.raw`\s*`)
    const currentStateDeclarations =
      String.raw`\s*\{\s*background: var\(--color-header-nav-current\);` +
      String.raw`\s*color: var\(--color-brand-accent\);`
    expect(shellCss).toMatch(
      new RegExp(currentStateSelectors + currentStateDeclarations),
    )
  })

  it('uses tokens for hover, pressed and current header states', () => {
    expect(shellCss).toContain('background: var(--color-header-nav-hover);')
    expect(shellCss).toContain('background: var(--color-header-nav-pressed);')
    expect(shellCss).toContain('background: var(--color-header-nav-current);')
  })

  it('sets the focus offset only in the shared shell', () => {
    expect(shellCss).toContain(
      '.app-header .app-header-tab:focus-visible {\n' +
        '  outline-offset: -3px;',
    )
    expect(css).not.toContain('.app-header-tab:focus-visible {')
  })
})

// 觸控裝置點一下後 :hover 會殘留（iOS Safari，#524），所以所有
// :hover 規則都必須包在 @media (hover: hover) 裡，只給有滑鼠的裝置。
describe('confirmation overlay boundary', () => {
  it('confines viewport positioning to the explicit modal class', () => {
    const modalRule = /(?:^|\n)\s*\.confirm-box-modal\s*\{([^}]*)\}/.exec(css)
    expect(modalRule).not.toBeNull()
    const modal = declarationsIn(modalRule?.[0] ?? '')
    expect(modal.position).toBe('fixed')
    expect(Number(modal['z-index'])).toBeGreaterThanOrEqual(1000)
    expect(modal.background).toBe('var(--surface)')
    expect(modal['box-shadow']).toContain('100vmax')
    const fixedRules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, , body]) => /position:\s*fixed/.test(body ?? ''))
      .map(([, selector]) =>
        selector
          ?.replace(/\/\*[\s\S]*?\*\//g, '')
          .split('\n')
          .at(-1)
          ?.trim(),
      )
    expect(fixedRules).toContain('.confirm-box-modal')
    expect(
      fixedRules.filter((selector) => selector !== '.confirm-box-modal'),
    ).toEqual(['.app-header-management-menu'])
  })
})

describe('hover rules', () => {
  it('keeps every :hover and :active selector in hover-capable media', () => {
    const lines = `${css}\n${shellCss}\n${pageTabsCss}`.split('\n')
    let depth = 0
    let hoverDepth: number | null = null
    const outside: string[] = []
    lines.forEach((line, index) => {
      const content = line.trim()
      if (content.startsWith('@media (hover: hover)')) {
        hoverDepth = depth + 1
      } else if (hoverDepth !== null && depth < hoverDepth) {
        hoverDepth = null
      }
      if (
        /:(?:hover|active)(?:\b|\s|,|\{)/.test(content) &&
        !content.startsWith('/*') &&
        hoverDepth === null
      ) {
        outside.push(`${index + 1}: ${content}`)
      }
      depth += (line.match(/\{/g) ?? []).length
      depth -= (line.match(/\}/g) ?? []).length
      if (hoverDepth !== null && depth < hoverDepth) hoverDepth = null
    })
    expect(outside).toEqual([])
  })

  it('has at least one :hover rule inside the media query', () => {
    expect(css).toMatch(/@media \(hover: hover\) \{\n\s+a\.topbar-brand:hover/)
  })
})

describe('PageTabs focus and contrast modes', () => {
  it('keeps the tab list divider to one pixel, not a gold band', () => {
    const tabs = declarationsIn(
      /\.tabs\s*\{[^}]*\}/.exec(pageTabsCss)?.[0] ?? '',
    )
    expect(tabs['border-bottom']).toMatch(/^1px solid/)
    expect(pageTabsCss).not.toContain('brand-accent')
  })

  it('draws a real border for the selected tab in forced colors', () => {
    const start = pageTabsCss.indexOf('@media (forced-colors: active)')
    expect(start).toBeGreaterThanOrEqual(0)
    const block = pageTabsCss.slice(start, pageTabsCss.indexOf('\n}\n', start))
    expect(block).toContain("[aria-selected='true']")
    expect(block).toContain('border-bottom: 3px solid Highlight')
  })
})

describe('PageTabs selected state', () => {
  it('marks selected tabs with a three-pixel token-colored line', () => {
    const selectedRule = /\.tab\[aria-selected='true'\]\s*\{([^}]*)\}/.exec(
      pageTabsCss,
    )
    expect(selectedRule).not.toBeNull()
    expect(
      declarationsIn(selectedRule?.[0] ?? '')['border-bottom-color'],
    ).toBe('var(--color-selection)')

    const ordinaryRule = /\.tab\s*\{([^}]*)\}/.exec(pageTabsCss)
    expect(ordinaryRule).not.toBeNull()
    expect(declarationsIn(ordinaryRule?.[0] ?? '')['border-bottom']).toBe(
      '3px solid transparent',
    )
  })
})

// 名稱列與角色表（#526）：名稱是主角，動作靠右；角色名稱欄不折行。
describe('named row rules', () => {
  const block = (selector: string) => {
    const start = css.indexOf(`\n${selector} {\n`)
    expect(start).toBeGreaterThan(0)
    return css.slice(start, css.indexOf('}', start))
  }

  it('makes the name bold and larger than the small row buttons', () => {
    const rule = block('.named-row-name')
    const declarations = declarationsIn(rule)
    expect(declarations['font-weight']).toBe('700')
    expect(declarations['font-size']).toMatch(/1\.\d+rem/)
  })

  it('separates rows with a line and pushes actions to the right', () => {
    const declarations = declarationsOf('.named-row')
    expect(declarations['border-bottom']).toMatch(/^1px solid/)
    expect(declarations['justify-content']).toBe('space-between')
  })
})

describe('T23 fixed actions reserve the entire footer', () => {
  it('shares one action height including safe area with the footer', () => {
    const footer = readFileSync('src/styles/site-footer.css', 'utf8')
    const field = readFileSync(
      'src/field/__fixtures__/legacy-field.css',
      'utf8',
    )
    expect(footer).toContain('--field-action-bar-height: 5rem;')
    expect(footer).toContain('--field-action-bar-tall-height: 7rem;')
    expect(footer).toContain(
      '--field-action-bar-height: var(--field-action-bar-tall-height)',
    )
    expect(footer).toMatch(
      new RegExp(
        [
          String.raw`:root:has\(\.field-result-actions:not\(\[hidden\]\)`,
          String.raw`:not\(\[data-bottom-bar\]\)\)\s+\.site-footer`,
        ].join(''),
      ),
    )
    expect(footer).toMatch(
      new RegExp(
        [
          String.raw`padding-block-end: calc\([\s\S]*?`,
          String.raw`var\(--field-action-bar-height\)[\s\S]*?`,
          String.raw`env\(safe-area-inset-bottom\)`,
        ].join(''),
      ),
    )
    expect(field).not.toMatch(/calc\(\s*(?:5|7)rem\s*\+/)
    expect(field).toContain('var(--field-action-bar-height)')
    const evidence = readFileSync('src/field/evidence/evidence.css', 'utf8')
    expect(evidence).not.toMatch(/calc\(\s*(?:5|7)rem\s*\+/)
    expect(evidence).toContain('var(--field-action-bar-height)')
  })
})

describe('#1006 safe areas and retry visibility', () => {
  it('leaves 16px above revealed field and shared non-field errors', () => {
    const selector = '.field-result-error,\n.shared-form-error,\n.notice-error'
    expect(declarationsOf(selector)['scroll-margin-top']).toBe(
      'var(--space-4)',
    )
    expect(
      declarationsOf(":root,\n:root[data-theme='light']", tokens)['--space-4'],
    ).toBe('16px')
  })

  it('protects both shell edges for the in-flow action rows', () => {
    const shell = declarationsOf('#root')
    expect(shell['padding-inline-start']).toBe('env(safe-area-inset-left)')
    expect(shell['padding-inline-end']).toBe('env(safe-area-inset-right)')
    // 底部列的左右安全區與 iOS 底部安全區由共用 BottomBar 負責。
    const patterns = readFileSync('src/components/patterns.css', 'utf8')
    expect(patterns).toContain('env(safe-area-inset-bottom')
  })

  it('keeps retry rows scrolled clear of the sticky bar', () => {
    const source = readFileSync(
      'src/field/__fixtures__/legacy-field.css',
      'utf8',
    )
    const selector = '.field-redesign .evidence-section [data-upload-id]'
    const start = source.indexOf(selector)
    expect(start).toBeGreaterThanOrEqual(0)
    const rule = source.slice(start).match(/\{[^}]*\}/)
    expect(rule).not.toBeNull()
    const row = declarationsIn(rule![0])
    expect(row['scroll-margin-block-end']).toContain('safe-area-inset-bottom')
    // sticky 列在文流內，不需要再替上傳回饋預留額外的底部空白。
    expect(source).not.toContain('.evidence-section:has(.evidence-uploads)')
  })
})

describe('#1022 BottomBar 與舊 fixed 列的樣式邊界', () => {
  const field = readFileSync('src/field/__fixtures__/legacy-field.css', 'utf8')
  const patterns = readFileSync('src/components/patterns.css', 'utf8')
  const footer = readFileSync('src/styles/site-footer.css', 'utf8')

  // 依實際選擇器匹配結構，避免只確認 CSS 有排除字樣卻仍套用舊規則。
  function matchingRules(source: string, node: Element, width = 375) {
    const style = document.createElement('style')
    style.textContent = source
    document.head.append(style)
    const matched: CSSStyleRule[] = []
    function visit(rules: CSSRuleList) {
      for (const rule of Array.from(rules)) {
        if (rule instanceof CSSMediaRule) {
          const bounds = [
            ...rule.conditionText.matchAll(
              /(min|max)-(width|height):\s*([\d.]+)(px|rem)/g,
            ),
          ]
          const applies = bounds.every(([, kind, axis, size, unit]) => {
            const limit = Number(size) * (unit === 'rem' ? 16 : 1)
            const sizeAtViewport = axis === 'width' ? width : 900
            return kind === 'max'
              ? sizeAtViewport <= limit
              : sizeAtViewport >= limit
          })
          if (applies) visit(rule.cssRules)
        } else if (rule instanceof CSSStyleRule) {
          if (node.matches(rule.selectorText)) matched.push(rule)
        }
      }
    }
    visit(style.sheet!.cssRules)
    style.remove()
    return matched
  }

  function fixture(extra = '') {
    const root = document.createElement('div')
    root.className = 'field-redesign'
    root.innerHTML = `
      <section class="field-result-area">
        <div class="bottom-bar field-result-actions"
          data-bottom-bar data-actions="2">
          <button class="btn btn-secondary">返回清單</button>
          <button class="btn btn-primary">儲存結果</button>
        </div>${extra}
      </section>
      <section class="evidence-section" data-presentation="scoped">
        <p>本項照片</p>
      </section>
      <section class="evidence-section" data-presentation="feedback">
        <div class="evidence-uploads">等待重送</div>
      </section>
      <footer class="site-footer">頁尾</footer>`
    document.body.append(root)
    return root
  }

  it('舊 44px 作答鈕規則不匹配 BottomBar，主要仍 48、次要 44', () => {
    const root = fixture()
    try {
      for (const [variant, height] of [
        ['primary', 48],
        ['secondary', 44],
      ]) {
        const button = root.querySelector(`.btn-${variant}`)!
        expect(
          matchingRules(field, button).filter((rule) =>
            rule.style.getPropertyValue('min-height'),
          ),
        ).toEqual([])
        expect(matchingRules(css, button).at(-1)).toBeDefined()
        const heights = matchingRules(css, button)
          .map((rule) => rule.style.getPropertyValue('min-height'))
          .filter(Boolean)
        const resolved = heights
          .at(-1)!
          .replace(
            /var\((--[\w-]+)\)/g,
            (_, name: string) => declarationsOf(':root')[name],
          )
        const pixels =
          Number.parseFloat(resolved) * (resolved.endsWith('rem') ? 16 : 1)
        expect(pixels).toBe(height)
      }
    } finally {
      root.remove()
    }
  })

  // 單一按鈕的底部列必須全寬；雙欄 1:2 只給兩顆按鈕的列（review 4903107154）。
  it.each([
    [1, 'minmax(0, 1fr)'],
    [2, 'minmax(8.5rem, 1fr) minmax(0, 2fr)'],
  ])('現場底部列有 %i 顆按鈕時 360 寬的欄數', (count, columns) => {
    const root = document.createElement('div')
    root.className = 'field-redesign'
    root.innerHTML = `<div class="bottom-bar field-result-actions"
      data-bottom-bar data-actions="${count}"></div>`
    document.body.append(root)
    try {
      const bar = root.querySelector('[data-bottom-bar]')!
      const own = matchingRules(field, bar, 360).filter((rule) =>
        rule.style.getPropertyValue('grid-template-columns'),
      )
      const shared = matchingRules(patterns, bar, 360).filter(
        (rule) =>
          rule.selectorText.includes("data-actions='1'") &&
          rule.style.getPropertyValue('grid-template-columns') === columns,
      )
      if (count === 1) {
        // 共用的單鈕全寬規則仍生效，現場樣式不得再覆寫成雙欄。
        expect(shared.length).toBeGreaterThan(0)
        expect(own).toEqual([])
      } else {
        expect(
          own.at(-1)!.style.getPropertyValue('grid-template-columns'),
        ).toBe(columns)
      }
    } finally {
      root.remove()
    }
  })

  it.each([375, 1280])('底列在 %i 寬使用對應的欄寬與對齊', (width) => {
    const root = fixture()
    try {
      const bar = root.querySelector('[data-bottom-bar]')!
      const values = Object.assign(
        {},
        ...matchingRules(patterns, bar, width).map((rule) =>
          declarationsIn(rule.cssText),
        ),
      )
      if (width <= 640) {
        expect(values['grid-template-columns']).toBe(
          'minmax(6.5rem, 1fr) minmax(0, 2fr)',
        )
        expect(values.position).toBe('sticky')
      } else {
        expect(values['grid-template-columns']).toBeUndefined()
        expect(values['grid-auto-columns']).toBe('max-content')
        expect(values['grid-auto-flow']).toBe('column')
        expect(values['justify-content']).toBe('end')
      }
    } finally {
      root.remove()
    }
  })

  // 現場頁已沒有 position: fixed 的操作列；所有操作列都是 BottomBar，
  // 作答區、照片區與頁尾都不需要為它額外留白（列自己在文流內）。
  it.each([
    '',
    '<div class="field-result-actions" hidden></div>',
    '<div class="evidence-target"><form>' +
      '<div class="bottom-bar evidence-bar" data-bottom-bar></div>' +
      '</form></div>',
    '<div class="bottom-bar evidence-bar" data-bottom-bar></div>',
  ])('底部列都在文流內，作答區與頁尾不額外留白：%s', (extra) => {
    const root = fixture(extra)
    try {
      const area = root.querySelector('.field-result-area')!
      expect(
        matchingRules(field, area).filter((rule) =>
          rule.style.getPropertyValue('padding-block-end'),
        ),
      ).toEqual([])
      expect(
        matchingRules(footer, root.querySelector('.site-footer')!).filter(
          (rule) => rule.style.getPropertyValue('padding-block-end'),
        ),
      ).toEqual([])
      for (const mode of ['scoped', 'feedback']) {
        const section = root.querySelector(`[data-presentation="${mode}"]`)!
        expect(
          matchingRules(field, section).some((rule) =>
            rule.style.getPropertyValue('padding-block-end'),
          ),
        ).toBe(false)
      }
    } finally {
      root.remove()
    }
  })
})

describe('全部專案表格窄寬度', () => {
  it('日期與操作鈕不換行，名稱欄讓位並可在容器內捲動', () => {
    const nowrap = declarationsOf(
      '.console-nowrap,\n.console-nowrap button',
      consoleCss,
    )
    expect(nowrap['white-space']).toBe('nowrap')
    expect(consoleCss).toContain('overflow-x: auto')
    expect(consoleCss).toContain('min-width: 9rem')
  })
})

it('UDS-R35：確認框使用一致的細全框與圓角', () => {
  const box = declarationsOf('.confirm-box')
  expect(box.border).toBe('1px solid var(--border-strong)')
  expect(box['border-left-width']).toBeUndefined()
  expect(box['border-radius']).toBe('var(--radius-md)')
  expect(box.padding).toBe('var(--space-3) var(--space-4)')
})

// #1305 全站清晰度第一版：選中填色、返回連結、確認框與狀態列的共用規則。
describe('#1305 shared clarity rules', () => {
  const shell = readFileSync('src/components/shell.module.css', 'utf8')
  const patterns = readFileSync('src/components/patterns.css', 'utf8')
  const layout = readFileSync('src/styles/layout-patterns.css', 'utf8')

  it('selected chips, segments and judge buttons are filled, not just framed', () => {
    expect(shell).toMatch(
      /\.chipScroll \.chip\[aria-pressed='true'\] \{[^}]*--color-selected-fill/s,
    )
    // 分段篩選選中＝實心主色底＋白字（同示範頁）；晶片與判定鈕是填色加框。
    expect(patterns).toMatch(
      /segmented-filter-option\[aria-pressed='true'\] \{[^}]*background: var\(--color-action-primary\)[^}]*color: var\(--color-text-on-primary\)/s,
    )
    const judge = /\.judgeInput:checked \+ \.judgeFace \{([^}]*)\}/s.exec(
      shell,
    )
    expect(judge?.[1]).toContain('var(--judge-fill')
    expect(judge?.[1]).toContain('font-weight: 700')
    expect(judge?.[1]).toContain('inset 0 0 0 2px')
  })

  it('judge buttons use green, red and grey by judgement', () => {
    for (const [judge, status] of [
      ['PASS', 'success'],
      ['FAIL', 'danger'],
      ['NA', 'neutral'],
    ]) {
      const rule = new RegExp(
        `\\.judgeOption\\[data-judge='${judge}'\\] \\{([^}]*)\\}`,
        's',
      ).exec(shell)
      expect(rule?.[1], judge).toContain(`--color-status-${status})`)
      expect(rule?.[1], judge).toContain(`--color-status-${status}-bg)`)
    }
  })

  it('back link sits on its own line and is always underlined', () => {
    const link = declarationsOf('.back-link')
    expect(link.display).toBe('flex')
    expect(link['text-decoration']).toBe('underline')
  })

  it('confirmations and loading or error states have no thick left bar', () => {
    expect(layout).not.toMatch(/border-inline-start:\s*4px/)
    expect(css).not.toMatch(/border-width:\s*1px 1px 1px 4px/)
  })

  it('list main names are 16px bold primary text with an underline for links', () => {
    expect(patterns).toMatch(
      /\.item-name,\s*\.data-table td\[data-card-area='title'\] \{[^}]*color: var\(--color-text-primary\)[^}]*font-weight: 700/s,
    )
    expect(patterns).toMatch(
      /td\[data-card-area='title'\] a,[^{]*\{[^}]*text-decoration: underline/s,
    )
  })

  it('table cells are 16px and headings are always bold', () => {
    expect(patterns).toMatch(
      /\.data-table td \{\s*font-size: var\(--font-size-body\)/,
    )
    expect(css).toMatch(/\ntd \{\s*font-size: var\(--font-size-body\);/)
    expect(declarationsOf('h1,\nh2,\nh3')['font-weight']).toBe('700')
  })

  it('neutral badges use the neutral status colours, not the control border', () => {
    expect(declarationsOf('.badge-neutral')['border-color']).toBe(
      'var(--color-status-neutral-border)',
    )
    expect(declarationsOf('.badge')['border']).toBe(
      '1px solid var(--color-status-neutral-border)',
    )
  })

  it('danger zone consequence text and group headings are readable', () => {
    expect(shell).toMatch(
      /\.dangerIntro \{[^}]*color: var\(--color-text-primary\)/s,
    )
    expect(patterns).toMatch(
      /\.group-heading \{[^}]*border-bottom: 2px solid[^}]*font-weight: 700/s,
    )
    expect(patterns).toMatch(
      /td\[data-card-area='title'\] \{[^}]*font-size: var\(--font-size-body\)/s,
    )
  })

  it('shares the spacing principle: 16 card padding, 8 lines, 12 between cards, 24/8 group heading', () => {
    expect(patterns).toMatch(/\.card-list \{[^}]*gap: var\(--space-3\)/s)
    expect(patterns).toMatch(/\.card-box \{[^}]*padding: var\(--space-4\)/s)
    expect(patterns).toMatch(/\.card-lines \{[^}]*gap: var\(--space-2\)/s)
    expect(patterns).toMatch(
      /\.group-heading \{[^}]*margin: 28px 0 var\(--space-3\)/s,
    )
    expect(patterns).toMatch(
      /\.group-heading \{[^}]*border-bottom: 2px solid var\(--color-group-line\)/s,
    )
    expect(patterns).toMatch(/\.group-heading-count \{[^}]*font-weight: 400/s)
    expect(patterns).toMatch(
      /\.data-table tr\.data-table-group > th \{[^}]*border-bottom: 2px solid var\(--color-group-line\)/s,
    )
    expect(patterns).toMatch(
      /\.card-name \{[^}]*font-size: var\(--font-size-name\)[^}]*font-weight: 700/s,
    )
  })

  it('bottom bar is full-bleed on phones and sticky on desktop only for forms', () => {
    expect(patterns).toContain('margin-inline: calc(50% - 50vw)')
    expect(patterns).toMatch(
      /\.bottom-bar\[data-desktop-sticky\]:not\(\[data-stacked\]\) \{[^}]*position: sticky[^}]*inset-block-end: 0[^}]*background: var\(--color-bg-surface\)/s,
    )
    // 沒標 desktopSticky 的底列（檢視頁）電腦版不得有 sticky 規則。
    expect(patterns).not.toMatch(
      /\.bottom-bar:not\(\[data-stacked\]\) \{[^}]*position: sticky/s,
    )
  })

  it('selected cards and chip counts keep names readable (#1305)', () => {
    const components = readFileSync(
      'src/components/components.module.css',
      'utf8',
    )
    // 選中卡片的名稱用選中文字色（深色 12.1:1，主文字色只有 10.95:1）。
    expect(components).toMatch(
      /\.selected :global\(\.card-name\)[^{]*\{[^}]*color: var\(--color-selected-text\)/s,
    )
    const cards = readFileSync('src/admin/projects/ProjectCards.css', 'utf8')
    expect(cards).toMatch(
      /label:has\(input:checked\) \{[^}]*background: var\(--color-selected-fill\)[^}]*color: var\(--color-selected-text\)/s,
    )
    // 張數是資訊：主文字色、粗細比名稱輕；已選時跟著選中文字色。
    expect(shell).toMatch(
      /\.chipCount \{[^}]*color: var\(--color-text-primary\)[^}]*font-weight: 500/s,
    )
  })

  it('stacked bottom bar never wraps its column when it has a note', () => {
    // data-has-note 會設 flex-wrap: wrap；直排再 wrap 會讓按鈕溢出 108px（#1305）。
    expect(patterns).toMatch(
      /\.bottom-bar\[data-stacked\] \{[^}]*flex-direction: column[^}]*flex-wrap: nowrap/s,
    )
    expect(patterns).toMatch(
      /\.bottom-bar\[data-stacked\] > \.bottom-bar-note \{[^}]*flex: 0 0 auto/s,
    )
  })

  it('row and inner lines use the lighter divider token, frames keep the border', () => {
    expect(tokens).toContain('--color-divider')
    expect(css).toMatch(
      /\nth,\ntd \{[^}]*border-bottom: 1px solid var\(--color-divider\)/s,
    )
    expect(shell).toMatch(
      /\.dangerRow \{[^}]*border-top: 1px solid var\(--color-divider\)/s,
    )
    expect(patterns).toMatch(
      /\.data-table-container \{[^}]*border: 1px solid var\(--color-border\)/s,
    )
  })

  it('selected text uses the dedicated token and chips can wrap', () => {
    expect(shell).toMatch(
      /\.chipScroll \.chip\[aria-pressed='true'\] \{[^}]*color: var\(--color-selected-text\)/s,
    )
    expect(shell).toMatch(/\.chipScroll\.chipWrap \{[^}]*flex-wrap: wrap/s)
    expect(patterns).toMatch(
      /\.segmented-filter \{[^}]*gap: var\(--space-2\)/s,
    )
    expect(patterns).toContain('--bottom-bar-bleed')
  })

  it('shared reset keeps every element out of the browser default sizes', () => {
    for (const tag of [
      'h4,\nh5,\nh6',
      'small,\nsub,\nsup,\ncode,\nkbd,\nsamp,\npre',
      'legend',
    ]) {
      expect(css).toContain(`\n${tag} {`)
    }
    expect(css).toMatch(/\ntable \{[^}]*font-size: var\(--font-size-body\)/s)
  })

  it('status and info rows show must-read data in primary text', () => {
    expect(shell).toMatch(
      /\.statusLine \{[^}]*color: var\(--color-text-primary\)/s,
    )
    expect(shell).toMatch(
      /\.statusSentences dd \{[^}]*color: var\(--color-text-primary\)/s,
    )
    const components = readFileSync(
      'src/components/components.module.css',
      'utf8',
    )
    expect(components).toMatch(
      /\.infoRow dd \{[^}]*color: var\(--color-text-primary\)[^}]*font-weight: 500/s,
    )
  })

  it('stacked bottom bar puts the primary action on top', () => {
    expect(patterns).toMatch(
      /\.bottom-bar\[data-stacked\] \{[^}]*flex-direction: column\b/s,
    )
  })
})
