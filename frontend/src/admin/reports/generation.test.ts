import { describe, expect, it } from 'vitest'

import { HttpError } from '../../http'
import { describeGenerationError } from './generation'

describe('describeGenerationError', () => {
  it('treats a non-HTTP failure as a network problem', () => {
    expect(describeGenerationError(new TypeError('x')).message).toBe(
      '無法連線到伺服器，請稍後再試。',
    )
  })

  it('does not promise a wait time the server did not give', () => {
    const error = new HttpError(429, 'report.generation_busy')
    expect(describeGenerationError(error).message).toContain('請稍等一會兒')
  })

  it('shows API detail strings for other 422 and 409 failures', () => {
    expect(
      describeGenerationError(
        new HttpError(422, 'request.validation_failed', [
          '不同檢查層級不可混合，請另建報告。',
        ]),
      ).message,
    ).toBe('不同檢查層級不可混合，請另建報告。')
    expect(
      describeGenerationError(new HttpError(409, 'request.validation_failed'))
        .message,
    ).toContain('重新整理後再選一次')
  })

  it('falls back to the shared server error for an unknown 503 code', () => {
    expect(
      describeGenerationError(
        new HttpError(503, 'server.temporarily_unavailable', { code: 'X' }),
      ).message,
    ).toBe('伺服器暫時無法處理，請稍後再試。')
  })
})

describe('describeGenerationError for PDF conversion', () => {
  const describeCode = (code: string) =>
    describeGenerationError(
      new HttpError(503, 'server.temporarily_unavailable', { code }),
    ).message

  it('逾時：說明照片較多或系統忙碌，並告訴使用者可以怎麼做', () => {
    const message = describeCode('PDF_CONVERSION_TIMEOUT')
    expect(message).toContain('照片較多或系統忙碌')
    expect(message).toContain('請減少照片或分成幾份')
    expect(message).toContain('本次沒有產出任何檔案')
  })

  it('其他失敗維持原本的說明', () => {
    expect(describeCode('PDF_CONVERSION_FAILED')).toBe(
      '轉成 PDF 時失敗，本次沒有產出任何檔案。' +
        '可以再試一次；一直失敗請聯絡系統管理員。',
    )
  })
})

describe('describeGenerationError for a broken template', () => {
  it.each([
    'INVALID_TEMPLATE',
    'TEMPLATE_MAPPING_MISMATCH',
    'PHOTO_FIELD_OUTSIDE_BLOCK',
    'CONTINUOUS_SECTION_ON_ITEM_PAGE',
    'ITEM_PAGE_MISMATCH',
  ])('%s：找範本管理者修正，不叫人重試', (code) => {
    const { message, retry } = describeGenerationError(
      new HttpError(503, 'server.temporarily_unavailable', { code }),
    )
    expect(message).toContain('請找範本管理者修正樣板')
    expect(message).toContain('再試一次不會成功')
    expect(message).not.toContain('稍後')
    expect(retry).toBeUndefined()
  })
})

describe('describeGenerationError for drifted sources', () => {
  it('says the form is saved and a retry is enough for source_changed', () => {
    const failure = describeGenerationError(
      new HttpError(409, 'report.source_changed', { code: 'SOURCE_CHANGED' }),
    )
    expect(failure.message).toContain('表單已保存')
    expect(failure.retry).toBe(true)
    expect(failure.message).not.toContain('另開此報告')
  })

  it('lists each reason and asks to reselect when the selection is outdated', () => {
    const failure = describeGenerationError(
      new HttpError(409, 'report.selection_outdated', [
        '「給水管試壓」有 2 張原本收錄的照片已被刪除或作廢。',
        '請回到「挑選」重新確認範圍後再產生。',
      ]),
    )
    expect(failure.reselect).toBe(true)
    expect(failure.lines).toEqual([
      '「給水管試壓」有 2 張原本收錄的照片已被刪除或作廢。',
    ])
  })

  it('names each broken photo by item and point', () => {
    const failure = describeGenerationError(
      new HttpError(422, 'request.validation_failed', {
        code: 'PHOTO_UNAVAILABLE',
        photo_ids: ['01a2a340-aaaa', '01a2a340-bbbb'],
        photos: [
          { id: '01a2a340-aaaa', label: '給水管試壓：總覽照片' },
          { id: '01a2a340-bbbb', label: '給水管試壓：項次 2 的照片' },
        ],
      }),
    )
    expect(failure.lines).toEqual([
      '給水管試壓：總覽照片',
      '給水管試壓：項次 2 的照片',
    ])
  })
})

it('具名核發拒絕沿用後端說明，缺少說明則提示本人帳號', () => {
  expect(
    describeGenerationError(
      new HttpError(403, 'report.builtin_admin_not_allowed', [
        '請用你本人的帳號操作',
      ]),
    ).message,
  ).toBe('請用你本人的帳號操作')
  expect(
    describeGenerationError(
      new HttpError(403, 'report.builtin_admin_not_allowed'),
    ).message,
  ).toBe('請用你本人的帳號核發')
})
