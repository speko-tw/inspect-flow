import { describe, expect, it } from 'vitest'

import { HttpError } from '../../http'
import { ContractError } from '../../sheets/contract'
import { UnreadableResponseError } from '../../sheets/writeGuard'
import {
  OFFLINE_MESSAGE,
  canResend,
  mutationFailureMessage,
  uploadFailureMessage,
} from './messages'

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

describe('伺服器回應讀不懂（已送出，但格式不符）', () => {
  it.each([
    new UnreadableResponseError('Photo upload'),
    new ContractError('UploadResponse', ['x']),
  ])('不當成斷線，說明照片已送出、先確認再手動重送', (error) => {
    const message = uploadFailureMessage(error)
    expect(message).not.toBe(OFFLINE_MESSAGE)
    expect(message).not.toContain('連不上')
    expect(message).toContain('格式')
    expect(message).toContain('手動重送')
    expect(canResend(error, false)).toBe(true)
  })
})
