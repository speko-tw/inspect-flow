import { Notice } from '../../ui/Notice'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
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
  getReportPreviewSources,
  type ReportPreviewFilters,
  type ReportPreviewItem,
  type ReportPreviewPhoto,
} from './api'
import { getReport } from './api'
import { EXCLUDED_PHOTO_REASON, isReportPhoto } from './generation'
import './ReportPreviewPage.css'

const EMPTY_FILTERS: ReportPreviewFilters = {}

type SelectableItem = ReportPreviewItem & { selected: boolean }

function contentSelected(
  item: SelectableItem,
  type: string,
  id: string,
): boolean {
  return item.selected_content?.[`${type}:${id}`] ?? true
}

function selectedPoints(item: SelectableItem) {
  return item.points.filter((point) =>
    contentSelected(item, 'inspection_point', point.id),
  )
}

function hasSelectedScope(item: SelectableItem) {
  return item.points.length === 0 || selectedPoints(item).length > 0
}

function selectedPhotos(item: SelectableItem) {
  return item.photos.filter(
    (photo) =>
      isReportPhoto(item, photo) &&
      contentSelected(item, 'evidence', photo.id) &&
      (photo.overview ||
        photo.point_ids.some((id) =>
          contentSelected(item, 'inspection_point', id),
        )),
  )
}

function contentCounts(
  item: SelectableItem,
  excludedCaptionIds: ReadonlySet<string>,
) {
  const states = item.points.map((point) =>
    contentSelected(item, 'inspection_point', point.id),
  )
  for (const point of item.points) {
    if (!point.result_id) continue
    states.push(
      contentSelected(item, 'inspection_point', point.id) &&
        contentSelected(item, 'result', point.result_id) &&
        point.measurement_ids.every((id) =>
          contentSelected(item, 'measurement', id),
        ),
    )
  }
  for (const photo of item.photos.filter((entry) =>
    isReportPhoto(item, entry),
  )) {
    const selected =
      contentSelected(item, 'evidence', photo.id) &&
      (photo.overview ||
        photo.point_ids.some((id) =>
          contentSelected(item, 'inspection_point', id),
        ))
    states.push(selected)
    if (photo.caption)
      states.push(selected && !excludedCaptionIds.has(photo.id))
  }
  return { selected: states.filter(Boolean).length, total: states.length }
}

/**
 * 依 RPT-R22 計算目前暫存選項摘要，照片以 Evidence ID 去重，
 * 且只計會放進報告的照片（沒連到項次的非總覽照片不會放進去）。
 */
function summarize(items: SelectableItem[]) {
  const selected = items.filter(
    (item) => item.selected && hasSelectedScope(item),
  )
  const photoIds = new Set(
    selected.flatMap((item) => selectedPhotos(item).map((photo) => photo.id)),
  )
  return {
    items: selected.length,
    points: selected.reduce(
      (sum, item) => sum + selectedPoints(item).length,
      0,
    ),
    judgments: selected.reduce(
      (sum, item) =>
        sum +
        selectedPoints(item).filter(
          (point) =>
            point.judgment !== null &&
            contentSelected(item, 'result', point.result_id ?? '') &&
            point.measurement_ids.every((id) =>
              contentSelected(item, 'measurement', id),
            ),
        ).length,
      0,
    ),
    photos: photoIds.size,
  }
}

/**
 * 報告第一步：挑選查核項目。勾選先暫存在畫面上，按「下一步」才存進報告。
 * `canGenerate` 與後端的授權一致（project_inspection_item.edit）。
 * `onContinue` 成功時回傳「要導覽時才執行」的動作，讓離開確認不誤攔；
 * 有未存的挑選時，返回報告會先問（ADM-R15）。
 */
export function ReportSourcePicker({
  canGenerate = false,
  busy = false,
  onContinue,
  onReturn,
  initialSelections = [],
  initialExcludedCaptionIds = [],
}: {
  canGenerate?: boolean
  busy?: boolean
  onContinue: (
    items: ReportPreviewItem[],
    excluded: Set<string>,
  ) => Promise<(() => void) | void>
  onReturn: () => void
  initialSelections?: string[]
  initialExcludedCaptionIds?: string[]
}) {
  const { projectId = '' } = useParams()
  const [searchParams] = useSearchParams()
  const [draft, setDraft] = useState<ReportPreviewFilters>(EMPTY_FILTERS)
  const [filters, setFilters] = useState<ReportPreviewFilters>(EMPTY_FILTERS)
  const [items, setItems] = useState<SelectableItem[]>([])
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
  const [loaded, setLoaded] = useState(false)
  const [baseline] = useState(() =>
    JSON.stringify([
      [...initialSelections].sort(),
      [...initialExcludedCaptionIds].sort(),
    ]),
  )
  const [baselineContent, setBaselineContent] = useState<string | null>(null)
  const [selectionNotice, setSelectionNotice] = useState('')
  const [selectionAttempt, setSelectionAttempt] = useState(0)
  const [levelNotice, setLevelNotice] = useState('')
  const [levelAttempt, setAttempt] = useState(0)
  const [excludedNonconformingIds, setExcludedNonconformingIds] = useState<
    Set<string>
  >(() => new Set())
  const [emptyPointItems, setEmptyPointItems] = useState<Set<string>>(
    () => new Set(),
  )

  // 同文的新操作仍需依 UDS-R18 揭露。
  function showLevelNotice(message: string) {
    setAttempt((value) => value + 1)
    setLevelNotice(message)
  }
  const [photo, setPhoto] = useState<ReportPreviewPhoto | null>(null)
  const [excludedCaptionIds, setExcludedCaptionIds] = useState<Set<string>>(
    new Set(),
  )
  const photoTriggerRef = useRef<HTMLButtonElement>(null)
  const dateErrorRef = useRef<HTMLParagraphElement>(null)
  const sourceErrorRef = useRef<HTMLParagraphElement>(null)
  const focusSourceError = useRef(false)
  const initialIds = useRef(initialSelections)
  const initialExcluded = useRef(initialExcludedCaptionIds)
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
    getReportPreviewSources(projectId, filters, controller.signal)
      .then(async (result) => {
        if (!active) return
        setSourceError(null)
        setLoaded(true)
        setDropped(
          result.items
            .filter(
              (item) => !item.eligible && initialIds.current.includes(item.id),
            )
            .map((item) => item.title),
        )
        const report = reportId ? await getReport(projectId, reportId) : null
        setItems(
          result.items.map((item) => ({
            ...item,
            selected: item.eligible && initialIds.current.includes(item.id),
            selected_content: report
              ? Object.fromEntries(
                  report.selections
                    .filter(
                      (selection) =>
                        item.points.some(
                          (point) =>
                            point.id === selection.source_record_id ||
                            point.result_id === selection.source_record_id ||
                            point.measurement_ids.includes(
                              selection.source_record_id,
                            ),
                        ) ||
                        item.photos.some(
                          (photo) => photo.id === selection.source_record_id,
                        ),
                    )
                    .map((selection) => [
                      `${selection.selection_type}:${selection.source_record_id}`,
                      selection.selected,
                    ]),
                )
              : undefined,
          })),
        )
        if (report) {
          setBaselineContent(
            JSON.stringify(
              report.selections
                .filter(
                  (selection) =>
                    selection.selection_type !== 'inspection_item',
                )
                .map((selection) => [
                  selection.selection_type,
                  selection.source_record_id,
                  selection.selected,
                ])
                .sort(),
            ),
          )
        }
        setExcludedCaptionIds(
          new Set([
            ...initialExcluded.current,
            ...(report?.selections
              .filter(
                (selection) =>
                  selection.selection_type === 'evidence_caption' &&
                  !selection.selected,
              )
              .map((selection) => selection.source_record_id) ?? []),
          ]),
        )
        initialIds.current = []
        initialExcluded.current = []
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

  const selectedLevels = useMemo(
    () =>
      new Set(
        items
          .filter((item) => item.selected && hasSelectedScope(item))
          .map((item) => item.inspection_level),
      ),
    [items],
  )
  const totals = summarize(items)
  const dirty =
    (loaded &&
      JSON.stringify([
        items
          .filter((item) => item.selected)
          .map((item) => item.id)
          .sort(),
        [...excludedCaptionIds].sort(),
      ]) !== baseline) ||
    (baselineContent !== null &&
      JSON.stringify(
        items
          .flatMap((item) =>
            Object.entries(item.selected_content ?? {}).map(([key, value]) => [
              key.slice(0, key.indexOf(':')),
              key.slice(key.indexOf(':') + 1),
              value,
            ]),
          )
          .sort(),
      ) !== baselineContent)
  const leave = useUnsavedNavigationGuard(
    dirty,
    '挑選的項目還沒有存進報告。確定要離開嗎？',
  )
  const generating = busy
  const eligibleItems = items.filter((item) => item.eligible)
  const levels = new Set(eligibleItems.map((item) => item.inspection_level))
  const canSelectAll = levels.size <= 1
  const allSelected =
    eligibleItems.length > 0 && eligibleItems.every((item) => item.selected)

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
    initialIds.current = []
    initialExcluded.current = []
    if (JSON.stringify(filters) === JSON.stringify(draft)) return
    focusSourceError.current = true
    setSelectionAttempt((attempt) => attempt + 1)
    setSelectionNotice(
      items.some((item) => item.selected) ? '已清除已勾選項目。' : '',
    )
    showLevelNotice('')
    setLoading(true)
    setSourceError(null)
    setItems([])
    setExcludedCaptionIds(new Set())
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

  function toggleItem(id: string, checked: boolean) {
    const target = items.find((item) => item.id === id)
    if (
      checked &&
      target &&
      selectedLevels.size > 0 &&
      !selectedLevels.has(target.inspection_level)
    ) {
      showLevelNotice('不同檢查層級不可混合，請另建報告。')
      return
    }
    showLevelNotice('')
    if (checked && target) {
      const photoIds = new Set(target.photos.map((photo) => photo.id))
      const pointIds = new Set(target.points.map((point) => point.id))
      setExcludedCaptionIds(
        (current) => new Set([...current].filter((id) => !photoIds.has(id))),
      )
      setExcludedNonconformingIds(
        (current) => new Set([...current].filter((id) => !pointIds.has(id))),
      )
      setEmptyPointItems((current) => {
        const next = new Set(current)
        next.delete(id)
        return next
      })
    }
    setItems((current) =>
      current.map((item) =>
        item.id === id
          ? {
              ...item,
              selected: checked,
              selected_content: checked ? {} : item.selected_content,
            }
          : item,
      ),
    )
  }

  function toggleContent(
    itemId: string,
    type: string,
    id: string,
    checked: boolean,
  ) {
    if (type === 'inspection_point') {
      const point = items
        .find((item) => item.points.some((entry) => entry.id === id))
        ?.points.find((entry) => entry.id === id)
      if (point?.judgment === 'FAIL') {
        setExcludedNonconformingIds((current) => {
          const next = new Set(current)
          if (checked) next.delete(id)
          else next.add(id)
          return next
        })
      }
    }
    if (type === 'evidence') {
      setExcludedCaptionIds((current) => {
        const next = new Set(current)
        if (!checked) next.add(id)
        return next
      })
    }
    setItems((current) =>
      current.map((item) => {
        if (item.id !== itemId) return item
        const selected_content = {
          ...item.selected_content,
          [`${type}:${id}`]: checked,
        }
        if (type === 'inspection_point' && !checked) {
          const point = item.points.find((entry) => entry.id === id)
          if (point?.result_id) {
            selected_content[`result:${point.result_id}`] = false
            for (const measurementId of point.measurement_ids) {
              selected_content[`measurement:${measurementId}`] = false
            }
          }
        }
        const hasPoint = item.points.some(
          (point) => selected_content[`inspection_point:${point.id}`] ?? true,
        )
        if (type === 'inspection_point') {
          setEmptyPointItems((current) => {
            const next = new Set(current)
            if (hasPoint) next.delete(item.id)
            else next.add(item.id)
            return next
          })
        }
        return { ...item, selected: hasPoint, selected_content }
      }),
    )
  }

  /** 取消時只排除註記，保留照片本身供報告使用。 */
  function toggleCaption(photoId: string, checked: boolean) {
    setExcludedCaptionIds((current) => {
      const next = new Set(current)
      if (checked) next.delete(photoId)
      else next.add(photoId)
      return next
    })
  }

  function toggleAll() {
    if (!canSelectAll) {
      showLevelNotice(
        '目前結果含多種檢查層級；請逐項選取同一層級，其他層級需另建報告。',
      )
      return
    }
    const next = !allSelected
    showLevelNotice('')
    if (next) {
      const photoIds = new Set(
        eligibleItems.flatMap((item) => item.photos.map((photo) => photo.id)),
      )
      const pointIds = new Set(
        eligibleItems.flatMap((item) => item.points.map((point) => point.id)),
      )
      setExcludedCaptionIds(
        (current) => new Set([...current].filter((id) => !photoIds.has(id))),
      )
      setExcludedNonconformingIds(
        (current) => new Set([...current].filter((id) => !pointIds.has(id))),
      )
      setEmptyPointItems((current) => {
        const nextItems = new Set(current)
        for (const item of eligibleItems) nextItems.delete(item.id)
        return nextItems
      })
    }
    setItems((current) =>
      current.map((item) =>
        item.eligible
          ? { ...item, selected: next, selected_content: next ? {} : {} }
          : item,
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
                disabled={!canSelectAll || eligibleItems.length === 0}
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
            {[...items]
              .sort(
                (left, right) =>
                  Number(right.eligible) - Number(left.eligible),
              )
              .map((item) => (
                <ReportItem
                  expanded={expanded.includes(item.id)}
                  item={item}
                  emptyPointSelection={emptyPointItems.has(item.id)}
                  excludedNonconformingIds={excludedNonconformingIds}
                  excludedCaptionIds={excludedCaptionIds}
                  key={item.id}
                  onPhoto={(selectedPhoto, trigger) => {
                    photoTriggerRef.current = trigger
                    setPhoto(selectedPhoto)
                  }}
                  onToggle={() =>
                    setExpanded((current) =>
                      current.includes(item.id)
                        ? current.filter((id) => id !== item.id)
                        : [...current, item.id],
                    )
                  }
                  onSelect={(checked) => toggleItem(item.id, checked)}
                  onCaptionChange={toggleCaption}
                  onContentChange={(type, id, checked) =>
                    toggleContent(item.id, type, id, checked)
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
              items.filter((item) => item.selected && hasSelectedScope(item)),
              excludedCaptionIds,
            ).then((proceed) => {
              if (proceed) leave.allowNavigation(proceed)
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

function ReportItem({
  emptyPointSelection,
  excludedNonconformingIds,
  expanded,
  excludedCaptionIds,
  item,
  onPhoto,
  onSelect,
  onCaptionChange,
  onContentChange,
  onToggle,
}: {
  emptyPointSelection: boolean
  excludedNonconformingIds: ReadonlySet<string>
  expanded: boolean
  excludedCaptionIds: ReadonlySet<string>
  item: SelectableItem
  onPhoto: (photo: ReportPreviewPhoto, trigger: HTMLButtonElement) => void
  onSelect: (checked: boolean) => void
  onCaptionChange: (photoId: string, checked: boolean) => void
  onContentChange: (type: string, id: string, checked: boolean) => void
  onToggle: () => void
}) {
  const itemCheckbox = useRef<HTMLInputElement>(null)
  const counts = contentCounts(item, excludedCaptionIds)
  const partial = item.selected && counts.selected < counts.total
  useEffect(() => {
    if (itemCheckbox.current) itemCheckbox.current.indeterminate = partial
  }, [partial])
  const excludedCount = item.photos.filter(
    (photo) => !isReportPhoto(item, photo),
  ).length
  return (
    <li className="report-preview-item">
      <label className="report-preview-item-main">
        <input
          aria-checked={partial ? 'mixed' : item.selected}
          checked={item.selected && hasSelectedScope(item)}
          disabled={!item.eligible}
          onChange={(event) => onSelect(event.target.checked)}
          ref={itemCheckbox}
          type="checkbox"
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
      {emptyPointSelection && (
        <p className="report-preview-point-note" role="status">
          這個項目沒有勾選任何項次，因此不會放進報告。
        </p>
      )}
      <button aria-expanded={expanded} onClick={onToggle} type="button">
        {expanded
          ? '收合項次與照片'
          : `展開項次與照片（${item.points.length} 項次、${item.photos.length} 張照片${excludedCount ? `，${excludedCount} 張不放進報告` : ''}）`}
      </button>
      {expanded && (
        <div className="report-preview-details">
          <ol>
            {item.points.map((point) => (
              <li key={point.id} value={point.sequence}>
                <label className="report-preview-child-choice">
                  <input
                    aria-label={`收錄${item.title}第 ${point.sequence} 項次`}
                    checked={contentSelected(
                      item,
                      'inspection_point',
                      point.id,
                    )}
                    disabled={!item.eligible}
                    onChange={(event) =>
                      onContentChange(
                        'inspection_point',
                        point.id,
                        event.target.checked,
                      )
                    }
                    type="checkbox"
                  />
                  <strong>{point.title}</strong>
                </label>
                <p>{point.instruction}</p>
                {excludedNonconformingIds.has(point.id) && (
                  <p className="report-preview-point-note" role="note">
                    已從本報告排除此不符合項次；查核判定仍保留在原紀錄中。
                  </p>
                )}
                {point.result_id && (
                  <label className="report-preview-child-choice">
                    <input
                      aria-label={`收錄${item.title}第 ${point.sequence} 項次的判定與實測值`}
                      checked={
                        contentSelected(item, 'result', point.result_id) &&
                        point.measurement_ids.every((id) =>
                          contentSelected(item, 'measurement', id),
                        )
                      }
                      disabled={
                        !item.eligible ||
                        !contentSelected(item, 'inspection_point', point.id)
                      }
                      onChange={(event) => {
                        onContentChange(
                          'result',
                          point.result_id!,
                          event.target.checked,
                        )
                        for (const measurementId of point.measurement_ids) {
                          onContentChange(
                            'measurement',
                            measurementId,
                            event.target.checked,
                          )
                        }
                      }}
                      type="checkbox"
                    />
                    收錄判定與實測值
                  </label>
                )}
                <span>
                  判定：
                  {point.judgment ? (
                    <StatusBadge status={point.judgment} />
                  ) : (
                    '未判定'
                  )}
                  {point.severity
                    ? `｜程度：${STATUS_BADGES[point.severity].label}`
                    : ''}
                </span>
              </li>
            ))}
          </ol>
          <div aria-label="查核照片" className="report-preview-photos">
            {orderedPhotos(item.photos, item.points).map(
              (entry, photoIndex) => (
                <figure key={entry.id}>
                  <button
                    onClick={(event) => onPhoto(entry, event.currentTarget)}
                    type="button"
                  >
                    <ProtectedThumbnail photo={entry} />
                    <span>看原比例</span>
                  </button>
                  <figcaption>
                    {entry.overview
                      ? '總覽照片'
                      : pointLabels(
                          entry.point_ids.filter((id) =>
                            contentSelected(item, 'inspection_point', id),
                          ),
                          item.points,
                        )}
                    {!isReportPhoto(item, entry) && (
                      <small className="report-preview-photo-excluded">
                        {EXCLUDED_PHOTO_REASON}
                      </small>
                    )}
                    {isReportPhoto(item, entry) && (
                      <label className="report-preview-child-choice">
                        <input
                          aria-label={`收錄${item.title}第 ${photoIndex + 1} 張照片`}
                          checked={contentSelected(item, 'evidence', entry.id)}
                          disabled={
                            !item.eligible ||
                            (!entry.overview &&
                              !entry.point_ids.some((id) =>
                                contentSelected(item, 'inspection_point', id),
                              ))
                          }
                          onChange={(event) =>
                            onContentChange(
                              'evidence',
                              entry.id,
                              event.target.checked,
                            )
                          }
                          type="checkbox"
                        />
                        收錄照片
                      </label>
                    )}
                    {isReportPhoto(item, entry) && entry.caption && (
                      <>
                        <p>{entry.caption}</p>
                        <label>
                          <input
                            aria-label={`收錄${item.title}第 ${photoIndex + 1} 張照片註記`}
                            checked={!excludedCaptionIds.has(entry.id)}
                            onChange={(event) =>
                              onCaptionChange(entry.id, event.target.checked)
                            }
                            type="checkbox"
                          />
                          收錄照片註記
                        </label>
                      </>
                    )}
                  </figcaption>
                </figure>
              ),
            )}
          </div>
        </div>
      )}
    </li>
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

function orderedPhotos(
  photos: ReportPreviewPhoto[],
  points: ReportPreviewItem['points'],
) {
  const sequenceByPointId = new Map(
    points.map((point) => [point.id, point.sequence]),
  )
  return photos
    .map((photo, index) => {
      const sequences = photo.point_ids
        .map((pointId) => sequenceByPointId.get(pointId))
        .filter((sequence): sequence is number => sequence !== undefined)
      return {
        photo,
        index,
        firstSequence: sequences.length ? Math.min(...sequences) : Infinity,
      }
    })
    .sort(
      (left, right) =>
        Number(right.photo.overview) - Number(left.photo.overview) ||
        left.firstSequence - right.firstSequence ||
        left.index - right.index,
    )
    .map(({ photo }) => photo)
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
