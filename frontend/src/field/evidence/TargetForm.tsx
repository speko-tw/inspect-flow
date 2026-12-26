import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'

import { BottomBar } from '../../components/BottomBar'
import { Button } from '../../components/Button'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { FieldError, FormError } from '../../ui/Form'
import { Notice } from '../../ui/Notice'
import { revealElement } from '../../ui/reveal'
import { pointLabel } from './CoverageList'
import { photoIdentity } from './PhotoList'
import { PhotoThumb } from './PhotoThumb'
import type { CoverageItem, FieldPhoto } from './types'

/** 註記字數上限（FEV-R05）。 */
export const CAPTION_LIMIT = 500

/** 表單送出的值：對應檢查項目、是否總覽與註記。 */
export interface TargetValues {
  overview: boolean
  pointIds: string[]
  caption: string
}

/**
 * 選擇照片對應的檢查項目與註記（FEV-R04、FEV-R05、FEV-R15）。
 *
 * 新增與修改共用欄位，但入口分開：新增是「上傳現場照片」，修改是
 * 「儲存修改」且總覽屬性鎖定（要改就刪除重拍）。檢查項目是有依賴的輸入，
 * 先列出該查核項目可選的檢查項目再讓使用者勾選；非總覽沒選檢查項目時錯誤顯示
 * 在欄位旁並聚焦第一個選項，不靠色彩單獨表達。
 */
export function TargetForm({
  mode,
  item,
  initial,
  preview,
  existingPhoto,
  busy,
  error,
  notice,
  onClearError,
  onSubmit,
  onBack,
  onReturnToEditor,
  confirmingAbandon = false,
  abandonConfirmation,
  dangerZone,
}: {
  mode: 'new' | 'modify'
  item: CoverageItem
  initial: TargetValues
  /** 剛處理好、待上傳的現場版預覽（修改模式不顯示）。 */
  preview?: string
  /** 修改對象與清單同源的縮圖；新上傳流程不提供。 */
  existingPhoto?: { photo: FieldPhoto; thumbnailUrl: string }
  busy: boolean
  /** 後端錯誤；修改時顯示在儲存確認框內，新增時在送出鈕旁（RG-M25）。 */
  error: string
  /** 成功回應待重讀時的資訊，留在儲存確認框內，不先宣稱已完成。 */
  notice?: string
  /** 返回修改或重新確認前清掉上一次錯誤，保留使用者填寫的欄位。 */
  onClearError?: () => void
  onSubmit: (values: TargetValues) => void | Promise<void>
  onBack: () => void
  /** 回到第一步時保留本步驟已選的檢查項目與註記。 */
  onReturnToEditor?: (values: TargetValues) => void
  /** 確認放棄時收起固定列，避免覆蓋頁內確認內容。 */
  confirmingAbandon?: boolean
  /** 捨棄確認框；顯示在底部列正上方，底部列停用並提示（UDS-R24）。 */
  abandonConfirmation?: ReactNode
  /** 修改頁底部的危險操作區（UDS-R23：危險鈕不放在送出列）。 */
  dangerZone?: ReactNode
}) {
  const form = useRef<HTMLFormElement | null>(null)
  const [restoreFocus, setRestoreFocus] = useState(0)
  const heading = useRef<HTMLHeadingElement | null>(null)
  const firstPoint = useRef<HTMLInputElement | null>(null)
  const [overview, setOverview] = useState(initial.overview)
  const [pointIds, setPointIds] = useState(initial.pointIds)
  const [caption, setCaption] = useState(initial.caption)
  const [pointError, setPointError] = useState('')
  const [focusRequest, setFocusRequest] = useState(0)
  const [pending, setPending] = useState<TargetValues | null>(null)
  const modify = mode === 'modify'
  // 確認框展開時底部列保留但停用，不卸載（UDS-R24）。
  const locked = Boolean(pending) || confirmingAbandon
  // #1267：檢查項目名稱為主、項目名稱為輔；多個檢查項目逐一列出。
  const selectedPoints = item.points.filter((point) =>
    pointIds.includes(point.id),
  )
  const summaryText = overview
    ? '整體照片（選拍，不計入檢查項目需求）'
    : selectedPoints.length > 0
      ? selectedPoints.map(pointLabel).join('、')
      : '尚未選擇檢查項目'
  const existingPhotoLabel = existingPhoto
    ? existingPhoto.photo.caption || photoIdentity(existingPhoto.photo)
    : ''

  useEffect(() => {
    revealElement(heading.current, 'start')
    heading.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    if (restoreFocus > 0)
      form.current
        ?.querySelector<HTMLButtonElement>('button[type="submit"]')
        ?.focus({ preventScroll: true })
  }, [restoreFocus])

  function toggle(pointId: string) {
    setPointError('')
    setPointIds((current) =>
      current.includes(pointId)
        ? current.filter((id) => id !== pointId)
        : [...current, pointId],
    )
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || pending) return
    if (!overview && pointIds.length === 0) {
      setPointError('請至少選擇一個佐證檢查項目。')
      setFocusRequest((value) => value + 1)
      return
    }
    const values = {
      overview,
      pointIds: overview ? [] : pointIds,
      caption: caption.trim(),
    }
    if (modify) {
      onClearError?.()
      setPending(values)
    } else onSubmit(values)
  }

  return (
    <section
      className={[
        'evidence-target',
        pending || confirmingAbandon ? 'evidence-confirming' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      aria-labelledby="evidence-target-title"
    >
      <h2 id="evidence-target-title" ref={heading} tabIndex={-1}>
        {modify ? '修改說明與檢查項目' : '編修完成，請選擇歸屬'}
        {!modify && (
          <span aria-hidden="true" className="evidence-step">
            2／2
          </span>
        )}
      </h2>
      {existingPhoto && (
        <PhotoThumb
          src={existingPhoto.thumbnailUrl}
          alt={`修改中的照片：${existingPhotoLabel}`}
          width={existingPhoto.photo.width}
          height={existingPhoto.photo.height}
          layer={existingPhoto.photo.layer}
          labels={existingPhoto.photo.labels}
          render={existingPhoto.photo.layer_render}
          timezone={existingPhoto.photo.label_timezone}
        />
      )}
      <p
        className="evidence-target-summary"
        data-testid="evidence-target-summary"
        data-wrap="anywhere"
      >
        照片歸屬：<strong>{summaryText}</strong>
      </p>
      <p className="evidence-target-item">屬於查核項目：{item.title}</p>
      {preview && (
        <figure className="thumb">
          <div className="thumb-image">
            <img
              alt="待上傳的現場照片"
              className="evidence-thumb"
              src={preview}
            />
          </div>
        </figure>
      )}
      <form noValidate onSubmit={submit} ref={form}>
        {modify ? (
          <label className="evidence-check">
            <input
              checked={overview}
              disabled
              className="evidence-checkbox"
              type="checkbox"
            />
            整體照片（選拍，不計入檢查項目需求）
          </label>
        ) : (
          // UDS-R34：表單內單選（≤ 4 個）用選項按鈕組，選中有 ✓、
          // 2px 輪廓與粗體，不借用主要鈕的實心色。
          <div
            aria-label="照片歸屬"
            className="evidence-option-group"
            role="group"
          >
            <Button
              aria-pressed={!overview}
              onClick={() => {
                setOverview(false)
                setPointError('')
              }}
              type="button"
            >
              檢查項目佐證
            </Button>
            <Button
              aria-pressed={overview}
              onClick={() => {
                setOverview(true)
                setPointError('')
              }}
              type="button"
            >
              總覽
            </Button>
          </div>
        )}
        {overview ? (
          <p className="evidence-overview-explanation">
            整體照片屬於整個查核項目，不計入檢查項目需求。
          </p>
        ) : (
          <fieldset
            aria-describedby={pointError ? 'evidence-point-error' : undefined}
            className="evidence-points"
            disabled={busy || Boolean(pending)}
          >
            <legend>
              佐證檢查項目（非總覽必選，可複選）
              <span aria-hidden="true" className="required-mark" />
            </legend>
            {item.points.map((point, index) => (
              <label className="evidence-check" key={point.id}>
                <input
                  aria-invalid={pointError ? true : undefined}
                  checked={pointIds.includes(point.id)}
                  onChange={() => toggle(point.id)}
                  ref={index === 0 ? firstPoint : undefined}
                  className="evidence-checkbox"
                  type="checkbox"
                />
                {pointLabel(point)}
              </label>
            ))}
            <FieldError
              focusRequest={focusRequest || undefined}
              focusTarget={firstPoint}
              id="evidence-point-error"
            >
              {pointError}
            </FieldError>
          </fieldset>
        )}
        <div className="evidence-control">
          <label htmlFor="evidence-caption">
            照片註記（選填，最多 {CAPTION_LIMIT} 字）
          </label>
          <textarea
            disabled={busy || Boolean(pending)}
            id="evidence-caption"
            maxLength={CAPTION_LIMIT}
            onChange={(event) => setCaption(event.target.value)}
            rows={3}
            value={caption}
          />
        </div>
        {error && !pending && <FormError>{error}</FormError>}
        {!modify && !pending && !confirmingAbandon && (
          <Button
            className="evidence-discard"
            disabled={busy || Boolean(pending)}
            onClick={onBack}
            type="button"
            variant="text"
          >
            捨棄這張照片
          </Button>
        )}
        {modify && dangerZone}
        {pending && (
          <ConfirmBox
            busy={busy}
            cancelLabel="取消"
            confirmLabel="確認儲存"
            onCancel={() => {
              setPending(null)
              onClearError?.()
              setRestoreFocus((value) => value + 1)
            }}
            onConfirm={() => (pending ? onSubmit(pending) : undefined)}
            title="儲存照片說明與檢查項目？"
          >
            {existingPhoto && (
              <p>
                要修改{photoIdentity(existingPhoto.photo)}的說明與檢查項目。
              </p>
            )}
            <p>照片註記：{pending.caption || '未填寫'}</p>
            <p>
              佐證範圍：
              {pending.overview
                ? '整體照片（選拍）'
                : item.points
                    .filter((point) => pending.pointIds.includes(point.id))
                    .map(pointLabel)
                    .join('、')}
            </p>
            <p>儲存後會更新照片說明及檢查項目張數，照片影像保持原樣。</p>
            {notice && <Notice variant="info">{notice}</Notice>}
            {error && (
              <FormError focusRequest={1} tabIndex={-1}>
                {error}
              </FormError>
            )}
          </ConfirmBox>
        )}
        {confirmingAbandon && abandonConfirmation}
        {locked && (
          <p className="evidence-bar-reason" id="evidence-target-reason">
            請先回答上方的確認
          </p>
        )}
        <BottomBar
          aria-label="照片操作"
          className="evidence-bar"
          desktopSticky
        >
          {modify ? (
            <Button disabled={busy || locked} onClick={onBack} type="button">
              取消
            </Button>
          ) : (
            onReturnToEditor && (
              <Button
                disabled={busy || locked}
                onClick={() =>
                  onReturnToEditor({
                    overview,
                    pointIds,
                    caption: caption.trim(),
                  })
                }
                type="button"
              >
                上一步
              </Button>
            )
          )}
          <Button
            aria-describedby={locked ? 'evidence-target-reason' : undefined}
            disabled={locked}
            loading={busy}
            loadingText={modify ? '儲存中…' : '準備上傳…'}
            type="submit"
            variant="primary"
          >
            {modify ? '儲存修改' : '上傳這張照片'}
          </Button>
        </BottomBar>
      </form>
    </section>
  )
}
