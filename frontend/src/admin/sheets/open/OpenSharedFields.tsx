import { Field, Input, SegmentedFilter } from '../../../components'
import type {
  ChecklistOut,
  InspectionType,
  SystemOption,
} from '../../../sheets'
import type { OpenForm } from './openForm'
import styles from './open.module.css'

/** 類型的三個選項；單張與一次多張共用同一份文字。 */
export const OPEN_TYPES = [
  { value: 'INTAKE', label: '進料' },
  { value: 'BUILD', label: '施工' },
  { value: 'TEST', label: '測試' },
] as const

export function openTypeLabel(type: InspectionType): string {
  return OPEN_TYPES.find((item) => item.value === type)?.label ?? ''
}

const TYPE_HINT: Record<InspectionType, string> = {
  INTAKE: '進料：材料或設備進場時查',
  BUILD: '施工：施作中或完成後查位置',
  TEST: '測試：試水壓、試運轉、漏風測試',
}

/** 類型分段鈕與選中類型的一行說明。 */
export function TypeField({
  value,
  onChange,
  showHint = true,
}: {
  value: InspectionType
  onChange: (type: InspectionType) => void
  /** 一次多張頁要把共用設定壓矮，不再多寫一行類型說明。 */
  showHint?: boolean
}) {
  return (
    <div className={styles.stack}>
      <SegmentedFilter
        label="類型"
        value={value}
        options={OPEN_TYPES}
        onChange={onChange}
      />
      {showHint && <p className="field-hint">{TYPE_HINT[value]}</p>}
    </div>
  )
}

/** 系統：下拉列出系統，最後一項「其他，自己輸入」，選了才出現文字框。 */
export function SystemField({
  form,
  systems,
  checklists = [],
  error,
  enterOther,
  onEnterOther,
  change,
  hint,
}: {
  form: OpenForm
  systems: SystemOption[]
  checklists?: ChecklistOut[]
  error?: string
  enterOther: boolean
  onEnterOther: (value: boolean) => void
  change: (next: Partial<OpenForm>) => void
  hint?: string
}) {
  const selected = checklists.find((item) => item.id === form.checklist_id)
  const systemHint = selected?.default_system?.name.trim()
    ? '這份表有預設系統，可自行修改。'
    : selected?.last_system?.name.trim()
      ? '沒有預設系統，沿用上次的選擇，可修改。'
      : selected
        ? '沒有預設系統，請自行選擇或輸入。'
        : '請選擇或自行輸入這張單的系統。'
  return (
    <>
      <Field
        id="open-system"
        label="系統"
        hint={hint ?? systemHint}
        required
        error={error}
      >
        <select
          value={enterOther ? '__other' : form.system.name || ''}
          onChange={(e) => {
            const match = systems.find((s) => s.name === e.target.value)
            onEnterOther(e.target.value === '__other')
            change({
              system:
                e.target.value === '__other'
                  ? { name: '', code: undefined }
                  : { name: e.target.value, code: match?.code },
            })
          }}
        >
          <option value="">選擇系統</option>
          {form.system.name &&
            !systems.some((item) => item.name === form.system.name) && (
              <option value={form.system.name}>{form.system.name}</option>
            )}
          {systems.map((item) => (
            <option key={`${item.code}:${item.name}`} value={item.name}>
              {item.name}
            </option>
          ))}
          <option value="__other">其他，自己輸入</option>
        </select>
      </Field>
      {enterOther && (
        <Field
          id="open-system-other"
          label="輸入系統名稱"
          required
          error={error}
        >
          <Input
            value={form.system.name}
            onChange={(event) =>
              change({ system: { name: event.target.value } })
            }
          />
        </Field>
      )}
    </>
  )
}
