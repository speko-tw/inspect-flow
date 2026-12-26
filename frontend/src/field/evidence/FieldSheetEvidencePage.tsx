import { Fragment, useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'

import AppHeader, { memberNavItems } from '../../layout/AppHeader'
import { useCurrentUser } from '../../auth/useCurrentUser'
import {
  formatInspectionStandard,
  NUMERIC_CONDITIONS,
} from '../../ui/inspectionStandard'
import type { NumericCondition } from '../../ui/inspectionStandard'
import {
  Button,
  Card,
  DataTable,
  EmptyState,
  PageTabs,
  StatusSentences,
  BottomBar,
  NoBreak,
  Tag,
} from '../../components'
import {
  fieldApi,
  sheetsApi,
  installSheetsMockFromEnv,
  sheetsMockControls,
} from '../../sheets'
import type {
  FieldSheetDetail,
  SheetEvent,
  SheetDetail,
  SheetPoint,
} from '../../sheets'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { PhotoThumb } from './PhotoThumb'
import { photoImageUrl } from './evidenceApi'
import { Notice } from '../../ui/Notice'
import { fetchFieldWorkflowPermissions } from '../api'
import EvidenceSection from './EvidenceSection'
import type { FieldPhoto } from './types'
import { SheetPointCorrection } from './SheetPointCorrection'
import { SheetPhotoReplacement } from './SheetPhotoReplacement'
import { SheetPhotoCaptionCorrection } from './SheetPhotoCaptionCorrection'
import { SheetOfficePhotos } from './SheetOfficePhotos'
import { sheetFacts } from './sheetFacts'
import './sheet-detail.css'

// 【暫存程式】T4 接好全站 mock 啟動後由 T40 移除此局部初始化。
// 單次安裝且保留既有控制面板，換單、更正後重讀不重設記憶體資料。
const sheetsReady = sheetsMockControls()
  ? Promise.resolve()
  : installSheetsMockFromEnv()

/** T33：照片專頁與單頁分頁；T31 保有單頁主檔的責任。 */
export default function FieldSheetEvidencePage() {
  const { id = '' } = useParams()
  const { user } = useCurrentUser()
  return (
    <>
      <AppHeader
        user={user}
        navItems={memberNavItems(user)}
        navLabel={user.is_admin ? '管理功能' : '我的功能'}
      />
      <SheetEvidenceContent key={id} id={id} />
    </>
  )
}

/** 換單必須卸載草稿與權限，避免新識別碼搭配上一張單的資料寫入。 */
function SheetEvidenceContent({ id }: { id: string }) {
  const { user } = useCurrentUser()
  const navigate = useNavigate()
  const [confirmStart, setConfirmStart] = useState(false)
  const [startConfirmed, setStartConfirmed] = useState(false)
  const [filling, setFilling] = useState(false)
  const [query, setQuery] = useSearchParams()
  const tab =
    query.get('tab') === 'items'
      ? 'items'
      : query.get('tab') === 'log'
        ? 'log'
        : 'photos'
  const [sheet, setSheet] = useState<FieldSheetDetail | null>(null)
  const [metadata, setMetadata] = useState<SheetDetail | null>(null)
  const [metadataError, setMetadataError] = useState(false)
  const [error, setError] = useState('')
  const [codes, setCodes] = useState<string[]>([])
  const [photoCount, setPhotoCount] = useState<number | null>(null)
  const updatePhotos = useCallback((photos: FieldPhoto[]) => {
    setPhotoCount(photos.length)
  }, [])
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
    let active = true
    sheetsReady
      .then(() => fieldApi.get(id))
      .then(async (value) => {
        if (!active) return
        setSheet(value)
        void sheetsApi
          .get(id)
          .then((detail) => {
            if (active) setMetadata(detail)
          })
          .catch(() => {
            if (active) setMetadataError(true)
          })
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
  const canFill =
    !readonly &&
    (sheet.allowed_actions.includes('fill') ||
      sheet.allowed_actions.includes('start'))
  const firstIncomplete = sheet.points.find(
    (point) =>
      !point.result ||
      point.needs_refill ||
      (point.result.outcome !== 'NA' && point.photo_count < point.min_photos),
  )
  async function startFilling(confirmed = false) {
    if (filling || !sheet) return
    // SHT-R96「我的查驗單」：與清單一致，替別人填前先問一次。
    if (
      !confirmed &&
      !startConfirmed &&
      sheet.assignee &&
      sheet.assignee.id !== user.id
    ) {
      setConfirmStart(true)
      return
    }
    if (confirmed) setStartConfirmed(true)
    setFilling(true)
    try {
      if (sheet.allowed_actions.includes('start')) await sheetsApi.start(id)
      navigate(
        firstIncomplete
          ? `${base}/fill/${firstIncomplete.point_id}`
          : `${base}/review`,
      )
    } catch {
      setError('無法開始填寫，請重新載入查驗單後再試。')
      setFilling(false)
    }
  }
  const typeLabel = {
    INTAKE: '進料',
    BUILD: '施工',
    TEST: '試驗',
  }[sheet.inspection_type]
  const {
    complete_count: complete,
    point_count: total,
    fail_count: failed,
  } = sheet.progress
  const remaining = Math.max(0, total - complete)
  const currentState = `已填 ${complete}/${total} 項`
  const now = failed ? `${currentState}，${failed} 項不符合` : currentState
  const changed = () => {
    setEditing(null)
    setReplacement(null)
    setCaptionPhoto(null)
    setRefresh((value) => value + 1)
    setNotice('已儲存更正。')
  }
  if (query.get('office') === '1')
    return (
      <main className="sheet-evidence-page">
        <SheetOfficePhotos sheet={sheet} codes={codes} />
      </main>
    )
  return (
    <main className="sheet-evidence-page">
      <Link to="/sheets">返回我的查驗單</Link>
      <header>
        <h1>{sheet.name}</h1>
        <p>{sheet.project_name}</p>

        <p className="sheet-evidence-badges">
          <Tag>
            {
              {
                DRAFT: '草稿',
                PENDING: '待填',
                IN_PROGRESS: '進行中',
                COMPLETED: '已完成',
                CANCELLED: '已作廢',
              }[sheet.status]
            }
          </Tag>
          <Tag>{typeLabel}</Tag>
          <Tag>{sheet.system.name}</Tag>
        </p>
        {sheet.cancelled && (
          <Notice>
            這張單已作廢，不用填了（原因：{sheet.cancelled.reason}）。
          </Notice>
        )}
      </header>
      <dl className="sheet-evidence-metadata">
        {sheetFacts(sheet, metadata).map(([label, value]) => (
          <Fragment key={label}>
            <dt>{label}</dt>
            <dd
              className={
                typeof value === 'string' && value.length > 24
                  ? 'sheet-evidence-long-value'
                  : undefined
              }
            >
              {value}
            </dd>
          </Fragment>
        ))}
      </dl>
      {metadataError && (
        <Notice variant="error">無法讀取檢查表與基本資料，請重新載入。</Notice>
      )}
      <StatusSentences
        is={`${typeLabel}查驗單`}
        now={now}
        next={
          sheet.status === 'COMPLETED'
            ? '已完成查驗。可以更正備註、實測值與照片說明。'
            : sheet.status === 'CANCELLED'
              ? '不用填了，需要時請工程師協助恢復。'
              : sheet.status === 'PENDING'
                ? '按「開始填寫」。'
                : remaining
                  ? `補完 ${remaining} 項`
                  : '全部填齊，請完成查驗。'
        }
      />
      {notice && <Notice>{notice}</Notice>}
      {error && <Notice variant="error">{error}</Notice>}
      <PageTabs
        label="查驗單分頁"
        value={tab}
        tabs={[
          {
            id: 'items',
            label: `項目（${sheet.points.length}）`,
            panelId: 'sheet-items',
          },
          {
            id: 'photos',
            label: photoCount === null ? '照片' : `照片（${photoCount}）`,
            panelId: 'sheet-photos',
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
        aria-label={tab === 'items' ? '項目' : tab === 'log' ? '紀錄' : '照片'}
      >
        {tab === 'items' && (
          <>
            <DataTable
              label="檢查項目"
              emptyState={<p>這張單還沒有檢查項目。</p>}
              rows={sheet.points}
              rowKey={(point) => point.point_id}
              columns={[
                {
                  key: 'title',
                  label: '檢查項目',
                  card: 'title',
                  render: (point) => (
                    <strong>
                      {point.sequence}．{point.title}
                    </strong>
                  ),
                },
                {
                  key: 'standard',
                  label: '標準',
                  card: 'meta',
                  render: (point) => (
                    <>
                      <span className="sheet-point-mobile-label">標準：</span>
                      {pointStandard(point)}
                    </>
                  ),
                },
                {
                  key: 'result',
                  label: '結果',
                  card: 'note',
                  render: (point) => <PointResult point={point} />,
                },
                {
                  key: 'photos',
                  label: '照片',
                  card: 'meta',
                  render: (point) => (
                    <>
                      <span className="sheet-point-mobile-label">照片：</span>
                      {point.photo_count} 張
                    </>
                  ),
                },
                {
                  key: 'comment',
                  label: '備註',
                  card: 'note',
                  render: (point) => {
                    const result = point.result ?? point.draft
                    if (!result?.comment && !result?.na_reason) return null
                    return (
                      <>
                        {result?.na_reason && (
                          <p>不適用原因：{result.na_reason}</p>
                        )}
                        {result?.comment && <p>備註：{result.comment}</p>}
                      </>
                    )
                  },
                },
                {
                  key: 'action',
                  label: '操作',
                  card: 'action',
                  render: (point) => {
                    if (canCorrect && point.result)
                      return (
                        <Button
                          variant="text"
                          onClick={() => setEditing(point.point_id)}
                        >
                          更正這一項
                        </Button>
                      )
                    if (
                      !point.result &&
                      sheet.allowed_actions.includes('fill')
                    )
                      return (
                        <Link to={`${base}/fill/${point.point_id}`}>去填</Link>
                      )
                    return null
                  },
                },
              ]}
            />
          </>
        )}
        {tab === 'photos' && (
          <>
            {!replacement && !captionPhoto && (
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
      <section className="sheet-evidence-help">
        <h2>弄錯了？</h2>
        <p>
          有疑問請聯絡專案工程師。已完成的單發現備註或照片說明寫錯，可在項目旁按「更正這一項」；判定判錯時，請專案經理作廢這張單後重開。
        </p>
      </section>
      {canFill && (
        <BottomBar aria-label="填寫操作">
          <Button
            variant="primary"
            disabled={filling}
            onClick={() => void startFilling()}
          >
            {sheet.status === 'PENDING'
              ? '開始填寫'
              : remaining
                ? `繼續填寫（還剩 ${remaining} 項）`
                : '完成查驗'}
          </Button>
        </BottomBar>
      )}
      {confirmStart && (
        <ConfirmBox
          modal
          role="dialog"
          title={`這張派給 ${sheet.assignee?.name_zh}，要由你來填嗎？`}
          confirmLabel="由我來填"
          onCancel={() => setConfirmStart(false)}
          onConfirm={async () => {
            setConfirmStart(false)
            await startFilling(true)
          }}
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

/** 共用契約的 condition 是字串；先驗證再交給既有標準 formatter。 */
function pointStandard(point: SheetPoint): string {
  const standard = point.numeric_standard
  if (standard && !NUMERIC_CONDITIONS.includes(standard.condition)) {
    return '標準格式無法辨識，請聯絡工程師。'
  }
  const rangeForm = standard?.range_form
  if (rangeForm && rangeForm !== 'interval' && rangeForm !== 'tolerance') {
    return '標準格式無法辨識，請聯絡工程師。'
  }
  return formatInspectionStandard({
    text_standard: point.text_standard,
    numeric_standard: standard
      ? {
          ...standard,
          condition: standard.condition as NumericCondition,
          range_form:
            rangeForm === 'interval' || rangeForm === 'tolerance'
              ? rangeForm
              : null,
        }
      : null,
    measurement_fields: point.measurement_fields.map((field) => ({
      ...field,
      id: field.field_id,
    })),
  })
}

/** 唯讀摘要保留暫存、嚴重度與不適用資訊，不把有判定當作已填齊。 */
function PointResult({ point }: { point: SheetPoint }) {
  const result = point.result ?? point.draft
  const outcome = result?.outcome
  return (
    <>
      <span>
        {outcome
          ? {
              PASS: '✓ 符合',
              FAIL: '✗ 不符合',
              NA: '不適用',
            }[outcome]
          : '未填'}
      </span>
      {!point.result && point.draft && <p>已暫存，尚未送出這一項。</p>}
      {outcome === 'FAIL' && (
        <p>
          {result?.severity
            ? `嚴重度：${{ MINOR: '輕微', MODERATE: '一般', SEVERE: '嚴重' }[result.severity]}`
            : '已暫存，還要補：嚴重度'}
        </p>
      )}
      {result?.measurements.map((measurement) => {
        const field = point.measurement_fields.find(
          (item) => item.field_id === measurement.field_id,
        )
        const unit = 'unit' in measurement ? measurement.unit : field?.unit
        return (
          <p key={measurement.field_id}>
            {field?.name ?? '實測值'}：
            <NoBreak>
              {measurement.value}
              {unit ? ` ${unit}` : ''}
            </NoBreak>
          </p>
        )
      })}
      {point.needs_refill && <p>這一項需要重填。</p>}
    </>
  )
}
