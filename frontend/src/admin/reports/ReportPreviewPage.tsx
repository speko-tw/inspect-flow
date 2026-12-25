import { Notice } from '../../ui/Notice'
import { ReportTemplateChoice } from './ReportTemplateChoice'
import { useReportTemplateChoice } from './useReportTemplateChoice'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type RefObject,
} from 'react'
import { useParams, useSearchParams } from 'react-router'

import { withBasePath } from '../../basePath'
import { httpErrorMessage } from '../../http'
import { StatusBadge } from '../../ui/Badge'
import { revealElement } from '../../ui/reveal'
import { STATUS_BADGES } from '../../ui/statusBadge'
import {
  UnsavedLeaveBox,
  useUnsavedNavigationGuard,
} from '../../ui/navigation'
import {
  getReport,
  getReportPreviewSources,
  type ReportPreviewFilters,
  type ReportPreviewItem,
  type ReportPreviewPhoto,
  type ReportSelectionEntry,
} from './api'
import {
  buildSelections,
  chooseContent,
  chooseItem,
  contentKey,
  deriveItem,
  EMPTY_CHOICES,
  judgmentKeys,
  judgmentWhole,
  mixesLevels,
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
import { OmittedNonconforming } from './OmittedNonconforming'
import './ReportPreviewPage.css'

const EMPTY_FILTERS: ReportPreviewFilters = {}

/** 不放進報告的照片，在畫面上要說明的原因。 */
const EXCLUDED_PHOTO_REASON = '未連結到已選項次，不會放進報告'

const JUDGMENT_LABELS = { PASS: '符合', FAIL: '不符合', NA: '不適用' }

/** 判斷有沒有未存的挑選：直接比對會送出的內容，不另算一套。 */
function signatureOf(items: ReportPreviewItem[], choices: SelectionChoices) {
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
 * 報告第一步：挑選查核項目。勾選先暫存在畫面上，按「下一步」才存進報告。
 * `canGenerate` 與後端的授權一致（project_inspection_item.edit）。
 * 網址帶報告 ID 時，由報告詳情還原已存的選擇。
 * `onContinue` 收到要存的逐層勾選，成功時回傳「要導覽時才執行」的動作，
 * 讓離開確認不誤攔；有未存的挑選時，返回報告會先問（ADM-R15）。
 */
export function ReportSourcePicker({
  canGenerate = false,
  busy = false,
  onContinue,
  onReturn,
  chooseTemplate = false,
}: {
  canGenerate?: boolean
  chooseTemplate?: boolean
  busy?: boolean
  onContinue: (
    selections: ReportSelectionEntry[],
    templateVersionId?: string,
  ) => Promise<(() => void) | void>
  onReturn: () => void
}) {
  const { projectId = '' } = useParams()
  const [searchParams] = useSearchParams()
  // 已建立的報告不能換樣板，只有新報告需要選。
  const selectable = chooseTemplate && canGenerate
  const template = useReportTemplateChoice(projectId, selectable)
  const [draft, setDraft] = useState<ReportPreviewFilters>(EMPTY_FILTERS)
  const [filters, setFilters] = useState<ReportPreviewFilters>(EMPTY_FILTERS)
  const [items, setItems] = useState<ReportPreviewItem[]>([])
  const [choices, setChoices] = useState<SelectionChoices>(EMPTY_CHOICES)
  const [saved, setSaved] = useState<SavedSelection>(() =>
    savedSelection(null, []),
  )
  const [filterOptions, setFilterOptions] = useState<ReportPreviewItem[]>([])
  const [expanded, setExpanded] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [dateError, setDateError] = useState<string | null>(null)
  const [sourceError, setSourceError] = useState<{
    message: string
    focus: boolean
  } | null>(null)
  const [requestVersion, setRequestVersion] = useState(0)
  // 原本收錄、但現在已待重查而被移出的項目（載入時不勾選，並說明原因）。
  const [dropped, setDropped] = useState<string[]>([])
  // 已存進報告的內容；第一次載入後固定，套用篩選清掉勾選才算有改動。
  const [baseline, setBaseline] = useState<string | null>(null)
  const [selectionNotice, setSelectionNotice] = useState('')
  const [selectionAttempt, setSelectionAttempt] = useState(0)
  const [levelNotice, setLevelNotice] = useState('')
  const [levelAttempt, setAttempt] = useState(0)
  // 同文的新操作仍需依 UDS-R18 揭露。
  function showLevelNotice(message: string) {
    setAttempt((value) => value + 1)
    setLevelNotice(message)
  }
  const [photo, setPhoto] = useState<ReportPreviewPhoto | null>(null)
  const photoTriggerRef = useRef<HTMLButtonElement>(null)
  const dateErrorRef = useRef<HTMLParagraphElement>(null)
  const sourceErrorRef = useRef<HTMLParagraphElement>(null)
  const focusSourceError = useRef(false)
  // 已存的項目只在第一次載入時勾起；套用篩選後依規則清除勾選。
  const restoreItems = useRef(true)
  const reportId = searchParams.get('report')

  useEffect(() => {
    if (!dateError) return
    revealElement(dateErrorRef.current)
    dateErrorRef.current?.focus({ preventScroll: true })
  }, [dateError])

  useEffect(() => {
    const focusFailure = focusSourceError.current
    focusSourceError.current = false
    const controller = new AbortController()
    let active = true
    // 先讀來源、再讀報告：報告的識別不會比來源舊，重新查核剛好在中間
    // 完成時，存檔會被後端擋下，不會把刻意取消的內容當成沒取消。
    getReportPreviewSources(projectId, filters, controller.signal)
      .then(async (result) => ({
        result,
        report: reportId ? await getReport(projectId, reportId) : null,
      }))
      .then(({ result, report }) => {
        // 兩個請求都回來才檢查：較早的查詢不得蓋掉較新的清單。
        if (!active) return
        const next = savedSelection(report, result.items)
        const restored = restoreItems.current
          ? next.choices
          : { ...next.choices, items: new Set<string>() }
        setSourceError(null)
        setDropped(
          result.items
            .filter((item) => !item.eligible && restored.items.has(item.id))
            .map((item) => item.title),
        )
        setItems(result.items)
        setSaved(next)
        setChoices(restored)
        setBaseline(
          (current) => current ?? signatureOf(result.items, next.choices),
        )
        restoreItems.current = false
        if (Object.values(filters).every((value) => !value)) {
          setFilterOptions(result.items)
        }
      })
      .catch((caught: unknown) => {
        if (active && !controller.signal.aborted) {
          setSourceError({
            message: httpErrorMessage(caught, {
              fallback: '無法載入查核項目。',
            }),
            focus: focusFailure,
          })
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
      controller.abort()
    }
  }, [filters, projectId, requestVersion, reportId])

  useEffect(() => {
    if (!sourceError?.focus) return
    revealElement(sourceErrorRef.current)
    sourceErrorRef.current?.focus({ preventScroll: true })
  }, [sourceError])

  const scopes = useMemo(
    () => items.map((item) => deriveItem(item, choices)),
    [items, choices],
  )
  const totals = summarize(scopes)
  const signature = useMemo(
    () => signatureOf(items, choices),
    [items, choices],
  )
  const dirty = baseline !== null && !loading && signature !== baseline
  const leave = useUnsavedNavigationGuard(
    dirty || template.changed,
    '挑選的項目還沒有存進報告。確定要離開嗎？',
  )
  const generating = busy
  const eligibleScopes = scopes.filter((scope) => scope.item.eligible)
  const levels = new Set(
    eligibleScopes.map((scope) => scope.item.inspection_level),
  )
  const canSelectAll = levels.size <= 1
  const allSelected =
    eligibleScopes.length > 0 &&
    eligibleScopes.every((scope) => scope.included)

  function changeFilter(key: keyof ReportPreviewFilters, value: string) {
    setDraft((current) => ({ ...current, [key]: value || undefined }))
  }

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const start = draft.completed_from
    const end = draft.completed_to
    if (start && end && start > end) {
      setDateError('完成日期起日不可晚於迄日。')
      return
    }
    setDateError(null)
    if (JSON.stringify(filters) === JSON.stringify(draft)) return
    restoreItems.current = false
    focusSourceError.current = true
    setSelectionAttempt((attempt) => attempt + 1)
    setSelectionNotice(
      scopes.some((scope) => scope.chosen) ? '已清除已勾選項目。' : '',
    )
    showLevelNotice('')
    setLoading(true)
    setSourceError(null)
    setItems([])
    setChoices(EMPTY_CHOICES)
    setExpanded([])
    setFilters({ ...draft })
    setRequestVersion((version) => version + 1)
  }

  function retrySourceLoad() {
    focusSourceError.current = true
    setLoading(true)
    setSourceError(null)
    setRequestVersion((version) => version + 1)
  }

  /** 所有勾選都由這裡套用：先確認不會混入另一種檢查層級（RPT-R04）。 */
  function change(next: SelectionChoices) {
    if (mixesLevels(items, choices, next)) {
      showLevelNotice('不同檢查層級不可混合，請另建報告。')
      return
    }
    showLevelNotice('')
    setChoices(next)
  }

  function toggleAll() {
    if (!canSelectAll) {
      showLevelNotice(
        '目前結果含多種檢查層級；請逐項選取同一層級，其他層級需另建報告。',
      )
      return
    }
    change(
      eligibleScopes.reduce(
        (next, { item }) => chooseItem(item, next, !allSelected),
        choices,
      ),
    )
  }

  return (
    <section
      className="report-preview"
      aria-labelledby="report-preview-heading"
    >
      <header className="report-preview-header">
        <div>
          <h2 id="report-preview-heading">挑選查核項目</h2>
          <p>選取已完成項目，確認報告內容摘要。</p>
        </div>
        <button
          className="report-preview-return"
          onClick={onReturn}
          type="button"
        >
          返回報告
        </button>
      </header>

      {selectable && <ReportTemplateChoice choice={template} />}

      <form className="report-preview-filters" onSubmit={applyFilters}>
        <label>
          分區
          <select
            value={draft.zone_id ?? ''}
            onChange={(event) => changeFilter('zone_id', event.target.value)}
          >
            <option value="">全部分區</option>
            {unique(filterOptions, 'zone_id', 'zone_name').map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          工項
          <select
            aria-describedby="report-work-item-help"
            value={draft.work_item_id ?? ''}
            onChange={(event) =>
              changeFilter('work_item_id', event.target.value)
            }
          >
            <option value="">全部工項</option>
            {unique(filterOptions, 'project_item_id', 'title').map(
              (option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ),
            )}
          </select>
          <span className="report-preview-sr-only" id="report-work-item-help">
            依專案查核項目篩選。
          </span>
        </label>
        <label>
          完成日期（起）
          <span
            className="report-preview-date"
            data-empty={!draft.completed_from}
          >
            <input
              aria-label="完成日期（起）"
              aria-describedby="completed_from-help"
              type="date"
              value={draft.completed_from ?? ''}
              onChange={(event) =>
                changeFilter('completed_from', event.target.value)
              }
            />
            {!draft.completed_from && <span aria-hidden="true">不限</span>}
          </span>
          <span className="report-preview-sr-only" id="completed_from-help">
            留空表示不限日期，選擇日期後再套用篩選。
          </span>
        </label>
        <label>
          完成日期（迄）
          <span
            className="report-preview-date"
            data-empty={!draft.completed_to}
          >
            <input
              aria-label="完成日期（迄）"
              aria-describedby="completed_to-help"
              type="date"
              value={draft.completed_to ?? ''}
              onChange={(event) =>
                changeFilter('completed_to', event.target.value)
              }
            />
            {!draft.completed_to && <span aria-hidden="true">不限</span>}
          </span>
          <span className="report-preview-sr-only" id="completed_to-help">
            留空表示不限日期，選擇日期後再套用篩選。
          </span>
        </label>
        <label>
          查核計畫
          <select
            value={draft.plan_id ?? ''}
            onChange={(event) => changeFilter('plan_id', event.target.value)}
          >
            <option value="">全部計畫</option>
            {unique(filterOptions, 'plan_id', 'plan_name').map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </select>
        </label>
        <button type="submit">套用篩選</button>
        <p className="report-preview-filter-note">
          日期以 Asia/Taipei 日曆日含起訖日；變更篩選會清除已勾選項目。
        </p>
        {dateError && (
          <p
            className="notice notice-error"
            ref={dateErrorRef}
            role="alert"
            tabIndex={-1}
          >
            {dateError}
          </p>
        )}
      </form>

      <div className="report-preview-layout">
        <section
          aria-label="查核項目清單"
          className="report-preview-list"
          id="report-selection-list"
          tabIndex={-1}
        >
          <div className="report-preview-list-heading">
            <label>
              <input
                checked={allSelected}
                disabled={!canSelectAll || eligibleScopes.length === 0}
                onChange={toggleAll}
                type="checkbox"
              />
              全選目前結果
            </label>
            {!canSelectAll && (
              <span>目前結果含多種檢查層級；逐項勾選時會保留層級規則。</span>
            )}
          </div>
          <p className="report-preview-selection-note">
            變更篩選會清除已勾選項目。
          </p>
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
          {selectionNotice && (
            <Notice
              variant="info"
              requestKey={selectionAttempt}
              className="notice notice-info"
            >
              {selectionNotice}
            </Notice>
          )}
          {levelNotice && (
            <Notice
              variant="error"
              requestKey={levelAttempt}
              className="notice notice-warning"
            >
              {levelNotice}
            </Notice>
          )}
          {loading && (
            <p className="notice notice-info" role="status">
              載入查核項目…
            </p>
          )}
          {sourceError && (
            <p
              className="notice notice-error"
              ref={sourceErrorRef}
              role="alert"
              tabIndex={-1}
            >
              {sourceError.message}{' '}
              <button onClick={retrySourceLoad} type="button">
                重新載入
              </button>
            </p>
          )}
          {!loading && !sourceError && items.length === 0 && (
            <p className="report-preview-empty">
              目前篩選條件沒有可顯示的查核項目。
            </p>
          )}
          <ul>
            {[...scopes]
              .sort(
                (left, right) =>
                  Number(right.item.eligible) - Number(left.item.eligible),
              )
              .map((scope) => (
                <ReportItem
                  expanded={expanded.includes(scope.item.id)}
                  scope={scope}
                  saved={saved}
                  key={scope.item.id}
                  onPhoto={(selectedPhoto, trigger) => {
                    photoTriggerRef.current = trigger
                    setPhoto(selectedPhoto)
                  }}
                  onToggle={() =>
                    setExpanded((current) =>
                      current.includes(scope.item.id)
                        ? current.filter((id) => id !== scope.item.id)
                        : [...current, scope.item.id],
                    )
                  }
                  onSelect={(checked) =>
                    change(chooseItem(scope.item, choices, checked))
                  }
                  onContentChange={(keys, checked) =>
                    change(chooseContent(choices, keys, checked))
                  }
                />
              ))}
          </ul>
        </section>
        <aside aria-label="目前選取摘要" className="report-preview-summary">
          <h3>目前選取</h3>
          <dl>
            <SummaryValue label="查核項目" value={totals.items} />
            <SummaryValue label="項次" value={totals.points} />
            <SummaryValue label="已有判定" value={totals.judgments} />
            <SummaryValue label="照片" value={totals.photos} />
          </dl>
          {selectable && (
            <p className="report-preview-template">
              報告樣板：
              {template.selected
                ? `${template.selected.name}・v${template.selected.version}`
                : '系統內建自主檢查表'}
            </p>
          )}
          <OmittedNonconforming issues={omittedIssues(scopes)} />
        </aside>
      </div>
      <div className="report-preview-generate-row">
        <button
          aria-busy={generating}
          aria-describedby="report-generate-help"
          className="report-preview-generate"
          disabled={!canGenerate || totals.items === 0 || generating}
          onClick={() =>
            void onContinue(
              buildSelections(items, choices),
              template.selected?.active_version_id,
            ).then((proceed) => {
              if (proceed) leave.allowNavigation(proceed)
              // 可能是樣板剛換版：重新讀取，讓摘要顯示目前的版本再確認。
              else template.reload()
            })
          }
          type="button"
        >
          {generating ? '保存中…' : '下一步：填寫報告資料'}
        </button>
        <span
          className="report-preview-generate-help"
          id="report-generate-help"
        >
          {!canGenerate
            ? '你在這個專案沒有產生報告的權限，需要的話請洽專案管理人。'
            : totals.items === 0
              ? '先勾選至少一個查核項目。'
              : '下一步會先存好挑選範圍，再讓你填寫報告資料。'}
        </span>
      </div>
      <UnsavedLeaveBox guard={leave} />
      {photo && (
        <PhotoDialog
          onClose={() => setPhoto(null)}
          photo={photo}
          triggerRef={photoTriggerRef}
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
  onPhoto: (photo: ReportPreviewPhoto, trigger: HTMLButtonElement) => void
  onSelect: (checked: boolean) => void
  onContentChange: (keys: string[], checked: boolean) => void
  onToggle: () => void
}) {
  const { item, counts } = scope
  const partial = scope.included && counts.selected < counts.total
  const excludedCount = scope.photos.filter(
    (entry) => !entry.reportable,
  ).length
  // 沒勾的項目不提醒「沒有收錄」，但挑選時要看得出裡面有不符合。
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
    <li className="report-preview-item">
      <label className="report-preview-item-main">
        <ScopeCheckbox
          checked={scope.included}
          partial={partial}
          disabled={!item.eligible}
          onChange={(event) => onSelect(event.target.checked)}
        />
        <span>
          <strong>{item.title}</strong>
          <small>
            {item.task_name}｜{item.plan_name}｜
            {item.zone_name ?? '未設定分區'}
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
        <p className="report-preview-disabled-reason">
          {item.ineligible_reason === 'needs_reinspection'
            ? '此項目待重查，完成複查後即可選取。'
            : '此項目尚未完成，完成查核後即可選取。'}
        </p>
      )}
      {scope.emptied && (
        <p className="report-preview-point-note" role="status">
          這個項目沒有勾選任何項次，因此不會放進報告。
        </p>
      )}
      {omitted.length > 0 && (
        <p className="report-preview-point-note is-warning" role="note">
          有 {omitted.length} 個不符合沒有收錄：{omitted.join('、')}。
        </p>
      )}
      {scope.chosen && changed.length > 0 && (
        <p className="report-preview-point-note" role="note">
          上次確認後判定改變：{changed.join('、')}。
        </p>
      )}
      {scope.chosen && added && (
        <p className="report-preview-point-note" role="note">
          上次確認後新增：{added}。新增的內容預設勾選，請確認要不要收錄。
        </p>
      )}
      <button aria-expanded={expanded} onClick={onToggle} type="button">
        {expanded
          ? '收合項次與照片'
          : `展開項次與照片（${item.points.length} 項次${nonconforming ? `，其中 ${nonconforming} 項不符合` : ''}、${item.photos.length} 張照片${excludedCount ? `，${excludedCount} 張不放進報告` : ''}）`}
      </button>
      {expanded && (
        <div className="report-preview-details">
          {item.eligible && !scope.chosen && (
            <p className="report-preview-selection-note">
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
          <div aria-label="查核照片" className="report-preview-photos">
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
  return shown ? <span className="report-preview-new">新增</span> : null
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
      <span aria-hidden="true" className="report-preview-point-no">
        {point.sequence}.
      </span>
      <label className="report-preview-child-choice">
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
        <p className="report-preview-point-note is-warning" role="note">
          {entry.omittedNonconforming === 'point'
            ? '已從本報告排除此不符合項次；查核判定仍保留在原紀錄中。'
            : '這個項次的不符合判定沒有收錄；查核判定仍保留在原紀錄中。'}
        </p>
      )}
      {point.result_id && (
        <label className="report-preview-child-choice">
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
      <span className="report-preview-point-judgment">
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
  onPhoto: (photo: ReportPreviewPhoto, trigger: HTMLButtonElement) => void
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
          <small className="report-preview-photo-excluded">
            {EXCLUDED_PHOTO_REASON}
          </small>
        )}
        {pointsOmitted && (
          <small className="report-preview-photo-excluded">
            所屬項次沒有收錄，不會放進報告
          </small>
        )}
        {entry.reportable && (
          <label className="report-preview-child-choice">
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
            <label className="report-preview-child-choice">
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

function pointLabels(pointIds: string[], points: ReportPreviewItem['points']) {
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

function unique(
  items: ReportPreviewItem[],
  idKey: 'zone_id' | 'project_item_id' | 'plan_id',
  nameKey: 'zone_name' | 'title' | 'plan_name',
) {
  const values = new Map<string, string>()
  for (const item of items) {
    const id = item[idKey]
    const name = item[nameKey]
    if (id && name) values.set(id, name)
  }
  return [...values].map(([id, name]) => ({ id, name }))
}

/**
 * 照片網址由 <img> 直接請求、不經 http.ts，後端回傳的又是不含前綴的
 * 路徑，所以顯示前要自己補部署子路徑（DPL-R09）。
 */
function ProtectedThumbnail({ photo }: { photo: ReportPreviewPhoto }) {
  const [failed, setFailed] = useState(false)
  return failed ? (
    <span className="report-preview-photo-unavailable">照片目前無法讀取</span>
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
  photo: ReportPreviewPhoto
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
      className="report-preview-photo-dialog"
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

export { default } from './ReportWorkspace'
