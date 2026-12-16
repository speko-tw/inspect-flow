import { describe, expect, it } from 'vitest'

import { supportOriginFrom } from './origin'

describe('supportOriginFrom（SUP-R05）', () => {
  it('只保留 pathname，去掉 query 與 hash', () => {
    expect(supportOriginFrom({ from: '/tasks?x=1#h' })).toBe('/tasks')
    expect(supportOriginFrom({ from: '/projects/p1#a' })).toBe('/projects/p1')
  })

  it.each([
    undefined,
    null,
    'login',
    {},
    { from: 42 },
    { from: 'https://example.test/' },
    { from: '//example.test/x' },
    { from: '/\\example.test' },
  ])('不安全或不是路徑的 state（%j）當成直接開啟', (state) => {
    expect(supportOriginFrom(state)).toBeNull()
  })

  it('來源本身是支援頁時不再當成來源', () => {
    expect(supportOriginFrom({ from: '/support' })).toBeNull()
    expect(supportOriginFrom({ from: '/support/manual/x' })).toBeNull()
    expect(supportOriginFrom({ from: '/supported' })).toBe('/supported')
  })
})
