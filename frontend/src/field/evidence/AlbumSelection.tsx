import { useEffect, useRef, useState } from 'react'

import { BottomBar } from '../../components/BottomBar'
import { Button } from '../../components/Button'
import { FieldError, FormError } from '../../ui/Form'
import { Notice } from '../../ui/Notice'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { albumThumbnail, prepareAlbumPhoto } from './albumImages'
import { type CaptureTarget, pointLabel } from './CoverageList'
import { newIdempotencyKey } from './imageEdit'
import { INITIAL_EDITOR_STATE } from './PhotoEditor'
import type { TargetValues } from './TargetForm'
import type { CoverageItem } from './types'
import type { UploadDraft } from './useUploadQueue'

interface AlbumRow {
  id: number
  file: File
  thumbnail?: Blob
  url?: string
  error?: string
  values?: TargetValues
}

/** #1249：多張相簿先共用設定、再逐張處理；原檔與待傳內容只留記憶體。 */
export function AlbumSelection({
  files,
  item,
  initial,
  onReady,
  onDone,
  onCancel,
  confirmingAbandon = false,
}: {
  files: File[]
  item: CoverageItem
  initial: Omit<TargetValues, 'caption'>
  onReady: (draft: UploadDraft, target: CaptureTarget) => void
  onDone: () => void
  onCancel: () => void
  confirmingAbandon?: boolean
}) {
  const [rows, setRows] = useState<AlbumRow[]>(() =>
    files.map((file, id) => ({ id, file })),
  )
  const [common, setCommon] = useState<TargetValues>({
    ...initial,
    caption: '',
  })
  const [opening, setOpening] = useState(true)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [preparationError, setPreparationError] = useState('')
  const [removing, setRemoving] = useState<number | null>(null)
  const alive = useRef(true)
  const submitting = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    alive.current = true
    let cancelled = false
    const urls: string[] = []
    heading.current?.focus()
    async function open() {
      // 不可 Promise.all：手機一次只解碼一張原圖，完成縮圖就釋放。
      for (let id = 0; id < files.length; id++) {
        if (cancelled) return
        try {
          const thumbnail = await albumThumbnail(files[id])
          if (cancelled) return
          const url = URL.createObjectURL(thumbnail)
          urls.push(url)
          setRows((current) =>
            current.map((row) =>
              row.id === id ? { ...row, thumbnail, url } : row,
            ),
          )
        } catch {
          if (!cancelled)
            setRows((current) =>
              current.map((row) =>
                row.id === id
                  ? { ...row, error: '無法開啟，請移除後改選照片。' }
                  : row,
              ),
            )
        }
      }
      if (!cancelled) setOpening(false)
    }
    void open()
    return () => {
      cancelled = true
      alive.current = false
      for (const url of urls) URL.revokeObjectURL(url)
    }
  }, [files])

  const invalid = rows.some((row) => {
    const values = row.values ?? common
    return !values.overview && !values.pointIds.length
  })
  const reason = confirmingAbandon
    ? '請先回答捨棄照片的確認。'
    : opening
      ? '正在逐張產生縮圖，請稍候。'
      : invalid
        ? '請為每張非總覽照片選擇至少一個項次。'
        : !rows.length
          ? '沒有待上傳照片。'
          : undefined

  function settings(
    values: TargetValues,
    change: (value: TargetValues) => void,
    prefix: string,
  ) {
    return (
      <>
        <label className="evidence-check">
          <input
            className="evidence-checkbox"
            type="checkbox"
            checked={values.overview}
            onChange={(event) =>
              change({ ...values, overview: event.target.checked })
            }
          />
          {prefix}總覽照片（不計入項次需求）
        </label>
        {!values.overview && (
          <fieldset>
            <legend>{prefix}對應項次（可複選）</legend>
            {item.points.map((point) => (
              <label className="evidence-check" key={point.id}>
                <input
                  className="evidence-checkbox"
                  type="checkbox"
                  checked={values.pointIds.includes(point.id)}
                  onChange={() =>
                    change({
                      ...values,
                      pointIds: values.pointIds.includes(point.id)
                        ? values.pointIds.filter((id) => id !== point.id)
                        : [...values.pointIds, point.id],
                    })
                  }
                />
                {pointLabel(point)}
              </label>
            ))}
          </fieldset>
        )}
        <label className="evidence-control">
          {prefix}照片註記
          <textarea
            maxLength={500}
            value={values.caption}
            onChange={(event) =>
              change({ ...values, caption: event.target.value })
            }
          />
        </label>
      </>
    )
  }

  async function submit() {
    if (reason || submitting.current) return
    submitting.current = true
    setBusy(true)
    setPreparationError('')
    let failures = 0
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index]
      if (!alive.current) break
      setProgress(`正在準備第 ${index + 1}／${rows.length} 張照片`)
      try {
        if (!row.thumbnail) throw new Error('Missing thumbnail')
        const processed = await prepareAlbumPhoto(row.file)
        if (!alive.current) break
        const values = row.values ?? common
        const pointIds = values.overview ? [] : values.pointIds
        const target = {
          itemId: item.item_id,
          pointIds,
          overview: values.overview,
        }
        onReady(
          {
            itemTitle: item.title,
            targetText: values.overview
              ? '總覽照片（選拍）'
              : item.points
                  .filter((point) => pointIds.includes(point.id))
                  .map(pointLabel)
                  .join('、'),
            previewUrl: URL.createObjectURL(row.thumbnail),
            request: {
              key: newIdempotencyKey(),
              file: processed.blob,
              sha256: processed.sha256,
              capturedAt: processed.capturedAt,
              itemId: item.item_id,
              pointIds,
              isOverview: values.overview,
              caption: values.caption.trim(),
              captureSource: 'library',
              fieldEdit: { rotation: 0, brightness: 0 },
              layer: INITIAL_EDITOR_STATE.layer,
            },
          },
          target,
        )
        setRows((current) => current.filter((entry) => entry.id !== row.id))
      } catch {
        failures++
        if (alive.current)
          setRows((current) =>
            current.map((entry) =>
              entry.id === row.id
                ? {
                    ...entry,
                    error:
                      '這張照片準備失敗，其他照片已繼續上傳；可再試或移除。',
                  }
                : entry,
            ),
          )
      }
    }
    submitting.current = false
    if (alive.current) {
      setBusy(false)
      setProgress('')
      if (!failures) onDone()
      else
        setPreparationError(
          `有 ${failures} 張照片準備失敗，請查看個別原因後再試或移除。`,
        )
    }
  }

  return (
    <section className="evidence-album" aria-label="相簿照片預覽">
      <h2 ref={heading} tabIndex={-1}>
        確認相簿照片（{rows.length} 張）
      </h2>
      <p>查核項目：{item.title}</p>
      <p>
        照片張數不設上限；一次只處理一張、最多同時上傳兩張。 單張上傳上限預設
        30 MB，格式與大小仍由伺服器檢查。
      </p>
      <p>
        照片只暫留本頁。上傳完成前請保持頁面開啟；切換 App 可能暫停，
        重新整理或關閉後無法接續。需要旋轉或調亮時，請改為單選照片編修。
      </p>
      <fieldset disabled={busy || removing !== null || confirmingAbandon}>
        <legend>共用設定（個別設定優先）</legend>
        {settings(common, setCommon, '共用')}
      </fieldset>
      <ol className="evidence-album-list">
        {rows.map((row) => (
          <li key={row.id}>
            {row.url && (
              <img src={row.url} alt={`第 ${row.id + 1} 張相簿照片`} />
            )}
            <p>
              第 {row.id + 1} 張：{row.file.name}
            </p>
            <FieldError>{row.error}</FieldError>
            <details>
              <summary>第 {row.id + 1} 張個別設定</summary>
              <fieldset
                disabled={busy || removing !== null || confirmingAbandon}
              >
                {settings(
                  row.values ?? common,
                  (values) =>
                    setRows((current) =>
                      current.map((entry) =>
                        entry.id === row.id ? { ...entry, values } : entry,
                      ),
                    ),
                  `第 ${row.id + 1} 張`,
                )}
              </fieldset>
              <Button
                type="button"
                disabled={busy || removing !== null || confirmingAbandon}
                onClick={() =>
                  setRows((current) =>
                    current.map((entry) =>
                      entry.id === row.id
                        ? { ...entry, values: undefined }
                        : entry,
                    ),
                  )
                }
              >
                改用共用設定
              </Button>
            </details>
            <Button
              type="button"
              variant="danger"
              disabled={busy || removing !== null || confirmingAbandon}
              onClick={() => setRemoving(row.id)}
            >
              移除這張照片
            </Button>
          </li>
        ))}
      </ol>
      {removing !== null && (
        <ConfirmBox
          title="移除這張相簿照片？"
          confirmLabel="捨棄變更"
          variant="danger"
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            setRows((current) => current.filter((row) => row.id !== removing))
            setRemoving(null)
          }}
        >
          <p>這張照片尚未上傳；移除後需重新從相簿選擇。</p>
        </ConfirmBox>
      )}
      {(progress || reason) && (
        <Notice id="album-status" variant="info" autoReveal={false}>
          {progress || reason}
        </Notice>
      )}
      {preparationError && (
        <FormError focusRequest={1} tabIndex={-1}>
          {preparationError}
        </FormError>
      )}
      <BottomBar aria-label="相簿照片操作">
        <Button
          type="button"
          disabled={busy || removing !== null || confirmingAbandon}
          onClick={onCancel}
        >
          取消
        </Button>
        <Button
          type="button"
          variant="primary"
          loading={busy}
          disabled={Boolean(reason) || removing !== null || confirmingAbandon}
          aria-describedby={progress || reason ? 'album-status' : undefined}
          onClick={() => void submit()}
        >
          上傳 {rows.length} 張照片
        </Button>
      </BottomBar>
    </section>
  )
}
