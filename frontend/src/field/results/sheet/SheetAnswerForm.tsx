import type { ReactNode } from 'react'
import { OptionalDateInput } from '../../../ui/OptionalDateInput'
import { JudgeButtons } from '../../../components/JudgeButtons'
import { RequiredMark } from '../../../ui/Form'
import { Notice } from '../../../ui/Notice'
import type { SheetPoint } from '../../../sheets'
import { fieldAttributesFor, fieldErrorText } from '../fieldErrorText'
import { outsideStandard, type SheetAnswer } from './answer'

/** SHT-R64～R69：判定大鈕與實測輸入；照片由父層放在這個表單之前。 */
export function SheetAnswerForm({
  point,
  value,
  errors,
  onChange,
  navigation,
}: {
  point: SheetPoint
  value: SheetAnswer
  errors: Record<string, string>
  onChange: (value: SheetAnswer, intent?: 'confirm') => void
  navigation?: ReactNode
}) {
  const attributes = (path: string) => fieldAttributesFor(errors, path)
  const message = (path: string) => {
    const text =
      errors[path] === 'inspection_result.end_before_start'
        ? '結束不得早於開始，請核對整張單的日期與時間。'
        : fieldErrorText(errors, path)
    return text ? <small id={`${path}-error`}>{text}</small> : null
  }
  return (
    <div
      className="sheet-answer-form"
      data-sheet-answer-point={point.point_id}
      data-error-path="/measurements"
      tabIndex={-1}
    >
      {value.outcome !== 'NA' &&
        point.measurement_fields.map((field, index) => {
          const path = `/measurements/${index}/value`
          const Control =
            field.field_type === 'datetime' ? OptionalDateInput : 'input'
          return (
            <label className="field-result-input" key={field.field_id}>
              <span>
                {field.name}
                {field.unit ? `（${field.unit}）` : ''}
                {field.required && value.outcome !== 'NA' ? (
                  <RequiredMark announce />
                ) : (
                  '（選填）'
                )}
              </span>
              <Control
                {...attributes(path)}
                type={
                  field.field_type === 'datetime' ? 'datetime-local' : 'text'
                }
                inputMode={field.field_type === 'number' ? 'text' : undefined}
                value={value.measurements[field.field_id] ?? ''}
                onChange={(event) =>
                  onChange({
                    ...value,
                    measurements: {
                      ...value.measurements,
                      [field.field_id]: event.target.value,
                    },
                  })
                }
              />
              {field.field_type === 'number' && (
                <small className="sheet-measurement-help">
                  填現場實測值{field.unit ? `，單位為 ${field.unit}` : ''}
                  ；判定由你自己選。
                </small>
              )}
              {field.field_type === 'datetime' && (
                <small>日期與時間一起填；不自動計算持壓時間或壓力降。</small>
              )}
              {message(path)}
            </label>
          )
        })}
      {value.outcome === 'NA' && point.measurement_fields.length > 0 && (
        <p>不適用項目免填實測值；改回符合或不符合時，可繼續填寫先前輸入。</p>
      )}
      {message('/measurements')}
      <div data-error-path="/outcome" tabIndex={-1}>
        <JudgeButtons
          value={value.outcome ?? undefined}
          error={fieldErrorText(errors, '/outcome')}
          onChange={(outcome) =>
            onChange(
              {
                ...value,
                outcome,
              },
              'confirm',
            )
          }
        />
      </div>
      {outsideStandard(point, value) && (
        <Notice variant="warning" preserveInputFocus autoReveal={false}>
          實測值超出標準，你選了「符合」。請再確認，仍可儲存。
        </Notice>
      )}
      {value.outcome === 'FAIL' && (
        <fieldset
          className="field-result-fieldset"
          {...attributes('/severity')}
          tabIndex={-1}
        >
          <legend>
            嚴重度 <RequiredMark announce />
          </legend>
          <div className="sheet-choice-row">
            {(
              [
                ['MINOR', '輕微'],
                ['MODERATE', '一般'],
                ['SEVERE', '嚴重'],
              ] as const
            ).map(([severity, label]) => (
              <label key={severity}>
                <input
                  type="radio"
                  name="severity"
                  value={severity}
                  checked={value.severity === severity}
                  onChange={() => onChange({ ...value, severity }, 'confirm')}
                />
                {label}
              </label>
            ))}
          </div>
          {message('/severity')}
        </fieldset>
      )}
      {value.outcome === 'NA' && (
        <fieldset
          className="field-result-fieldset"
          {...attributes('/na_kind')}
          tabIndex={-1}
        >
          <legend>
            不適用種類 <RequiredMark announce />
          </legend>
          {(
            [
              ['NONE', '無此項目（原因選填）'],
              ['CANNOT_MEASURE', '應查但無法量測（原因必填）'],
            ] as const
          ).map(([na_kind, label]) => (
            <label className="sheet-radio" key={na_kind}>
              <input
                type="radio"
                name="na-kind"
                checked={value.na_kind === na_kind}
                onChange={() => onChange({ ...value, na_kind }, 'confirm')}
              />
              {label}
            </label>
          ))}
          {message('/na_kind')}
          <label className="field-result-input">
            <span>
              不適用原因
              {value.na_kind === 'CANNOT_MEASURE' ? (
                <RequiredMark announce />
              ) : (
                '（選填）'
              )}
            </span>
            <textarea
              {...attributes('/na_reason')}
              value={value.na_reason}
              onChange={(event) =>
                onChange({ ...value, na_reason: event.target.value })
              }
            />
            {message('/na_reason')}
          </label>
        </fieldset>
      )}
      {navigation}
      <label className="field-result-input">
        <span>
          {value.outcome === 'FAIL' ? '不符合說明' : '備註（選填）'}
          {value.outcome === 'FAIL' && <RequiredMark announce />}
        </span>
        <textarea
          {...attributes('/comment')}
          value={value.comment}
          onChange={(event) =>
            onChange({ ...value, comment: event.target.value })
          }
        />
        {message('/comment')}
      </label>
    </div>
  )
}
