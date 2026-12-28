import { SHEET_STATUS_BADGES } from '../../../ui/statusBadge'
import { useRef, useState } from 'react'
import { Link } from 'react-router'
import { BottomBar, Button, Field } from '../../../components'
import {
  sheetsApi,
  SheetsApiError,
  type OpenBatchResponse,
} from '../../../sheets'
import { ConfirmBox } from '../../../ui/ConfirmBox'
import { Notice } from '../../../ui/Notice'
import type { Assignee } from './useOpenSheet'
import styles from './open.module.css'

/** 開單結果維持同頁；復原再次交給伺服器在鎖內判斷（R25）。 */
export function OpenResult({
  result,
  projectId,
  onRepeat,
  onUndone,
  assignees = [],
}: {
  result: OpenBatchResponse
  projectId: string
  onRepeat: (from: string) => void
  onUndone: () => void
  assignees?: Assignee[]
}) {
  const [confirm, setConfirm] = useState(false)
  const [dispatched, setDispatched] = useState(false)
  const [assignee, setAssignee] = useState(() => {
    const ids = new Set(result.items.map(({ sheet }) => sheet.assignee?.id))
    return ids.size === 1 ? (result.items[0]?.sheet.assignee?.id ?? '') : ''
  })
  const dispatching = useRef(false)
  const draft = result.mode === 'DRAFT' && !dispatched
  async function dispatch() {
    if (dispatching.current || !assignee) return
    dispatching.current = true
    setBusy(true)
    setError('')
    try {
      await sheetsApi.dispatchBatch(projectId, {
        task_ids: result.items.map(({ sheet }) => sheet.id),
        assignee_id: assignee,
      })
      setDispatched(true)
    } catch {
      setError('派出尚未確認，草稿與選擇仍保留。請先回清單核對狀態後再操作。')
    } finally {
      dispatching.current = false
      setBusy(false)
    }
  }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [blocked, setBlocked] = useState(false)
  const [reasons, setReasons] = useState<string[]>([])
  const canUndo =
    !blocked &&
    result.items.every(
      ({ sheet }) =>
        ['DRAFT', 'PENDING'].includes(sheet.status) && !sheet.has_record,
    )
  return (
    <section className={styles.page} aria-label="開單結果">
      <Notice focusResult>
        {draft
          ? `已存成草稿。選擇派給誰，再按「派出這 ${result.count} 張」。`
          : `已建立並派出 ${result.count} 張。下一步：由 ${
              assignees.find((item) => item.id === assignee)?.name_zh ??
              result.items[0]?.sheet.assignee?.name_zh ??
              '指派人員'
            } 現場填寫。`}
      </Notice>
      {draft && (
        <Field id="result-assignee" label="派給" required>
          <select
            value={assignee}
            disabled={busy}
            onChange={(event) => setAssignee(event.target.value)}
          >
            <option value="">選擇要派給的人員</option>
            {assignees.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name_zh ?? person.username}
              </option>
            ))}
          </select>
        </Field>
      )}
      <ul className={styles.result}>
        {result.items.map(({ sheet }) => (
          <li key={sheet.id}>
            <Link to={`/projects/${projectId}/sheets/${sheet.id}`}>
              {[sheet.name, sheet.zone?.name].filter(Boolean).join('｜')}
            </Link>
          </li>
        ))}
      </ul>
      {error ? (
        <Notice variant="error">
          {error}
          {reasons.length > 0 && (
            <ul>
              {reasons.map((reason, index) => (
                <li key={index}>{reason}</li>
              ))}
            </ul>
          )}
        </Notice>
      ) : null}
      <div className={styles.actions}>
        {draft && canUndo && (
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => setConfirm(true)}
          >
            復原這批
          </Button>
        )}
        <Link
          to={`/projects/${projectId}/sheets`}
          aria-disabled={busy || undefined}
          onClick={(event) => {
            if (busy) event.preventDefault()
          }}
        >
          回查驗單清單
        </Link>
      </div>
      <BottomBar
        desktopSticky
        aria-label="開單結果操作"
        note={`已建立 ${result.count} 張`}
      >
        {canUndo && !draft && (
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => setConfirm(true)}
          >
            復原這批
          </Button>
        )}
        <Button
          variant={draft ? 'secondary' : 'primary'}
          disabled={busy}
          onClick={() => {
            const from = result.items[0]?.sheet.id
            if (from) onRepeat(from)
          }}
        >
          再開一張同樣的
        </Button>
        {draft && (
          <Button
            variant="primary"
            disabled={busy || !assignee || !!error}
            onClick={() => void dispatch()}
          >
            派出這 {result.count} 張
          </Button>
        )}
      </BottomBar>
      {confirm && (
        <ConfirmBox
          title={`復原這批 ${result.count} 張？`}
          variant="danger"
          role="dialog"
          confirmLabel="確認復原"
          busy={busy}
          onCancel={() => setConfirm(false)}
          onConfirm={async () => {
            setBusy(true)
            try {
              await sheetsApi.undoBatch(projectId, {
                creation_group_id: result.creation_group_id,
              })
              onUndone()
            } catch (caught) {
              const blocked =
                caught instanceof SheetsApiError &&
                caught.code === 'inspection_task.undo_blocked'
              if (blocked) {
                const details = caught.details as
                  | {
                      blocked?: { task_id: string; reason: string }[]
                    }
                  | undefined
                const labels: Record<string, string> = {
                  HAS_RECORD: '已有填寫紀錄',
                  STARTED: '已開始填寫',
                  COMPLETED: SHEET_STATUS_BADGES.COMPLETED.label,
                  CANCELLED: SHEET_STATUS_BADGES.VOIDED.label,
                }
                setReasons(
                  (details?.blocked ?? []).map((item) => {
                    const sheet = result.items.find(
                      ({ sheet }) => sheet.id === item.task_id,
                    )?.sheet
                    return `${sheet?.name ?? '查驗單'}：${
                      labels[item.reason] ?? '狀態已變更'
                    }`
                  }),
                )
              }
              setBlocked(blocked)
              setConfirm(false)
              setError(
                blocked
                  ? '這批已有查驗單開始填寫或狀態已變更，沒有復原任何一張。'
                  : '沒有復原任何一張，請稍後再試。',
              )
            } finally {
              setBusy(false)
            }
          }}
        >
          <p>這會刪除本次建立的全部查驗單；已有紀錄時整批不會刪除。</p>
        </ConfirmBox>
      )}
    </section>
  )
}
