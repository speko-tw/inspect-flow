import { useMemo, useState } from 'react'
import { Button, Input } from '../../../components'
import { Notice } from '../../../ui/Notice'
import {
  checkPaste,
  parseManyPaste,
  toManyRows,
  type PasteCell,
  type PastedRow,
  type PasteContext,
} from './pasteMany'
import type { ManyRow } from './manyForm'
import styles from './openMany.module.css'

/**
 * 貼上 Excel：先預覽對照、逐格修改，沒問題才帶入表格（SHT-R35、AC33）。
 * 有錯誤的格子標紅並說明；有錯誤時不能帶入；帶入前的表格可整批復原。
 */
export function ManyPaste({
  ctx,
  onApply,
}: {
  ctx: PasteContext
  onApply: (rows: ManyRow[]) => void
}) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [rows, setRows] = useState<PastedRow[] | null>(null)
  const [message, setMessage] = useState('')
  const checked = useMemo(
    () => (rows ? checkPaste(rows, ctx) : null),
    [rows, ctx],
  )
  const issuesOf = (row: number, cell: PasteCell) =>
    checked?.issues.filter(
      (issue) => issue.row === row && issue.cell === cell,
    ) ?? []
  const general = checked?.issues.filter((issue) => issue.row === 0) ?? []
  const blocked = !checked || checked.issues.length > 0 || !rows?.length

  function compare(value: string) {
    const parsed = parseManyPaste(value, ctx)
    if (parsed.parseError) {
      setRows(null)
      setMessage(`貼上的資料讀不懂：${parsed.parseError}`)
      return
    }
    setMessage(parsed.headerSkipped ? '第一列是表頭，已略過。' : '')
    setRows(parsed.rows)
  }
  const patch = (index: number, change: Partial<PastedRow>) =>
    setRows((previous) =>
      previous
        ? previous.map((row, at) =>
            at === index ? { ...row, ...change } : row,
          )
        : previous,
    )
  function close() {
    setOpen(false)
    setText('')
    setRows(null)
    setMessage('')
  }

  if (!open)
    return (
      <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
        貼上 Excel 資料
      </Button>
    )
  return (
    <div className={styles.paste}>
      <label className={styles.cell}>
        <span className={styles.settingLabel}>貼上 Excel 資料</span>
        <textarea
          aria-label="貼上 Excel 資料"
          rows={4}
          value={text}
          placeholder="欄位順序：分項名稱｜位置（多個用、分隔）｜批次或送貨單號｜預定完成日｜進貨數量｜單位｜位置補充"
          onChange={(event) => setText(event.target.value)}
          onPaste={(event) => {
            // 直接貼上就先對照，不用再按一次。
            const pasted = event.clipboardData.getData('text')
            if (pasted) {
              window.setTimeout(() => compare(pasted), 0)
            }
          }}
        />
      </label>
      <div className={styles.pasteActions}>
        <Button
          type="button"
          variant="secondary"
          onClick={() => compare(text)}
        >
          對照
        </Button>
        <Button type="button" variant="secondary" onClick={close}>
          取消
        </Button>
      </div>
      {message && (
        <Notice variant={rows ? 'info' : 'error'} autoReveal={false}>
          {message}
        </Notice>
      )}
      {general.map((issue) => (
        <Notice variant="error" autoReveal={false} key={issue.message}>
          {issue.message}
        </Notice>
      ))}
      {rows && rows.length > 0 && (
        <>
          <ol className={styles.preview}>
            {rows.map((row, index) => {
              const at = index + 1
              const cellIssues = (cell: PasteCell) =>
                issuesOf(at, cell).map((issue) => (
                  <span className={styles.error} key={issue.message}>
                    {issue.message}
                  </span>
                ))
              return (
                <li className={styles.previewRow} key={index}>
                  <span className={styles.number}>{at}</span>
                  <label className={styles.cell}>
                    <span className={styles.cellLabel}>
                      分項名稱
                      {row.inherited ? '（沿用上一列）' : ''}
                    </span>
                    <Input
                      aria-label={`預覽第 ${at} 列 分項名稱`}
                      value={row.name}
                      aria-invalid={
                        issuesOf(at, 'name').length ? true : undefined
                      }
                      onChange={(event) =>
                        patch(index, {
                          name: event.target.value,
                          inherited: false,
                        })
                      }
                    />
                    {cellIssues('name')}
                  </label>
                  <div className={styles.cell}>
                    <span className={styles.cellLabel}>位置</span>
                    {row.zoneTexts.length === 0 && (
                      <span className="meta-data">沿用共用位置</span>
                    )}
                    {row.zoneTexts.map((label, zoneAt) => (
                      <select
                        key={zoneAt}
                        aria-label={`預覽第 ${at} 列 位置「${label}」`}
                        aria-invalid={row.zoneIds[zoneAt] ? undefined : true}
                        value={row.zoneIds[zoneAt]}
                        onChange={(event) =>
                          patch(index, {
                            zoneIds: row.zoneIds.map((id, i) =>
                              i === zoneAt ? event.target.value : id,
                            ),
                          })
                        }
                      >
                        <option value="">對不上：{label}</option>
                        {ctx.zones
                          .filter((zone) => zone.is_active !== false)
                          .map((zone) => (
                            <option key={zone.id} value={zone.id}>
                              {zone.name}
                            </option>
                          ))}
                      </select>
                    ))}
                    {cellIssues('zones')}
                  </div>
                  <label className={styles.cell}>
                    <span className={styles.cellLabel}>
                      {ctx.type === 'INTAKE' ? '送貨單號' : '批次'}
                    </span>
                    <Input
                      aria-label={`預覽第 ${at} 列 ${ctx.type === 'INTAKE' ? '送貨單號' : '批次'}`}
                      value={row.tag}
                      onChange={(event) =>
                        patch(index, { tag: event.target.value })
                      }
                    />
                    {ctx.type !== 'INTAKE' &&
                      row.tag.trim() &&
                      !ctx.batches.some(
                        (batch) =>
                          batch.name.trim().toLowerCase() ===
                          row.tag.trim().toLowerCase(),
                      ) && <span className="meta-data">將新增批次</span>}
                    {cellIssues('tag')}
                  </label>
                  <label className={styles.cell}>
                    <span className={styles.cellLabel}>預定完成日</span>
                    <Input
                      aria-label={`預覽第 ${at} 列 預定完成日`}
                      value={row.due_date}
                      onChange={(event) =>
                        patch(index, { due_date: event.target.value })
                      }
                    />
                    {cellIssues('due_date')}
                  </label>
                  {ctx.type === 'INTAKE' && (
                    <>
                      <label className={styles.cell}>
                        <span className={styles.cellLabel}>進貨數量</span>
                        <Input
                          aria-label={`預覽第 ${at} 列 進貨數量`}
                          value={row.received_qty}
                          onChange={(event) =>
                            patch(index, { received_qty: event.target.value })
                          }
                        />
                        {cellIssues('received_qty')}
                      </label>
                      <label className={styles.cell}>
                        <span className={styles.cellLabel}>單位</span>
                        <Input
                          aria-label={`預覽第 ${at} 列 單位`}
                          value={row.received_qty_unit}
                          onChange={(event) =>
                            patch(index, {
                              received_qty_unit: event.target.value,
                            })
                          }
                        />
                        {cellIssues('received_qty_unit')}
                      </label>
                    </>
                  )}
                  <label className={styles.cell}>
                    <span className={styles.cellLabel}>位置補充</span>
                    <Input
                      aria-label={`預覽第 ${at} 列 位置補充`}
                      value={row.location_text}
                      onChange={(event) =>
                        patch(index, { location_text: event.target.value })
                      }
                    />
                    {cellIssues('location_text')}
                  </label>
                </li>
              )
            })}
          </ol>
          <div className={styles.pasteActions}>
            <Button
              type="button"
              variant="primary"
              disabled={blocked}
              onClick={() => {
                onApply(toManyRows(rows, ctx))
                close()
              }}
            >
              帶入 {rows.length} 列
            </Button>
            {blocked && (
              <span className="field-hint">
                有 {checked?.issues.length ?? 0} 個問題，修好才能帶入。
              </span>
            )}
          </div>
        </>
      )}
    </div>
  )
}
