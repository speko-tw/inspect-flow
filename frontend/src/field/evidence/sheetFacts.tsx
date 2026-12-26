import type { ReactNode } from 'react'
import { NoBreak } from '../../components'
import type { FieldSheetDetail, SheetDetail } from '../../sheets'

/** 依單的類型與狀態呈現已授權資料，不從名稱推測缺少的欄位。 */
export function sheetFacts(
  sheet: FieldSheetDetail,
  detail: SheetDetail | null,
): [string, ReactNode][] {
  const rows: [string, ReactNode][] = []
  if (detail) rows.push(['檢查表', detail.checklist.title])
  rows.push(['位置', sheet.zone?.name ?? '跨區／整棟'])
  if (sheet.location_text) rows.push(['位置補充', sheet.location_text])
  if (sheet.inspection_type === 'INTAKE' && detail?.intake) {
    const intake = detail.intake
    if (intake.storage_location)
      rows.push(['存放位置', intake.storage_location])
    if (intake.arrival_date)
      rows.push(['進場日', <NoBreak>{intake.arrival_date}</NoBreak>])
    if (intake.delivery_no) rows.push(['送貨單號', intake.delivery_no])
    rows.push([
      '進貨數量',
      intake.received_qty ? (
        <>
          <NoBreak>
            {intake.received_qty} {intake.received_qty_unit}
          </NoBreak>
          （照進貨單，不印在報告上）
        </>
      ) : (
        '還沒填'
      ),
    ])
  }
  if (sheet.inspection_type !== 'INTAKE' && detail?.phase) {
    rows.push([
      '時機',
      {
        BEFORE: '施工前',
        DURING: '施工中',
        AFTER: '施工後',
      }[detail.phase],
    ])
  }
  if (detail?.batch) rows.push(['批次', detail.batch.name])
  if (sheet.due_date)
    rows.push(['預定完成日', <NoBreak>{sheet.due_date}</NoBreak>])
  rows.push(['派給', sheet.assignee?.name_zh ?? '尚未指派'])
  if (sheet.inspection_type === 'TEST' && detail?.test) {
    if (detail.test.medium) rows.push(['介質', detail.test.medium])
    if (detail.test.test_pressure)
      rows.push(['測試壓力', detail.test.test_pressure])
  }
  if (sheet.status === 'COMPLETED') {
    // SHT-R68：代登以實際檢查人為準；未代登才可使用完成者。
    const inspector =
      sheet.actual_inspector ??
      (!sheet.proxy_entry ? detail?.completed_by_user?.name_zh : null) ??
      '未記錄'
    rows.push(['檢查人員', inspector])
    if (sheet.proxy_entry)
      rows.push([
        '代登資訊',
        `${detail?.completed_by_user?.name_zh ?? '未記錄人員'} 代 ${inspector} 填寫`,
      ])
    if (sheet.inspection_date)
      rows.push(['檢查日期', <NoBreak>{sheet.inspection_date}</NoBreak>])
  }
  return rows
}
