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
import { HttpError } from '../../../http'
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
  const [rows, setRows] = useState(() =>
    result.items.map((item) => item.sheet),
  )
  const [excluded, setExcluded] = useState(new Set<string>())
  const [unverified, setUnverified] = useState(new Set<string>())
  const [sent, setSent] = useState(new Set<string>())
  const eligible = rows.filter(
    (row) =>
      row.status === 'DRAFT' && row.allowed_actions.includes('dispatch'),
  )
  const chosen = eligible.filter((row) => !excluded.has(row.id))
  const needsCheck = chosen.some((row) => unverified.has(row.id))
  const leftDrafts = rows.filter(
    (row) => row.status === 'DRAFT' && !sent.has(row.id),
  ).length
  const dispatching = useRef(false)
  const draft = result.mode === 'DRAFT' && !dispatched
  /** 寫入未知或狀態衝突後逐筆讀回，只移除已確認不再可派出的單。 */
  async function refreshRows() {
    const fresh = await Promise.allSettled(
      rows.map((row) => sheetsApi.get(row.id)),
    )
    const unknown = new Set<string>()
    const removed: string[] = []
    const next = rows.map((row, index) => {
      const read = fresh[index]!
      if (read.status === 'rejected') {
        unknown.add(row.id)
        return row
      }
      if (
        row.allowed_actions.includes('dispatch') &&
        (read.value.status !== 'DRAFT' ||
          !read.value.allowed_actions.includes('dispatch'))
      )
        removed.push(row.name)
      return read.value
    })
    setRows(next)
    setUnverified(unknown)
    return { unknown, removed }
  }
  async function recheck() {
    if (dispatching.current) return
    dispatching.current = true
    setBusy(true)
    try {
      const read = await refreshRows()
      setError(
        read.unknown.size
          ? '部分單據尚未核對，請重新載入或排除後再試。'
          : read.removed.length
            ? `「${read.removed.join('、')}」已不在可派出範圍，已移除。`
            : '',
      )
    } finally {
      dispatching.current = false
      setBusy(false)
    }
  }
  async function dispatch() {
    if (dispatching.current || !assignee || !chosen.length || needsCheck)
      return
    dispatching.current = true
    setBusy(true)
    setError('')
    try {
      await sheetsApi.dispatchBatch(projectId, {
        task_ids: chosen.map((sheet) => sheet.id),
        assignee_id: assignee,
      })
      setSent(new Set(chosen.map((sheet) => sheet.id)))
      setDispatched(true)
    } catch (caught) {
      if (caught instanceof HttpError && caught.status === 403) {
        setError(
          '目前沒有派出權限，或所選人員無法接單。草稿保留，請確認權限或改選人後再試。',
        )
      } else if (caught instanceof HttpError && caught.status === 409) {
        const read = await refreshRows()
        setError(
          read.removed.length
            ? `「${read.removed.join('、')}」已被派出或狀態變更，已從本次清單移除；其餘可再試。`
            : '狀態或選擇已變更，請改選人或排除後再試。',
        )
      } else {
        setUnverified(new Set(chosen.map((sheet) => sheet.id)))
        setError(
          '還不確定有沒有派出，草稿與選擇仍保留。請重新載入核對後再操作。',
        )
      }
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
    rows.every(
      (sheet) =>
        ['DRAFT', 'PENDING'].includes(sheet.status) && !sheet.has_record,
    )
  return (
    <section className={styles.page} aria-label="開單結果">
      <Notice focusResult requestKey={dispatched ? 1 : 0}>
        {draft
          ? eligible.length
            ? `已存成草稿。選擇派給誰，再按「派出這 ${chosen.length} 張」。`
            : `已建立 ${result.count} 張，目前沒有可派出的草稿，請回清單查看。`
          : `已建立並派出 ${result.mode === 'DRAFT' ? sent.size : result.count} 張。${leftDrafts > 0 ? `另有 ${leftDrafts} 張草稿保留。` : ''}下一步：由 ${
              assignees.find((item) => item.id === assignee)?.name_zh ??
              result.items[0]?.sheet.assignee?.name_zh ??
              '指派人員'
            } 現場填寫。`}
      </Notice>
      {draft && eligible.length > 0 && (
        <Field id="result-assignee" label="派給" required>
          <select
            value={assignee}
            disabled={busy}
            onChange={(event) => {
              setAssignee(event.target.value)
              if (!needsCheck) setError('')
            }}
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
        {(draft ? eligible : rows).map((sheet) => (
          <li key={sheet.id} className={styles.resultChoice}>
            {draft && (
              <label className={styles.resultCheck}>
                <input
                  type="checkbox"
                  aria-label={`派出 ${sheet.name}`}
                  disabled={busy}
                  checked={!excluded.has(sheet.id)}
                  onChange={(event) =>
                    setExcluded((old) => {
                      const next = new Set(old)
                      if (event.target.checked) next.delete(sheet.id)
                      else next.add(sheet.id)
                      return next
                    })
                  }
                />
              </label>
            )}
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
        {draft && (
          <Button disabled={busy} onClick={() => void recheck()}>
            重新載入核對
          </Button>
        )}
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
        {draft && eligible.length > 0 && (
          <Button
            variant="primary"
            disabled={busy || !assignee || !chosen.length || needsCheck}
            onClick={() => void dispatch()}
          >
            派出這 {chosen.length} 張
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
