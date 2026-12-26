import type { ReactNode } from 'react'

import { BottomBar } from '../../components/BottomBar'
import { Button } from '../../components/Button'
import { RequiredMark } from '../../ui/Form'
import type { fieldAttributesFor } from './fieldErrorText'
import type { Draft, DetailPoint } from './resultTypes'

/**
 * 更正編輯表單：實測值、註解（不適用時為原因）、更正原因，
 * 以及底部的取消與儲存。
 */
export function CorrectionEditor({
  current,
  draft,
  saving,
  correctionReason,
  correctionReasonRequired,
  correctionTextPath,
  correctionChanged,
  correctionBarHidden,
  discardAction,
  discardBox,
  fieldAttributes,
  fieldError,
  updateDraft,
  updateCorrectionReason,
  cancelCorrection,
  saveCorrection,
}: {
  current: DetailPoint
  draft: Draft
  saving: boolean
  correctionReason: string
  correctionReasonRequired: boolean
  correctionTextPath: string
  correctionChanged: boolean
  correctionBarHidden: boolean
  discardAction: 'cancel' | 'back' | null
  discardBox: ReactNode
  fieldAttributes: (path: string) => ReturnType<typeof fieldAttributesFor>
  fieldError: (key: string) => string
  updateDraft: (update: (value: Draft) => Draft) => void
  updateCorrectionReason: (reason: string) => void
  cancelCorrection: () => void
  saveCorrection: () => Promise<void>
}) {
  return (
    <>
      {current.fields.map((field) => {
        // 更正驗證先合併 PATCH 子集合，再接上未更動值。
        const index = current.fields.indexOf(field)
        const path = `/measurements/${index}/value`
        return (
          <label className="field-result-input" key={field.id}>
            <span className="field-result-input-caption">
              {field.name}
              {field.unit ? `（${field.unit}）` : ''}
              {current.result?.outcome === 'NA' ? (
                <span>（選填）</span>
              ) : (
                <RequiredMark announce />
              )}
            </span>
            <input
              {...fieldAttributes(path)}
              disabled={saving}
              type={
                field.field_type === 'datetime' ? 'datetime-local' : 'text'
              }
              inputMode="text"
              value={draft.measurements[field.id] ?? ''}
              onChange={(event) =>
                updateDraft((value) => ({
                  ...value,
                  measurements: {
                    ...value.measurements,
                    [field.id]: event.target.value,
                  },
                }))
              }
            />
            {field.field_type === 'number' && field.unit && (
              <small>請換算成此單位：{field.unit}</small>
            )}
            {fieldError(path) && (
              <small id={`${path}-error`}>{fieldError(path)}</small>
            )}
          </label>
        )
      })}
      <label className="field-result-input">
        <span>
          {current.result.outcome === 'NA' ? '不適用原因' : '註解'}
          {current.result.outcome === 'PASS' ? (
            '（選填）'
          ) : (
            <RequiredMark announce />
          )}
        </span>
        <textarea
          {...fieldAttributes(correctionTextPath)}
          disabled={saving}
          value={
            current.result.outcome === 'NA' ? draft.naReason : draft.comment
          }
          onChange={(event) =>
            updateDraft((value) =>
              current.result?.outcome === 'NA'
                ? { ...value, naReason: event.target.value }
                : { ...value, comment: event.target.value },
            )
          }
        />
        {fieldError(correctionTextPath) && (
          <small id={`${correctionTextPath}-error`}>
            {fieldError(correctionTextPath)}
          </small>
        )}
      </label>
      <label className="field-result-input">
        <span>
          更正原因
          {correctionReasonRequired ? <RequiredMark announce /> : '（選填）'}
        </span>
        <textarea
          {...fieldAttributes('/reason')}
          disabled={saving}
          value={correctionReason}
          onChange={(event) => updateCorrectionReason(event.target.value)}
        />
        {fieldError('/reason') && (
          <small id="/reason-error">{fieldError('/reason')}</small>
        )}
      </label>
      {discardAction === 'cancel' && discardBox}
      {discardAction && (
        <p
          className="field-correction-unchanged"
          id="field-correction-discard-reason"
          hidden={correctionBarHidden}
        >
          請先回答上方的確認
        </p>
      )}
      {!discardAction && !correctionChanged && (
        <p
          className="field-correction-unchanged"
          id="field-correction-unchanged"
          role="status"
          hidden={correctionBarHidden}
        >
          內容沒有變動，不需要儲存。
        </p>
      )}
      <BottomBar
        aria-label="更正操作"
        className="field-result-actions field-correction-actions"
        hidden={correctionBarHidden}
        desktopSticky
      >
        <Button
          className="field-correction-cancel"
          aria-describedby={
            discardAction ? 'field-correction-discard-reason' : undefined
          }
          disabled={saving || Boolean(discardAction)}
          variant="secondary"
          onClick={() => cancelCorrection()}
        >
          取消
        </Button>
        <Button
          className="field-correction-save"
          loading={saving}
          loadingText="儲存中…"
          variant="primary"
          disabled={saving || !correctionChanged || Boolean(discardAction)}
          aria-describedby={
            discardAction
              ? 'field-correction-discard-reason'
              : !correctionChanged
                ? 'field-correction-unchanged'
                : undefined
          }
          onClick={() => void saveCorrection()}
        >
          儲存更正
        </Button>
      </BottomBar>
    </>
  )
}
