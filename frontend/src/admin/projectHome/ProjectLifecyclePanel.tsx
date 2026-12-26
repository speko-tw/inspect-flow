import { useRef, useState } from 'react'
import { Link } from 'react-router'

import { request, managementErrorMessage } from '../api'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { Notice } from '../../ui/Notice'
import { FieldError } from '../../ui/Form'
import { ROUTES } from '../../routes'
import type { ProjectLifecycleState } from '../../projects/lifecycle'

/** 寫入成功與他人搶先更新必須分開回報，避免管理台假成功。 */
export interface ProjectLifecycleChange {
  kind: 'changed' | 'stale'
  state: ProjectLifecycleState
  message: string
}

interface Impact {
  state: ProjectLifecycleState
  revision: number
  unfinished_task_count: number
  member_count: number
}

/**
 * 確認框的後果說明。封存要恢復兩次才回到進行中，第一次和結案的目標
 * 狀態相同，但意思相反，所以要看轉換前的狀態分開寫（DOM-R94）。
 */
function consequence(
  from: ProjectLifecycleState,
  to: ProjectLifecycleState,
): string {
  if (to === 'ARCHIVED') {
    return '封存後所有專案資料與報告都不能修改，仍可查看、下載既有成果。'
  }
  if (to === 'ACTIVE') {
    return '恢復至進行中後，成員可依原有權限繼續查核與修改資料。'
  }
  return from === 'ARCHIVED'
    ? '恢復後會先回到「已結案」：查核資料仍只能查看，報告可以新增、產製與編修。要繼續查核，請再按一次「恢復專案」回到「進行中」。'
    : '結案後查核資料不能修改，報告仍可新增、產製與編修。'
}

/** 成功後的結果說明，依轉換前後的狀態寫成白話。 */
function resultMessage(
  from: ProjectLifecycleState,
  to: ProjectLifecycleState,
): string {
  if (to === 'CLOSED') {
    return from === 'ARCHIVED' ? '專案已恢復為結案。' : '專案已結案。'
  }
  return to === 'ARCHIVED' ? '專案已封存。' : '專案已恢復為進行中。'
}

/**
 * DOM-R94：先讀影響摘要，再就近確認；恢復理由只進稽核。
 * 結案、封存很少用，放在概況最下方；成功結果留在本區塊並承接焦點
 * （UDS-R18、RG-M25），因為被按下的按鈕會隨狀態改變而消失。
 */
export default function ProjectLifecyclePanel({
  projectId,
  state = 'ACTIVE',
  onChanged,
  taskListPath,
}: {
  projectId: string
  state?: ProjectLifecycleState
  onChanged: (result: ProjectLifecycleChange) => void
  /** ADM-R06：非成員入口改連最小任務清單，不導向專案內容。 */
  taskListPath?: string
}) {
  const [impact, setImpact] = useState<Impact | null>(null)
  const [target, setTarget] = useState<ProjectLifecycleState | null>(null)
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState('')
  const reasonRef = useRef<HTMLTextAreaElement>(null)
  const path = `/projects/${projectId}/lifecycle`
  const restore =
    target === 'ACTIVE' || (state === 'ARCHIVED' && target === 'CLOSED')
  const label = restore
    ? '恢復專案'
    : target === 'ARCHIVED'
      ? '封存專案'
      : '結案專案'

  // 只有結案會讓未完成任務不能再填；恢復封存專案時本來就不能填。
  const closing = target === 'CLOSED' && !restore

  async function prepare(next: ProjectLifecycleState) {
    if (loading) return
    setLoading(true)
    setError('')
    setDone('')
    try {
      const current = await request<Impact>(path)
      if (current.state !== state) {
        onChanged({
          kind: 'stale',
          state: current.state,
          message: '專案狀態已由其他人更新，請重新確認。',
        })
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
      setDone(resultMessage(state, target))
      setTarget(null)
      onChanged({
        kind: 'changed',
        state: target,
        message: resultMessage(state, target),
      })
    } catch (caught) {
      setError(managementErrorMessage(caught))
    }
  }

  return (
    <section
      aria-labelledby="project-state-heading"
      className="project-lifecycle"
      id="project-state"
    >
      <h3 id="project-state-heading" tabIndex={-1}>
        專案狀態
      </h3>
      {!target && (
        <p className="muted-text">
          {state === 'ACTIVE'
            ? '工程做完後可以結案。結案前會先列出還沒做完的事。'
            : state === 'CLOSED'
              ? '已結案：查驗資料唯讀，報告仍可產生與核發。'
              : '已封存：專案資料與報告只能查看，恢復後才能繼續處理。'}
        </p>
      )}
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
      {done && !target && (
        // 狀態重新載入後上方會增減「下一步」等內容，要再揭露一次結果。
        <Notice focusResult requestKey={state} variant="success">
          {done}
        </Notice>
      )}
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
          {closing && impact.unfinished_task_count > 0 && (
            <p>
              還有 {impact.unfinished_task_count} 筆任務尚未完成，結案後這{' '}
              {impact.unfinished_task_count} 筆不能再填寫結果。{' '}
              <Link
                to={
                  taskListPath ??
                  ROUTES.projectProgress.path.replace(':projectId', projectId)
                }
              >
                {taskListPath
                  ? '查看任務清單'
                  : `查看這 ${impact.unfinished_task_count} 筆任務`}
              </Link>
            </p>
          )}
          <p>啟用成員 {impact.member_count} 人。</p>
          <p>{consequence(state, target)}</p>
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
