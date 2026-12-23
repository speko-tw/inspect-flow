import { useRef, useState } from 'react'

import { request, managementErrorMessage } from '../api'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { Notice } from '../../ui/Notice'
import { FieldError } from '../../ui/Form'
import type { ProjectLifecycleState } from '../../projects/lifecycle'

interface Impact {
  state: ProjectLifecycleState
  revision: number
  unfinished_task_count: number
  member_count: number
}

/** DOM-R94：先讀影響摘要，再就近確認；恢復理由只進稽核。 */
export default function ProjectLifecyclePanel({
  projectId,
  state = 'ACTIVE',
  onChanged,
}: {
  projectId: string
  state?: ProjectLifecycleState
  onChanged: () => void
}) {
  const [impact, setImpact] = useState<Impact | null>(null)
  const [target, setTarget] = useState<ProjectLifecycleState | null>(null)
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const reasonRef = useRef<HTMLTextAreaElement>(null)
  const path = `/projects/${projectId}/lifecycle`
  const restore =
    target === 'ACTIVE' || (state === 'ARCHIVED' && target === 'CLOSED')
  const label = restore
    ? '恢復專案'
    : target === 'ARCHIVED'
      ? '封存專案'
      : '結案專案'

  async function prepare(next: ProjectLifecycleState) {
    if (loading) return
    setLoading(true)
    setError('')
    try {
      const current = await request<Impact>(path)
      if (current.state !== state) {
        onChanged()
        return
      }
      setImpact(current)
      setReason('')
      setReasonError('')
      setTarget(next)
    } catch (caught) {
      setError(managementErrorMessage(caught))
    } finally {
      setLoading(false)
    }
  }

  async function change() {
    if (!impact || !target) return
    if (restore && !reason.trim()) {
      setReasonError('請填寫恢復原因。')
      reasonRef.current?.focus()
      return
    }
    setError('')
    try {
      await request(path, {
        method: 'POST',
        body: JSON.stringify({
          state: target,
          expected_revision: impact.revision,
          reason: reason.trim() || null,
        }),
      })
      setTarget(null)
      onChanged()
    } catch (caught) {
      setError(managementErrorMessage(caught))
    }
  }

  return (
    <section aria-label="專案生命週期" className="project-lifecycle">
      <h3>專案生命週期</h3>
      {!target && (
        <div className="card-actions">
          {state === 'ACTIVE' && (
            <button
              className="btn-danger-outline"
              type="button"
              disabled={loading}
              onClick={() => void prepare('CLOSED')}
            >
              結案專案
            </button>
          )}
          {state === 'CLOSED' && (
            <button
              className="btn-danger-outline"
              type="button"
              disabled={loading}
              onClick={() => void prepare('ARCHIVED')}
            >
              封存專案
            </button>
          )}
          {state !== 'ACTIVE' && (
            <button
              type="button"
              disabled={loading}
              onClick={() =>
                void prepare(state === 'ARCHIVED' ? 'CLOSED' : 'ACTIVE')
              }
            >
              恢復專案
            </button>
          )}
        </div>
      )}
      {loading && <Notice variant="info">正在讀取影響範圍…</Notice>}
      {target && impact && (
        <ConfirmBox
          title={`${label}？`}
          confirmLabel={label}
          variant={restore || target === 'ARCHIVED' ? 'neutral' : 'danger'}
          onCancel={() => {
            setTarget(null)
            setError('')
          }}
          onConfirm={change}
        >
          <p>
            未完成任務 {impact.unfinished_task_count} 筆，專案成員{' '}
            {impact.member_count} 人。
          </p>
          <p>
            {target === 'ARCHIVED'
              ? '封存後所有專案資料與報告都不能修改，仍可查看、下載既有成果。'
              : target === 'CLOSED'
                ? '結案後查核資料不能修改，報告仍可新增、產製與編修。'
                : '恢復至進行中後，成員可依原有權限繼續查核與修改資料。'}
          </p>
          {restore && (
            <div>
              <label htmlFor="project-restore-reason">恢復原因（必填）</label>
              <textarea
                id="project-restore-reason"
                ref={reasonRef}
                value={reason}
                maxLength={1000}
                aria-invalid={Boolean(reasonError)}
                aria-describedby={
                  reasonError ? 'restore-reason-error' : undefined
                }
                onChange={(event) => {
                  setReason(event.target.value)
                  if (event.target.value.trim()) setReasonError('')
                }}
              />
              {reasonError && (
                <FieldError id="restore-reason-error">
                  {reasonError}
                </FieldError>
              )}
            </div>
          )}
        </ConfirmBox>
      )}
      {error && <Notice variant="error">{error}</Notice>}
    </section>
  )
}
