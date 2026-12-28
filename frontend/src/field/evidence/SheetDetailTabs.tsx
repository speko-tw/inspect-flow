import { useCallback, useEffect, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router'
import { ROUTES, routePath } from '../../routes'
import { useCurrentUser } from '../../auth/useCurrentUser'
import { Button, Card, EmptyState, PageTabs } from '../../components'
import {
  sheetsApi,
  type FieldSheetDetail,
  type SheetDetail,
  type SheetEvent,
} from '../../sheets'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { Notice } from '../../ui/Notice'
import { fetchFieldWorkflowPermissions } from '../api'
import { useUploadCounts } from '../uploadQueue/UploadQueueProvider'
import { SheetPoints } from '../TaskDetail.context'
import { DeficienciesTab } from '../../deficiencies'
import type { InitialPhoto } from '../../deficiencies/types'
import EvidenceSection from './EvidenceSection'
import { PhotoThumb } from './PhotoThumb'
import { photoIdentity } from './PhotoList'
import { fetchFieldPhotos, photoImageUrl } from './evidenceApi'
import type { FieldPhoto } from './types'
import { SheetPointCorrection } from './SheetPointCorrection'
import { SheetPhotoReplacement } from './SheetPhotoReplacement'
import { SheetPhotoCaptionCorrection } from './SheetPhotoCaptionCorrection'
import './sheet-detail.css'

/** SHT-R96：內業與現場共用內容；標頭、主按鈕與補救說明由單頁外框提供。 */
export function SheetDetailTabs({
  sheet,
  metadata,
  onChanged,
  refreshVersion,
}: {
  sheet: FieldSheetDetail
  metadata: SheetDetail | null
  onChanged: () => void | Promise<void>
  /** 外框成功重讀的版本；供處置頁清除過期警示。 */
  refreshVersion?: number
}) {
  const { user } = useCurrentUser()
  const location = useLocation()
  const [query, setQuery] = useSearchParams()
  const id = sheet.id
  const uploads = useUploadCounts(id)
  const hasUnuploadedPhotos =
    uploads.pending + uploads.uploading + uploads.failed > 0
  const requestedTab = query.get('tab')
  const tab =
    requestedTab &&
    ['items', 'photos', 'deficiencies', 'log'].includes(requestedTab)
      ? requestedTab
      : location.pathname.endsWith('/deficiencies')
        ? 'deficiencies'
        : location.pathname.endsWith('/photos')
          ? 'photos'
          : 'items'
  const [codes, setCodes] = useState<string[]>([])
  const [initialPhotos, setInitialPhotos] = useState<InitialPhoto[]>([])
  const [photoCount, setPhotoCount] = useState<number | null>(null)
  const updatePhotos = useCallback(
    (photos: FieldPhoto[]) => {
      setPhotoCount(photos.length)
      setInitialPhotos(
        photos.map((photo) => ({
          id: photo.id,
          pointIds: photo.point_ids,
          src: photoImageUrl(id, photo.id, photo),
          alt: photo.caption || '初查照片',
        })),
      )
    },
    [id],
  )
  const [detail, setDetail] = useState<FieldPhoto | null>(null)
  const [events, setEvents] = useState<SheetEvent[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [logError, setLogError] = useState('')
  const [logLoading, setLogLoading] = useState(false)
  const [logBusy, setLogBusy] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [captionPhoto, setCaptionPhoto] = useState<FieldPhoto | null>(null)
  const [replacement, setReplacement] = useState<FieldPhoto | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    if (tab !== 'deficiencies') return
    let active = true
    void fetchFieldPhotos(id)
      .then((photos) => {
        if (active) updatePhotos(photos)
      })
      .catch(() => {
        if (active) setNotice('無法讀取初查照片，請到照片分頁重新載入。')
      })
    return () => {
      active = false
    }
  }, [id, tab, refresh, updatePhotos])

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

  useEffect(() => {
    let active = true
    void fetchFieldWorkflowPermissions(sheet.project_id)
      .then((result) => {
        if (active) setCodes(result.viewer_permission_codes ?? [])
      })
      .catch(() => {
        if (active) setCodes([])
      })
    return () => {
      active = false
    }
  }, [sheet.project_id])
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
    setCaptionPhoto(null)
    setRefresh((value) => value + 1)
    setNotice('已儲存更正。')
    onChanged()
  }
  return (
    <div className="sheet-detail-tabs">
      {notice && <Notice>{notice}</Notice>}
      <PageTabs
        label="查驗單分頁"
        value={tab}
        tabs={[
          {
            id: 'items',
            label: `項目（${sheet.progress.point_count}）`,
            panelId: 'sheet-items',
          },
          {
            id: 'photos',
            label: photoCount === null ? '照片' : `照片（${photoCount}）`,
            panelId: 'sheet-photos',
          },
          {
            id: 'deficiencies',
            label: `缺失與處置（${sheet.deficiency.total}）`,
            panelId: 'sheet-deficiencies',
          },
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
        aria-label={
          tab === 'items'
            ? '項目'
            : tab === 'log'
              ? '紀錄'
              : tab === 'deficiencies'
                ? '缺失與處置'
                : '照片'
        }
      >
        {tab === 'items' && (
          <SheetPoints
            task={sheet}
            hasUnuploadedPhotos={hasUnuploadedPhotos}
            search={location.search}
            onCorrect={canCorrect ? setEditing : undefined}
          />
        )}
        {tab === 'deficiencies' && (
          <DeficienciesTab
            refreshVersion={refreshVersion}
            sheet={sheet}
            userId={user.id}
            initialPhotos={initialPhotos}
            onChanged={onChanged}
          />
        )}
        {tab === 'photos' && (
          <>
            <p className="sheet-photo-tab-help">
              同一張照片可涵蓋多項，整體照片不計入需求。
            </p>
            {!replacement && !captionPhoto && (
              <EvidenceSection
                compact={photoCount !== 0}
                taskId={id}
                status={sheet.status === 'DRAFT' ? 'PENDING' : sheet.status}
                projectName={sheet.project_name}
                location={{
                  zone_name: sheet.zone?.name ?? null,
                  location_text: sheet.location_text,
                }}
                projectReadonly={readonly}
                onPhotoDetail={setDetail}
                onPhotosChange={updatePhotos}
                photoRefreshKey={refresh}
              />
            )}
            {codes.includes('evidence.manage') && (
              <Link to={`${base}/photos?office=1`}>
                內業照片編修與原圖對照
              </Link>
            )}
          </>
        )}
        {tab === 'log' && (
          <>
            {logError && <Notice variant="error">{logError}</Notice>}
            {logLoading && (
              <EmptyState
                kind="loading"
                subject="操作紀錄"
                title="正在讀取紀錄…"
              />
            )}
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
      {!readonly && codes.includes('inspection_task.manage') && (
        <Link
          className="btn"
          to={routePath(ROUTES.projectProgressTask, {
            projectId: sheet.project_id,
            sheetId: id,
          })}
        >
          在專案中開啟這張單
        </Link>
      )}
      {current?.result && (
        <SheetPointCorrection
          sheetId={id}
          sheetName={sheet.name}
          reportNumbers={metadata?.report_refs.map((report) => report.number)}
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
          <p>{photoIdentity(detail)}</p>
          <p>
            {detail.is_overview ? '整體照片' : '這張也適用於其他項目：'}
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
                setCaptionPhoto(detail)
              }}
            >
              更正照片說明
            </Button>
          )}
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
            <Link to={`${base}/photos?office=1`}>內業照片編修與原圖對照</Link>
          )}
        </ConfirmBox>
      )}
      {captionPhoto && (
        <SheetPhotoCaptionCorrection
          sheetId={id}
          photo={captionPhoto}
          onCancel={() => setCaptionPhoto(null)}
          onSaved={changed}
        />
      )}
      {replacement && (
        <SheetPhotoReplacement
          sheetId={id}
          photo={replacement}
          onCancel={() => setReplacement(null)}
          onSaved={changed}
        />
      )}
    </div>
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
