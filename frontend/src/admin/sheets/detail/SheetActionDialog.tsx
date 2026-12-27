import { Link } from 'react-router'
import { ConfirmBox } from '../../../ui/ConfirmBox'
import { Button } from '../../../components'
import { Notice } from '../../../ui/Notice'
import type { ProjectMember } from '../../projects/api'
import type {
  BatchItem,
  SheetDetail,
  SystemOption,
  ZoneItem,
} from '../../../sheets'
import { TITLES, CONFIRM, type Action } from './sheetActions'
import SheetBasicsForm from './SheetBasicsForm'

/** 動作框保留使用者輸入；交易與衝突處理由頁面負責。 */
export default function SheetActionDialog({
  action,
  sheet,
  busy,
  error,
  uncertain = false,
  onReload = () => {},
  projectId,
  assignee,
  setAssignee,
  reason,
  setReason,
  reopen,
  setReopen,
  form,
  setForm,
  fieldErrors,
  members,
  zones,
  systems,
  batches,
  blockedReport,
  onCancel,
  onConfirm,
}: {
  action: Action
  sheet: SheetDetail
  busy: boolean
  error: string
  /** 寫入逾時、結果未知：提示重新載入核對。 */
  uncertain?: boolean
  onReload?: () => void
  projectId: string
  assignee: string
  setAssignee: (value: string) => void
  reason: string
  setReason: (value: string) => void
  reopen: boolean
  setReopen: (value: boolean) => void
  form: Record<string, string>
  setForm: (value: Record<string, string>) => void
  fieldErrors: Record<string, string>
  members: ProjectMember[]
  zones: ZoneItem[]
  systems: SystemOption[]
  batches: BatchItem[]
  blockedReport: { id: string; number: string } | null
  onCancel: () => void
  onConfirm: () => Promise<void>
}) {
  return (
    <ConfirmBox
      role="dialog"
      modal
      asForm
      initialFocus="heading"
      title={TITLES[action]}
      variant={
        action === 'delete' || action === 'cancel' ? 'danger' : 'neutral'
      }
      confirmLabel={CONFIRM[action]}
      busy={busy}
      onCancel={onCancel}
      onConfirm={onConfirm}
    >
      {action === 'cancel' && <p>紀錄保留。不算進度、不進報告，可以恢復。</p>}
      {action === 'cancel' &&
        sheet.report_refs.some((ref) => ref.state !== 'ISSUED') && (
          <p>作廢後會從未核發報告移出，相關預覽必須重新產生。</p>
        )}
      {action === 'delete' && (
        <p>紀錄：這張單沒有任何紀錄。刪除後無法復原，操作紀錄會保留。</p>
      )}
      {action === 'restore' && <p>恢復後回到作廢前的狀態，重新計入進度。</p>}
      {(action === 'assign' || action === 'dispatch') && (
        <label>
          派給
          <select
            value={assignee}
            required={sheet.status !== 'DRAFT' || action === 'dispatch'}
            onChange={(e) => setAssignee(e.target.value)}
          >
            <option value="">
              {action === 'assign' && sheet.status === 'DRAFT'
                ? '稍後再指派'
                : '請選擇'}
            </option>
            {members
              .filter((m) => m.is_effectively_active && m.role_id !== 'viewer')
              .map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.name_zh ?? m.username}
                </option>
              ))}
          </select>
        </label>
      )}
      {(action === 'correct_basics' || action === 'edit') && (
        <SheetBasicsForm
          action={action}
          sheet={sheet}
          form={form}
          setForm={setForm}
          fieldErrors={fieldErrors}
          zones={zones}
          systems={systems}
          batches={batches}
        />
      )}
      {(action === 'cancel' || action === 'correct_basics') && (
        <label>
          原因（必填）
          <textarea
            id="sheet-field-reason"
            aria-invalid={Boolean(fieldErrors.reason)}
            aria-describedby={
              fieldErrors.reason ? 'sheet-error-reason' : undefined
            }
            required
            maxLength={200}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          {fieldErrors.reason && (
            <span className="field-error" id="sheet-error-reason">
              {fieldErrors.reason}
            </span>
          )}
        </label>
      )}
      {action === 'cancel' && (
        <label className="sheet-check">
          <input
            type="checkbox"
            checked={reopen}
            onChange={(e) => setReopen(e.target.checked)}
          />
          作廢後照這張再開
        </label>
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
      {blockedReport && (
        <>
          <p>
            不能作廢：這張單已收進已核發的報告 {blockedReport.number}。
            請專案經理到報告頁按「更正這份報告」。
          </p>
          <Link to={`/projects/${projectId}/reports/${blockedReport.id}`}>
            前往報告 {blockedReport.number}
          </Link>
        </>
      )}
    </ConfirmBox>
  )
}
