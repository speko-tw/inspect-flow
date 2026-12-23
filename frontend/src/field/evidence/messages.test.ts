import { describe, expect, it } from 'vitest'

import { HttpError } from '../../http'
import { canResend, mutationFailureMessage } from './messages'

describe('專案結案或封存的照片錯誤說明（DOM-R94）', () => {
  it.each([
    ['project.closed', '專案已結案'],
    ['project.archived', '專案已封存'],
  ])('%s 的修改與刪除說明狀態與下一步', (code, label) => {
    const message = mutationFailureMessage(new HttpError(409, code))
    expect(message).toContain(label)
    expect(message).toContain('專案經理')
    expect(message).not.toContain('照片或任務狀態已改變')
  })

  it.each(['project.closed', 'project.archived'])(
    '%s 不自動重試但保留手動重送',
    (code) => {
      expect(canResend(new HttpError(409, code), false)).toBe(true)
    },
  )
})
