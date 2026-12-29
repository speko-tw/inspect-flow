import { ConfirmBox } from '../../../ui/ConfirmBox'
import { Button } from '../../../components'
import { Notice } from '../../../ui/Notice'
import type { ProjectMember } from '../../projects/api'
import type { Sheet } from '../../../sheets'

/** 批次派出、刪除與恢復的確認；失敗時仍保留名冊選擇。 */
export default function SheetListDialog({
  dialog,
  busy,
  target,
  dispatchable,
  assignee,
  setAssignee,
  members,
  error,
  uncertain = false,
  onReload = () => {},
  onCancel,
  onConfirm,
}: {
  dialog: 'dispatch' | 'delete' | 'restore'
  busy: boolean
  target: Sheet | null
  dispatchable: Sheet[]
  assignee: string
  setAssignee: (value: string) => void
  members: ProjectMember[]
  error: string
  /** 寫入逾時、結果未知：提示重新載入核對。 */
  uncertain?: boolean
  onReload?: () => void
  onCancel: () => void
  onConfirm: () => Promise<void>
}) {
  return (
    <ConfirmBox
      role="dialog"
      modal
      asForm
      title={
        dialog === 'dispatch'
          ? `派出 ${target ? 1 : dispatchable.length} 張`
          : dialog === 'restore'
            ? '恢復這張查驗單？'
            : '刪除這張查驗單？'
      }
      variant={dialog === 'delete' ? 'danger' : 'neutral'}
      confirmLabel={
        dialog === 'dispatch'
          ? '確認派出'
          : dialog === 'restore'
            ? '確認恢復'
            : '確認刪除'
      }
      busy={busy}
      confirmDisabled={
        dialog === 'dispatch' &&
        !target &&
        (!dispatchable.length || dispatchable.length > 50)
      }
      onCancel={onCancel}
      onConfirm={onConfirm}
    >
      {dialog === 'dispatch' && (
        <ul aria-label="這次派出的查驗單">
          {(target ? [target] : dispatchable).map((sheet) => (
            <li key={sheet.id}>
              {sheet.name}
              {sheet.zone ? `｜${sheet.zone.name}` : ''}
            </li>
          ))}
        </ul>
      )}
      {dialog === 'dispatch' ? (
        <label>
          派給（必填）
          <select
            required
            value={assignee}
            onChange={(e) => setAssignee(e.target.value)}
          >
            <option value="">請選擇</option>
            {members
              .filter((m) => m.is_effectively_active && m.role_id !== 'viewer')
              .map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.name_zh ?? m.username}
                </option>
              ))}
          </select>
        </label>
      ) : dialog === 'restore' ? (
        <p>恢復後回到作廢前的狀態，重新計入進度。</p>
      ) : (
        <p>紀錄：這張單沒有任何紀錄。刪除後無法復原，操作紀錄會保留。</p>
      )}
      {error && (
        <Notice variant={uncertain ? 'warning' : 'error'}>
          {error}
          {uncertain && (
            <>
              {' '}
              <Button onClick={onReload}>重新載入</Button>
            </>
          )}
        </Notice>
      )}
    </ConfirmBox>
  )
}
