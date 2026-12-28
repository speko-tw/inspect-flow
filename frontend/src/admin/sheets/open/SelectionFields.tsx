import { useState } from 'react'
import { Link } from 'react-router'
import { Button, ChipFilter, Field, Input } from '../../../components'
import { Notice } from '../../../ui/Notice'
import { ChoiceName } from './OpenFields'
import { checklistTypeHint, selectChecklist, type OpenForm } from './openForm'
import type { useOpenSheet } from './useOpenSheet'
import styles from './open.module.css'

/** 檢查表與位置直接選，不用先打開選單，維持 R99 的開單操作數。 */
export function ChecklistLocationFields({
  part,
  data,
  errors,
  change,
  onSystemChange = () => {},
  canApplyTemplates,
  onDialog,
}: {
  part: 'checklist' | 'locations' | 'quantity'
  data: ReturnType<typeof useOpenSheet>
  errors: Record<string, string>
  change: (next: Partial<OpenForm>) => void
  onSystemChange?: () => void
  /** 沒有套用範本權限就不給入口，避免一定失敗的操作。 */
  canApplyTemplates: boolean
  onDialog: (dialog: 'zone' | 'template') => void
}) {
  const { form } = data
  const [showAll, setShowAll] = useState(false)
  const [search, setSearch] = useState('')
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
        {!matching && (
          <p className="field-hint">這個專案還沒有「{label}」的檢查表</p>
        )}
        {checklistTypeHint(form, data.checklists) && (
          <Notice variant="info" autoReveal={false}>
            {checklistTypeHint(form, data.checklists)}
          </Notice>
        )}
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
          <div className={`${styles.options} tpl-option-buttons`}>
            {visibleChecklists.map((item) => (
              <label className="tpl-radio-option" key={item.id}>
                <input
                  type="radio"
                  name="checklist"
                  value={item.id}
                  checked={form.checklist_id === item.id}
                  onChange={() => {
                    onSystemChange()
                    change(selectChecklist(form, item))
                  }}
                />
                <span className="tpl-option-mark" aria-hidden="true">
                  ✓
                </span>
                <span className={styles.optionText}>
                  <ChoiceName className="card-name">{item.title}</ChoiceName>
                  <span className="meta-data">
                    {item.point_count} 個檢查項目
                    {item.last_used_at ? ' · 最近用過' : ''}
                  </span>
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
        <div className={styles.choiceActions}>
          {canApplyTemplates && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => onDialog('template')}
            >
              從檢查表範本挑一份
            </Button>
          )}
          <Link
            className="btn btn-secondary"
            to={`/projects/${data.projectId}/checklists/new`}
          >
            自己建立新的檢查表
          </Link>
        </div>
        {data.checklists.some(
          (item) =>
            item.inspection_type &&
            item.inspection_type !== form.inspection_type,
        ) && (
          <label className={styles.compactCheck}>
            <input
              type="checkbox"
              checked={showAll}
              onChange={(event) => setShowAll(event.target.checked)}
            />
            <span>顯示其他類型的檢查表</span>
          </label>
        )}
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
          <fieldset
            className={styles.group}
            id="open-locations"
            tabIndex={-1}
            aria-invalid={!!errors.locations || undefined}
            aria-describedby={errors.locations ? 'locations-error' : undefined}
          >
            <legend>
              位置{form.inspection_type === 'BUILD' ? '（必填）' : '（選填）'}
              <span className={`field-hint ${styles.legendHint}`}>
                可多選，每個位置各開一張查驗單。
              </span>
            </legend>
            {data.zones.length > 24 && (
              <div className={styles.locationTools}>
                <Input
                  aria-label="搜尋位置"
                  placeholder="搜尋位置"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
                {!showAll && (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setShowAll(true)}
                  >
                    顯示全部
                  </Button>
                )}
              </div>
            )}
            {data.zones.length > 0 && (
              <ChipFilter
                label="位置"
                mode="multi"
                wrap
                options={[...data.zones]
                  .sort(
                    (a, b) =>
                      (a.floor ?? '').localeCompare(b.floor ?? '', 'zh-Hant', {
                        numeric: true,
                      }) || a.name.localeCompare(b.name, 'zh-Hant'),
                  )
                  .filter(
                    (zone) =>
                      !search ||
                      `${zone.floor ?? ''} ${zone.name}`
                        .toLowerCase()
                        .includes(search.toLowerCase()),
                  )
                  .slice(0, showAll || search ? undefined : 24)
                  .map((zone) => ({ value: zone.id, label: zone.name }))}
                values={selected.map((location) => location.zone_id ?? '')}
                onChange={(ids) => {
                  const next = ids.map(
                    (id) =>
                      selected.find((location) => location.zone_id === id) ?? {
                        zone_id: id,
                        received_qty: undefined,
                      },
                  )
                  // 第一個選上的位置帶入已填的數量，其餘位置各自填。
                  if (!selected.length && next.length)
                    next[0] = {
                      ...next[0],
                      received_qty: form.locations[0]?.received_qty,
                    }
                  change({ locations: next })
                }}
              />
            )}
            {!data.zones.length && (
              <p className="field-hint">
                {form.inspection_type === 'BUILD'
                  ? '還沒有位置，請先新增。'
                  : '還沒有位置，可新增或略過。'}
              </p>
            )}
            {errors.locations && (
              <p id="locations-error" className={styles.error}>
                {errors.locations}
              </p>
            )}
          </fieldset>
          <Button
            className={styles.addLocation}
            type="button"
            aria-label="新增位置"
            variant="secondary"
            onClick={() => onDialog('zone')}
          >
            ＋ 新增位置
          </Button>
        </>
      )}
      {part === 'quantity' && form.inspection_type === 'INTAKE' && (
        <>
          {(selected.length > 1 ? locations : locations.slice(0, 1)).map(
            (location, index) => (
              <div
                className={styles.quantity}
                key={location.zone_id ?? 'none'}
              >
                <Field
                  id={`open-qty-${index}`}
                  label={`${selected.length > 1 ? data.zones.find((zone) => zone.id === location.zone_id)?.name : '進貨數量'}（選填）`}
                  error={errors[`qty-${index}`]}
                >
                  <Input
                    inputMode="decimal"
                    value={location.received_qty ?? ''}
                    onChange={(e) =>
                      change({
                        locations: locations.map((entry, i) =>
                          i === index
                            ? {
                                ...entry,
                                received_qty: e.target.value || null,
                              }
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
                ) : form.received_qty_unit ? (
                  <p className="meta-data">單位：{form.received_qty_unit}</p>
                ) : null}
              </div>
            ),
          )}
          <p className="field-hint">
            {selected.length > 1
              ? '每個位置各填數量，單位共用；不印在報告上'
              : '進貨統計用，不印在報告；多種材料各開一張'}
          </p>
        </>
      )}
    </div>
  )
}
