import { Fragment, useState } from 'react'
import { Button, Input } from '../../../components'
import { Notice } from '../../../ui/Notice'
import {
  parseManyPaste,
  type PasteCell,
  type PasteIssue,
  type PastedRow,
  type PasteContext,
} from './pasteMany'
import styles from './openMany.module.css'

/** 預覽狀態放在頁面層：離頁提醒、切換保留、底部列的「帶入 N 列」都要用到。 */
export type PasteState = {
  open: boolean
  text: string
  rows: PastedRow[] | null
  message: string
}

export const EMPTY_PASTE: PasteState = {
  open: false,
  text: '',
  rows: null,
  message: '',
}

/** 預覽有內容（貼了字或有預覽列）：離頁要提醒、切換要保留。 */
export function pasteIsDirty(state: PasteState): boolean {
  return (
    state.open && (state.text.trim() !== '' || (state.rows?.length ?? 0) > 0)
  )
}

/** 真正要擋的問題（說明性的「已補年份」不算）。 */
export const blockingIssues = (issues: PasteIssue[]) =>
  issues.filter((issue) => issue.level !== 'note')

type Update = PasteState | ((previous: PasteState) => PasteState)

/**
 * 貼上 Excel：先預覽對照、逐格修改，沒問題才帶入表格（SHT-R35、AC33）。
 * 電腦是一張真正的表格（表頭一次、一列一行、錯誤在格子下方）；手機沒問題的列
 * 收成一行，只有有問題的列展開。「帶入 N 列」與取消在頁面的底部列。
 */
export function ManyPaste({
  ctx,
  state,
  issues,
  onState,
}: {
  ctx: PasteContext
  state: PasteState
  /** 頁面算好的逐格問題（與底部列同一份）。 */
  issues: PasteIssue[]
  onState: (next: Update) => void
}) {
  const { open, text, rows, message } = state
  const [editing, setEditing] = useState<Set<number>>(() => new Set())
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set())
  const set = (patch: Partial<PasteState>) =>
    onState((previous) => ({ ...previous, ...patch }))
  const patch = (index: number, change: Partial<PastedRow>) =>
    onState((previous) => ({
      ...previous,
      rows: previous.rows
        ? previous.rows.map((row, at) =>
            at === index ? { ...row, ...change } : row,
          )
        : previous.rows,
    }))
  function compare(value: string) {
    const parsed = parseManyPaste(value, ctx)
    setEditing(new Set())
    setExpanded(new Set())
    if (parsed.parseError) {
      set({ rows: null, message: `貼上的資料讀不懂：${parsed.parseError}` })
      return
    }
    set({
      rows: parsed.rows,
      message: parsed.headerSkipped ? '第一列是表頭，已略過。' : '',
    })
  }
  if (!open)
    return (
      <Button
        type="button"
        variant="secondary"
        onClick={() => set({ open: true })}
      >
        貼上 Excel 資料
      </Button>
    )
  const issuesOf = (row: number, cell?: PasteCell) =>
    issues.filter(
      (issue) => issue.row === row && (!cell || issue.cell === cell),
    )
  const general = issues.filter((issue) => issue.row === 0)
  const errorRows = rows
    ? rows.flatMap((_, index) =>
        blockingIssues(issuesOf(index + 1)).length ? [index] : [],
      )
    : []
  const intake = ctx.type === 'INTAKE'
  return (
    <div className={styles.paste}>
      <label className={styles.cell}>
        <span className={styles.settingLabel}>貼上 Excel 資料</span>
        <textarea
          aria-label="貼上 Excel 資料"
          rows={rows ? 2 : 4}
          value={text}
          placeholder="欄位順序：分項名稱｜位置（多個用、分隔）｜批次或送貨單號｜預定完成日｜進貨數量｜單位｜位置補充"
          onChange={(event) => set({ text: event.target.value })}
          onPaste={(event) => {
            // 直接貼上就先對照，不用再按一次。
            const pasted = event.clipboardData.getData('text')
            if (pasted) window.setTimeout(() => compare(pasted), 0)
          }}
        />
      </label>
      {!rows && (
        <div className={styles.pasteActions}>
          <Button
            type="button"
            variant="secondary"
            onClick={() => compare(text)}
          >
            對照
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => onState(EMPTY_PASTE)}
          >
            取消
          </Button>
        </div>
      )}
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
          <p className="meta-data">
            {errorRows.length
              ? `${rows.length} 列，${blockingIssues(issues).length} 個地方要改`
              : `${rows.length} 列都沒問題，按下方「帶入 ${rows.length} 列」`}
            {errorRows.length > 0 && (
              <>
                {'　'}
                <button
                  type="button"
                  className={styles.linkButton}
                  onClick={() =>
                    document
                      .getElementById(`paste-row-${errorRows[0] + 1}`)
                      ?.scrollIntoView({ block: 'center' })
                  }
                >
                  跳到第一個問題
                </button>
              </>
            )}
          </p>
          <table className={styles.previewTable}>
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">分項名稱</th>
                <th scope="col">位置</th>
                <th scope="col">{intake ? '送貨單號' : '批次'}</th>
                <th scope="col">預定完成日</th>
                {intake && <th scope="col">數量</th>}
                {intake && <th scope="col">單位</th>}
                <th scope="col">位置補充</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => {
                const at = index + 1
                const problems = blockingIssues(issuesOf(at))
                const open = problems.length > 0 || expanded.has(index)
                const zoneNames = row.zoneIds
                  .map(
                    (id, zoneAt) =>
                      ctx.zones.find((zone) => zone.id === id)?.name ??
                      `？${row.zoneTexts[zoneAt]}`,
                  )
                  .join('、')
                const show = (cell: PasteCell) =>
                  issuesOf(at, cell).map((issue) => (
                    <span
                      className={
                        issue.level === 'note' ? 'meta-data' : styles.error
                      }
                      key={issue.message}
                    >
                      {issue.message}
                    </span>
                  ))
                const newBatch = (r: PastedRow) =>
                  !intake &&
                  r.tag.trim() !== '' &&
                  !ctx.batches.some(
                    (batch) =>
                      batch.name.trim().toLowerCase() ===
                      r.tag.trim().toLowerCase(),
                  )
                const zoneOpen =
                  editing.has(index) ||
                  issuesOf(at, 'zones').some((i) => i.level !== 'note')
                const narrow = [
                  ...issuesOf(at, 'received_qty'),
                  ...issuesOf(at, 'received_qty_unit'),
                ]
                return (
                  <Fragment key={index}>
                    <tr
                      id={`paste-row-${at}`}
                      data-collapsed={open ? undefined : true}
                      data-bad={problems.length ? true : undefined}
                    >
                      <td className={styles.previewSummary}>
                        <button
                          type="button"
                          className={styles.previewSummaryButton}
                          aria-label={`展開預覽第 ${at} 列`}
                          onClick={() =>
                            setExpanded((previous) =>
                              new Set(previous).add(index),
                            )
                          }
                        >
                          {`${at}. ${row.name}｜${zoneNames || '沿用共用位置'}${
                            row.due_date ? `｜${row.due_date}` : ''
                          }${newBatch(row) ? '｜將新增批次' : ''}`}
                        </button>
                      </td>
                      <td data-label="#" className={styles.previewNumber}>
                        {at}
                      </td>
                      <td data-label="分項名稱">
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
                        {row.inherited && (
                          <span className="meta-data">沿用上一列</span>
                        )}
                        {show('name')}
                      </td>
                      <td data-label="位置">
                        {row.zoneTexts.length === 0 ? (
                          <span className="meta-data">沿用共用位置</span>
                        ) : zoneOpen ? (
                          <div className={styles.zoneEdit}>
                            {row.zoneTexts.map((label, zoneAt) => (
                              <select
                                key={zoneAt}
                                aria-label={`預覽第 ${at} 列 位置「${label}」`}
                                aria-invalid={
                                  row.zoneIds[zoneAt] ? undefined : true
                                }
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
                          </div>
                        ) : (
                          <button
                            type="button"
                            className={styles.zoneText}
                            aria-label={`改預覽第 ${at} 列 位置：${zoneNames}`}
                            onClick={() =>
                              setEditing((previous) =>
                                new Set(previous).add(index),
                              )
                            }
                          >
                            {zoneNames}
                          </button>
                        )}
                        {show('zones')}
                      </td>
                      <td data-label={intake ? '送貨單號' : '批次'}>
                        <Input
                          aria-label={`預覽第 ${at} 列 ${intake ? '送貨單號' : '批次'}`}
                          value={row.tag}
                          onChange={(event) =>
                            patch(index, { tag: event.target.value })
                          }
                        />
                        {newBatch(row) && (
                          <span className="meta-data">將新增批次</span>
                        )}
                        {show('tag')}
                      </td>
                      <td data-label="預定完成日">
                        <Input
                          aria-label={`預覽第 ${at} 列 預定完成日`}
                          value={row.due_date}
                          onChange={(event) =>
                            patch(index, { due_date: event.target.value })
                          }
                        />
                        {show('due_date')}
                      </td>
                      {intake && (
                        <td data-label="數量">
                          <Input
                            aria-label={`預覽第 ${at} 列 進貨數量`}
                            value={row.received_qty}
                            onChange={(event) =>
                              patch(index, {
                                received_qty: event.target.value,
                              })
                            }
                          />
                        </td>
                      )}
                      {intake && (
                        <td data-label="單位">
                          <Input
                            aria-label={`預覽第 ${at} 列 單位`}
                            value={row.received_qty_unit}
                            onChange={(event) =>
                              patch(index, {
                                received_qty_unit: event.target.value,
                              })
                            }
                          />
                        </td>
                      )}
                      <td data-label="位置補充">
                        <Input
                          aria-label={`預覽第 ${at} 列 位置補充`}
                          value={row.location_text}
                          onChange={(event) =>
                            patch(index, { location_text: event.target.value })
                          }
                        />
                        {show('location_text')}
                      </td>
                    </tr>
                    {narrow.length > 0 && (
                      <tr data-bad={true}>
                        <td
                          colSpan={intake ? 8 : 6}
                          className={styles.narrowErrors}
                        >
                          {narrow.map((issue) => (
                            <span className={styles.error} key={issue.message}>
                              {`第 ${at} 列：${issue.message}`}
                            </span>
                          ))}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </>
      )}
    </div>
  )
}
