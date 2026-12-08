/// <reference types="node" />
import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

const css = readFileSync('src/styles/site-footer.css', 'utf8')

describe('site footer styles', () => {
  it('stays in the document flow: no fixed or sticky positioning', () => {
    expect(css).not.toMatch(/position\s*:\s*(fixed|sticky)/)
  })

  it('needs no hover rules, so touch devices keep no stuck hover', () => {
    expect(css).not.toMatch(/:hover/)
  })

  it('switches the two logos with the three theme selector groups', () => {
    expect(css).toContain(":root[data-theme='dark'] .site-footer__logo--light")
    expect(css).toContain(":root[data-theme='dark'] .site-footer__logo--dark")
    expect(css).toContain('@media (prefers-color-scheme: dark)')
    expect(css).toContain(
      ':root:not([data-theme]) .site-footer__logo--light,\n' +
        "  :root[data-theme='system'] .site-footer__logo--light",
    )
    expect(css).toContain(
      ':root:not([data-theme]) .site-footer__logo--dark,\n' +
        "  :root[data-theme='system'] .site-footer__logo--dark",
    )
    // 淺色版是預設，深色版預設隱藏。
    expect(css).toMatch(/\.site-footer__logo--dark \{\n\s+display: none;/)
  })

  it('keeps the brand-manual minimum width and clear space', () => {
    expect(css).toMatch(/width: max\(96px, 6rem\);/)
    expect(css).toMatch(/margin: 0 var\(--space-2\);/)
  })

  it('uses existing tokens and a one-pixel top rule', () => {
    expect(css).toMatch(/border-top: 1px solid var\(--color-border\);/)
    expect(css).toMatch(/color: var\(--color-text-secondary\);/)
    expect(css).toMatch(/color: var\(--color-link\);/)
    expect(css).toMatch(/padding: var\(--space-3\) var\(--space-4\);/)
  })

  it('stacks two rows when narrow and keeps wrapping when wide', () => {
    expect(css).toMatch(/\.site-footer \{[^}]*flex-direction: column;/)
    expect(css).toMatch(
      /@media \(min-width: 42rem\) \{\n\s+\.site-footer \{\n\s+flex-direction: row;\n\s+flex-wrap: wrap;/,
    )
  })

  it('wraps instead of truncating and breaks long addresses', () => {
    expect(css).toMatch(/flex-wrap: wrap;/)
    expect(css).toMatch(/overflow-wrap: anywhere;/)
    expect(css).not.toMatch(/text-overflow|white-space:\s*nowrap/)
  })

  it('shows the separators from 42rem up', () => {
    const wide = /@media \(min-width: 42rem\) \{[\s\S]*?\n\}/.exec(css)
    expect(wide?.[0]).toMatch(/\.site-footer__sep \{\n\s+display: inline;/)
    expect(css).toMatch(/\.site-footer__sep \{\n\s+display: none;/)
  })

  it('gives the mail link a 44px touch height on small screens', () => {
    expect(css).toMatch(
      /@media \(pointer: coarse\), \(max-width: 41\.99rem\) \{[\s\S]*min-height: var\(--touch-target, 2\.75rem\);/,
    )
  })
})

describe('footer logo files', () => {
  it.each(['light', 'dark'])(
    'keeps the %s logo to plain vector paths with no external reference',
    (theme) => {
      const svg = readFileSync(
        `src/assets/brand/SPEKO_footer_${theme}.svg`,
        'utf8',
      )
      expect(svg).toContain('viewBox="220 108 1110 281"')
      expect(svg).not.toMatch(
        /<script|<style|<image|<foreignObject|href=|font|onload|\/Users\//i,
      )
      // 唯一的網址是 SVG 命名空間。
      expect(svg.match(/https?:\/\/[^"'\s]+/g)).toEqual([
        'http://www.w3.org/2000/svg',
      ])
    },
  )
})
