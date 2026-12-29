import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import {
  Button,
  ChipFilter,
  Input,
  SheetStatusBadge,
} from '../../../components'
import type {
  BatchItem,
  ChecklistOut,
  DuplicateMatch,
  ZoneItem,
} from '../../../sheets'
import { Notice } from '../../../ui/Notice'
import { checklistTypeHint, type OpenForm } from '../open/openForm'
import type { Assignee } from '../open/useOpenSheet'
import {
  type ManyRow,
  NO_ZONE,
  type RowErrors,
  sharedZoneIds,
  sheetsOf,
  zoneList,
  zoneSummary,
} from './manyForm'
import styles from './openMany.module.css'

const NO_ERRORS: RowErrors = {}

export type ManyLists = {
  zones: ZoneItem[]
  batches: BatchItem[]
  assignees: Assignee[]
  checklists: ChecklistOut[]
}

type Props = {
  rows: ManyRow[]
  shared: OpenForm
  lists: ManyLists
  projectId: string
  errors: Record<string, RowErrors>
  /** 逐列的重複提醒（只提醒，不擋送出）。 */
  duplicates: Record<string, DuplicateMatch[]>
  onDismissDuplicate: (rowId: string) => void
  /** 整張表的錯誤（例如超過 50 張、沒有任何一列）。 */
  listError?: string
  onChange: (update: (previous: ManyRow[]) => ManyRow[]) => void
}

type ItemProps = {
  row: ManyRow
  index: number
  shared: OpenForm
  lists: ManyLists
  sortedZones: ZoneItem[]
  projectId: string
  own: RowErrors
  duplicates: DuplicateMatch[] | undefined
  rowCount: number
  pointerActive: { current: boolean }
  pointerTarget: { current: Node | null }
  pendingBlurRows: { current: Set<string> }
  onSet: (id: string, patch: Partial<ManyRow>) => void
  onRemove: (row: ManyRow, index: number) => void
  onDismissDuplicate: (rowId: string) => void
}

/** 時間：到分鐘。 */
function minutes(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
}

/**
 * 一列（一張）：電腦是表格的一列，手機是一張卡片。用 memo：輸入某一列的
 * 文字時只重畫那一列，50 列也不卡。
 */
const ManyRowItem = memo(function ManyRowItem({
  row,
  index,
  shared,
  lists,
  sortedZones,
  projectId,
  own,
  duplicates,
  rowCount,
  pointerActive,
  pointerTarget,
  pendingBlurRows,
  onSet,
  onRemove,
  onDismissDuplicate,
}: ItemProps) {
  const intake = shared.inspection_type === 'INTAKE'
  const bad = Object.keys(own).length > 0
  const invalid = (key: string) => (own[key] ? true : undefined)
  const zoneName = (id: string) =>
    lists.zones.find((zone) => zone.id === id)?.name ?? ''
  const sharedChecklist = lists.checklists.find(
    (item) => item.id === shared.checklist_id,
  )
  const selectedChecklist = row.checklist_id
    ? lists.checklists.find((item) => item.id === row.checklist_id)
    : sharedChecklist
  const checklistHintId = `many-checklist-${row.id}-hint`
  const mismatch = checklistTypeHint(
    { ...shared, checklist_id: row.checklist_id ?? shared.checklist_id },
    lists.checklists,
  )
  const sharedAssignee = lists.assignees.find(
    (person) => person.id === shared.assignee_id,
  )
  const sharedNames = sharedZoneIds(shared).map(zoneName).filter(Boolean)
  const ownNames = row.zone_ids.map(zoneName).filter(Boolean)
  const reused = !ownNames.length && sharedNames.length > 0
  const names = ownNames.length ? ownNames : sharedNames
  const summary = names.length
    ? `${reused ? '沿用：' : ''}${zoneSummary(names)}`
    : ''
  const count = sheetsOf(shared, row)
  const collapsed = row.collapsed && !bad && !!row.name.trim()
  const hasQuantity =
    intake &&
    (Object.values(row.qty).some((value) => value.trim() !== '') ||
      row.received_qty_unit.trim() !== '')
  const hasMoreError = Object.keys(own).some(
    (key) =>
      ['assignee_id', 'checklist_id', 'received_qty_unit'].includes(key) ||
      key.startsWith('qty-'),
  )
  const forcedOpen = hasQuantity || hasMoreError
  const moreOpen = row.more || forcedOpen
  const panel = `many-zones-${row.id}`
  const assigneeText = row.assignee_id
    ? (lists.assignees.find((person) => person.id === row.assignee_id)
        ?.name_zh ?? '已另選')
    : `沿用${
        sharedAssignee
          ? `（${sharedAssignee.name_zh ?? sharedAssignee.username}）`
          : ''
      }`
  const checklistText = row.checklist_id
    ? (lists.checklists.find((item) => item.id === row.checklist_id)?.title ??
      '已另選')
    : '沿用'
  const zonesOfRow = zoneList(shared, row)
  const tagCell = (
    <label className={styles.cell}>
      <span className={styles.cellLabel}>
        {intake ? '送貨單號（選填）' : '批次（選填）'}
      </span>
      {intake ? (
        <Input
          aria-label={`第 ${index + 1} 列 送貨單號`}
          value={row.tag}
          onChange={(event) => onSet(row.id, { tag: event.target.value })}
        />
      ) : row.new_batch ? (
        <span className={styles.newBatch}>將新增批次「{row.new_batch}」</span>
      ) : (
        <select
          aria-label={`第 ${index + 1} 列 批次`}
          value={row.tag}
          onChange={(event) => onSet(row.id, { tag: event.target.value })}
        >
          <option value="">不指定</option>
          {lists.batches.map((batch) => (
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
      onBlur={(event) => {
        // 手機：離開這張且已填名稱，就自動收成一行。
        if (
          pointerTarget.current &&
          event.currentTarget.contains(pointerTarget.current)
        )
          return
        if (
          event.currentTarget.contains(event.relatedTarget as Node) ||
          !row.name.trim() ||
          row.collapsed
        )
          return
        if (pointerActive.current) {
          // 跨列按住期間先記錄，等 pointerup 後 click 有機會完成再收合。
          pendingBlurRows.current.add(row.id)
        } else onSet(row.id, { collapsed: true })
      }}
    >
      <span className={styles.number}>
        <span className={styles.cardTitle}>
          {row.name.trim() ? `第 ${index + 1} 張` : '新增查驗單'}
        </span>
        <span className={styles.numberOnly} aria-hidden="true">
          {row.name.trim() ? index + 1 : '新增'}
        </span>
      </span>
      <button
        type="button"
        className={styles.summary}
        aria-label={`展開第 ${index + 1} 張`}
        // 展開會隱藏此鈕；這次失焦不是離列，不能交給父列再次收合。
        onBlur={(event) => event.stopPropagation()}
        onClick={() => onSet(row.id, { collapsed: false })}
      >
        <span className={`${styles.summaryName} card-name`}>
          {`${index + 1}. ${row.name.trim()}`}
        </span>
        <span className={styles.summaryMeta}>
          {`${summary || '未選位置'}｜${count} 張`}
        </span>
      </button>
      <label className={`${styles.cell} ${styles.wide}`}>
        <span className={styles.cellLabel}>分項名稱</span>
        <Input
          aria-label={`第 ${index + 1} 列 分項名稱`}
          aria-invalid={invalid('name')}
          value={row.name}
          onChange={(event) =>
            onSet(row.id, { name: event.target.value, collapsed: false })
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
          aria-label={`第 ${index + 1} 列 位置：${summary || '選位置'}`}
          aria-expanded={row.open}
          aria-controls={panel}
          aria-invalid={invalid('locations')}
          className={styles.zoneButton}
          onClick={() => onSet(row.id, { open: !row.open })}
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
          aria-controls={`many-more-${row.id}`}
          disabled={forcedOpen}
          onClick={() => onSet(row.id, { more: !moreOpen })}
        >
          {forcedOpen
            ? hasQuantity
              ? '其他設定（已有資料）'
              : '其他設定（有欄位待修正）'
            : `其他設定 ${moreOpen ? '▴' : '▾'}`}
        </button>
        {!moreOpen && (
          <p className={`${styles.moreSummary} meta-data`}>
            {`派給：${assigneeText}｜檢查表：${checklistText}`}
            {intake && <span>｜進貨數量與單位：按「其他設定」修改</span>}
          </p>
        )}
        <div
          className={styles.moreBody}
          data-open={moreOpen || undefined}
          id={`many-more-${row.id}`}
        >
          {!intake && tagCell}
          <label className={styles.cell}>
            <span className={styles.cellLabel}>派給</span>
            <select
              aria-label={`第 ${index + 1} 列 派給`}
              aria-invalid={invalid('assignee_id')}
              value={row.assignee_id ?? ''}
              onChange={(event) =>
                onSet(row.id, { assignee_id: event.target.value || null })
              }
            >
              <option value="">
                沿用
                {sharedAssignee
                  ? `（${sharedAssignee.name_zh ?? sharedAssignee.username}）`
                  : ''}
              </option>
              {lists.assignees.map((person) => (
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
              aria-describedby={checklistHintId}
              aria-invalid={invalid('checklist_id')}
              value={row.checklist_id ?? ''}
              onChange={(event) =>
                onSet(row.id, { checklist_id: event.target.value || null })
              }
            >
              <option value="">沿用共用</option>
              {lists.checklists
                .filter(
                  (item) =>
                    item.id === row.checklist_id ||
                    item.inspection_type === shared.inspection_type ||
                    item.inspection_type === null,
                )
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                  </option>
                ))}
            </select>
            <span id={checklistHintId} className="meta-data">
              {selectedChecklist?.title ?? '請先選檢查表'}
              {mismatch && <span className="field-hint">{mismatch}</span>}
            </span>
            {own.checklist_id && (
              <span className={styles.error}>{own.checklist_id}</span>
            )}
          </label>
        </div>
      </div>
      <div className={`${styles.cell} ${styles.deleteCell}`}>
        {intake && (
          <Button
            type="button"
            variant="secondary"
            className={styles.desktopQuantity}
            aria-label={`第 ${index + 1} 列 進貨數量與單位`}
            aria-expanded={moreOpen}
            aria-controls={`many-quantity-${row.id}`}
            disabled={forcedOpen}
            onClick={() => onSet(row.id, { more: !moreOpen })}
          >
            {forcedOpen
              ? hasQuantity
                ? '數量已填'
                : '有欄位待修正'
              : `數量 ${moreOpen ? '▴' : '▾'}`}
          </Button>
        )}
        <Button
          type="button"
          variant="secondary"
          aria-label={`刪除第 ${index + 1} 列`}
          disabled={rowCount === 1}
          onClick={() => onRemove(row, index)}
        >
          刪除
        </Button>
      </div>
      {intake && (
        <div className={styles.qtyBlock} id={`many-quantity-${row.id}`}>
          {zonesOfRow.map((zoneId, at, all) => {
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
                    onSet(row.id, {
                      qty: {
                        ...row.qty,
                        [zoneId ?? NO_ZONE]: event.target.value,
                      },
                    })
                  }
                />
                {own[`qty-${at}`] && (
                  <span className={styles.error}>{own[`qty-${at}`]}</span>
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
                onSet(row.id, { received_qty_unit: event.target.value })
              }
            />
            {own.received_qty_unit && (
              <span className={styles.error}>{own.received_qty_unit}</span>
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
            onChange={(ids) => onSet(row.id, { zone_ids: ids })}
          />
        </div>
      )}
      {duplicates && duplicates.length > 0 && (
        <div className={styles.duplicate}>
          <Notice variant="warning" autoReveal={false}>
            <span className={styles.noticeLine}>
              第 {index + 1}{' '}
              列：已有同名同位置、還沒做完的單，請先看是不是同一張。
            </span>
            {duplicates.slice(0, 3).map((match) => (
              <span className={styles.noticeLine} key={match.id}>
                {row.name.trim()}｜
                <SheetStatusBadge
                  status={
                    match.status === 'CANCELLED' ? 'VOIDED' : match.status
                  }
                />
                ｜{minutes(match.created_at)}
                {match.assignee_name ? `｜派給 ${match.assignee_name}` : ''}｜
                <Link to={`/projects/${projectId}/sheets/${match.id}`}>
                  看那張單
                </Link>
              </span>
            ))}
            <Button
              type="button"
              variant="secondary"
              onClick={() => onDismissDuplicate(row.id)}
            >
              關閉這則提醒
            </Button>
          </Notice>
        </div>
      )}
    </li>
  )
})

/**
 * 要開的單：電腦是一列一張的表格，手機是一張一張的卡片，同一份標記。
 * 位置選單在該列下方展開，不擠開旁邊的欄位。手機的卡片預設只顯示名稱、
 * 位置、（進料）送貨單號；其他收進「其他設定」，填好離開後自動收成一行。
 */
export function ManyRows({
  rows,
  shared,
  lists,
  projectId,
  errors,
  duplicates,
  onDismissDuplicate,
  listError,
  onChange,
}: Props) {
  const [deleted, setDeleted] = useState<{
    row: ManyRow
    index: number
  } | null>(null)
  const pointerActive = useRef(false)
  const pointerTarget = useRef<Node | null>(null)
  const pointerSequence = useRef(0)
  const pendingBlurRows = useRef(new Set<string>())
  const intake = shared.inspection_type === 'INTAKE'
  const sortedZones = useMemo(
    () =>
      [...lists.zones].sort(
        (a, b) =>
          (a.floor ?? '').localeCompare(b.floor ?? '', 'zh-Hant', {
            numeric: true,
          }) || a.name.localeCompare(b.name, 'zh-Hant'),
      ),
    [lists.zones],
  )
  const onSet = useCallback(
    (id: string, patch: Partial<ManyRow>) =>
      onChange((previous) =>
        previous.map((row) => (row.id === id ? { ...row, ...patch } : row)),
      ),
    [onChange],
  )
  const finishPointer = useCallback(() => {
    pointerActive.current = false
    pointerTarget.current = null
    const pending = [...pendingBlurRows.current]
    pendingBlurRows.current.clear()
    pending.forEach((id) => onSet(id, { collapsed: true }))
  }, [onSet])
  useEffect(() => {
    const clear = () => {
      pointerSequence.current += 1
      finishPointer()
    }
    document.addEventListener('pointerdown', clear, true)
    document.addEventListener('keydown', clear, true)
    return () => {
      document.removeEventListener('pointerdown', clear, true)
      document.removeEventListener('keydown', clear, true)
    }
  }, [finishPointer])
  const onRemove = useCallback(
    (row: ManyRow, index: number) => {
      setDeleted({ row, index })
      onChange((previous) => previous.filter((item) => item.id !== row.id))
    },
    [onChange],
  )
  return (
    <div
      className={styles.rows}
      onPointerDownCapture={(event) => {
        pointerSequence.current += 1
        pointerActive.current = true
        pointerTarget.current = event.target as Node
      }}
      onPointerUpCapture={() => {
        const sequence = pointerSequence.current
        window.requestAnimationFrame(() => {
          if (pointerSequence.current !== sequence) return
          finishPointer()
        })
      }}
      onPointerCancelCapture={() => {
        pointerSequence.current += 1
        finishPointer()
      }}
    >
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
        {rows.map((row, index) => (
          <ManyRowItem
            key={row.id}
            row={row}
            index={index}
            shared={shared}
            lists={lists}
            sortedZones={sortedZones}
            projectId={projectId}
            own={errors[row.id] ?? NO_ERRORS}
            duplicates={duplicates[row.id]}
            rowCount={rows.length}
            pointerActive={pointerActive}
            pointerTarget={pointerTarget}
            pendingBlurRows={pendingBlurRows}
            onSet={onSet}
            onRemove={onRemove}
            onDismissDuplicate={onDismissDuplicate}
          />
        ))}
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
