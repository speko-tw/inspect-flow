/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Button } from './components/Button'
import { ResourceState } from './components/layout/LayoutPatterns'
import { CoverageList } from './field/evidence/CoverageList'
import { COVERAGE } from './field/evidence/testFixtures'

const css = readFileSync('src/styles.css', 'utf8')
const form = readFileSync('src/ui/Form.css', 'utf8')

// 使用正式選擇器匹配節點，避免只有排除字樣存在但未命中實際結構。
function contentAt(node: Element) {
  const rules = [
    ...`${css}\n${form}`
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .matchAll(/([^{}]+)\{([^{}]*)\}/g),
  ]
  return rules
    .filter(([, selector]) => selector.includes('::before'))
    .filter(([, selector]) =>
      node.matches(selector.trim().replaceAll('::before', '')),
    )
    .map(([, , body]) => /content:\s*([^;]+);/.exec(body)?.[1])
    .filter(Boolean)
    .at(-1)
}

describe('#1026 全域訊息前綴', () => {
  it.each(['field-error', 'shared-form-error', 'notice-success'])(
    '空 %s 不產生符號，有內容才顯示',
    (className) => {
      const node = document.createElement('p')
      node.className = className
      expect([undefined, 'none']).toContain(contentAt(node))
      node.textContent = '請填寫原因'
      expect(contentAt(node)).toContain("/ ''")
    },
  )

  it.each(['alert', 'status'])('空 role=%s 保留節點而不產生符號', (role) => {
    const node = document.createElement('p')
    node.setAttribute('role', role)
    expect([undefined, 'none']).toContain(contentAt(node))
    node.textContent = '正在讀取'
    expect(contentAt(node)).toContain("/ ''")
  })

  it('role=status 搭配 notice-error 仍用 ⚠，不被 status 的 ⓘ 蓋過', () => {
    // 支援頁複製失敗用 role=status＋notice-error；變數須由 notice-error
    // 自己宣告，否則會落到 :where([role=status]) 的 ⓘ。
    const declared = [
      ...css.matchAll(/(?:^|\n)\.notice-error\s*\{([^{}]*)\}/g),
    ].some(([, body]) => body.includes("--message-prefix: '⚠ '"))
    expect(declared).toBe(true)
  })

  it('ResourceState 的前綴跟著首行標題，不佔獨立的一行', () => {
    render(
      <ResourceState
        state="error"
        title="無法載入任務"
        message="請稍後再試。"
      />,
    )
    const root = screen.getByRole('alert')
    expect(contentAt(root)).toBe('none')
    expect(contentAt(screen.getByRole('heading'))).toContain(
      'var(--message-prefix)',
    )
  })

  it('外層 alert 與內層 field-error 只留首行一個符號', () => {
    render(
      <div role="alert">
        <p className="field-error">欄位被使用</p>
        <button>前往修改</button>
      </div>,
    )
    expect(contentAt(screen.getByRole('alert'))).toBe('none')
    expect(contentAt(screen.getByText('欄位被使用'))).toContain(
      'var(--message-prefix)',
    )
  })

  it('全部照片齊全使用成功類別且不手寫勾號', () => {
    render(
      <CoverageList
        coverage={{ ...COVERAGE, all_points_satisfied: true }}
        canCapture={false}
        onCapture={() => {}}
      />,
    )
    const status = screen.getByRole('status')
    expect(status).toHaveClass('notice-success')
    expect(status).toHaveTextContent('每個檢查項目都已有足夠的照片。')
    expect(status.textContent).not.toContain('✓')
  })

  it('共用按鈕的 display 規則不匹配 hidden 節點', () => {
    const { container } = render(<Button hidden>儲存</Button>)
    const button = container.querySelector('button')!
    const selector = /([^{}]+)\{\s*display: inline-grid;/.exec(css)![1]
    expect(button).toHaveAttribute('hidden')
    expect(css).toMatch(/\[data-shared-button\]\[hidden\] \{\s*display: none;/)
    expect(button.matches(selector.trim())).toBe(false)
    button.removeAttribute('hidden')
    expect(button.matches(selector.trim())).toBe(true)
  })

  it('移除舊篩選死碼與重複宣告，E2E 改查具名分段控制', () => {
    const field = readFileSync(
      'src/field/__fixtures__/legacy-field.css',
      'utf8',
    )
    expect(css + field).not.toMatch(/\.field-(scope|filter)/)
    expect(css.match(/\n\.button-content \{/g)).toHaveLength(1)
    expect(css.match(/\n\.notice-warning \{/g)).toHaveLength(1)
    const style = document.createElement('style')
    style.textContent = css
    document.head.append(style)
    const rules = Array.from(style.sheet!.cssRules)
    expect(
      rules.some(
        (rule, i) =>
          rule instanceof CSSMediaRule &&
          rule.conditionText === '(hover: hover)' &&
          rules[i + 1] instanceof CSSMediaRule &&
          (rules[i + 1] as CSSMediaRule).conditionText === '(hover: hover)',
      ),
    ).toBe(false)
    style.remove()
    const e2e = readFileSync('../demo/e2e/completion-acceptance.mjs', 'utf8')
    expect(e2e).not.toContain('.field-scope')
    expect(e2e).toContain(".getByRole('group', { name: '任務範圍' })")
  })
})
