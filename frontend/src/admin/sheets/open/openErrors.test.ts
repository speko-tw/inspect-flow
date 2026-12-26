import { describe, expect, it } from 'vitest'
import { SheetsApiError } from '../../../sheets'
import { classifyOpenFailure } from './openErrors'

function failure(status: number, code: string, fields?: unknown[]) {
  const error = new SheetsApiError(status, code)
  Object.assign(error, { fields })
  return error
}

describe('開單失敗分類', () => {
  it('欄位錯誤標在欄位上，數量錯誤標在該位置', () => {
    const result = classifyOpenFailure(
      failure(422, 'request.validation_failed', [
        { path: '/rows/0/name', code: 'field.required' },
        {
          path: '/rows/0/locations/1/received_qty',
          code: 'inspection_task.qty_invalid',
        },
        {
          path: '/rows/0/checklist_id',
          code: 'inspection_task.item_without_points',
        },
      ]),
    )
    expect(result.fields.name).toBe('這欄必填。')
    expect(result.fields['qty-1']).toBe('數量與單位要一起填。')
    expect(result.fields.checklist_id).toBe('這份檢查表沒有檢查項目。')
    expect(result.unplaced).toEqual([])
  })

  it('來源單已刪除（/from_task_id）指到那一列，不放進欄位', () => {
    const result = classifyOpenFailure(
      failure(422, 'request.validation_failed', [
        { path: '/rows/2/from_task_id', code: 'field.invalid' },
      ]),
    )
    expect(result.sourceGone).toBe(2)
    expect(result.fields).toEqual({})
    expect(result.unplaced).toEqual([])
  })

  it('對不到欄位的錯誤都列出原因，不得靜默', () => {
    const cases: [number, string, unknown[] | undefined, RegExp][] = [
      [
        422,
        'request.validation_failed',
        [{ path: '/rows', code: 'inspection_task.batch_too_large' }],
        /最多 50 張/,
      ],
      [
        422,
        'request.validation_failed',
        [{ path: '/rows/0/inspection_type', code: 'field.invalid' }],
        /內容有誤/,
      ],
      [409, 'project_inspection_item.inactive', undefined, /已停用/],
      [409, 'inspection_task.idempotency_conflict', undefined, /請再送一次/],
      [409, 'inspection_task.open_request_undone', undefined, /已經復原/],
      [
        422,
        'request.validation_failed',
        [{ path: '/rows', code: 'field.invalid' }],
        /會清掉/,
      ],
      [403, 'auth.forbidden', undefined, /權限/],
      [404, 'not_found', undefined, /找不到/],
      [409, 'inspection_task.conflict', undefined, /請再送一次/],
      [422, 'request.invalid', undefined, /內容有問題/],
    ]
    for (const [status, code, fields, text] of cases) {
      const result = classifyOpenFailure(failure(status, code, fields))
      expect(result.unplaced.join('；'), code).toMatch(text)
      expect(result.uncertain).toBe(false)
    }
  })

  it('401、408、429 結果未知；對這次送出有結論的 4xx 才算被拒絕', () => {
    for (const status of [401, 408, 429]) {
      expect(
        classifyOpenFailure(failure(status, 'x')).uncertain,
        String(status),
      ).toBe(true)
    }
    for (const status of [400, 403, 404, 409, 422]) {
      expect(
        classifyOpenFailure(failure(status, 'x')).uncertain,
        String(status),
      ).toBe(false)
    }
    expect(
      classifyOpenFailure(failure(409, 'inspection_task.idempotency_conflict'))
        .newKey,
    ).toBe(true)
    expect(
      classifyOpenFailure(
        failure(422, 'request.validation_failed', [
          { path: '/rows/0/name', code: 'field.required' },
        ]),
      ).newKey,
    ).toBe(false)
  })

  it('系統代碼被別的系統用走專用文字', () => {
    const result = classifyOpenFailure(
      failure(422, 'inspection_task.system_code_conflict', [
        { path: '/rows/0/system/code', code: 'field.invalid' },
      ]),
    )
    expect(result.fields.system).toBe(
      '這個系統代碼已經有別的系統在用，請改一個。',
    )
  })

  it('斷線、逾時與伺服器錯誤是「還不確定」', () => {
    expect(classifyOpenFailure(new TypeError('fetch failed')).uncertain).toBe(
      true,
    )
    const timeout = Object.assign(new Error('timed out'), {
      name: 'SheetsTimeoutError',
    })
    expect(classifyOpenFailure(timeout).uncertain).toBe(true)
    expect(classifyOpenFailure(failure(503, 'unavailable')).uncertain).toBe(
      true,
    )
  })
})
