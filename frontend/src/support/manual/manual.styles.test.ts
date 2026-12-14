/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync('src/support/manual/manual.css', 'utf8')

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
    expect(css).toMatch(
      /\.manual-pagetoc li a\[aria-current='location'\]\s*\{[^}]*var\(--color-selected-bg\)/,
    )
    expect(css).not.toMatch(/scroll-behavior:\s*smooth/)
  })
})
