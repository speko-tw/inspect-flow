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
