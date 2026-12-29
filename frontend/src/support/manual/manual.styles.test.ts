/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync('src/support/manual/manual.css', 'utf8')
const navigationCss = readFileSync(
  'src/components/RouteNavigation.module.css',
  'utf8',
)
const navigationSource = readFileSync(
  'src/components/RouteNavigation.tsx',
  'utf8',
)
const manualSource = readFileSync('src/support/manual/ManualPages.tsx', 'utf8')

describe('手冊目錄樣式（SUP-R43、R44）', () => {
  it('只有桌機斷點能 sticky，兩側均限制視窗高度並可內捲', () => {
    const element = document.createElement('style')
    element.textContent = css
    document.head.append(element)
    try {
      const sticky: string[] = []
      const visit = (rules: CSSRuleList, media = '') => {
        for (const rule of rules) {
          if (rule instanceof CSSMediaRule) {
            visit(rule.cssRules, rule.conditionText)
          } else if (rule instanceof CSSStyleRule) {
            expect(rule.style.position).not.toBe('fixed')
            if (rule.style.position !== 'sticky') continue
            expect(media).toBe('(min-width: 60rem)')
            expect(rule.style.top).toBe('var(--space-4)')
            expect(rule.style.getPropertyValue('max-height')).toBe(
              'calc(100vh - var(--space-4))',
            )
            expect(rule.style.overflow).toBe('auto')
            sticky.push(...rule.selectorText.split(',').map((s) => s.trim()))
          }
        }
      }
      visit(element.sheet!.cssRules)
      expect(sticky).toEqual(['.manual-toc', '.manual-pagetoc'])
    } finally {
      element.remove()
    }
  })

  it('目前段落沿用選中樣式，沒有引入平滑捲動', () => {
    expect(manualSource).toMatch(
      /<RouteLink[\s\S]*?aria-current=\{heading\.id === active \? 'location'/,
    )
    expect(navigationSource).toContain("props['aria-current']")
    expect(navigationCss).toMatch(
      /\.selected\s*\{[^}]*background: var\(--color-selected-fill\)/,
    )
    expect(navigationCss).toMatch(
      /\.selected\s*\{[^}]*color: var\(--color-selected-text\)/,
    )
    expect(navigationCss).toMatch(/\.selected\s*\{[^}]*font-weight: 700/)
    expect(navigationCss).toMatch(
      /\.selected \.mark::before\s*\{[^}]*content: '✓'/,
    )
    expect(css + navigationCss).not.toMatch(/scroll-behavior:\s*smooth/)
    expect(css).not.toMatch(
      /^\s*(?:color|background|font-size|border-radius):/m,
    )
  })

  it('目的標題提示：基本樣式是靜態底色，只有允許動態時才淡出', () => {
    expect(css).toMatch(
      /\.manual-article \.manual-anchor-hit\s*\{[^}]*background-color: var\(--color-selected-fill\)/,
    )
    // animation 只能出現在 no-preference 區塊；減少動態時不閃動。
    const outside = css.replace(
      /@media \(prefers-reduced-motion: no-preference\)\s*\{[\s\S]*?\n\}\n/,
      '',
    )
    expect(outside).not.toMatch(/^\s*animation:/m)
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: no-preference\)\s*\{\s*\.manual-article \.manual-anchor-hit\s*\{\s*animation: manual-anchor-hit/,
    )
  })
})
