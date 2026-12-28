import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { fieldApi, type FieldSheet } from '../../../sheets'
import { fieldQuery } from '../../FieldPage.shared'
import { Notice } from '../../../ui/Notice'
import { Button } from '../../../components/Button'

/** 完成後以同一現場查詢來源取得下一張，不沿用搜尋或樓層限制。 */
export function NextSheetNotice() {
  const location = useLocation()
  const completed = (
    location.state as {
      sheetCompleted?: { id: string; name: string }
    } | null
  )?.sheetCompleted
  const [state, setState] = useState<{
    key: string
    count: number
    next?: FieldSheet
    failed?: boolean
  } | null>(null)
  const [retry, setRetry] = useState(0)
  const params = new URLSearchParams(location.search)
  params.delete('q')
  params.delete('floor')
  params.delete('view')
  const search = params.toString()
  const key = `${completed?.id ?? ''}:${search}`
  useEffect(() => {
    if (!completed?.id) return
    let active = true
    async function load() {
      const query = { ...fieldQuery(new URLSearchParams(search)), limit: 1 }
      const waiting = await fieldApi.list({ ...query, view: 'WAITING' })
      const count =
        waiting.header.counts.WAITING + waiting.header.counts.INCOMPLETE
      const next =
        waiting.items[0] ??
        (count > 0
          ? (await fieldApi.list({ ...query, view: 'INCOMPLETE' })).items[0]
          : undefined)
      if (active) setState({ key, count, next })
    }
    void load().catch(() => {
      if (active) setState({ key, count: 0, failed: true })
    })
    return () => {
      active = false
    }
  }, [completed?.id, key, search, retry])
  if (!completed || !/^\/sheets\/?$/.test(location.pathname)) return null
  const text = (location.state as { notice?: string } | null)?.notice
  const done = (
    <Notice variant="success" focusResult>
      {text ?? `已完成查驗：${completed.name}`}
    </Notice>
  )
  if (state?.key !== key)
    return (
      <>
        {done}
        <Notice variant="info" autoReveal={false}>
          正在確認下一張查驗單…
        </Notice>
      </>
    )
  if (state.failed)
    return (
      <>
        {done}
        <Notice variant="warning">
          暫時無法確認其他待查驗單。
          <Button onClick={() => setRetry(retry + 1)}>重新載入下一張</Button>
        </Notice>
      </>
    )
  return (
    <>
      {done}
      <Notice autoReveal={false}>
        <p>
          {state.count > 0
            ? `還有 ${state.count} 張待查驗`
            : '目前沒有其他待填或進行中的查驗單。'}
        </p>
        {state.count > 0 && <p>不套用搜尋或樓層篩選。</p>}
        {state.next && (
          <Link
            className="btn btn-primary"
            to={`/sheets/${state.next.id}${search ? `?${search}` : ''}`}
            aria-label={`開啟下一張：${state.next.name}`}
          >
            開啟下一張：{state.next.name}
          </Link>
        )}
      </Notice>
    </>
  )
}
