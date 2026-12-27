import { describe, expect, it } from 'vitest'

import { HttpError } from '../http'
import { SheetsApiError, SheetsShapeError, SheetsTimeoutError } from './api'
import { readFailureText, sheetsFailureKind } from './failure'

describe('讀取失敗的說明', () => {
  it('分成連不上、資料格式不符、伺服器拒絕三類', () => {
    expect(sheetsFailureKind(new TypeError('Failed to fetch'))).toBe(
      'unreachable',
    )
    expect(sheetsFailureKind(new SheetsTimeoutError('GET'))).toBe(
      'unreachable',
    )
    expect(sheetsFailureKind(new HttpError(503))).toBe('unreachable')
    expect(sheetsFailureKind(new SheetsApiError(429))).toBe('unreachable')
    expect(
      sheetsFailureKind(
        new SheetsShapeError('sheets.list', 'SheetPage', ['/items: missing']),
      ),
    ).toBe('shape')
    expect(sheetsFailureKind(new SheetsApiError(404))).toBe('rejected')
    expect(sheetsFailureKind(new SheetsApiError(403))).toBe('rejected')
  })

  it('格式不符請使用者重新整理或回報；連不上請檢查網路', () => {
    const shape = readFailureText(
      new SheetsShapeError('sheets.list', 'SheetPage', ['/items: missing']),
      '查驗單',
    )
    expect(shape).toContain('資料格式不對')
    expect(shape).toContain('重新整理')
    expect(shape).toContain('回報')
    const network = readFailureText(new TypeError('x'), '位置')
    expect(network).toContain('連不上伺服器')
    expect(network).toContain('位置')
    expect(network).not.toContain('回報')
  })
})
