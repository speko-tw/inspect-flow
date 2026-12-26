import { useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'

import { Button, Card, PageTabs } from '../../components'
import { fieldApi, sheetsApi } from '../../sheets'
import type { FieldSheetDetail, SheetEvent } from '../../sheets'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { PhotoThumb } from './PhotoThumb'
import { photoImageUrl } from './evidenceApi'
import { Notice } from '../../ui/Notice'
import { fetchFieldWorkflowPermissions } from '../api'
import EvidenceSection from './EvidenceSection'
import type { FieldPhoto } from './types'
import { SheetPointCorrection } from './SheetPointCorrection'
import { SheetPhotoReplacement } from './SheetPhotoReplacement'
import './sheet-detail.css'

/** T33：照片專頁與單頁分頁；T31 保有單頁主檔的責任。 */
export default function FieldSheetEvidencePage() {
  const { id = '' } = useParams()
  return <SheetEvidenceContent key={id} id={id} />
}

/** 換單必須卸載草稿與權限，避免新識別碼搭配上一張單的資料寫入。 */
function SheetEvidenceContent({ id }: { id: string }) {
  const [query, setQuery] = useSearchParams()
  const tab =
    query.get('tab') === 'items'
      ? 'items'
      : query.get('tab') === 'log'
        ? 'log'
        : 'photos'
  const [sheet, setSheet] = useState<FieldSheetDetail | null>(null)
  const [error, setError] = useState('')
  const [codes, setCodes] = useState<string[]>([])
  const [detail, setDetail] = useState<FieldPhoto | null>(null)
  const [events, setEvents] = useState<SheetEvent[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [logError, setLogError] = useState('')
  const [logLoading, setLogLoading] = useState(false)
  const [logBusy, setLogBusy] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [replacement, setReplacement] = useState<FieldPhoto | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let active = true
    fieldApi
      .get(id)
      .then(async (value) => {
        if (!active) return
        setSheet(value)
        const permissions = await fetchFieldWorkflowPermissions(
          value.project_id,
        )
        if (active) setCodes(permissions.viewer_permission_codes ?? [])
      })
      .catch(() => {
        if (active) setError('無法讀取查驗單，請重新載入。')
      })
    return () => {
      active = false
    }
  }, [id, refresh])

  useEffect(() => {
    if (tab !== 'log') return
    let active = true
    void Promise.resolve().then(() => {
      if (active) setLogLoading(true)
    })
    sheetsApi
      .events(id)
      .then((page) => {
        if (!active) return
        setEvents(page.items)
        setCursor(page.next_cursor)
        setLogError('')
      })
      .catch(() => {
        if (active) setLogError('無法讀取紀錄，請重新載入。')
      })
      .finally(() => {
        if (active) setLogLoading(false)
      })
    return () => {
      active = false
    }
  }, [id, tab, refresh])

  async function moreEvents() {
    if (!cursor || logBusy) return
    setLogBusy(true)
    try {
      const page = await sheetsApi.events(id, { cursor })
      setEvents((old) => [...old, ...page.items])
      setCursor(page.next_cursor)
      setLogError('')
    } catch {
      setLogError('無法讀取更多紀錄，請再試一次。')
    } finally {
      setLogBusy(false)
    }
  }

  if (!sheet)
    return (
      <Notice variant={error ? 'error' : 'info'}>
        {error || '正在讀取查驗單…'}
      </Notice>
    )
  const readonly = sheet.project_lifecycle_state !== 'ACTIVE'
  const canCorrect =
    !readonly &&
    sheet.status === 'COMPLETED' &&
    codes.includes('inspection_task.correct')
  const current = sheet.points.find((point) => point.point_id === editing)
  const base = `/sheets/${encodeURIComponent(id)}`
  const changed = () => {
    setEditing(null)
    setReplacement(null)
    setRefresh((value) => value + 1)
    setNotice('已儲存更正。')
  }
  return (
    <main className="sheet-evidence-page">
      <Link to="/sheets">返回我的查驗單</Link>
      <header>
        <h1>{sheet.name}</h1>
        <p>
          {sheet.project_name}／{sheet.zone?.name ?? '跨區／整棟'}
        </p>
        <p>
          已填 {sheet.progress.complete_count}／{sheet.progress.point_count} 項
        </p>
        {sheet.cancelled && (
          <Notice>
            這張單已作廢，不用填了（原因：{sheet.cancelled.reason}）。
          </Notice>
        )}
      </header>
      {notice && <Notice>{notice}</Notice>}
      {error && <Notice variant="error">{error}</Notice>}
      <PageTabs
        label="查驗單分頁"
        value={tab}
        tabs={[
          { id: 'items', label: '項目', panelId: 'sheet-items' },
          { id: 'photos', label: '照片', panelId: 'sheet-photos' },
          { id: 'log', label: '紀錄', panelId: 'sheet-log' },
        ]}
        onChange={(value) => {
          const next = new URLSearchParams(query)
          next.set('tab', value)
          setQuery(next)
        }}
      />
      <section
        id={`sheet-${tab}`}
        aria-label={tab === 'items' ? '項目' : tab === 'log' ? '紀錄' : '照片'}
      >
        {tab === 'items' && (
          <>
            {!sheet.points.length && <p>這張單還沒有檢查項目。</p>}
            {sheet.points.map((point) => (
              <Card key={point.point_id}>
                <h2>
                  {point.sequence}．{point.title}
                </h2>
                <p>
                  {point.result
                    ? { PASS: '符合', FAIL: '不符合', NA: '不適用' }[
                        point.result.outcome
                      ]
                    : '未填'}
                </p>
                <p>{point.result?.comment || point.result?.na_reason}</p>
                {canCorrect && point.result && (
                  <Button onClick={() => setEditing(point.point_id)}>
                    更正這一項
                  </Button>
                )}
                {!point.result && sheet.allowed_actions.includes('fill') && (
                  <Link to={`${base}/fill/${point.point_id}`}>去填</Link>
                )}
              </Card>
            ))}
          </>
        )}
        {tab === 'photos' && (
          <>
            {!replacement && (
              <EvidenceSection
                taskId={id}
                status={sheet.status === 'DRAFT' ? 'PENDING' : sheet.status}
                projectName={sheet.project_name}
                location={{
                  zone_name: sheet.zone?.name ?? null,
                  location_text: sheet.location_text,
                }}
                projectReadonly={readonly}
                onPhotoDetail={setDetail}
                photoRefreshKey={refresh}
              />
            )}
            {codes.includes('evidence.manage') && (
              <Link to={`/projects/${sheet.project_id}/sheets/${id}`}>
                內業照片編修與原圖對照
              </Link>
            )}
          </>
        )}
        {tab === 'log' && (
          <>
            {logError && <Notice variant="error">{logError}</Notice>}
            {logLoading && <p role="status">正在讀取紀錄…</p>}
            {!logLoading && !events.length && !logError && (
              <p>還沒有操作紀錄。</p>
            )}
            {events.map((event) => (
              <Card key={event.id}>
                <p>{event.actor.name_zh ?? '未記錄人員'}</p>
                <time dateTime={event.occurred_at}>
                  {new Date(event.occurred_at).toLocaleString('zh-TW')}
                </time>
                <p>{eventLabel(event.event_type)}</p>
                <p>
                  {typeof event.summary.reason === 'string'
                    ? event.summary.reason
                    : '查驗單紀錄'}
                </p>
              </Card>
            ))}
            {cursor && (
              <Button disabled={logBusy} onClick={() => void moreEvents()}>
                載入更多紀錄
              </Button>
            )}
          </>
        )}
      </section>
      <Link to={base}>返回查驗單</Link>
      {current?.result && (
        <SheetPointCorrection
          sheetId={id}
          point={current}
          onCancel={() => setEditing(null)}
          onSaved={changed}
        />
      )}
      {detail && (
        <ConfirmBox
          modal
          role="dialog"
          title="照片詳情"
          hideConfirm
          confirmLabel="返回照片"
          cancelLabel="返回照片"
          onCancel={() => setDetail(null)}
          onConfirm={() => setDetail(null)}
        >
          <PhotoThumb
            src={photoImageUrl(id, detail.id, detail)}
            alt={detail.caption || '現場照片'}
            width={detail.width}
            height={detail.height}
            layer={detail.layer}
            labels={detail.labels}
            render={detail.layer_render}
            timezone={detail.label_timezone}
            size="preview"
          />
          <p>{detail.caption || '未填照片說明'}</p>
          <p>
            {detail.is_overview ? '總覽照片' : '這張也適用於其他項目：'}
            {!detail.is_overview &&
              sheet.points
                .filter((point) => detail.point_ids.includes(point.point_id))
                .map((point) => point.title)
                .join('、')}
          </p>
          {canCorrect && (
            <Button
              onClick={() => {
                setDetail(null)
                setReplacement(detail)
              }}
            >
              替換現場版照片
            </Button>
          )}
          {codes.includes('evidence.manage') && (
            <Link to={`/projects/${sheet.project_id}/sheets/${id}`}>
              內業照片編修與原圖對照
            </Link>
          )}
        </ConfirmBox>
      )}
      {replacement && (
        <SheetPhotoReplacement
          sheetId={id}
          photo={replacement}
          onCancel={() => setReplacement(null)}
          onSaved={changed}
        />
      )}
    </main>
  )
}

/** 紀錄只翻譯已知事件，未知事件保留白話通稱而不洩漏識別字。 */
function eventLabel(type: string): string {
  const labels: Record<string, string> = {
    'inspection_task.created': '開查驗單',
    'inspection_task.dispatched': '派出查驗單',
    'inspection_task.started': '開始查驗',
    'inspection_task.completed': '完成查驗',
    'inspection_task.cancelled': '作廢查驗單',
    'inspection_task.assigned': '改派查驗單',
    'inspection_task.basics_corrected': '更正基本資料',
    'inspection_result.corrected': '更正檢查結果',
    'evidence.field_replaced': '替換現場照片',
  }
  return labels[type] ?? '更新查驗紀錄'
}
