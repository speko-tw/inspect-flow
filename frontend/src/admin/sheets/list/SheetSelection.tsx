import type { Dispatch, SetStateAction } from 'react'
import { Button, RowActions } from '../../../components'
import type { Sheet, SheetStats } from '../../../sheets'
import { useWideSheetLayout } from '../../../ui/useWideSheetLayout'
import { selectableKind } from '../sheetFacts'

/** 批次操作說明與全選同列，草稿資訊依可見權限顯示。 */
export default function SheetSelection({
  rows,
  stats,
  selected,
  setSelected,
  compact = false,
}: {
  rows: Sheet[]
  stats: SheetStats | null
  selected: Map<string, Sheet>
  setSelected: Dispatch<SetStateAction<Map<string, Sheet>>>
  /** 手機：只放全選按鈕（併進篩選那一列），說明只留給輔助科技。 */
  compact?: boolean
}) {
  const wide = useWideSheetLayout()
  if (compact) {
    if (!rows.some((s) => selectableKind(s))) return null
    return (
      <div className="sheet-toolbar-actions">
        <p className="visually-hidden">{helpText(rows, stats, selected)}</p>
        <SelectionButtons
          rows={rows}
          selected={selected}
          setSelected={setSelected}
        />
      </div>
    )
  }
  return (
    <div className="sheet-selection-row">
      {rows.some((s) => selectableKind(s)) && (
        <details
          className="sheet-selection-explanation"
          open={wide || undefined}
        >
          <summary>可以勾選多張一起處理</summary>
          <p className="sheet-selection-help text-note">
            {helpText(rows, stats, selected)}
          </p>
        </details>
      )}
      {rows.some((s) => selectableKind(s)) && (
        <SelectionButtons
          rows={rows}
          selected={selected}
          setSelected={setSelected}
        />
      )}
    </div>
  )
}

function helpText(
  rows: Sheet[],
  stats: SheetStats | null,
  selected: Map<string, Sheet>,
): string {
  const count = (kind: string) =>
    rows.filter((s) => selectableKind(s) === kind).length
  const hasVisibleDraft = rows.some((sheet) => sheet.status === 'DRAFT')
  const hasSelectedDraft = [...selected.values()].some(
    (sheet) => selectableKind(sheet) === 'dispatch',
  )
  const hasSelectedCompleted = [...selected.values()].some(
    (sheet) => selectableKind(sheet) === 'report',
  )
  return (
    '可以勾選多張一起處理：' +
    (stats?.by_view.DRAFT != null
      ? `草稿一起派出（${count('dispatch')}張可勾）；`
      : '') +
    `已完成、還沒收進報告的一起做成報告（${count('report')}張可勾）。` +
    (hasVisibleDraft && hasSelectedDraft && hasSelectedCompleted
      ? '混選時，派出只處理草稿；報告只收錄已完成的單。'
      : '')
  )
}

function SelectionButtons({
  rows,
  selected,
  setSelected,
}: {
  rows: Sheet[]
  selected: Map<string, Sheet>
  setSelected: Dispatch<SetStateAction<Map<string, Sheet>>>
}) {
  const selectable = rows.filter((s) => selectableKind(s))
  return (
    <RowActions>
      <Button
        onClick={() =>
          setSelected(
            (old) =>
              new Map([...old, ...selectable.map((s) => [s.id, s] as const)]),
          )
        }
      >
        全選這 {selectable.length} 張
      </Button>
      {selected.size > 0 && (
        <Button onClick={() => setSelected(new Map())}>取消全選</Button>
      )}
    </RowActions>
  )
}
