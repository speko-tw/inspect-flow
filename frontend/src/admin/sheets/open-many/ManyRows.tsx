import { useState } from 'react'
import { Button, ChipFilter, Input } from '../../../components'
import { Notice } from '../../../ui/Notice'
import type { OpenForm } from '../open/openForm'
import type { useOpenSheet } from '../open/useOpenSheet'
import {
  type ManyRow,
  type RowErrors,
  NO_ZONE,
  sharedZoneIds,
  sheetsOf,
  zoneList,
} from './manyForm'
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
 * 位置選單在該列下方展開，不擠開旁邊的欄位。手機的卡片預設只顯示名稱、
 * 位置、（進料）送貨單號；其他收進「其他設定」，填好離開後自動收成一行。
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
  const [deleted, setDeleted] = useState<{
    row: ManyRow
    index: number
  } | null>(null)
  const zoneName = (id: string) =>
    data.zones.find((zone) => zone.id === id)?.name ?? ''
  const sharedChecklist = data.checklists.find(
    (item) => item.id === shared.checklist_id,
  )
  const sharedAssignee = data.assignees.find(
    (person) => person.id === shared.assignee_id,
  )
  const sharedZones = sharedZoneIds(shared).map(zoneName).filter(Boolean)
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
          const bad = Object.keys(own).length > 0
          const invalid = (key: string) => (own[key] ? true : undefined)
          const own_zones = row.zone_ids.map(zoneName).filter(Boolean)
          const summary = own_zones.length
            ? own_zones.join('、')
            : sharedZones.length
              ? `沿用：${sharedZones.join('、')}`
              : ''
          const count = sheetsOf(shared, row)
          const collapsed = row.collapsed && !bad && !!row.name.trim()
          const moreOpen = row.more || !!own.assignee_id || !!own.checklist_id
          const panel = `many-zones-${row.id}`
          const assigneeText = row.assignee_id
            ? (data.assignees.find((person) => person.id === row.assignee_id)
                ?.name_zh ?? '已另選')
            : `沿用${
                sharedAssignee
                  ? `（${sharedAssignee.name_zh ?? sharedAssignee.username}）`
                  : ''
              }`
          const checklistText = row.checklist_id
            ? (checklists.find((item) => item.id === row.checklist_id)
                ?.title ?? '已另選')
            : '沿用'
          const tagCell = (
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
          )
          return (
            <li
              className={styles.row}
              data-bad={bad ? true : undefined}
              data-collapsed={collapsed ? true : undefined}
              data-more={moreOpen ? true : undefined}
              key={row.id}
              onBlur={(event) => {
                // 手機：離開這張且已填名稱，就自動收成一行。
                if (
                  !event.currentTarget.contains(event.relatedTarget as Node) &&
                  row.name.trim() &&
                  !row.collapsed
                )
                  set(row.id, { collapsed: true })
              }}
            >
              <span className={styles.number}>
                <span className={styles.cardTitle}>第 {index + 1} 張</span>
                <span className={styles.numberOnly} aria-hidden="true">
                  {index + 1}
                </span>
              </span>
              <button
                type="button"
                className={styles.summary}
                aria-label={`展開第 ${index + 1} 張`}
                onClick={() => set(row.id, { collapsed: false })}
              >
                <span className={`${styles.summaryName} card-name`}>
                  {`${index + 1}. ${row.name.trim()}`}
                </span>
                <span className={styles.summaryMeta}>
                  {`${
                    own_zones.length ? '' : sharedZones.length ? '沿用：' : ''
                  }${
                    own_zones.join('、') ||
                    sharedZones.join('、') ||
                    '未選位置'
                  }｜${count} 張`}
                </span>
              </button>
              <label className={`${styles.cell} ${styles.wide}`}>
                <span className={styles.cellLabel}>分項名稱</span>
                <Input
                  aria-label={`第 ${index + 1} 列 分項名稱`}
                  aria-invalid={invalid('name')}
                  value={row.name}
                  onChange={(event) =>
                    set(row.id, { name: event.target.value, collapsed: false })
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
              {intake && tagCell}
              <div className={`${styles.more} ${styles.wide}`}>
                <button
                  type="button"
                  className={styles.moreToggle}
                  aria-expanded={moreOpen}
                  onClick={() => set(row.id, { more: !row.more })}
                >
                  其他設定 {moreOpen ? '▴' : '▾'}
                </button>
                {!moreOpen && (
                  <p className={`${styles.moreSummary} meta-data`}>
                    {`派給：${assigneeText}｜檢查表：${checklistText}`}
                  </p>
                )}
                <div
                  className={styles.moreBody}
                  data-open={moreOpen || undefined}
                >
                  {!intake && tagCell}
                  <label className={styles.cell}>
                    <span className={styles.cellLabel}>派給</span>
                    <select
                      aria-label={`第 ${index + 1} 列 派給`}
                      aria-invalid={invalid('assignee_id')}
                      value={row.assignee_id ?? ''}
                      onChange={(event) =>
                        set(row.id, {
                          assignee_id: event.target.value || null,
                        })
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
                  <label className={styles.cell}>
                    <span className={styles.cellLabel}>檢查表</span>
                    <select
                      aria-label={`第 ${index + 1} 列 檢查表`}
                      aria-invalid={invalid('checklist_id')}
                      value={row.checklist_id ?? ''}
                      onChange={(event) =>
                        set(row.id, {
                          checklist_id: event.target.value || null,
                        })
                      }
                    >
                      <option value="">
                        沿用
                        {sharedChecklist ? `（${sharedChecklist.title}）` : ''}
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
                </div>
              </div>
              <div className={`${styles.cell} ${styles.deleteCell}`}>
                <Button
                  type="button"
                  variant="secondary"
                  aria-label={`刪除第 ${index + 1} 列`}
                  disabled={rows.length === 1}
                  onClick={() => {
                    setDeleted({ row, index })
                    onChange((previous) =>
                      previous.filter((item) => item.id !== row.id),
                    )
                  }}
                >
                  刪除
                </Button>
              </div>
              {intake && (
                <div className={styles.qtyBlock}>
                  {zoneList(shared, row).map((zoneId, at, all) => {
                    const label = zoneId ? zoneName(zoneId) : ''
                    return (
                      <label className={styles.cell} key={zoneId ?? NO_ZONE}>
                        <span className={styles.cellLabel}>
                          {all.length > 1 && label
                            ? `進貨數量：${label}（選填）`
                            : '進貨數量（選填）'}
                        </span>
                        <Input
                          inputMode="decimal"
                          aria-label={
                            all.length > 1 && label
                              ? `第 ${index + 1} 列 進貨數量（${label}）`
                              : `第 ${index + 1} 列 進貨數量`
                          }
                          aria-invalid={invalid(`qty-${at}`)}
                          value={row.qty[zoneId ?? NO_ZONE] ?? ''}
                          onChange={(event) =>
                            set(row.id, {
                              qty: {
                                ...row.qty,
                                [zoneId ?? NO_ZONE]: event.target.value,
                              },
                            })
                          }
                        />
                        {own[`qty-${at}`] && (
                          <span className={styles.error}>
                            {own[`qty-${at}`]}
                          </span>
                        )}
                      </label>
                    )
                  })}
                  <label className={styles.cell}>
                    <span className={styles.cellLabel}>單位（選填）</span>
                    <Input
                      aria-label={`第 ${index + 1} 列 單位`}
                      aria-invalid={invalid('received_qty_unit')}
                      value={row.received_qty_unit}
                      onChange={(event) =>
                        set(row.id, { received_qty_unit: event.target.value })
                      }
                    />
                    {own.received_qty_unit && (
                      <span className={styles.error}>
                        {own.received_qty_unit}
                      </span>
                    )}
                  </label>
                </div>
              )}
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
                </div>
              )}
            </li>
          )
        })}
      </ol>
      {deleted && (
        <Notice variant="info" autoReveal={false}>
          已刪除第 {deleted.index + 1} 張
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              onChange((previous) => {
                const next = [...previous]
                next.splice(
                  Math.min(deleted.index, next.length),
                  0,
                  deleted.row,
                )
                return next
              })
              setDeleted(null)
            }}
          >
            復原
          </Button>
        </Notice>
      )}
      {rows.every((row) => !row.name.trim()) && (
        <p className="field-hint">還沒有資料：在表格輸入，或貼上 Excel。</p>
      )}
    </div>
  )
}
