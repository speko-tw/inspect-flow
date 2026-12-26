import { useState } from 'react'
import { Link } from 'react-router'
import { Button, Field, Input } from '../../../components'
import { ChoiceName } from './OpenFields'
import { selectChecklist, type OpenForm } from './openForm'
import type { useOpenSheet } from './useOpenSheet'
import styles from './open.module.css'

/** 檢查表與位置直接選，不用先打開選單，維持 R99 的開單操作數。 */
export function ChecklistLocationFields({
  part,
  data,
  errors,
  change,
  onDialog,
}: {
  part: 'checklist' | 'locations' | 'quantity'
  data: ReturnType<typeof useOpenSheet>
  errors: Record<string, string>
  change: (next: Partial<OpenForm>) => void
  onDialog: (dialog: 'zone' | 'template') => void
}) {
  const { form } = data
  const [showAll, setShowAll] = useState(false)
  const visibleChecklists = data.checklists.filter(
    (item) =>
      showAll ||
      item.inspection_type === form.inspection_type ||
      item.inspection_type === null ||
      item.id === form.checklist_id,
  )
  if (part === 'checklist') {
    const label = { INTAKE: '進料', BUILD: '施工', TEST: '測試' }[
      form.inspection_type
    ]
    const matching = data.checklists.some(
      (item) => item.inspection_type === form.inspection_type,
    )
    return (
      <div className={styles.stack}>
        {!matching && <p>這個專案還沒有「{label}」的檢查表</p>}
        <fieldset
          className={styles.group}
          id="open-checklist_id"
          tabIndex={-1}
          aria-invalid={!!errors.checklist_id || undefined}
          aria-describedby={
            errors.checklist_id ? 'checklist-error' : undefined
          }
        >
          <legend>檢查表（選一張，必填）</legend>
          <div className={styles.options}>
            {visibleChecklists.map((item) => (
              <label className={styles.choice} key={item.id}>
                <input
                  type="radio"
                  name="checklist"
                  value={item.id}
                  checked={form.checklist_id === item.id}
                  onChange={() => data.setForm(selectChecklist(form, item))}
                />
                <span>
                  <ChoiceName>{item.title}</ChoiceName>
                  <small>
                    {item.point_count} 個檢查項目
                    {item.last_used_at ? ' · 最近用過' : ''}
                  </small>
                </span>
              </label>
            ))}
          </div>
          {errors.checklist_id && (
            <p id="checklist-error" className={styles.error}>
              {errors.checklist_id}
            </p>
          )}
        </fieldset>
        {data.checklists.some(
          (item) =>
            item.inspection_type &&
            item.inspection_type !== form.inspection_type,
        ) && (
          <label className={styles.choice}>
            <input
              type="checkbox"
              checked={showAll}
              onChange={(event) => setShowAll(event.target.checked)}
            />
            <span>顯示其他類型的檢查表</span>
          </label>
        )}
        <div className={styles.actions}>
          <Button type="button" onClick={() => onDialog('template')}>
            從檢查表範本挑一份
          </Button>
          <Link to={`/projects/${data.projectId}/checklists/new`}>
            自己建立新的檢查表
          </Link>
        </div>
      </div>
    )
  }
  const selected = form.locations.filter((location) => location.zone_id)
  const locations = selected.length
    ? selected
    : [
        {
          zone_id: null,
          received_qty: form.locations[0]?.received_qty,
        },
      ]
  return (
    <div className={styles.stack}>
      {part === 'locations' && (
        <>
          <p>位置可多選，每個位置各開一張查驗單。</p>
          <p className={styles.previewText}>
            位置由專案工程師或經理建立一次，之後整個專案共用。
          </p>
          <fieldset
            className={styles.group}
            id="open-locations"
            tabIndex={-1}
            aria-invalid={!!errors.locations || undefined}
            aria-describedby={errors.locations ? 'locations-error' : undefined}
          >
            <legend>
              位置{form.inspection_type === 'BUILD' ? '（必填）' : '（選填）'}
            </legend>
            {[
              ...new Set(data.zones.map((zone) => zone.floor ?? '未設定樓層')),
            ].map((floor, floorIndex) => (
              <details
                key={floor}
                className={styles.floor}
                open={
                  floorIndex === 0 ||
                  data.zones.some(
                    (zone) =>
                      (zone.floor ?? '未設定樓層') === floor &&
                      selected.some((item) => item.zone_id === zone.id),
                  )
                }
              >
                <summary>{floor}</summary>
                <div className={`${styles.options} ${styles.locationOptions}`}>
                  {data.zones
                    .filter((zone) => (zone.floor ?? '未設定樓層') === floor)
                    .map((zone) => (
                      <label
                        className={[
                          styles.choice,
                          zone.name.length > 24 ? styles.longChoice : '',
                        ].join(' ')}
                        key={zone.id}
                      >
                        <input
                          type="checkbox"
                          aria-label={zone.name}
                          checked={selected.some(
                            (location) => location.zone_id === zone.id,
                          )}
                          onChange={(e) =>
                            change({
                              locations: e.target.checked
                                ? [
                                    ...selected,
                                    {
                                      zone_id: zone.id,
                                      received_qty: !selected.length
                                        ? form.locations[0]?.received_qty
                                        : undefined,
                                    },
                                  ]
                                : selected.filter(
                                    (location) => location.zone_id !== zone.id,
                                  ),
                            })
                          }
                        />
                        {zone.name.length > 24 ? (
                          <>
                            <span aria-hidden="true">
                              {zone.floor ?? '位置'}
                            </span>
                            <span className={styles.longLocationName}>
                              {zone.name}
                            </span>
                          </>
                        ) : (
                          <span>{zone.name}</span>
                        )}
                      </label>
                    ))}
                </div>
              </details>
            ))}
            {!data.zones.length && <p>還沒有位置，可在這裡新增。</p>}
            {!data.zones.length && form.inspection_type !== 'BUILD' && (
              <p>進料與測試可以略過位置。</p>
            )}
            {errors.locations && (
              <p id="locations-error" className={styles.error}>
                {errors.locations}
              </p>
            )}
          </fieldset>
          <Button type="button" onClick={() => onDialog('zone')}>
            新增位置
          </Button>
        </>
      )}
      {part === 'quantity' && form.inspection_type === 'INTAKE' && (
        <>
          <p>照進貨單填；數量只用在進貨統計，不印在報告上。</p>
          <p>一張進貨單有好幾種材料時，每種材料各開一張。</p>
          {locations.map((location, index) => (
            <div className={styles.quantity} key={location.zone_id ?? 'none'}>
              <Field
                id={`open-qty-${index}`}
                label={`${
                  data.zones.find((zone) => zone.id === location.zone_id)
                    ?.name ?? '進貨數量'
                }（選填）`}
                error={errors[`qty-${index}`]}
              >
                <Input
                  inputMode="decimal"
                  value={location.received_qty ?? ''}
                  onChange={(e) =>
                    change({
                      locations: locations.map((entry, i) =>
                        i === index
                          ? { ...entry, received_qty: e.target.value || null }
                          : entry,
                      ),
                    })
                  }
                />
              </Field>
              {index === 0 ? (
                <Field
                  id="open-received_qty_unit"
                  label="單位（選填）"
                  error={errors.received_qty_unit}
                  hint="各位置共用"
                >
                  <Input
                    value={form.received_qty_unit ?? ''}
                    onChange={(e) =>
                      change({
                        received_qty_unit: e.target.value,
                      })
                    }
                  />
                </Field>
              ) : (
                <p>單位：{form.received_qty_unit || '尚未填寫'}</p>
              )}
            </div>
          ))}
        </>
      )}
    </div>
  )
}
