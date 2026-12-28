import { PortalConfirm } from '../../../ui/PortalConfirm'
import type { ConfirmBoxProps } from '../../../ui/ConfirmBox'
import styles from './open.module.css'

/** 開單對話框沿用共用 modal 生命週期，只加入本頁的清單尺寸。 */
export function OpenDialog(
  props: ConfirmBoxProps & { returnFocusId?: string; successFocusId?: string },
) {
  return <PortalConfirm {...props} portalClassName={styles.dialogPortal} />
}
