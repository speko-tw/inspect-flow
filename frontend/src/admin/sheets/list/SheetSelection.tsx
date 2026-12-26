import type { Dispatch, SetStateAction } from 'react'
import { Button, RowActions } from '../../../components'
import type { Sheet, SheetStats } from '../../../sheets'
import { useWideSheetLayout } from '../useWideSheetLayout'
import { selectableKind } from '../sheetFacts'

/** 批次操作說明與全選同列，草稿資訊依可見權限顯示。 */
export default function SheetSelection({
  rows,
  stats,
  selected,
  setSelected,
}: {
  rows: Sheet[]
  stats: SheetStats | null
  selected: Map<string, Sheet>
  setSelected: Dispatch<SetStateAction<Map<string, Sheet>>>
}) {
  const wide = useWideSheetLayout()
  return (
    <div className="sheet-selection-row">
      {rows.some((s) => selectableKind(s)) && (
        <details
          className="sheet-selection-explanation"
          open={wide || undefined}
        >
          <summary>可以勾選多張一起處理</summary>
          <p className="sheet-selection-help text-note">
            可以勾選多張一起處理：
            {stats?.by_view.DRAFT != null && (
              <>
                草稿一起派出（
                {rows.filter((s) => selectableKind(s) === 'dispatch').length}
                張可勾）；
              </>
            )}
            已完成、還沒收進報告的一起做成報告（
            {rows.filter((s) => selectableKind(s) === 'report').length}
            張可勾）。
          </p>
        </details>
      )}
      {rows.some((s) => selectableKind(s)) && (
        <RowActions>
          <Button
            onClick={() =>
              setSelected(
                (old) =>
                  new Map([
                    ...old,
                    ...rows
                      .filter((s) => selectableKind(s))
                      .map((s) => [s.id, s] as const),
                  ]),
              )
            }
          >
            全選這 {rows.filter((s) => selectableKind(s)).length} 張
          </Button>
          {selected.size > 0 && (
            <Button onClick={() => setSelected(new Map())}>取消全選</Button>
          )}
        </RowActions>
      )}
    </div>
  )
}
