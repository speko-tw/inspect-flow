import { Button, ChipFilter, Input } from '../../../components'
import { Notice } from '../../../ui/Notice'
import type { OpenForm } from '../open/openForm'
import type { useOpenSheet } from '../open/useOpenSheet'
import { type ManyRow, type RowErrors, sheetsOf } from './manyForm'
import styles from './openMany.module.css'

type Props = {
  rows: ManyRow[]
  shared: OpenForm
  data: ReturnType<typeof useOpenSheet>
  errors: Record<string, RowErrors>
  /** 整張表的錯誤（例如超過 50 張、沒有任何一列）。 */
  listError?: string
  onChange: (update: (previous: ManyRow[]) => ManyRow[]) => void
}

/**
 * 要開的單：電腦是一列一張的表格，手機是一張一張的卡片，同一份標記。
 * 位置選單在該列下方展開，不擠開旁邊的欄位。
 */
export function ManyRows({
  rows,
  shared,
  data,
  errors,
  listError,
  onChange,
}: Props) {
  const intake = shared.inspection_type === 'INTAKE'
  const zoneName = (id: string) =>
    data.zones.find((zone) => zone.id === id)?.name ?? ''
  const sharedChecklist = data.checklists.find(
    (item) => item.id === shared.checklist_id,
  )
  const sharedAssignee = data.assignees.find(
    (person) => person.id === shared.assignee_id,
  )
  const checklists = data.checklists.filter(
    (item) =>
      item.inspection_type === shared.inspection_type ||
      item.inspection_type === null,
  )
  const sortedZones = [...data.zones].sort(
    (a, b) =>
      (a.floor ?? '').localeCompare(b.floor ?? '', 'zh-Hant', {
        numeric: true,
      }) || a.name.localeCompare(b.name, 'zh-Hant'),
  )
  const set = (id: string, patch: Partial<ManyRow>) =>
    onChange((previous) =>
      previous.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    )

  return (
    <div className={styles.rows}>
      {listError && <Notice variant="error">{listError}</Notice>}
      <div className={styles.head} aria-hidden="true">
        <span>#</span>
        <span>分項名稱</span>
        <span>位置</span>
        <span>{intake ? '送貨單號' : '批次'}</span>
        <span>派給</span>
        <span>檢查表</span>
        <span />
      </div>
      <ol className={styles.list}>
        {rows.map((row, index) => {
          const own = errors[row.id] ?? {}
          const invalid = (key: string) => (own[key] ? true : undefined)
          const summary = row.zone_ids.map(zoneName).filter(Boolean).join('、')
          const panel = `many-zones-${row.id}`
          return (
            <li
              className={styles.row}
              data-bad={Object.keys(own).length ? true : undefined}
              key={row.id}
            >
              <span className={`${styles.number} ${styles.wide}`}>
                <span className={styles.cardTitle}>第 {index + 1} 張</span>
                <span className={styles.numberOnly} aria-hidden="true">
                  {index + 1}
                </span>
              </span>
              <label className={`${styles.cell} ${styles.wide}`}>
                <span className={styles.cellLabel}>分項名稱</span>
                <Input
                  aria-label={`第 ${index + 1} 列 分項名稱`}
                  aria-invalid={invalid('name')}
                  value={row.name}
                  onChange={(event) =>
                    set(row.id, { name: event.target.value })
                  }
                />
                {own.name && <span className={styles.error}>{own.name}</span>}
              </label>
              <div className={`${styles.cell} ${styles.wide}`}>
                <span className={styles.cellLabel}>
                  位置{shared.inspection_type === 'BUILD' ? '（必填）' : ''}
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  aria-expanded={row.open}
                  aria-controls={panel}
                  aria-invalid={invalid('locations')}
                  className={styles.zoneButton}
                  onClick={() => set(row.id, { open: !row.open })}
                >
                  {summary || '選位置'}
                </Button>
                {own.locations && (
                  <span className={styles.error}>{own.locations}</span>
                )}
              </div>
              <label className={styles.cell}>
                <span className={styles.cellLabel}>
                  {intake ? '送貨單號（選填）' : '批次（選填）'}
                </span>
                {intake ? (
                  <Input
                    aria-label={`第 ${index + 1} 列 送貨單號`}
                    value={row.tag}
                    onChange={(event) =>
                      set(row.id, { tag: event.target.value })
                    }
                  />
                ) : (
                  <select
                    aria-label={`第 ${index + 1} 列 批次`}
                    value={row.tag}
                    onChange={(event) =>
                      set(row.id, { tag: event.target.value })
                    }
                  >
                    <option value="">不指定</option>
                    {data.batches.map((batch) => (
                      <option key={batch.id} value={batch.id}>
                        {batch.name}
                      </option>
                    ))}
                  </select>
                )}
              </label>
              <label className={styles.cell}>
                <span className={styles.cellLabel}>派給</span>
                <select
                  aria-label={`第 ${index + 1} 列 派給`}
                  aria-invalid={invalid('assignee_id')}
                  value={row.assignee_id ?? ''}
                  onChange={(event) =>
                    set(row.id, { assignee_id: event.target.value || null })
                  }
                >
                  <option value="">
                    沿用
                    {sharedAssignee
                      ? `（${sharedAssignee.name_zh ?? sharedAssignee.username}）`
                      : ''}
                  </option>
                  {data.assignees.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.name_zh ?? person.username}
                    </option>
                  ))}
                </select>
                {own.assignee_id && (
                  <span className={styles.error}>{own.assignee_id}</span>
                )}
              </label>
              <label className={`${styles.cell} ${styles.wide}`}>
                <span className={styles.cellLabel}>檢查表</span>
                <select
                  aria-label={`第 ${index + 1} 列 檢查表`}
                  aria-invalid={invalid('checklist_id')}
                  value={row.checklist_id ?? ''}
                  onChange={(event) =>
                    set(row.id, { checklist_id: event.target.value || null })
                  }
                >
                  <option value="">
                    沿用{sharedChecklist ? `（${sharedChecklist.title}）` : ''}
                  </option>
                  {checklists.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title}
                    </option>
                  ))}
                </select>
                {own.checklist_id && (
                  <span className={styles.error}>{own.checklist_id}</span>
                )}
              </label>
              <div className={`${styles.cell} ${styles.wide}`}>
                <Button
                  type="button"
                  variant="secondary"
                  aria-label={`刪除第 ${index + 1} 列`}
                  disabled={rows.length === 1}
                  onClick={() =>
                    onChange((previous) =>
                      previous.filter((item) => item.id !== row.id),
                    )
                  }
                >
                  刪除
                </Button>
              </div>
              {row.open && (
                <div className={styles.expand} id={panel}>
                  <ChipFilter
                    label={`第 ${index + 1} 列 位置`}
                    mode="multi"
                    wrap
                    options={sortedZones.map((zone) => ({
                      value: zone.id,
                      label: zone.name,
                    }))}
                    values={row.zone_ids}
                    onChange={(ids) => set(row.id, { zone_ids: ids })}
                  />
                  {intake && (
                    <div className={styles.pair}>
                      <label className={styles.cell}>
                        <span className={styles.cellLabel}>
                          進貨數量（選填）
                        </span>
                        <Input
                          inputMode="decimal"
                          aria-label={`第 ${index + 1} 列 進貨數量`}
                          aria-invalid={invalid('qty-0')}
                          value={row.received_qty}
                          disabled={
                            sheetsOf(row) > 1 && row.zone_ids.length > 1
                          }
                          onChange={(event) =>
                            set(row.id, { received_qty: event.target.value })
                          }
                        />
                      </label>
                      <label className={styles.cell}>
                        <span className={styles.cellLabel}>單位（選填）</span>
                        <Input
                          aria-label={`第 ${index + 1} 列 單位`}
                          value={row.received_qty_unit}
                          onChange={(event) =>
                            set(row.id, {
                              received_qty_unit: event.target.value,
                            })
                          }
                        />
                      </label>
                    </div>
                  )}
                  {own['qty-0'] && (
                    <span className={styles.error}>{own['qty-0']}</span>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ol>
      {rows.every((row) => !row.name.trim() && !row.zone_ids.length) && (
        <p className="field-hint">還沒有資料：在表格輸入，或貼上 Excel。</p>
      )}
    </div>
  )
}
