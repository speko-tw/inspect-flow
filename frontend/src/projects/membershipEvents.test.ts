import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  removeProjectMember,
  setProjectMemberRole,
  transferProjectManager,
} from '../admin/projects/api'
import { onProjectMembershipChanged } from './membershipEvents'

afterEach(() => vi.unstubAllGlobals())

function stubFetch(status: number) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      status === 204
        ? new Response(null, { status })
        : status < 300
          ? Response.json({ items: [] })
          : Response.json({ error: { code: 'x' } }, { status }),
    ),
  )
}

describe('成員變動通知（頁首重讀角色）', () => {
  it.each([
    ['改角色', () => setProjectMemberRole('p1', 'u1', 'viewer')],
    ['轉移經理', () => transferProjectManager('p1', 'u2')],
    ['移出成員', () => removeProjectMember('p1', 'u1')],
  ])('%s 成功後通知該專案', async (_name, run) => {
    stubFetch(200)
    const seen: string[] = []
    const off = onProjectMembershipChanged((id) => seen.push(id))
    await run()
    off()
    expect(seen).toEqual(['p1'])
  })

  it('失敗時不通知', async () => {
    stubFetch(403)
    const seen: string[] = []
    const off = onProjectMembershipChanged((id) => seen.push(id))
    await setProjectMemberRole('p1', 'u1', 'viewer').catch(() => undefined)
    off()
    expect(seen).toEqual([])
  })
})
