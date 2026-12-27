import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type RefObject,
} from 'react'

import { withBasePath } from '../../basePath'
import { StatusBadge } from '../../ui/Badge'
import { Notice } from '../../ui/Notice'
import {
  UnsavedLeaveBox,
  useUnsavedNavigationGuard,
} from '../../ui/navigation'
import { STATUS_BADGES } from '../../ui/statusBadge'
import * as api from './api'
import { describeReportError } from './errors'
import { OmittedNonconforming } from './OmittedNonconforming'
import {
  buildSelections,
  chooseContent,
  chooseItem,
  contentKey,
  deriveItem,
  judgmentKeys,
  judgmentWhole,
  omittedIssues,
  omittedPoints,
  savedSelection,
  summarize,
  type ItemScope,
  type JudgmentChange,
  type PhotoScope,
  type PointScope,
  type SavedSelection,
  type SelectionChoices,
} from './selectionModel'
import './ReportCoverage.css'

/** 不放進報告的照片，在畫面上要說明的原因。 */
const EXCLUDED_PHOTO_REASON = '未連結到已選項次，不會放進報告'

const JUDGMENT_LABELS = { PASS: '符合', FAIL: '不符合', NA: '不適用' }

/** 判斷有沒有未存的收錄：直接比對會送出的內容，不另算一套。 */
function signatureOf(
  items: api.ReportPreviewItem[],
  choices: SelectionChoices,
) {
  return JSON.stringify(buildSelections(items, choices))
}

/** 上次確認後新增的內容，合成一句給收合的列使用。 */
function newContentText(scope: ItemScope, newSources: ReadonlySet<string>) {
  const parts = scope.points.flatMap(({ point }) =>
    newSources.has(contentKey('inspection_point', point.id))
      ? [`項次 ${point.sequence}`]
      : judgmentKeys(point).some((key) => newSources.has(key))
        ? [`項次 ${point.sequence} 的判定或實測值`]
        : [],
  )
  const photos = scope.photos.filter((entry) =>
    newSources.has(contentKey('evidence', entry.photo.id)),
  ).length
  return [...parts, ...(photos ? [`${photos} 張照片`] : [])].join('、')
}

/**
 * 本報告收錄：這份報告現在收了哪些查驗單，每張可展開看項次與照片，
 * 取消勾選即不收（RPT-R03、R41、AC03、AC25）。勾選先暫存在畫面上，
 * 按「儲存收錄內容」才存進報告；整張單加減請用「調整收錄的查驗單」。
 * `blockedReason` 有值時不能儲存（例如表單還有沒存的修改）。
 */
export function ReportCoverage({
  projectId,
  detail,
  blockedReason,
  standalone = false,
  onDirtyChange,
  onSaved,
  onReload,
}: {
  projectId: string
  detail: api.ReportDetail
  blockedReason?: string
  /** 獨立一頁時離開要問；嵌在確認資料裡由表單處理。 */
  standalone?: boolean
  onDirtyChange?: (dirty: boolean) => void
  onSaved: (detail: api.ReportDetail) => void
  onReload: () => void
}) {
  const [items, setItems] = useState<api.ReportPreviewItem[]>([])
  const [shown, setShown] = useState<string[]>([])
  const [choices, setChoices] = useState<SelectionChoices>({
    items: new Set(),
    excluded: new Set(),
  })
  const [saved, setSaved] = useState<SavedSelection>(() =>
    savedSelection(null, []),
  )
  const [baseline, setBaseline] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [dropped, setDropped] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reloadable, setReloadable] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [photo, setPhoto] = useState<api.ReportPreviewPhoto | null>(null)
  const photoTrigger = useRef<HTMLButtonElement>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    api
      .getReportCoverage(projectId, controller.signal)
      .then((all) => {
        if (controller.signal.aborted) return
        const next = savedSelection(detail, all)
        // 只列這份報告已收（或項次被取消到不剩）的查驗單；加減整張單另走挑選頁。
        const mine = all.filter((item) => next.choices.items.has(item.id))
        setItems(all)
        setShown(mine.map((item) => item.id))
        setSaved(next)
        setChoices(next.choices)
        setBaseline(signatureOf(all, next.choices))
        setDropped(
          mine.filter((item) => !item.eligible).map((item) => item.title),
        )
        setLoadError('')
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setLoadError('讀不到這份報告的收錄內容，請重新載入。')
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
    // 報告換了版次才重讀；平常的勾選只在畫面上。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, detail.id, detail.form_revision, attempt])

  const scopes = useMemo(
    () =>
      items
        .filter((item) => shown.includes(item.id))
        .map((item) => deriveItem(item, choices)),
    [items, shown, choices],
  )
  const totals = summarize(scopes)
  const dirty =
    baseline !== null && !loading && signatureOf(items, choices) !== baseline
  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])
  const leave = useUnsavedNavigationGuard(
    standalone && dirty,
    '收錄內容的改動還沒有存進報告。確定要離開嗎？',
  )

  async function save() {
    if (busy || blockedReason || totals.items === 0) return
    setBusy(true)
    setError('')
    setReloadable(false)
    try {
      await api.saveReportSelections(
        projectId,
        detail.id,
        buildSelections(items, choices),
        detail.form_revision,
      )
      const updated = await api.getReport(projectId, detail.id)
      if (!alive.current) return
      leave.allowNavigation(() => onSaved(updated))
    } catch (caught: unknown) {
      if (!alive.current) return
      const view = describeReportError(caught, 'select')
      setError(view.message)
      setReloadable(view.reload)
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  const note = blockedReason
    ? blockedReason
    : totals.items === 0
      ? '至少要收錄一張查驗單。'
      : dirty
        ? '收錄內容有改動，按「儲存收錄內容」才會存進報告。'
        : ''

  return (
    <section aria-label="本報告收錄" className="report-panel report-coverage">
      <h3>本報告收錄</h3>
      <p>
        每張查驗單可展開看項次與照片，取消勾選就不收進報告；原始查核紀錄不受影響。
      </p>
      {loading && (
        <Notice variant="info" autoReveal={false}>
          載入收錄內容…
        </Notice>
      )}
      {loadError && (
        <Notice variant="error">
          <p>{loadError}</p>
          <button
            type="button"
            onClick={() => {
              setLoading(true)
              setLoadError('')
              setAttempt((value) => value + 1)
            }}
          >
            重新載入
          </button>
        </Notice>
      )}
      {dropped.length > 0 && (
        <Notice variant="info" className="report-warning">
          <p>這些項目原本在報告裡，但已經不能放進報告：</p>
          <ul>
            {dropped.map((title) => (
              <li key={title}>{title}已待重查，已從本報告移除。</li>
            ))}
          </ul>
        </Notice>
      )}
      <div className="report-coverage-layout">
        <aside aria-label="目前選取摘要" className="report-coverage-summary">
          <h4>目前選取</h4>
          <dl>
            <SummaryValue label="查核項目" value={totals.items} />
            <SummaryValue label="項次" value={totals.points} />
            <SummaryValue label="已有判定" value={totals.judgments} />
            <SummaryValue label="照片" value={totals.photos} />
          </dl>
          <OmittedNonconforming issues={omittedIssues(scopes)} />
        </aside>
        <ul>
          {scopes.map((scope) => (
            <ReportItem
              expanded={expanded.includes(scope.item.id)}
              key={scope.item.id}
              saved={saved}
              scope={scope}
              onContentChange={(keys, checked) =>
                setChoices(chooseContent(choices, keys, checked))
              }
              onPhoto={(selectedPhoto, trigger) => {
                photoTrigger.current = trigger
                setPhoto(selectedPhoto)
              }}
              onSelect={(checked) =>
                setChoices(chooseItem(scope.item, choices, checked))
              }
              onToggle={() =>
                setExpanded((current) =>
                  current.includes(scope.item.id)
                    ? current.filter((id) => id !== scope.item.id)
                    : [...current, scope.item.id],
                )
              }
            />
          ))}
        </ul>
      </div>
      {error && (
        <Notice variant="error">
          <p>{error}</p>
          {reloadable && (
            <button type="button" onClick={onReload}>
              載入最新內容
            </button>
          )}
        </Notice>
      )}
      <div className="report-actions">
        <button
          aria-busy={busy}
          aria-describedby="report-coverage-note"
          className="btn-primary"
          disabled={
            !dirty || busy || Boolean(blockedReason) || totals.items === 0
          }
          type="button"
          onClick={() => void save()}
        >
          {busy ? '保存中…' : '儲存收錄內容'}
        </button>
        <span id="report-coverage-note" className="report-help">
          {note}
        </span>
      </div>
      {standalone && <UnsavedLeaveBox guard={leave} />}
      {photo && (
        <PhotoDialog
          onClose={() => setPhoto(null)}
          photo={photo}
          triggerRef={photoTrigger}
        />
      )}
    </section>
  )
}

function SummaryValue({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  )
}

/** 只收了一部分時顯示「部分」狀態；鍵盤與讀屏由原生核取方塊處理。 */
function ScopeCheckbox({
  checked,
  partial = false,
  ...rest
}: {
  checked: boolean
  partial?: boolean
  disabled: boolean
  'aria-label'?: string
  onChange: (event: ChangeEvent<HTMLInputElement>) => void
}) {
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (box.current) box.current.indeterminate = partial
  }, [partial])
  return (
    <input
      {...rest}
      aria-checked={partial ? 'mixed' : checked}
      checked={checked}
      ref={box}
      type="checkbox"
    />
  )
}

function ReportItem({
  expanded,
  scope,
  saved,
  onPhoto,
  onSelect,
  onContentChange,
  onToggle,
}: {
  expanded: boolean
  scope: ItemScope
  saved: SavedSelection
  onPhoto: (photo: api.ReportPreviewPhoto, trigger: HTMLButtonElement) => void
  onSelect: (checked: boolean) => void
  onContentChange: (keys: string[], checked: boolean) => void
  onToggle: () => void
}) {
  const { item, counts } = scope
  const partial = scope.included && counts.selected < counts.total
  const excludedCount = scope.photos.filter(
    (entry) => !entry.reportable,
  ).length
  // 沒勾的項目不提醒「沒有收錄」，但要看得出裡面有不符合。
  const nonconforming = item.points.filter(
    (point) => point.judgment === 'FAIL',
  ).length
  const omitted = omittedPoints(scope)
  const changed = scope.points.flatMap(({ point }) => {
    const change = saved.judgmentChanges.get(point.id)
    return change ? [`項次 ${point.sequence}（${changeText(change)}）`] : []
  })
  const added = newContentText(scope, saved.newSources)
  return (
    <li className="report-coverage-item">
      <label className="report-coverage-item-main">
        <ScopeCheckbox
          checked={scope.included}
          partial={partial}
          disabled={!item.eligible}
          onChange={(event) => onSelect(event.target.checked)}
        />
        <span>
          <strong>{item.title}</strong>
          <small>
            {item.task_name}｜{item.zone_name ?? '未設定分區'}
          </small>
          {partial && (
            <small aria-live="polite">
              已選 {counts.selected} / {counts.total}{' '}
              項次內容、判定量測、照片與註記
            </small>
          )}
        </span>
        {!item.eligible && (
          <em>
            {item.ineligible_reason === 'needs_reinspection'
              ? '待重查'
              : '尚未完成'}
          </em>
        )}
      </label>
      {!item.eligible && (
        <p className="report-coverage-disabled-reason">
          {item.ineligible_reason === 'needs_reinspection'
            ? '此項目待重查，完成複查後即可選取。'
            : '此項目尚未完成，完成查核後即可選取。'}
        </p>
      )}
      {scope.emptied && (
        <p className="report-coverage-point-note" role="status">
          這個項目沒有勾選任何項次，因此不會放進報告。
        </p>
      )}
      {omitted.length > 0 && (
        <p className="report-coverage-point-note is-warning" role="note">
          有 {omitted.length} 個不符合沒有收錄：{omitted.join('、')}。
        </p>
      )}
      {scope.chosen && changed.length > 0 && (
        <p className="report-coverage-point-note" role="note">
          上次確認後判定改變：{changed.join('、')}。
        </p>
      )}
      {scope.chosen && added && (
        <p className="report-coverage-point-note" role="note">
          上次確認後新增：{added}。新增的內容預設勾選，請確認要不要收錄。
        </p>
      )}
      <button aria-expanded={expanded} onClick={onToggle} type="button">
        {expanded
          ? '收合項次與照片'
          : `展開項次與照片（${item.points.length} 項次${nonconforming ? `，其中 ${nonconforming} 項不符合` : ''}、${item.photos.length} 張照片${excludedCount ? `，${excludedCount} 張不放進報告` : ''}）`}
      </button>
      {expanded && (
        <div className="report-coverage-details">
          {item.eligible && !scope.chosen && (
            <p className="report-coverage-selection-note">
              先勾選這個項目，才能挑選下面的內容。
            </p>
          )}
          {/* role="list"：Safari 在 list-style: none 時會丟掉清單語意。 */}
          <ol role="list">
            {scope.points.map((entry) => (
              <PointChoice
                entry={entry}
                key={entry.point.id}
                onContentChange={onContentChange}
                saved={saved}
                scope={scope}
              />
            ))}
          </ol>
          <div aria-label="查核照片" className="report-coverage-photos">
            {orderedPhotos(scope).map((entry, index) => (
              <PhotoChoice
                entry={entry}
                key={entry.photo.id}
                name={`收錄${item.title}第 ${index + 1} 張照片`}
                onContentChange={onContentChange}
                onPhoto={onPhoto}
                saved={saved}
                scope={scope}
              />
            ))}
          </div>
        </div>
      )}
    </li>
  )
}

function changeText(change: JudgmentChange) {
  return `${JUDGMENT_LABELS[change.before]} → ${JUDGMENT_LABELS[change.after]}`
}

/** 上次確認挑選後才出現的內容；預設勾選，但要讓人看得出來。 */
function NewMark({ shown }: { shown: boolean }) {
  return shown ? <span className="report-coverage-new">新增</span> : null
}

/** 一個項次與它的判定、實測值；項次沒收時，判定跟著不收。 */
function PointChoice({
  entry,
  scope,
  saved,
  onContentChange,
}: {
  entry: PointScope
  scope: ItemScope
  saved: SavedSelection
  onContentChange: (keys: string[], checked: boolean) => void
}) {
  const { point } = entry
  const pointKey = contentKey('inspection_point', point.id)
  const change = saved.judgmentChanges.get(point.id)
  return (
    <li value={point.sequence}>
      {/* 編號自己排：Safari 的原生編號會壓到勾選框。 */}
      <span aria-hidden="true" className="report-coverage-point-no">
        {point.sequence}.
      </span>
      <label className="report-coverage-child-choice">
        <ScopeCheckbox
          aria-label={`收錄${scope.item.title}第 ${point.sequence} 項次`}
          checked={entry.included}
          disabled={!scope.chosen}
          onChange={(event) =>
            onContentChange([pointKey], event.target.checked)
          }
        />
        <strong>{point.title}</strong>
        <NewMark shown={saved.newSources.has(pointKey)} />
      </label>
      <p>{point.instruction}</p>
      {entry.omittedNonconforming && (
        <p className="report-coverage-point-note is-warning" role="note">
          {entry.omittedNonconforming === 'point'
            ? '已從本報告排除此不符合項次；查核判定仍保留在原紀錄中。'
            : '這個項次的不符合判定沒有收錄；查核判定仍保留在原紀錄中。'}
        </p>
      )}
      {point.result_id && (
        <label className="report-coverage-child-choice">
          <ScopeCheckbox
            aria-label={`收錄${scope.item.title}第 ${point.sequence} 項次的判定與實測值`}
            checked={judgmentWhole(entry)}
            partial={entry.judgmentIncluded && !judgmentWhole(entry)}
            disabled={!entry.included}
            onChange={(event) =>
              onContentChange(judgmentKeys(point), event.target.checked)
            }
          />
          收錄判定與實測值
          <NewMark
            shown={
              !saved.newSources.has(pointKey) &&
              judgmentKeys(point).some((key) => saved.newSources.has(key))
            }
          />
        </label>
      )}
      <span className="report-coverage-point-judgment">
        判定：
        {point.judgment ? <StatusBadge status={point.judgment} /> : '未判定'}
        {point.severity
          ? `｜程度：${STATUS_BADGES[point.severity].label}`
          : ''}
        {change ? `｜上次確認後改變：${changeText(change)}` : ''}
      </span>
    </li>
  )
}

/** 一張照片與它的註記；所屬項次都沒收時，照片與註記一起不收。 */
function PhotoChoice({
  entry,
  scope,
  saved,
  name,
  onPhoto,
  onContentChange,
}: {
  entry: PhotoScope
  scope: ItemScope
  saved: SavedSelection
  name: string
  onPhoto: (photo: api.ReportPreviewPhoto, trigger: HTMLButtonElement) => void
  onContentChange: (keys: string[], checked: boolean) => void
}) {
  const { photo } = entry
  const photoKey = contentKey('evidence', photo.id)
  const pointsOmitted = scope.included && entry.reportable && !entry.available
  return (
    <figure>
      <button
        onClick={(event) => onPhoto(photo, event.currentTarget)}
        type="button"
      >
        <ProtectedThumbnail photo={photo} />
        <span>看原比例</span>
      </button>
      <figcaption>
        {photo.overview
          ? '總覽照片'
          : pointLabels(
              // 報告只標仍收錄的項次；都沒收時列出原本所屬的項次。
              entry.pointIds.length ? entry.pointIds : photo.point_ids,
              scope.item.points,
            )}
        <NewMark shown={saved.newSources.has(photoKey)} />
        {!entry.reportable && (
          <small className="report-coverage-photo-excluded">
            {EXCLUDED_PHOTO_REASON}
          </small>
        )}
        {pointsOmitted && (
          <small className="report-coverage-photo-excluded">
            所屬項次沒有收錄，不會放進報告
          </small>
        )}
        {entry.reportable && (
          <label className="report-coverage-child-choice">
            <ScopeCheckbox
              aria-label={name}
              checked={entry.included}
              disabled={!entry.available}
              onChange={(event) =>
                onContentChange([photoKey], event.target.checked)
              }
            />
            收錄照片
          </label>
        )}
        {entry.reportable && photo.caption && (
          <>
            <p>{photo.caption}</p>
            <label className="report-coverage-child-choice">
              <ScopeCheckbox
                aria-label={`${name}註記`}
                checked={entry.captionIncluded}
                disabled={!entry.included}
                onChange={(event) =>
                  onContentChange(
                    [contentKey('evidence_caption', photo.id)],
                    event.target.checked,
                  )
                }
              />
              收錄照片註記
            </label>
          </>
        )}
      </figcaption>
    </figure>
  )
}

function pointLabels(
  pointIds: string[],
  points: api.ReportPreviewItem['points'],
) {
  const linked = points
    .map((point, index) => ({ point, index }))
    .filter(({ point }) => pointIds.includes(point.id))
    .sort(
      (left, right) =>
        left.point.sequence - right.point.sequence || left.index - right.index,
    )
  return linked.length
    ? `項次 ${linked.map(({ point }) => point.sequence).join('、')}`
    : '未連結項次'
}

/** 總覽照片在前，其餘依所屬項次排序；同序維持來源順序。 */
function orderedPhotos({ item, photos }: ItemScope) {
  const sequenceByPointId = new Map(
    item.points.map((point) => [point.id, point.sequence]),
  )
  return photos
    .map((entry, index) => {
      const sequences = entry.photo.point_ids
        .map((pointId) => sequenceByPointId.get(pointId))
        .filter((sequence): sequence is number => sequence !== undefined)
      return {
        entry,
        index,
        firstSequence: sequences.length ? Math.min(...sequences) : Infinity,
      }
    })
    .sort(
      (left, right) =>
        Number(right.entry.photo.overview) -
          Number(left.entry.photo.overview) ||
        left.firstSequence - right.firstSequence ||
        left.index - right.index,
    )
    .map(({ entry }) => entry)
}

/**
 * 照片網址由 <img> 直接請求、不經 http.ts，後端回傳的又是不含前綴的
 * 路徑，所以顯示前要自己補部署子路徑（DPL-R09）。
 */
function ProtectedThumbnail({ photo }: { photo: api.ReportPreviewPhoto }) {
  const [failed, setFailed] = useState(false)
  return failed ? (
    <span className="report-coverage-photo-unavailable">照片目前無法讀取</span>
  ) : (
    <img
      alt={photo.overview ? '查核總覽照片' : '查核項次照片'}
      loading="lazy"
      onError={() => setFailed(true)}
      src={withBasePath(photo.thumbnail_url)}
    />
  )
}

function PhotoDialog({
  onClose,
  photo,
  triggerRef,
}: {
  onClose: () => void
  photo: api.ReportPreviewPhoto
  triggerRef: RefObject<HTMLButtonElement | null>
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const dialog = dialogRef.current
    const trigger = triggerRef.current
    if (!dialog) return
    if (typeof dialog.showModal === 'function') dialog.showModal()
    else dialog.setAttribute('open', '')
    closeRef.current?.focus({ preventScroll: true })
    return () => {
      if (dialog.open && typeof dialog.close === 'function') dialog.close()
      else dialog.removeAttribute('open')
      window.setTimeout(() => trigger?.focus(), 0)
    }
  }, [triggerRef])
  return (
    <dialog
      aria-label="查核照片原比例查看"
      aria-modal="true"
      className="report-coverage-photo-dialog"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      ref={dialogRef}
    >
      <button onClick={onClose} ref={closeRef} type="button">
        關閉照片
      </button>
      {failed ? (
        <p className="notice notice-warning" role="status">
          照片目前無法讀取，請確認內業照片權限。
        </p>
      ) : (
        <img
          alt="查核照片原比例"
          onError={() => setFailed(true)}
          src={withBasePath(photo.image_url)}
        />
      )}
    </dialog>
  )
}
