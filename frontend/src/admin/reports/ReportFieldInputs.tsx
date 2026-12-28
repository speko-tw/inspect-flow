import { OptionalDateInput } from '../../ui/OptionalDateInput'
import type { EditableField } from './api'

/** 每份報告都要這樣印的欄位，改了只影響本報告，要全面更改得改專案資料。 */
const PROJECT_LEVEL_KEYS = ['header.project.name', 'header.company.client']

/**
 * 單一可編欄位：標籤旁用小字說明印在哪裡，最多一句補充；
 * 改過的欄位顯示「已改・只影響這份報告」、還原與原本的值，三者對齊成一列。
 */
export function ReportFieldInput({
  field,
  value,
  original,
  changed,
  onChange,
  onRestore,
}: {
  field: EditableField
  value: string
  original: string
  changed: boolean
  onChange: (next: string) => void
  onRestore: () => void
}) {
  const id = `field-${field.key}`
  const Control = field.key.endsWith('.report.date')
    ? OptionalDateInput
    : 'input'
  const note = changed && PROJECT_LEVEL_KEYS.includes(field.key)
  return (
    <div className="report-field">
      {field.choices ? (
        <fieldset className="report-choice">
          <legend>
            {field.label}
            {field.where && (
              <small className="report-field-where">{field.where}</small>
            )}
          </legend>
          <div className="report-choice-options">
            {['', ...field.choices].map((choice) => (
              <label key={choice || 'none'}>
                <input
                  type="radio"
                  name={id}
                  checked={value === choice}
                  onChange={() => onChange(choice)}
                />
                {choice || '不勾選'}
              </label>
            ))}
          </div>
        </fieldset>
      ) : (
        <>
          <div className="report-field-head">
            <label htmlFor={id}>{field.label}</label>
            {field.where && (
              <small className="report-field-where">{field.where}</small>
            )}
          </div>
          <Control
            id={id}
            type={field.key.endsWith('.report.date') ? 'date' : 'text'}
            maxLength={2000}
            value={value}
            aria-describedby={
              note || field.help ? `help-${field.key}` : undefined
            }
            onChange={(event) => onChange(event.target.value)}
          />
        </>
      )}
      {changed && (
        <div className="report-field-source">
          <span className="report-pill">已改・只影響這份報告</span>
          <button type="button" onClick={onRestore}>
            還原{field.label}
          </button>
          <span className="report-original">
            原本的值：{original || '未填'}
          </span>
        </div>
      )}
      {(note || field.help) && (
        <p id={`help-${field.key}`}>
          {note
            ? '每份報告都要這樣印的話，請專案管理者修改專案資料。'
            : field.help}
        </p>
      )}
    </div>
  )
}
