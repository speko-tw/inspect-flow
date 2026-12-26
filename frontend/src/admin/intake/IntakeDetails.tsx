import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { EmptyState, NoBreak } from '../../components'
import { sheetsApi, type Sheet } from '../../sheets'
import { managementErrorMessage } from '../api'

/** 示範頁「看明細」：讀完同名分頁再依單位與日期呈現，不在前端加總。 */
export default function IntakeDetails({
  projectId,
  name,
  unit,
  search,
}: {
  projectId: string
  name: string
  unit: string
  search: string
}) {
  const [result, setResult] = useState<{
    rows?: Sheet[]
    error?: string
  } | null>(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    async function load() {
      const rows: Sheet[] = []
      let cursor: string | null = null
      do {
        const page = await sheetsApi.list(projectId, {
          name_exact: name,
          inspection_type: 'INTAKE',
          cursor,
          limit: 100,
        })
        rows.push(...page.items)
        cursor = page.next_cursor
      } while (cursor && active)
      const filters = new URLSearchParams(search)
      const from = filters.get('arrival_from')
      const to = filters.get('arrival_to')
      if (active)
        setResult({
          rows: rows.filter((sheet) => {
            const arrival = sheet.intake?.arrival_date
            return (
              sheet.status !== 'DRAFT' &&
              sheet.status !== 'CANCELLED' &&
              sheet.intake?.received_qty_unit === unit &&
              sheet.intake.received_qty !== null &&
              (!from || Boolean(arrival && arrival >= from)) &&
              (!to || Boolean(arrival && arrival <= to))
            )
          }),
        })
    }
    void load().catch((error: unknown) => {
      if (active) setResult({ error: managementErrorMessage(error) })
    })
    return () => {
      active = false
    }
  }, [projectId, name, unit, search, retry])
  if (!result) return <EmptyState kind="loading" subject="進貨明細" />
  if (result.error)
    return (
      <EmptyState
        kind="error"
        subject="進貨明細"
        description={result.error}
        action={{
          label: '重新載入',
          onClick: () => {
            setResult(null)
            setRetry((n) => n + 1)
          },
        }}
      />
    )
  if (!result.rows?.length)
    return (
      <EmptyState
        kind="empty"
        subject="進貨明細"
        description="資料可能已更新，請重新載入統計確認。"
      />
    )
  return (
    <ul className="intake-detail-list" aria-label={`${name}進貨明細`}>
      {result.rows.map((sheet) => (
        <li key={sheet.id}>
          <div>
            <strong>{sheet.name}</strong>
            <p>{sheet.zone?.name ?? sheet.location_text ?? '未指定位置'}</p>
            <p>
              <NoBreak>{sheet.intake?.arrival_date ?? '未填進場日'}</NoBreak>
            </p>
            <NoBreak>
              {sheet.intake?.received_qty} {unit}
            </NoBreak>
            {sheet.deficiency.open > 0 && <p>有缺失待處理</p>}
          </div>
          <Link
            className="btn"
            to={`/projects/${projectId}/sheets/${sheet.id}`}
          >
            打開
          </Link>
        </li>
      ))}
    </ul>
  )
}
