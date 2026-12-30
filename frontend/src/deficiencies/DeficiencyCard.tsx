import { useState } from 'react'
import { Badge, Button, Card, Thumb } from '../components'
import { photoImageUrl } from '../field/evidence/evidenceApi'
import type { DeficiencyOut } from '../sheets'
import { BUTTON_COPY } from '../terms'
import { METHOD_LABELS, SEVERITY_LABELS, STATE_LABELS } from './copy'
import type { InitialPhoto } from './types'

/** 一處一張卡：初查在上，歷次改善只追加、新的在上（SHT-R74、R75）。 */
export function DeficiencyCard({
  sheetId,
  deficiency,
  title,
  photos,
  photosStatus,
  sharedPhotos,
  writable,
  primary,
  anchorId,
  onRegister,
}: {
  sheetId: string
  deficiency: DeficiencyOut
  title: string
  photos: readonly InitialPhoto[] | undefined
  /** 照片還沒有時的原因：讀取中或讀取失敗；都不叫人去別的分頁。 */
  photosStatus?: 'loading' | 'error'
  /** 同一檢查項目有多處缺失：每張卡看到的是整項的初查照片，要寫明。 */
  sharedPhotos?: boolean
  writable: boolean
  primary: boolean
  /** 頁首「處理缺失」要捲到的那一張。 */
  anchorId?: string
  onRegister: () => void
}) {
  // 一次只展開一張大圖，和現場照片清單一樣再點一次收合。
  const [viewing, setViewing] = useState<string | null>(null)
  const photoHeading = sharedPhotos ? '這一項的初查照片' : '初查照片'
  const improved = deficiency.allowed_actions.includes('register_improved')
  const canRegister =
    writable &&
    (improved || deficiency.allowed_actions.includes('register_improving'))
  // 已改善後入口不再叫「處理缺失」，避免看起來像沒處理完；查核人員只能
  // 補登「改善中」，維持原本說明動作的文字（#1305）。
  const buttonLabel = !improved
    ? '登記改善中／補拍照片'
    : deficiency.state === 'IMPROVED'
      ? BUTTON_COPY.registerAgain
      : BUTTON_COPY.handleDeficiency
  const history = [...deficiency.follow_ups].sort((a, b) =>
    b.created_at.localeCompare(a.created_at),
  )
  return (
    <Card className="deficiency-card" data-deficiency-card id={anchorId}>
      {/*
        版面（#1305）：DOM 依「標題、說明、按鈕、內容」，與窄卡片看到的
        順序相同，鍵盤也照這個順序。寬卡片只用 grid areas 把按鈕顯示在
        標題右側；卡片頂端只有這一個操作，焦點順序不受影響。
      */}
      <div
        className="deficiency-card-layout"
        data-actionable={canRegister ? '' : undefined}
      >
        <div className="deficiency-card-heading">
          <h3>{title}</h3>
          <div className="deficiency-badges">
            <Badge
              variant={deficiency.severity === 'SEVERE' ? 'danger' : 'warning'}
            >
              {SEVERITY_LABELS[deficiency.severity]}
            </Badge>
            <Badge
              variant={deficiency.state === 'IMPROVED' ? 'success' : 'warning'}
            >
              {STATE_LABELS[deficiency.state]}
            </Badge>
          </div>
        </div>
        <div className="deficiency-card-summary">
          {deficiency.place_note && (
            <p className="deficiency-location">
              位置：{deficiency.place_note}
            </p>
          )}
          <p className="deficiency-description">{deficiency.description}</p>
        </div>
        {canRegister && (
          <div className="deficiency-card-action">
            <Button
              type="button"
              variant={primary ? 'primary' : 'secondary'}
              onClick={onRegister}
            >
              {buttonLabel}
            </Button>
          </div>
        )}
        <div className="deficiency-card-body">
          <section aria-label={photoHeading}>
            <h4>{photoHeading}</h4>
            {photos === undefined ? (
              <p>
                {photosStatus === 'error'
                  ? '無法讀取初查照片，請重新整理頁面。'
                  : '正在讀取初查照片…'}
              </p>
            ) : photos.length ? (
              <>
                <div className="deficiency-photos">
                  {photos.map((photo) => (
                    <Thumb
                      key={photo.id}
                      src={photo.src}
                      alt={photo.alt}
                      onOpen={() =>
                        setViewing(viewing === photo.id ? null : photo.id)
                      }
                    />
                  ))}
                </div>
                {photos
                  .filter((photo) => photo.id === viewing)
                  .map((photo) => (
                    <figure className="deficiency-photo-large" key={photo.id}>
                      <img src={photo.src} alt={`${photo.alt}（原比例）`} />
                      <figcaption>再按一次縮圖可收合。</figcaption>
                    </figure>
                  ))}
              </>
            ) : (
              <p>沒有初查照片。</p>
            )}
          </section>
          <section aria-label="歷次改善紀錄">
            <h4>歷次改善紀錄</h4>
            {history.length ? (
              <ol className="deficiency-history">
                {history.map((record) => (
                  <li key={record.id}>
                    <div className="deficiency-history-heading">
                      <time dateTime={record.created_at}>
                        {new Date(record.created_at).toLocaleString('zh-TW', {
                          timeZone: 'Asia/Taipei',
                          year: 'numeric',
                          month: '2-digit',
                          day: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                          hour12: false,
                        })}
                      </time>
                      <span>{record.created_by.name_zh || '未提供姓名'}</span>
                      <Badge
                        variant={
                          record.state === 'IMPROVED' ? 'success' : 'warning'
                        }
                      >
                        {STATE_LABELS[record.state]}
                      </Badge>
                    </div>
                    {record.method && <p>{METHOD_LABELS[record.method]}</p>}
                    <p className="deficiency-description">{record.note}</p>
                    {record.photos.length > 0 && (
                      <p>改善照片 {record.photos.length} 張</p>
                    )}
                    {record.photos.length > 0 && (
                      <div className="deficiency-photos">
                        {record.photos.map((id) => (
                          <Thumb
                            key={id}
                            src={photoImageUrl(
                              sheetId,
                              id,
                              record.created_at,
                              640,
                            )}
                            alt="改善照片"
                          />
                        ))}
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            ) : (
              <p>還沒有改善紀錄。</p>
            )}
          </section>
        </div>
      </div>
    </Card>
  )
}
