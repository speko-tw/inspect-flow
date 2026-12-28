import { describe, expect, it } from 'vitest'

import { internalPathOrNull, isSafeRedirectPath } from './safeRedirect'

describe('isSafeRedirectPath', () => {
  it('只收單一斜線開頭的站內路徑', () => {
    expect(isSafeRedirectPath('/projects/p1')).toBe(true)
    expect(isSafeRedirectPath('//evil.example')).toBe(false)
    expect(isSafeRedirectPath('/\\evil.example')).toBe(false)
    expect(isSafeRedirectPath('https://evil.example')).toBe(false)
    expect(isSafeRedirectPath(undefined)).toBe(false)
  })
})

describe('internalPathOrNull', () => {
  it('正常的站內路徑原樣（正規化後）通過，查詢字串與錨點保留', () => {
    expect(internalPathOrNull('/projects/p1/sheets?floor=2&x=%E4%B8%80')).toBe(
      '/projects/p1/sheets?floor=2&x=%E4%B8%80',
    )
    expect(internalPathOrNull('/projects/p1#top')).toBe('/projects/p1#top')
  })

  it.each([
    ['定位字元編碼後接主機名', '/%09/evil.example'],
    ['換行編碼', '/%0a/evil.example'],
    ['原始控制字元', '/\t/evil.example'],
    ['解碼後變成雙斜線', '/%2F/evil.example'],
    ['反斜線', '/\\evil.example'],
    ['編碼的反斜線', '/%5Cevil.example'],
    ['雙斜線', '//evil.example/x'],
    ['完整網址', 'https://evil.example/x'],
    ['javascript 協定', 'javascript:alert(1)'],
    ['壞掉的百分比編碼', '/%E0%A4%A'],
    ['空字串', ''],
    ['不是字串', 42],
  ])('擋下：%s', (_name, value) => {
    expect(internalPathOrNull(value)).toBeNull()
  })
})
