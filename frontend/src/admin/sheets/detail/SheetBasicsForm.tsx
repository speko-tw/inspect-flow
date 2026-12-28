import { OptionalDateInput } from '../../../ui/OptionalDateInput'
import type {
  BatchItem,
  SheetDetail,
  SystemOption,
  ZoneItem,
} from '../../../sheets'
import { FormField } from '../../../components'

/** 尚未完成與完成後更正共用欄位呈現，允許欄位仍由動作區分。 */
export default function SheetBasicsForm({
  action,
  sheet,
  form,
  setForm,
  fieldErrors,
  zones,
  systems,
  batches,
}: {
  action: 'edit' | 'correct_basics'
  sheet: SheetDetail
  form: Record<string, string>
  setForm: (value: Record<string, string>) => void
  fieldErrors: Record<string, string>
  zones: ZoneItem[]
  systems: SystemOption[]
  batches: BatchItem[]
}) {
  return (
    <>
      {action === 'correct_basics' ? (
        <>
          <p className="sheet-dialog-context meta-data">
            {[sheet.name, sheet.checklist.title, sheet.zone?.name]
              .filter(Boolean)
              .join('｜')}
          </p>
          <p>舊的值會留在紀錄裡。</p>
          <p>判定與照片不在這裡改。</p>
        </>
      ) : (
        <p>舊的值會保留在紀錄裡。</p>
      )}
      <div className="sheet-form-grid">
        <label>
          分項名稱（必填）
          <input
            id="sheet-field-name"
            aria-invalid={Boolean(fieldErrors.name)}
            aria-describedby={
              fieldErrors.name ? 'sheet-error-name' : undefined
            }
            required
            value={form.name ?? ''}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
          {fieldErrors.name && (
            <span className="field-error" id="sheet-error-name">
              {fieldErrors.name}
            </span>
          )}
        </label>
        <label>
          位置（選填）
          <select
            id="sheet-field-zone_id"
            aria-invalid={Boolean(fieldErrors.zone_id)}
            aria-describedby={
              fieldErrors.zone_id ? 'sheet-error-zone_id' : undefined
            }
            value={form.zone_id ?? ''}
            onChange={(e) => setForm({ ...form, zone_id: e.target.value })}
          >
            <option value="">未選擇</option>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </select>
          {fieldErrors.zone_id && (
            <span className="field-error" id="sheet-error-zone_id">
              {fieldErrors.zone_id}
            </span>
          )}
        </label>
        {action === 'edit' && (
          <>
            <FormField
              label="系統（必填）"
              id="sheet-field-system"
              error={fieldErrors.system}
            >
              {(control) => (
                <>
                  <input
                    {...control}
                    required
                    list="sheet-system-options"
                    value={form.system ?? ''}
                    onChange={(e) =>
                      setForm({ ...form, system: e.target.value })
                    }
                  />
                  <datalist id="sheet-system-options">
                    {systems.map((s) => (
                      <option key={s.name} value={s.name} />
                    ))}
                  </datalist>
                </>
              )}
            </FormField>
            {sheet.inspection_type === 'BUILD' && (
              <FormField
                label="時機（選填）"
                id="sheet-field-phase"
                error={fieldErrors.phase}
              >
                {(control) => (
                  <select
                    {...control}
                    value={form.phase ?? ''}
                    onChange={(e) =>
                      setForm({ ...form, phase: e.target.value })
                    }
                  >
                    <option value="">未選擇</option>
                    <option value="BEFORE">施工前</option>
                    <option value="DURING">施工中</option>
                    <option value="AFTER">施工後</option>
                  </select>
                )}
              </FormField>
            )}
            <FormField
              label="預定完成日（選填）"
              id="sheet-field-due_date"
              error={fieldErrors.due_date}
            >
              {(control) => (
                <OptionalDateInput
                  {...control}
                  type="date"
                  value={form.due_date ?? ''}
                  onChange={(e) =>
                    setForm({ ...form, due_date: e.target.value })
                  }
                />
              )}
            </FormField>
            <FormField
              label="批次（選填）"
              id="sheet-field-batch_id"
              error={fieldErrors.batch_id}
            >
              {(control) => (
                <select
                  {...control}
                  value={form.batch_id ?? ''}
                  onChange={(e) =>
                    setForm({ ...form, batch_id: e.target.value })
                  }
                >
                  <option value="">未選擇</option>
                  {batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              )}
            </FormField>
          </>
        )}
        {[
          ['location_text', '位置補充（選填）', 'text'],
          ...(sheet.intake
            ? [
                ['arrival_date', '進場日（選填）', 'date'],
                ['delivery_no', '送貨單號（選填）', 'text'],
                ...(action === 'edit'
                  ? [['storage_location', '存放位置（選填）', 'text']]
                  : []),
              ]
            : []),
          ...(action === 'edit' && sheet.test
            ? [
                ['medium', '介質（選填）', 'text'],
                ['test_pressure', '測試壓力（選填）', 'text'],
              ]
            : []),
        ].map(([key, label, type]) => {
          const Control = type === 'date' ? OptionalDateInput : 'input'
          return (
            <label key={key}>
              {label}
              <Control
                type={type}
                id={`sheet-field-${key}`}
                aria-invalid={Boolean(fieldErrors[key])}
                aria-describedby={
                  fieldErrors[key] ? `sheet-error-${key}` : undefined
                }
                value={form[key] ?? ''}
                onChange={(e) => setForm({ ...form, [key]: e.target.value })}
              />
              {fieldErrors[key] && (
                <span className="field-error" id={`sheet-error-${key}`}>
                  {fieldErrors[key]}
                </span>
              )}
            </label>
          )
        })}
        {sheet.intake && (
          <div className="sheet-quantity-row">
            {[
              ['received_qty', '進貨數量（選填）'],
              ['received_qty_unit', '單位（選填）'],
            ].map(([key, label]) => (
              <FormField
                key={key}
                label={label}
                id={`sheet-field-${key}`}
                error={fieldErrors[key]}
              >
                {(control) => (
                  <input
                    {...control}
                    value={form[key] ?? ''}
                    onChange={(e) =>
                      setForm({ ...form, [key]: e.target.value })
                    }
                  />
                )}
              </FormField>
            ))}
          </div>
        )}
        {action === 'correct_basics' && (
          <FormField
            label="實際檢查日（選填）"
            id="sheet-field-inspection_date"
            error={fieldErrors.inspection_date}
          >
            {(control) => (
              <OptionalDateInput
                {...control}
                type="date"
                value={form.inspection_date ?? ''}
                onChange={(e) =>
                  setForm({ ...form, inspection_date: e.target.value })
                }
              />
            )}
          </FormField>
        )}
      </div>
    </>
  )
}
