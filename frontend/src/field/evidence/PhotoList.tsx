import { useState, type Ref } from 'react'
import { Button } from '../../components/Button'
import { keepTogether } from '../../components/NoBreak'
import { Notice } from '../../ui/Notice'
import { formatFieldTime } from '../fieldTime'
import { pointLabel } from './CoverageList'
import { photoImageUrl } from './evidenceApi'
import { PhotoThumb } from './PhotoThumb'
import type { Coverage, CoverageItem, FieldPhoto } from './types'

/** 目前的刪除確認狀態：哪張照片、送出中與後端回的錯誤。 */
export interface DeleteState {
  photoId: string
  busy: boolean
  error: string
}

/** 修改結果留在該照片卡片；刪除後留在原項目的照片區（RG-M25）。 */
export interface PhotoFeedback {
  itemId: string
  photoId: string | null
  text: string
  /** 拒絕或重讀失敗用 error 警告；成功及重新整理資訊維持 status。 */
  variant?: 'success' | 'error' | 'info'
}

/** 優先用拍攝時間辨識照片；缺值時明說上傳時間，不把註記當名稱。 */
export function photoIdentity(photo: FieldPhoto): string {
  const name = photo.uploaded_by.name_zh?.trim() || '未記錄人員'
  const time = formatFieldTime(photo.captured_at ?? photo.uploaded_at)
  const action = photo.captured_at ? '拍攝' : '上傳'
  // T26-1：統一「YYYY/M/D HH:mm」，數字與中文之間留空格。
  return `${name}於 ${time} ${action}的照片`
}

/** 這張照片對應到哪裡，供清單與刪除說明使用。 */
export function targetOf(photo: FieldPhoto, item: CoverageItem): string {
  if (photo.is_overview) return '整體照片（選拍）'
  const labels = item.points
    .filter((point) => photo.point_ids.includes(point.id))
    .map(pointLabel)
  return labels.length ? labels.join('、') : '佐證檢查項目'
}

/**
 * 已上傳照片清單（依檢查表分組，總覽在前，排序由後端決定）。
 * 縮圖在前端合成圖層預覽（FEV-R23），可展開成原比例預覽（UDS-R36）。
 * 修改只給拍照者本人且任務進行中時使用；每張照片可見動作至多兩個，刪除
 * 照片收在修改頁的危險操作區（UDS-R23、R36），後端仍會覆核狀態與權限。
 */
export function PhotoList({
  taskId,
  headingRef,
  heading = '已上傳照片',
  hideGroupHeadings = false,
  compact = false,
  scopePointId,
  coverage,
  photos,
  canChange,
  feedback,
  onModify,
  onDetail,
}: {
  taskId: string
  headingRef?: Ref<HTMLHeadingElement>
  heading?: string
  hideGroupHeadings?: boolean
  /** 先看縮圖與涵蓋序號，展開後呈現完整辨識資料；修改維持一步。 */
  compact?: boolean
  /** 單項檢視標出其他共用項目，照片仍保留原本的歸屬。 */
  scopePointId?: string
  coverage: Coverage
  photos: FieldPhoto[]
  canChange: boolean
  feedback: PhotoFeedback | null
  onDetail?: (photo: FieldPhoto) => void
  onModify: (photo: FieldPhoto) => void
}) {
  // 一次只展開一張原比例預覽，避免長清單被撐開。
  const [previewing, setPreviewing] = useState<string | null>(null)
  const hasFeedbackItem = coverage.items.some(
    (item) => item.item_id === feedback?.itemId,
  )
  return (
    <>
      <h3 className="evidence-photos-title" ref={headingRef} tabIndex={-1}>
        {heading}（{photos.length} 張）
      </h3>
      {feedback && !hasFeedbackItem && (
        <Notice variant={feedback.variant}>{feedback.text}</Notice>
      )}
      {photos.length === 0 && <p>還沒有上傳照片。</p>}
      {coverage.items.map((item) => {
        const own = photos.filter((photo) => photo.item_id === item.item_id)
        if (own.length === 0 && feedback?.itemId !== item.item_id) return null
        return (
          <section
            aria-label={`${item.title}的照片`}
            className="evidence-photo-group"
            key={item.item_id}
          >
            {!hideGroupHeadings && <h4>{item.title}</h4>}
            <ul className="evidence-photo-grid">
              {own.map((photo) => {
                const shared = scopePointId
                  ? coverage.items
                      .flatMap((group) => group.points)
                      .filter(
                        (point) =>
                          point.id !== scopePointId &&
                          photo.point_ids.includes(point.id),
                      )
                      .map((point) => point.sequence)
                  : []
                const mine = canChange && photo.uploaded_by.is_me
                const fullTarget = targetOf(photo, item)
                const label = photo.caption || '現場照片'
                const open = previewing === photo.id
                const target =
                  compact && !open && !photo.is_overview
                    ? `檢查項目 ${item.points
                        .filter((point) => photo.point_ids.includes(point.id))
                        .map((point) => point.sequence)
                        .join('、')}`
                    : fullTarget
                const thumb = {
                  width: photo.width,
                  height: photo.height,
                  labels: photo.labels,
                  layer: photo.layer,
                  render: photo.layer_render,
                  timezone: photo.label_timezone,
                  src: photoImageUrl(taskId, photo.id, photo, 640),
                }
                return (
                  <li
                    className="evidence-photo"
                    key={photo.id}
                    data-compact={compact || undefined}
                    data-expanded={open || undefined}
                  >
                    <PhotoThumb
                      {...thumb}
                      alt={label}
                      expanded={open}
                      onOpen={() =>
                        onDetail
                          ? onDetail(photo)
                          : setPreviewing(open ? null : photo.id)
                      }
                    />
                    <div className="evidence-photo-text">
                      <h5>{photo.caption || '未填註記'}</h5>
                      <p>{keepTogether(target)}</p>
                      {photo.layer_render.render_state ===
                        'omitted_too_small' && (
                        <p className="evidence-hint">照片太小，標示未合成</p>
                      )}
                      {!photo.uploaded_by.is_me && (
                        <p className="evidence-hint">
                          這是其他人上傳的照片，只能查看。
                        </p>
                      )}
                    </div>
                    {shared.length > 0 && (
                      <Notice variant="info" autoReveal={false}>
                        和第 {shared.join('、')} 項共用
                      </Notice>
                    )}
                    <small hidden={compact && !open}>
                      {photoIdentity(photo)}
                    </small>
                    {open && (
                      <div className="evidence-photo-preview">
                        <PhotoThumb
                          {...thumb}
                          alt={`${label}（原比例）`}
                          size="preview"
                        />
                        <p className="evidence-hint">
                          再按一次縮圖可收合預覽。
                        </p>
                      </div>
                    )}
                    {mine && (
                      <div
                        className="evidence-actions"
                        data-compact={compact || undefined}
                      >
                        <Button
                          variant={compact ? 'text' : undefined}
                          className={
                            compact ? 'evidence-photo-modify' : undefined
                          }
                          aria-label={`修改說明與檢查項目，${photoIdentity(photo)}`}
                          onClick={() => onModify(photo)}
                          type="button"
                        >
                          {compact ? (
                            <span>修改說明</span>
                          ) : (
                            '修改說明與檢查項目'
                          )}
                        </Button>
                      </div>
                    )}
                    {feedback?.photoId === photo.id && (
                      <Notice variant={feedback.variant}>
                        {feedback.text}
                      </Notice>
                    )}
                  </li>
                )
              })}
            </ul>
            {feedback?.itemId === item.item_id &&
              !own.some((photo) => photo.id === feedback.photoId) && (
                <Notice variant={feedback.variant}>{feedback.text}</Notice>
              )}
          </section>
        )
      })}
    </>
  )
}
