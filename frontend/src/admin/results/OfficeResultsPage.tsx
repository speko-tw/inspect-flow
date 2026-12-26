import { useProjectLifecycleState } from '../projectHome/ProjectSectionShell'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'

import { collectPages } from '../../http'
import { BackLink } from '../../layout/BackLink'
import { StatusBadge } from '../../ui/Badge'
import { Notice } from '../../ui/Notice'
import { formatInspectionStandard } from '../../ui/inspectionStandard'
import { revealElement } from '../../ui/reveal'
import { listOfficePhotos, type OfficePhoto } from '../evidence/api'
import type { InspectionTask } from '../planning/api'
import { getResults, type Point, type Result, type ResultSheet } from './api'
import { ResultBadges } from './ResultBadges'
import { ResultEditor, type ResultNavigation } from './ResultEditor'
import {
  CorrectionHistory,
  FollowUpHistory,
  HistoryLoadStatus,
  ResultPhotos,
  timeText,
} from './ResultHistory'
import { useResultHistory } from './useResultHistory'
import './OfficeResultsPage.css'

type Props = ResultNavigation & {
  task: InspectionTask
  projectName: string
  taskPath: string
  canRead: boolean
  canFollowUp: boolean
  canCorrect: boolean
  /** CMV-R16：作廢結果與更正紀錄，專案查核人員以上才為真。 */
  canReadHistory: boolean
  canReadPhotos: boolean
}
type Filter = 'all' | 'issues' | 'PASS' | 'FAIL' | 'NA' | 'open' | 'recheck'
type Sort = 'order' | 'issues'
type Selection = { item: ResultSheet['items'][number]; point: Point }

function savedSort(): Sort {
  try {
    return localStorage.getItem('admin-results-sort') === 'issues'
      ? 'issues'
      : 'order'
  } catch {
    return 'order'
  }
}

/**
 * 作廢時間與站內其他畫面一致，改顯示本地時間；API 回的是 UTC
 * 原始字串，直接顯示會與其他時間格式不一致。
 */
function voidedTimeText(value: string | null): string {
  return value ? timeText(value) : '時間未記錄'
}

function currentStandard(task: InspectionTask, selection: Selection): string {
  // 結果 API 沒有標準內容；僅在項目名稱唯一時使用對應的任務快照，
  // 不從目前專案副本讀取，也不猜測同名項目（CMV-R05）。
  const matches = task.items.filter(
    (item) => item.current_snapshot?.title === selection.item.title,
  )
  if (matches.length !== 1) return '目前標準無法由任務快照辨識'
  type StandardPoint = Parameters<typeof formatInspectionStandard>[0] & {
    sequence: number
    title: string
  }
  const points = matches[0].current_snapshot?.inspection_points as
    StandardPoint[] | undefined
  const point = points?.find(
    (candidate) =>
      candidate.sequence === selection.point.sequence &&
      candidate.title === selection.point.title,
  )
  return point ? formatInspectionStandard(point) : '標準未設定'
}

function ResultContent({ result, point }: { result: Result; point?: Point }) {
  return (
    <>
      <ResultBadges result={result} />
      {result.measurements.map((entry) => (
        <p key={entry.field_id}>
          {point?.measurement_fields.find(
            (field) => field.id === entry.field_id,
          )?.name ?? '實測值'}
          ：{entry.value} {entry.unit}
        </p>
      ))}
      {result.comment && <p>註解：{result.comment}</p>}
      {result.na_reason && <p>不適用原因：{result.na_reason}</p>}
      <p>填寫者：{result.recorded_by.name_zh ?? '未記錄姓名'}</p>
    </>
  )
}

/** CMV-R06、R19：內業結果頁籤，未取得讀取權前不掛載任何資料請求。 */
export function OfficeResultsPage(props: Props) {
  if (!props.canRead) {
    return (
      <section className="admin-results">
        <BackLink to={props.taskPath}>返回任務詳情</BackLink>
        <h2>無權限查看結果</h2>
      </section>
    )
  }
  return <ResultsContent key={props.task.id} {...props} />
}

function ResultsContent({
  task,
  projectName,
  taskPath,
  canFollowUp,
  canCorrect,
  canReadHistory,
  canReadPhotos,
  navigationGuard,
  onDirtyChange,
}: Props) {
  const lifecycleState = useProjectLifecycleState()
  const [sheet, setSheet] = useState<ResultSheet | null>(null)
  const [photos, setPhotos] = useState<OfficePhoto[]>([])
  const [error, setError] = useState('')
  const [photoError, setPhotoError] = useState(false)
  const [version, setVersion] = useState(0)
  const [loadedVersion, setLoadedVersion] = useState(-1)
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<Sort>(savedSort)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editor, setEditor] = useState<'follow-up' | 'correction' | null>(null)
  const [notice, setNotice] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const savedNoticeReveal = useRef(false)
  const history = useResultHistory(task.id, canReadHistory, version)
  const voided = history.entries?.voided ?? []
  const corrections = history.entries?.corrections ?? []
  useEffect(() => {
    let active = true
    void getResults(task.id).then(
      (results) => {
        if (active) {
          setSheet(results)
          setError('')
          setLoadedVersion(version)
        }
      },
      () => {
        if (active) setError('結果載入失敗，請重新載入。')
      },
    )
    return () => {
      active = false
    }
  }, [task.id, version])
  useEffect(() => {
    if (!canReadPhotos) return
    let active = true
    void collectPages((cursor) =>
      listOfficePhotos(task.id, { deleted: false }, cursor ?? undefined),
    ).then(
      (found) => {
        if (active) {
          setPhotos(found)
          setPhotoError(false)
        }
      },
      () => {
        if (active) setPhotoError(true)
      },
    )
    return () => {
      active = false
    }
  }, [task.id, canReadPhotos, version])
  useEffect(() => {
    if (savedNoticeReveal.current) {
      savedNoticeReveal.current = false
      return
    }
    if (selectedId || editor) {
      revealElement(heading.current, 'start')
      heading.current?.focus({ preventScroll: true })
    }
  }, [selectedId, editor])

  const selection = sheet?.items
    .flatMap((item) => item.points.map((point) => ({ item, point })))
    .find(({ point }) => point.point_id === selectedId)
  const points = sheet?.items.flatMap((item) => item.points) ?? []
  const failures = points.filter((point) => point.result?.outcome === 'FAIL')
  const improved = failures.filter(
    (point) => point.result?.follow_up?.status === 'IMPROVED',
  ).length
  const awaiting = points.filter((point) => !point.result).length
  // 作廢紀錄讀取失敗時無法確認是不是舊任務，不下定論。
  const legacy =
    task.status === 'COMPLETED' &&
    !points.some((point) => point.result) &&
    !voided.length &&
    !history.failure
  const writable = task.status === 'COMPLETED' && lifecycleState === 'ACTIVE'

  function visible(point: Point, recheck: boolean): boolean {
    if (filter === 'all') return true
    if (filter === 'issues') return point.result?.outcome === 'FAIL'
    if (filter === 'recheck') return recheck && !point.result
    if (filter === 'open')
      return (
        point.result?.outcome === 'FAIL' &&
        point.result.follow_up?.status !== 'IMPROVED'
      )
    return point.result?.outcome === filter
  }

  function changeSort(value: Sort) {
    setSort(value)
    try {
      localStorage.setItem('admin-results-sort', value)
    } catch {
      // 私密模式或儲存空間不足時仍可在本頁排序。
    }
  }

  return (
    <section className="admin-results" aria-label="任務結果">
      {editor ? null : selectedId ? (
        <button
          type="button"
          onClick={() => {
            setSelectedId(null)
            setNotice('')
          }}
        >
          ‹ 返回結果清單
        </button>
      ) : (
        <BackLink to={taskPath}>返回任務詳情</BackLink>
      )}
      <header className="admin-results-card">
        <p>{projectName}</p>
        <h2 ref={heading} tabIndex={-1}>
          {editor
            ? editor === 'follow-up'
              ? '登記改善複查'
              : '更正結果'
            : selection
              ? `項次 ${selection.point.sequence}：` + selection.point.title
              : `${task.name}｜結果`}
        </h2>
        <StatusBadge status={task.status} />{' '}
        {failures.length > 0 && <StatusBadge status="HAS_DEFECTS" />}
        {failures.length > 0 && (
          <p>
            不符合 {failures.length} 項，已改善 {improved}／{failures.length}
          </p>
        )}
        {awaiting > 0 && !legacy && <p>待填／待補查 {awaiting} 項</p>}
      </header>
      {error && (
        <Notice variant="error" autoReveal={false}>
          {error}
          <button onClick={() => setVersion((old) => old + 1)} type="button">
            重新載入
          </button>
        </Notice>
      )}
      {!sheet && !error && <p>載入中…</p>}
      {sheet && !error && loadedVersion !== version && <p>正在更新結果…</p>}
      {sheet && legacy && (
        <Notice variant="info" autoReveal={false}>
          此任務於逐項結果上線前完成，沒有逐項結果。
        </Notice>
      )}
      {sheet && !legacy && !editor && !selection && (
        <>
          <div className="admin-results-filters">
            <div>
              <label htmlFor="results-filter">結果篩選</label>
              <select
                id="results-filter"
                value={filter}
                onChange={(event) => setFilter(event.target.value as Filter)}
              >
                <option value="all">全部</option>
                <option value="issues">不符合與待改善</option>
                <option value="PASS">符合</option>
                <option value="FAIL">不符合</option>
                <option value="NA">不適用</option>
                <option value="open">待改善／改善中</option>
                <option value="recheck">待補查</option>
              </select>
            </div>
            <div>
              <label htmlFor="results-sort">排序</label>
              <select
                id="results-sort"
                value={sort}
                onChange={(event) => changeSort(event.target.value as Sort)}
              >
                <option value="order">依項次順序</option>
                <option value="issues">不符合優先</option>
              </select>
            </div>
          </div>
          {filter === 'issues' && (
            <p>
              不符合 {failures.length} 項，已改善 {improved} 項
            </p>
          )}
          {sheet.items.map((item) => {
            const found = item.points
              .filter((point) => visible(point, item.needs_reinspection))
              .sort(
                (a, b) =>
                  (sort === 'issues'
                    ? Number(b.result?.outcome === 'FAIL') -
                      Number(a.result?.outcome === 'FAIL')
                    : 0) || a.sequence - b.sequence,
              )
            return (
              <section className="admin-results-group" key={item.item_id}>
                <h3>{item.title}</h3>
                {!found.length && <p>沒有符合篩選條件的項次。</p>}
                <ul className="admin-results-list">
                  {found.map((point) => (
                    <li key={point.point_id}>
                      <button
                        className="admin-results-row"
                        type="button"
                        onClick={() => setSelectedId(point.point_id)}
                      >
                        <strong>
                          項次 {point.sequence}：{point.title}
                        </strong>
                        <ResultBadges result={point.result} />
                        {canReadPhotos && !photoError && (
                          <span>
                            現場照片{' '}
                            {
                              photos.filter(
                                (photo) =>
                                  !photo.voided_at &&
                                  !photo.is_overview &&
                                  photo.point_ids.includes(point.point_id),
                              ).length
                            }{' '}
                            張
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )
          })}
          {canReadHistory && <HistoryLoadStatus history={history} />}
          {history.entries && (
            <CorrectionHistory
              entries={corrections}
              fields={points.flatMap((point) => point.measurement_fields)}
            />
          )}
          {!!voided.length && (
            <details>
              <summary>作廢的舊結果（已作廢）</summary>
              {voided.map((result, index) => (
                <article className="admin-results-history-card" key={index}>
                  <p>已作廢｜{voidedTimeText(result.voided_at)}</p>
                  <p>
                    原因：
                    {result.void_reason === 'STANDARD_CHANGED'
                      ? '標準變更作廢'
                      : result.void_reason}
                  </p>
                  <ResultContent
                    result={result}
                    point={points.find(
                      (point) => point.point_id === result.point_id,
                    )}
                  />
                </article>
              ))}
            </details>
          )}
        </>
      )}
      {selection && !editor && (
        <>
          <article className="admin-results-card">
            <p>目前標準：{currentStandard(task, selection)}</p>
            {!selection.point.result && selection.item.needs_reinspection && (
              <Notice variant="info" autoReveal={false}>
                {canReadHistory
                  ? '標準已變更，等待現場補查；舊判定保留在作廢的舊結果。'
                  : '標準已變更，等待現場補查。'}
              </Notice>
            )}
            {selection.point.result ? (
              <ResultContent
                result={selection.point.result}
                point={selection.point}
              />
            ) : (
              <ResultBadges result={null} />
            )}
            {canReadPhotos && (
              <>
                {photoError && (
                  <Notice variant="error" autoReveal={false}>
                    照片載入失敗，請重新載入結果。
                  </Notice>
                )}
                <ResultPhotos
                  taskId={task.id}
                  title="現場照片"
                  photos={photos.filter(
                    (photo) =>
                      !photo.voided_at &&
                      !photo.is_overview &&
                      photo.point_ids.includes(selection.point.point_id),
                  )}
                />
              </>
            )}
            {selection.point.result?.outcome === 'FAIL' && (
              <FollowUpHistory
                key={selection.point.point_id}
                taskId={task.id}
                pointId={selection.point.point_id}
                canReadPhotos={canReadPhotos}
                version={version}
              />
            )}
            {canReadHistory && <HistoryLoadStatus history={history} />}
            {history.entries && (
              <CorrectionHistory
                entries={corrections.filter(
                  (entry) => entry.target_id === selection.point.point_id,
                )}
              />
            )}
            {voided.some(
              (result) => result.point_id === selection.point.point_id,
            ) && (
              <details>
                <summary>作廢的舊結果（已作廢）</summary>
                {voided
                  .filter(
                    (result) => result.point_id === selection.point.point_id,
                  )
                  .map((result, index) => (
                    <article
                      className="admin-results-history-card"
                      key={index}
                    >
                      <p>標準變更作廢｜{voidedTimeText(result.voided_at)}</p>
                      <ResultContent result={result} point={selection.point} />
                    </article>
                  ))}
              </details>
            )}
          </article>
          {notice && <Notice preserveInputFocus>{notice}</Notice>}
          {writable && loadedVersion === version && (
            <div className="admin-results-actions">
              {canFollowUp && selection.point.result?.outcome === 'FAIL' && (
                <button
                  className="btn-primary"
                  type="button"
                  onClick={() => setEditor('follow-up')}
                >
                  登記改善複查
                </button>
              )}
              {canCorrect && selection.point.result && (
                <button type="button" onClick={() => setEditor('correction')}>
                  更正結果
                </button>
              )}
            </div>
          )}
          <Link to={taskPath}>返回任務詳情</Link>
        </>
      )}
      {selection &&
        editor &&
        writable &&
        ((editor === 'follow-up' && canFollowUp) ||
          (editor === 'correction' && canCorrect)) && (
          <ResultEditor
            key={editor + selection.point.point_id}
            mode={editor}
            point={selection.point}
            taskId={task.id}
            navigationGuard={navigationGuard}
            onDirtyChange={onDirtyChange}
            onCancel={() => setEditor(null)}
            onSaved={() => {
              savedNoticeReveal.current = true
              setEditor(null)
              setNotice(
                editor === 'follow-up' ? '已儲存複查。' : '已儲存更正。',
              )
              setVersion((old) => old + 1)
            }}
          />
        )}
    </section>
  )
}
