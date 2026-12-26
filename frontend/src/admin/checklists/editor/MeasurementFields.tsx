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
  onMove,
  canMoveUp,
  canMoveDown,
}: {
  row: EditorRow
  index: number
  errors: Record<string, string>
  onChange: (row: EditorRow) => void
  onMove: (direction: number) => void
  canMoveUp: boolean
  canMoveDown: boolean
}) {
  const [expanded, setExpanded] = useState(false)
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
      <div className="checklist-row-heading">
        <Button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          實測欄（{row.fields.length}）{expanded ? ' 收起' : ' 設定'}
        </Button>
        <div className="checklist-actions" aria-label="檢查項目排序">
          <Button
            type="button"
            disabled={!canMoveUp}
            onClick={() => onMove(-1)}
          >
            上移
          </Button>
          <Button
            type="button"
            disabled={!canMoveDown}
            onClick={() => onMove(1)}
          >
            下移
          </Button>
        </div>
      </div>
      {expanded && (
        <>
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
                  型別
                  <select
                    id={`${id}-type`}
                    value={field.field_type}
                    disabled={bound}
                    onChange={(e) =>
                      update(i, {
                        field_type: e.target
                          .value as MeasurementFieldIn['field_type'],
                        unit: null,
                        time_role: null,
                      })
                    }
                  >
                    <option value="text">文字</option>
                    <option value="number">數值</option>
                    <option value="datetime">日期時間</option>
                  </select>
                </label>
                {field.field_type === 'number' && (
                  <Field id={`${id}-unit`} label="單位" required>
                    <Input
                      value={bound ? row.unit : (field.unit ?? '')}
                      onChange={(e) =>
                        bound
                          ? onChange({ ...row, unit: e.target.value })
                          : update(i, { unit: e.target.value })
                      }
                    />
                  </Field>
                )}
                {field.field_type === 'datetime' && (
                  <label htmlFor={`${id}-role`}>
                    起訖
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
                    onChange={(e) =>
                      update(i, { required: !e.target.checked })
                    }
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
                      fields: row.fields.filter(
                        (_, position) => position !== i,
                      ),
                    })
                  }
                >
                  移除實測欄
                </Button>
                {bound && (
                  <small id={`${id}-bound`}>
                    此欄用於數值標準；改成無或文字判定後才可移除。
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
            row.fields.filter((field) => field.field_type === 'number')
              .length > 1 && (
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
        </>
      )}
    </section>
  )
}
