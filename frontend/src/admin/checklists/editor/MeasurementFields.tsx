import { useState } from 'react'
import { Button, Field, Input } from '../../../components'
import type { MeasurementFieldIn } from '../../../sheets'
import { newField, type EditorRow } from './model'

/** 同一檢查項目的多實測欄、選填與起訖；綁定數值標準的欄位不可誤刪。 */
export function MeasurementFields({
  row,
  index,
  errors,
  onChange,
}: {
  row: EditorRow
  index: number
  errors: Record<string, string>
  onChange: (row: EditorRow) => void
}) {
  const [pending, setPending] = useState<{
    id: string
    type: MeasurementFieldIn['field_type']
  } | null>(null)
  function update(i: number, changes: Partial<MeasurementFieldIn>) {
    onChange({
      ...row,
      fields: row.fields.map((field, position) =>
        position === i ? { ...field, ...changes } : field,
      ),
    })
  }
  const base = `measurement-${row.id}`
  return (
    <section
      className="checklist-measurements"
      aria-label={`第 ${index + 1} 個檢查項目的實測欄`}
    >
      {row.fields.length === 0 && (
        <p className="muted-text">沒有實測欄也可以，例如只要拍照。</p>
      )}
      {row.fields.map((field, i) => {
        const id = `${base}-${i}`
        const bound = row.boundField === field.client_id
        return (
          <div className="checklist-measurement" key={field.client_id}>
            <Field
              id={`${id}-name`}
              label="欄位名稱"
              required
              error={errors[`${row.id}:field-${i}`]}
            >
              <Input
                value={field.name}
                onChange={(e) => update(i, { name: e.target.value })}
              />
            </Field>
            <label htmlFor={`${id}-type`}>
              怎麼記錄
              <select
                id={`${id}-type`}
                value={field.field_type}
                disabled={bound}
                onChange={(e) => {
                  const type = e.target
                    .value as MeasurementFieldIn['field_type']
                  if (field.unit || field.time_role)
                    setPending({ id: field.client_id, type })
                  else
                    update(i, {
                      field_type: type,
                      unit: null,
                      time_role: null,
                    })
                }}
              >
                <option value="text">填文字</option>
                <option value="number">填數值</option>
                <option value="datetime">填日期時間</option>
              </select>
            </label>
            {pending?.id === field.client_id && (
              <div
                className="checklist-switch-confirm"
                role="group"
                aria-label="確認切換實測欄型別"
              >
                <p>切換會清除單位或開始／結束用途；確認前保留原設定。</p>
                <Button type="button" onClick={() => setPending(null)}>
                  保留原設定
                </Button>
                <Button
                  type="button"
                  onClick={() => {
                    update(i, {
                      field_type: pending.type,
                      unit: null,
                      time_role: null,
                    })
                    setPending(null)
                  }}
                >
                  確認切換並清除
                </Button>
              </div>
            )}
            {field.field_type === 'number' && (
              <Field id={`${id}-unit`} label="單位" required>
                <Input
                  value={field.unit ?? ''}
                  onChange={(e) => update(i, { unit: e.target.value })}
                />
              </Field>
            )}
            {field.field_type === 'datetime' && (
              <label htmlFor={`${id}-role`}>
                日期用途（選填）
                <select
                  id={`${id}-role`}
                  value={field.time_role ?? ''}
                  onChange={(e) =>
                    update(i, {
                      time_role: e.target.value
                        ? (e.target.value as 'START' | 'END')
                        : null,
                    })
                  }
                >
                  <option value="">一般日期時間</option>
                  <option value="START">開始</option>
                  <option value="END">結束</option>
                </select>
              </label>
            )}
            <label className="checklist-optional">
              <input
                type="checkbox"
                checked={field.required === false}
                onChange={(e) => update(i, { required: !e.target.checked })}
              />
              選填
            </label>
            <Button
              type="button"
              disabled={bound}
              aria-describedby={bound ? `${id}-bound` : undefined}
              onClick={() =>
                onChange({
                  ...row,
                  fields: row.fields.filter((_, position) => position !== i),
                })
              }
            >
              移除實測欄
            </Button>
            {bound && (
              <small id={`${id}-bound`}>
                此欄用於數值標準；先改成不設標準或文字標準，才可移除。
              </small>
            )}
          </div>
        )
      })}
      <Button
        type="button"
        onClick={() =>
          onChange({
            ...row,
            fields: [
              ...row.fields,
              newField(row.fields.length ? '' : row.title),
            ],
          })
        }
      >
        ＋ 新增實測欄
      </Button>
      {row.judgment === 'numeric' &&
        row.fields.filter((field) => field.field_type === 'number').length >
          1 && (
          <label htmlFor={`${base}-binding`}>
            數值標準對應的實測欄
            <select
              id={`${base}-binding`}
              value={row.boundField}
              onChange={(e) =>
                onChange({
                  ...row,
                  boundField: e.target.value,
                  unit:
                    row.fields.find(
                      (field) => field.client_id === e.target.value,
                    )?.unit ?? '',
                })
              }
            >
              {row.fields
                .filter((field) => field.field_type === 'number')
                .map((field) => (
                  <option key={field.client_id} value={field.client_id}>
                    {field.name || '未命名欄位'}
                  </option>
                ))}
            </select>
          </label>
        )}
    </section>
  )
}
