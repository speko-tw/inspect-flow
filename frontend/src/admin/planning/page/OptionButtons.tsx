import type { ChangeEvent } from 'react'
import { RequiredMark } from '../../../ui/Form'

/** UDS-R34：少量單選值以原生 radio 呈現，保留鍵盤與表單語意。 */
export function OptionButtons({
  name,
  label,
  value,
  options,
  required = false,
  describedBy,
  invalid = false,
  autoFocus = false,
  onChange,
}: {
  name: string
  label: string
  value: string
  options: { value: string; label: string }[]
  required?: boolean
  describedBy?: string
  invalid?: boolean
  autoFocus?: boolean
  onChange: (value: string) => void
}) {
  function change(event: ChangeEvent<HTMLInputElement>) {
    onChange(event.target.value)
  }

  return (
    <fieldset
      aria-label={label}
      aria-describedby={describedBy}
      aria-invalid={invalid}
      aria-required={required}
      className="planning-option-buttons"
      data-field={name}
      tabIndex={-1}
    >
      <legend>
        {label} {required && <RequiredMark />}
      </legend>
      {options.map((option, index) => (
        <label className="planning-option-button" key={option.value}>
          <input
            autoFocus={autoFocus && index === 0}
            checked={value === option.value}
            name={name}
            onChange={change}
            required={required}
            type="radio"
            value={option.value}
          />
          <span>{option.label}</span>
          {value === option.value && (
            <span aria-hidden="true" className="planning-option-mark">
              ✓
            </span>
          )}
        </label>
      ))}
    </fieldset>
  )
}
