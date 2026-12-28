import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Button } from '../../../components'
import { ConfirmBox } from '../../../ui/ConfirmBox'
import { Notice } from '../../../ui/Notice'
import styles from './open.module.css'

/**
 * 單張與一次多張共用的送出畫面零件：結果未知、丟棄確認、來源單已刪除。
 * 文字與位置只有這一份（介面原則 7、8）。
 */

/** 結果未知：三短句＋「我確定沒有要這批，重新填」。 */
export function UnknownResultNotice({
  busy,
  onDiscard,
}: {
  busy: boolean
  onDiscard: () => void
}) {
  return (
    <Notice variant="error">
      <span className={styles.noticeLine}>還不確定有沒有建立。</span>
      <span className={styles.noticeLine}>
        按「再確認一次」，不會重複開單。
      </span>
      <span className={styles.noticeLine}>
        內容先鎖住；要離開請先到清單看有沒有這張單。
      </span>
      <Button
        type="button"
        variant="secondary"
        disabled={busy}
        onClick={onDiscard}
      >
        我確定沒有要這批，重新填
      </Button>
    </Notice>
  )
}

/** 結果未知時底部列只留兩個動作：回清單看看、再確認一次。 */
export function UnknownActions({
  back,
  busy,
  onRecheck,
}: {
  back: string
  busy: boolean
  onRecheck: () => void
}) {
  return (
    <>
      <Link className="btn btn-secondary" to={back}>
        回清單看看
      </Link>
      <Button
        type="button"
        variant="primary"
        loading={busy}
        onClick={onRecheck}
      >
        再確認一次
      </Button>
    </>
  )
}

/** 先說明可能已建立，使用者確認後才清掉暫存與鎖定。 */
export function DiscardConfirm({
  onCancel,
  onConfirm,
}: {
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <ConfirmBox
      title="這批可能已經建立了"
      variant="danger"
      role="dialog"
      confirmLabel="丟掉這批，重新填"
      onCancel={onCancel}
      onConfirm={onConfirm}
    >
      <p>
        請先到查驗單清單看看有沒有這張單。確定不要這批，才按「丟掉這批，重新填」。
      </p>
      <p>如果剛才其實有建立，清單會多一張，可以在那張單按復原或刪除草稿。</p>
    </ConfirmBox>
  )
}

/** 照這張再開的來源單已刪除：明說，並讓使用者選擇保留內容另開。 */
export function SourceGoneNotice({
  row,
  onKeep,
}: {
  /** 第幾列（0 起算）；單張頁只有第 0 列，不加列號。 */
  row: number
  onKeep: () => void
}): ReactNode {
  return (
    <Notice variant="error">
      {row > 0 ? `第 ${row + 1} 張：` : ''}
      原本那張單已經刪除，沒辦法照它再開。
      <Button type="button" variant="secondary" onClick={onKeep}>
        保留內容，另外開一張
      </Button>
    </Notice>
  )
}
