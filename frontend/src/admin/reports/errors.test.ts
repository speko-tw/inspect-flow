import { describe, expect, it } from 'vitest'

import { HttpError } from '../../http'
import { backendError, type BackendErrorName } from './fixtures/backendErrors'
import contract from './fixtures/report-errors-contract.json'
import {
  ARCHIVED_MESSAGE,
  describeReportError,
  HANDLED_REPORT_CODES,
} from './errors'

describe('報告錯誤說明與後端契約', () => {
  it('畫面處理的錯誤碼與後端契約檔一致', () => {
    expect([...HANDLED_REPORT_CODES].sort()).toEqual(
      [...contract.handled_codes].sort(),
    )
  })

  it('契約檔裡每個後端錯誤的代碼都有被畫面處理', () => {
    for (const envelope of Object.values(contract.errors)) {
      expect(HANDLED_REPORT_CODES).toContain(envelope.code)
    }
  })

  it.each([
    ['form_conflict', 'save', /別的分頁或同事剛改過/, true],
    ['selection_conflict', 'select', /你的挑選還沒有存進去/, true],
    ['numbering_conflict', 'number', /編號組成沒有套用/, true],
    ['generating', 'select', /正在產生預覽.*不能修改挑選範圍/, true],
    ['generating', 'number', /不能套用編號組成/, true],
    ['document_number_too_long', 'number', /超過 100 個字/, false],
    ['project_archived', 'save', /專案已封存/, false],
  ] as [BackendErrorName, 'save' | 'select' | 'number', RegExp, boolean][])(
    '%s（%s）：說清楚原因與下一步',
    (name, action, pattern, reload) => {
      const view = describeReportError(backendError(name), action)
      expect(view.message).toMatch(pattern)
      expect(view.message).not.toMatch(/請稍後再試|操作失敗/)
      expect(view.reload).toBe(reload)
    },
  )

  it('封存訊息指出要先恢復專案', () => {
    expect(ARCHIVED_MESSAGE).toMatch(/恢復專案/)
  })

  it('不認得的 409 優先顯示後端附的白話說明', () => {
    const view = describeReportError(
      new HttpError(409, 'request.validation_failed', [
        '這份報告目前不能改。',
      ]),
      'save',
    )
    expect(view.message).toBe('這份報告目前不能改。')
  })

  it('沒有任何說明時退回通用句', () => {
    const view = describeReportError(new HttpError(400), 'save')
    expect(view.message).not.toBe('')
    expect(view.reload).toBe(false)
  })
})
