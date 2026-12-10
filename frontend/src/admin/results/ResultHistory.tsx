import { useEffect, useState } from 'react'

import { withBasePath } from '../../basePath'
import { Badge } from '../../ui/Badge'
import { Notice } from '../../ui/Notice'
import {
  readHistory,
  type Correction,
  type FollowUp,
  type Identity,
  type MeasurementField,
} from './api'

/** CMV-R22：直接呈現寫入快照；不從姓名判定原檢查人。 */
export function identityText(identity: Identity): string {
  return [
    identity.name_zh ?? '未記錄姓名',
    identity.company_name,
    identity.department,
    identity.is_external_collaborator ? '外部協作人員' : '',
  ]
    .filter(Boolean)
    .join('／')
}

/** 將 UTC 時間轉成當地可閱讀時間，保留完整日期與時分秒。 */
export function timeText(value: string): string {
  return new Date(value).toLocaleString('zh-TW', { hour12: false })
}

/** CMV-R13：照片依登記分組，每組只有多張時才顯示切換。 */
export function ResultPhotos({
  taskId,
  photos,
  title,
}: {
  taskId: string
  photos: Array<{ id: string; caption: string | null; uploaded_at: string }>
  title: string
}) {
  const [index, setIndex] = useState(0)
  const selected = photos[Math.min(index, photos.length - 1)]
  return (
    <section className="admin-results-photos" aria-label={title}>
      <h4>{title}</h4>
      {selected ? (
        <>
          <a
            href={withBasePath(
              `/api/v1/inspection-tasks/${taskId}/photos/${selected.id}` +
                '/image?variant=field',
            )}
            target="_blank"
            rel="noreferrer"
          >
            <img
              alt={`${title} ${Math.min(index + 1, photos.length)}`}
              src={withBasePath(
                `/api/v1/inspection-tasks/${taskId}` +
                  `/photos/${selected.id}/image?variant=field&max_edge=1000`,
              )}
            />
          </a>
          <p>
            {timeText(selected.uploaded_at)} {selected.caption}
          </p>
          {photos.length > 1 && (
            <div className="admin-results-actions">
              {photos.map((photo, position) => (
                <button
                  aria-pressed={index === position}
                  key={photo.id}
                  onClick={() => setIndex(position)}
                  type="button"
                >
                  {title} {position + 1}
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        <p>尚無{title}。</p>
      )}
    </section>
  )
}

/** CMV-R13：預設展開、最新在上，每筆小卡包含本次照片與登記人。 */
export function FollowUpHistory({
  taskId,
  pointId,
  canReadPhotos,
  version,
}: {
  taskId: string
  pointId: string
  canReadPhotos: boolean
  version: number
}) {
  const [entries, setEntries] = useState<FollowUp[] | null>(null)
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    void readHistory<FollowUp>(
      `/inspection-tasks/${taskId}/results/${pointId}/follow-ups`,
    ).then(
      (items) => {
        if (active) {
          setEntries(
            items.sort((a, b) => b.created_at.localeCompare(a.created_at)),
          )
          setError(false)
        }
      },
      () => {
        if (active) setError(true)
      },
    )
    return () => {
      active = false
    }
  }, [taskId, pointId, version, retry])
  return (
    <details open className="admin-results-history">
      <summary>改善複查歷程</summary>
      {error && (
        <Notice variant="error" autoReveal={false}>
          改善複查歷程載入失敗。
          <button onClick={() => setRetry((old) => old + 1)} type="button">
            重試
          </button>
        </Notice>
      )}
      {!entries && !error && <p>載入中…</p>}
      {entries?.length === 0 && <p>尚無複查登記。</p>}
      {entries?.map((entry) => (
        <article className="admin-results-history-card" key={entry.id}>
          <p>
            {timeText(entry.created_at)}{' '}
            <Badge
              variant={entry.outcome === 'IMPROVED' ? 'success' : 'warning'}
            >
              {entry.outcome === 'IMPROVED' ? '已改善 ✓' : '改善中'}
            </Badge>
          </p>
          <p>{entry.note}</p>
          <p>
            登記人：{identityText(entry.created_by)}｜照片{' '}
            {entry.photos.length} 張
          </p>
          {canReadPhotos && (
            <ResultPhotos
              taskId={taskId}
              photos={entry.photos}
              title="改善照片"
            />
          )}
        </article>
      ))}
    </details>
  )
}

function displayValue(value: unknown): string {
  if (value == null || value === '') return '（空白）'
  if (Array.isArray(value)) {
    return value
      .map((entry) =>
        typeof entry === 'object' && entry && 'value' in entry
          ? `${entry.value}`
          : '資料已變更',
      )
      .join('、')
  }
  if (typeof value === 'object') return '照片內容已變更'
  return String(value)
}

/** CMV-R11：逐欄前後值與後端原檢查人旗標，避免錯認代登實際檢查人。 */
export function CorrectionHistory({
  entries,
  fields = [],
}: {
  entries: Correction[]
  fields?: MeasurementField[]
}) {
  const labels: Record<string, string> = {
    comment: '註解',
    na_reason: '不適用原因',
    measurements: '實測值',
    caption: '照片註記',
    sha256: '照片內容',
    byte_size: '檔案大小',
  }
  return (
    <details className="admin-results-history">
      <summary>更正紀錄</summary>
      {!entries.length && <p>尚無更正紀錄。</p>}
      {[...entries]
        .sort((a, b) => b.corrected_at.localeCompare(a.corrected_at))
        .map((entry) => (
          <article className="admin-results-history-card" key={entry.id}>
            {Object.keys({ ...entry.before, ...entry.after }).map((key) => (
              <p key={key}>
                {labels[key] ??
                  (key.startsWith('measurement:')
                    ? (fields.find(
                        (field) =>
                          field.id === key.slice('measurement:'.length),
                      )?.name ?? '實測值')
                    : '更正內容')}
                ：{displayValue(entry.before[key])}
                {' → '}
                {displayValue(entry.after[key])}
              </p>
            ))}
            <p>原因：{entry.reason?.trim() || '（舊紀錄，未記錄原因）'}</p>
            <p>更正者：{identityText(entry.corrected_by)}</p>
            <p>是否為原檢查人：{entry.is_original_inspector ? '是' : '否'}</p>
            <p>時間：{timeText(entry.corrected_at)}</p>
          </article>
        ))}
    </details>
  )
}
