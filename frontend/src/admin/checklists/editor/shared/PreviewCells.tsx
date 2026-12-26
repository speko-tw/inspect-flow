import type { PointRow } from '../../../templates/batchRows'
import { PASTE_COLUMN_LABELS } from '../../../templates/pasteColumns'

const KEYS = [
  'title',
  'judgment',
  'standard',
  'unit',
  'photos',
  'instruction',
  'measurement',
  'optional',
] as const
const JUDGMENTS = { none: '無', text: '文字', numeric: '數值', '': '' }

/** 預覽逐格修改後重建 CSV；引號與儲存格內換行依原解析器規則保留。 */
export function PreviewCells({
  rows,
  index,
  onChange,
}: {
  rows: PointRow[]
  index: number
  onChange: (text: string) => void
}) {
  const row = rows[index]
  return (
    <div className="checklist-paste-cells">
      {KEYS.map((key) => (
        <label key={key}>
          {PASTE_COLUMN_LABELS[key]}
          <textarea
            rows={2}
            aria-label={`第 ${index + 1} 列 ${PASTE_COLUMN_LABELS[key]}`}
            value={
              key === 'judgment' ? JUDGMENTS[row.judgment] : (row[key] ?? '')
            }
            onChange={(event) =>
              onChange(
                rows
                  .map((item, i) =>
                    KEYS.map((cell) => {
                      const value =
                        i === index && cell === key
                          ? event.target.value
                          : cell === 'judgment'
                            ? JUDGMENTS[item.judgment]
                            : (item[cell] ?? '')
                      return `"${value.replace(/"/g, '""')}"`
                    }).join(','),
                  )
                  .join('\n'),
              )
            }
          />
        </label>
      ))}
    </div>
  )
}
