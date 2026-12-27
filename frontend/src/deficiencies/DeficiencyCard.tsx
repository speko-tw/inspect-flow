import { Badge, Button, Card, Thumb } from '../components'
import { photoImageUrl } from '../field/evidence/evidenceApi'
import type { DeficiencyOut } from '../sheets'
import { METHOD_LABELS, SEVERITY_LABELS, STATE_LABELS } from './copy'
import type { InitialPhoto } from './types'

/** 一處一張卡：初查在上，歷次改善只追加、新的在上（SHT-R74、R75）。 */
export function DeficiencyCard({
  sheetId,
  deficiency,
  title,
  photos,
  writable,
  primary,
  anchorId,
  onRegister,
}: {
  sheetId: string
  deficiency: DeficiencyOut
  title: string
  photos: readonly InitialPhoto[] | undefined
  writable: boolean
  primary: boolean
  /** 頁首「處理缺失」要捲到的那一張。 */
  anchorId?: string
  onRegister: () => void
}) {
  const improved = deficiency.allowed_actions.includes('register_improved')
  const canRegister =
    writable &&
    (improved || deficiency.allowed_actions.includes('register_improving'))
  const history = [...deficiency.follow_ups].sort((a, b) =>
    b.created_at.localeCompare(a.created_at),
  )
  return (
    <Card className="deficiency-card" data-deficiency-card id={anchorId}>
      <header className="deficiency-card-header">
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
      </header>
      {canRegister && (
        <div className="deficiency-card-action">
          <Button
            type="button"
            variant={primary ? 'primary' : 'secondary'}
            onClick={onRegister}
          >
            {improved ? '處理缺失' : '登記改善中／補拍照片'}
          </Button>
        </div>
      )}
      {deficiency.place_note && (
        <p className="deficiency-location">位置：{deficiency.place_note}</p>
      )}
      <p className="deficiency-description">{deficiency.description}</p>
      <section aria-label="初查照片">
        <h4>初查照片</h4>
        {photos === undefined ? (
          <p>初查照片請至照片分頁查看。</p>
        ) : photos.length ? (
          <div className="deficiency-photos">
            {photos.map((photo) => (
              <Thumb key={photo.id} src={photo.src} alt={photo.alt} />
            ))}
          </div>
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
                <p>改善照片 {record.photos.length} 張</p>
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
    </Card>
  )
}
