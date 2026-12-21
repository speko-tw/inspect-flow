// 郵件連結 token 只進記憶體、立刻從網址移除（AUT-R57）。

import { afterEach, describe, expect, it } from 'vitest'

import { captureFragmentToken, discardHeldToken } from './mailToken'

afterEach(() => {
  discardHeldToken()
  window.history.replaceState(null, '', '/')
})

describe('captureFragmentToken', () => {
  it('讀到 token 後立刻把片段從網址移除，查詢字串保留', () => {
    window.history.replaceState(null, '', '/reset-password?x=1#token=abc')
    expect(captureFragmentToken('reset_password')).toBe('abc')
    expect(window.location.hash).toBe('')
    expect(window.location.pathname + window.location.search).toBe(
      '/reset-password?x=1',
    )
  })

  it('同一頁重新渲染（片段已被移除）仍拿得到暫存的 token', () => {
    window.history.replaceState(null, '', '/verify-email#token=t1')
    captureFragmentToken('verify_email')
    expect(captureFragmentToken('verify_email')).toBe('t1')
  })

  it('用途不同不會互相拿到對方的 token', () => {
    window.history.replaceState(null, '', '/verify-email#token=t1')
    captureFragmentToken('verify_email')
    expect(captureFragmentToken('reset_password')).toBeNull()
  })

  it('沒有 token 時回 null；丟掉暫存後也回 null', () => {
    expect(captureFragmentToken('reset_password')).toBeNull()
    window.history.replaceState(null, '', '/x#token=t2')
    captureFragmentToken('reset_password')
    discardHeldToken()
    expect(captureFragmentToken('reset_password')).toBeNull()
  })

  it('片段不是 token 時也被清掉', () => {
    window.history.replaceState(null, '', '/x#other=1')
    expect(captureFragmentToken('reset_password')).toBeNull()
    expect(window.location.hash).toBe('')
  })
})
