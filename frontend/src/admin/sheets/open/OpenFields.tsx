import type { ReactNode } from 'react'
import { Field, Input } from '../../../components'
import { useTruncationTitle } from '../../../components/useTruncationTitle'
import type { OpenForm } from './openForm'
import styles from './open.module.css'
import { OptionalDateInput } from '../../../ui/OptionalDateInput'

/** 下拉與原生控制項共用欄位提示、錯誤與必填語意。 */
export function SelectField({
  name,
  label,
  value,
  onChange,
  children,
  error,
  required,
  disabled,
  hint,
}: {
  name: string
  label: string
  value: string
  onChange: (value: string) => void
  children: ReactNode
  error?: string
  required?: boolean
  disabled?: boolean
  hint?: string
}) {
  return (
    <Field
      id={`open-${name}`}
      label={label}
      error={error}
      required={required}
      hint={hint}
    >
      <select
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </select>
    </Field>
  )
}

/** 基本資料與類型專用欄位維持同頁，避免開單反覆命名。 */
export function BasicFields({
  form,
  change,
  errors,
  part,
}: {
  part: 'name' | 'details' | 'special' | 'due'
  form: OpenForm
  change: (next: Partial<OpenForm>) => void
  errors: Record<string, string>
}) {
  function text(
    name: keyof OpenForm,
    label: string,
    type = 'text',
    hint?: string,
  ) {
    const Control = type === 'date' ? OptionalDateInput : Input
    return (
      <Field
        key={name}
        id={`open-${name}`}
        label={name === 'name' ? label : `${label}（選填）`}
        error={errors[name]}
        hint={hint}
        required={name === 'name'}
      >
        <Control
          type={type}
          value={String(form[name] ?? '')}
          onChange={(event) => change({ [name]: event.target.value })}
        />
      </Field>
    )
  }
  if (part === 'name')
    return text(
      'name',
      form.inspection_type === 'INTAKE'
        ? '分項名稱（材料或設備）'
        : form.inspection_type === 'BUILD'
          ? '分項名稱（查什麼）'
          : '分項名稱（管段、系統或設備及代號）',
      'text',
      {
        INTAKE: '例：避震器、水管 200A、冰水管保溫材',
        BUILD: '例：防振吊架、送風管',
        TEST: '例：B1 給水管試水壓、3F 送風管漏風',
      }[form.inspection_type],
    )
  const details = (
    <div className={styles.stack}>
      <div className={styles.pair}>
        {text('location_text', '位置補充')}
        {form.inspection_type === 'INTAKE' &&
          text('storage_location', '存放位置')}
      </div>
      <p className="field-hint">位置補充例：機房北側，第 3 跨</p>
    </div>
  )
  if (part === 'details') return details
  if (part === 'due') return text('due_date', '預定完成日', 'date')
  return (
    <div className={styles.stack}>
      {form.inspection_type !== 'INTAKE' && (
        <SelectField
          name="phase"
          label="時機（選填）"
          hint="施工前／中／後，會印在報告上"
          value={form.phase ?? ''}
          onChange={(phase) =>
            change({ phase: (phase || null) as OpenForm['phase'] })
          }
        >
          <option value="">不指定</option>
          <option value="BEFORE">施工前</option>
          <option value="DURING">施工中</option>
          <option value="AFTER">施工後</option>
        </SelectField>
      )}
      {form.inspection_type === 'TEST' && (
        <>
          {text('medium', '介質')}
          {text(
            'test_pressure',
            '測試壓力',
            'text',
            '例：10 kgf/cm²，會印在報告上',
          )}
        </>
      )}
    </div>
  )
}

/** 檢查表名稱完整換行；極窄容器仍沿用元件的量測提示。 */
export function ChoiceName({
  children,
  className,
}: {
  children: string
  className?: string
}) {
  const ref = useTruncationTitle<HTMLSpanElement>(children)
  return (
    <span
      className={
        className ? `${styles.choiceName} ${className}` : styles.choiceName
      }
      ref={ref}
    >
      {children}
    </span>
  )
}
