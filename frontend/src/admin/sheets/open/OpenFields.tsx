import type { ReactNode } from 'react'
import { Field, Input } from '../../../components'
import { useTruncationTitle } from '../../../components/useTruncationTitle'
import type { OpenForm } from './openForm'
import styles from './open.module.css'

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
}: {
  name: string
  label: string
  value: string
  onChange: (value: string) => void
  children: ReactNode
  error?: string
  required?: boolean
  disabled?: boolean
}) {
  return (
    <Field id={`open-${name}`} label={label} error={error} required={required}>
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
  part: 'name' | 'details' | 'special'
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
    return (
      <Field
        key={name}
        id={`open-${name}`}
        label={label}
        error={errors[name]}
        hint={hint}
        required={name === 'name'}
      >
        <Input
          type={type}
          value={String(form[name] ?? '')}
          onChange={(event) => change({ [name]: event.target.value })}
        />
      </Field>
    )
  }
  if (part === 'name')
    return text('name', '分項名稱', 'text', '例：避震器、水管 200A')
  const details = (
    <>
      <div className={styles.grid}>
        {form.inspection_type !== 'INTAKE' && (
          <SelectField
            name="phase"
            label="時機"
            value={form.phase ?? ''}
            onChange={(phase) =>
              change({
                phase: (phase || null) as OpenForm['phase'],
              })
            }
          >
            <option value="">不指定</option>
            <option value="BEFORE">施工前</option>
            <option value="DURING">施工中</option>
            <option value="AFTER">施工後</option>
          </SelectField>
        )}
        {text('due_date', '預定完成日', 'date')}
      </div>
      {text('location_text', '位置補充')}
    </>
  )
  if (part === 'details') return details
  return (
    <>
      {form.inspection_type === 'INTAKE' && (
        <div className={styles.grid}>
          {text('arrival_date', '進場日', 'date')}
          {text('delivery_no', '送貨單號')}
          {text('storage_location', '存放位置')}
          {text('received_qty_unit', '數量單位')}
        </div>
      )}
      {form.inspection_type === 'TEST' && (
        <div className={styles.grid}>
          {text('medium', '介質')}
          {text('test_pressure', '測試壓力')}
        </div>
      )}
    </>
  )
}

/** 長名稱沿用元件的刪節提示；滑鼠停留或長按可讀完整名稱。 */
export function ChoiceName({ children }: { children: string }) {
  const ref = useTruncationTitle<HTMLSpanElement>(children)
  return (
    <span className={styles.choiceName} ref={ref}>
      {children}
    </span>
  )
}
