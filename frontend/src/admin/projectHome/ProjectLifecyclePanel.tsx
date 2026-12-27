import { useRef, useState } from 'react'
import { Link } from 'react-router'
import { createPortal } from 'react-dom'

import { request, managementErrorMessage } from '../api'
import { HttpTimeoutError } from '../../http'
import {
  lifecycleApi,
  installSheetsMockFromEnv,
  sheetsMockControls,
} from '../../sheets'
import { InfoRow } from '../../components/InfoRow'
import { NoBreak } from '../../components/NoBreak'
import { useModalInert } from '../../ui/useModalInert'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { Notice } from '../../ui/Notice'
import { FieldError } from '../../ui/Form'
import { ROUTES } from '../../routes'
import type { ProjectLifecycleState } from '../../projects/lifecycle'
import './ProjectLifecyclePanel.css'

/** 寫入成功與他人搶先更新必須分開回報，避免管理台假成功。 */
export interface ProjectLifecycleChange {
  kind: 'changed' | 'stale'
  state: ProjectLifecycleState
  message: string
}

/**
 * 改變專案狀態的寫入期限。沒有期限的話，網路卡住時確認框會一直顯示
 * 「處理中」，使用者只能重新整理整頁，還不知道有沒有結案。
 */
const LIFECYCLE_TIMEOUT_MS = 30_000

interface Impact {
  state: ProjectLifecycleState
  revision: number
  unfinished_task_count: number
  member_count: number
  completed_unreported_task_count: number
  pending_issue_report_count: number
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
    return '恢復至進行中後，成員可依原有權限繼續查驗與修改資料。'
  }
  return from === 'ARCHIVED'
    ? '恢復後會先回到「已結案」：查驗資料仍只能查看，報告可以新增、產製與編修。要繼續查驗，請再按一次「恢復專案」回到「進行中」。'
    : '結案後：查驗資料唯讀，不能再開單、填寫或修改；' +
        '報告仍可產生、核發與更正。需要時，' +
        '專案經理可以重新開啟。'
}

/** 區塊標題下的一句話：目前狀態與可以做的事。 */
const STATE_NOTE: Record<ProjectLifecycleState, string> = {
  ACTIVE: '工程做完後可以結案。結案前會先列出還沒做完的事。',
  CLOSED: '已結案：查驗資料只能查看，報告仍可產生與更正。需要時可以恢復。',
  ARCHIVED: '已封存：所有資料只能查看。需要時可以恢復。',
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
  /** ADM-R06：非成員入口改連最小查驗單清單，不導向專案內容。 */
  taskListPath?: string
}) {
  const [impact, setImpact] = useState<Impact | null>(null)
  const [target, setTarget] = useState<ProjectLifecycleState | null>(null)
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState('')
  // 寫入逾時：伺服器可能已經提交，不能說成功也不能說失敗，只能重讀確認。
  const [uncertain, setUncertain] = useState(false)
  const [note, setNote] = useState('')
  const reasonRef = useRef<HTMLTextAreaElement>(null)
  const [dialog, setDialog] = useState<HTMLDivElement | null>(null)
  useModalInert(target !== null, dialog)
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
  const actionName = restore ? '恢復' : target === 'ARCHIVED' ? '封存' : '結案'

  async function prepare(next: ProjectLifecycleState) {
    if (loading) return
    setLoading(true)
    setError('')
    setDone('')
    try {
      if (!sheetsMockControls()) await installSheetsMockFromEnv()
      const loaded = await lifecycleApi.get(projectId)
      const currentState = loaded.state
      // 契約可回傳未知字串；畫面只處理已定義的生命週期狀態。
      if (
        currentState !== 'ACTIVE' &&
        currentState !== 'CLOSED' &&
        currentState !== 'ARCHIVED'
      ) {
        throw new Error('Invalid project lifecycle state')
      }
      const current: Impact = { ...loaded, state: currentState }
      if (current.state !== state) {
        onChanged({
          kind: 'stale',
          state: current.state,
          message: '專案狀態已由其他人更新，請重新確認。',
        })
        return
      }
      setImpact(current)
      setUncertain(false)
      setNote('')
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
    setNote('')
    setLoading(true)
    try {
      await request(
        path,
        {
          method: 'POST',
          body: JSON.stringify({
            state: target,
            expected_revision: impact.revision,
            reason: reason.trim() || null,
          }),
        },
        { timeoutMs: LIFECYCLE_TIMEOUT_MS },
      )
      finish(target)
    } catch (caught) {
      if (caught instanceof HttpTimeoutError && caught.uncertain) {
        setUncertain(true)
        setError(
          `還不確定有沒有${actionName}。請按「重新確認」看專案現在的狀態。`,
        )
      } else {
        setError(managementErrorMessage(caught))
      }
    } finally {
      setLoading(false)
    }
  }

  function finish(next: ProjectLifecycleState) {
    setDone(resultMessage(state, next))
    setTarget(null)
    setUncertain(false)
    onChanged({
      kind: 'changed',
      state: next,
      message: resultMessage(state, next),
    })
  }

  /**
   * 逾時後重讀目前狀態與版本：已經是目標狀態就當作完成；沒變就更新版本，
   * 讓使用者決定要不要再送一次；被別人改成其他狀態則交給外層重載。
   */
  async function recheck() {
    if (!target) return
    setError('')
    setNote('')
    setLoading(true)
    try {
      const loaded = await lifecycleApi.get(projectId)
      const current = loaded.state
      if (
        current !== 'ACTIVE' &&
        current !== 'CLOSED' &&
        current !== 'ARCHIVED'
      ) {
        throw new Error('Invalid project lifecycle state')
      }
      if (current === target) {
        finish(target)
      } else if (current === state) {
        setImpact({ ...loaded, state: current })
        setUncertain(false)
        setNote(
          `剛才的${actionName}沒有生效，專案狀態沒變。要的話可以再送出一次。`,
        )
      } else {
        setTarget(null)
        setUncertain(false)
        onChanged({
          kind: 'stale',
          state: current,
          message: '專案狀態已由其他人更新，請重新確認。',
        })
      }
    } catch {
      setError(
        `還是讀不到專案現在的狀態，不確定有沒有${actionName}。請稍後再按「重新確認」。`,
      )
    } finally {
      setLoading(false)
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
      {/* 先說現在是什麼狀態、能做什麼，再放按鈕（與示範頁同）。 */}
      <p className="text-note">{STATE_NOTE[state]}</p>
      {!target && (
        <div className="card-actions">
          {state === 'ACTIVE' && (
            <button
              className="btn-primary"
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
      {loading && !target && <Notice variant="info">正在讀取影響範圍…</Notice>}
      {done && !target && (
        // 狀態重新載入後上方會增減「下一步」等內容，要再揭露一次結果。
        <Notice focusResult requestKey={state} variant="success">
          {done}
        </Notice>
      )}
      {target &&
        impact &&
        createPortal(
          <ConfirmBox
            busy={loading}
            modal
            role="dialog"
            rootRef={setDialog}
            title={`${label}？`}
            confirmLabel={
              uncertain ? '重新確認' : closing ? '確認結案' : label
            }
            variant="neutral"
            onCancel={() => {
              const wasUncertain = uncertain
              setTarget(null)
              setUncertain(false)
              setError('')
              setNote('')
              // 不確定有沒有生效就離開：讓外層重讀，不留著舊的狀態畫面。
              if (wasUncertain) {
                onChanged({
                  kind: 'stale',
                  state,
                  message: `剛才的${actionName}不確定有沒有生效，已重新讀取專案狀態。`,
                })
              }
            }}
            onConfirm={uncertain ? recheck : change}
          >
            {closing && (
              <>
                <p>先看這些：</p>
                <InfoRow
                  align="end"
                  label="還沒做完的單（草稿、待填、進行中）"
                  value={`${impact.unfinished_task_count} 張`}
                />
                <InfoRow
                  align="end"
                  label="已查完、還沒收進報告的單（含缺失待處理）"
                  value={`${impact.completed_unreported_task_count} 張`}
                />
                <InfoRow
                  align="end"
                  label="待核發的報告"
                  value={`${impact.pending_issue_report_count} 份`}
                />
                <InfoRow
                  align="end"
                  label="專案成員"
                  value={`${impact.member_count} 人`}
                />
              </>
            )}
            {closing && impact.unfinished_task_count > 0 && (
              <p>
                這些單結案後不能再填寫。{' '}
                <Link
                  to={
                    taskListPath ??
                    ROUTES.projectProgress.path.replace(
                      ':projectId',
                      projectId,
                    )
                  }
                >
                  查看這 <NoBreak>{impact.unfinished_task_count} 張</NoBreak>
                </Link>
              </p>
            )}
            {!closing && <p>啟用成員 {impact.member_count} 人。</p>}
            <Notice variant="info" autoReveal={false}>
              {consequence(state, target)}
            </Notice>
            {restore && (
              <div>
                <label htmlFor="project-restore-reason">
                  恢復原因（必填）
                </label>
                <textarea
                  className="project-restore-reason"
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
            {note && (
              <Notice variant="info" autoReveal={false}>
                {note}
              </Notice>
            )}
            {error && (
              <Notice variant={uncertain ? 'warning' : 'error'}>
                {error}
              </Notice>
            )}
          </ConfirmBox>,
          document.body,
        )}
      {error && !target && <Notice variant="error">{error}</Notice>}
    </section>
  )
}
