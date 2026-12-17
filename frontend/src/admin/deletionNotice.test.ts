import { expect, it } from 'vitest'

import { deletionNotice } from './deletionNotice'

it('依人員與公司 DELETE 回應的實際分支產生提示', () => {
  expect(deletionNotice('user', { physically_deleted: true })).toBe(
    '人員已實體刪除。',
  )
  expect(deletionNotice('user', { physically_deleted: false })).toBe(
    '人員已刪除，既有工程紀錄仍會保留。',
  )
  expect(deletionNotice('company', { physically_deleted: true })).toBe(
    '公司已實體刪除。',
  )
  expect(deletionNotice('company', { physically_deleted: false })).toBe(
    '公司已永久退場，既有工程紀錄仍會保留。',
  )
})
