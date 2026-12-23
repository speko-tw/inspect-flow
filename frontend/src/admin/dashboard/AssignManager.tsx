import type { CurrentUser } from '../../auth/api'
import { managerCompanyReminder } from '../projects/managerCompanyReminder'
import { useState } from 'react'
import { request, managementErrorMessage } from '../api'
import { searchManagerCandidates, personLabel } from '../projects/api'
import {
  useCandidateSearch,
  CANDIDATE_TRUNCATED_HINT,
} from '../projects/useCandidateSearch'
import { Notice } from '../../ui/Notice'
import { useSubmitGuard } from '../../ui/submitGuard'

/** DOM-R70：候選由專用 API 最小投影，後端覆核不可自派等限制。 */
export function AssignManager({
  projectId,
  user,
  onChanged,
}: {
  projectId: string
  user?: CurrentUser
  onChanged: () => void
}) {
  const search = useCandidateSearch(searchManagerCandidates)
  const [selected, setSelected] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const guard = useSubmitGuard()
  const reminder = managerCompanyReminder(
    user,
    search.candidates.find((p) => p.id === selected),
  )
  const disabledReason = saving
    ? '正在指定，請稍候。'
    : !selected
      ? '請先搜尋並選擇經理人選。'
      : !confirmed
        ? '請先勾選確認指定此人為專案經理。'
        : ''
  async function submit() {
    if (!selected || !confirmed || !guard.enter()) return
    setSaving(true)
    setError('')
    try {
      await request(`/projects/${projectId}/manager-assignment`, {
        method: 'POST',
        body: JSON.stringify({ user_id: selected }),
      })
      onChanged()
    } catch (caught) {
      setError(managementErrorMessage(caught))
    } finally {
      setSaving(false)
      guard.leave()
    }
  }
  return (
    <section aria-label="指定專案經理">
      <h3>指定專案經理</h3>
      <p>不能指定自己；跨專案管理者也不能指定自己建立的帳號。</p>
      <label>
        搜尋經理人選
        <input
          type="search"
          value={search.query}
          onChange={(event) => {
            search.setQuery(event.target.value)
            setSelected('')
            setConfirmed(false)
          }}
        />
      </label>
      <p>輸入至少 2 個字，依姓名或帳號搜尋。</p>
      {search.status === 'loading' && (
        <Notice variant="info" autoReveal={false}>
          正在搜尋人選…
        </Notice>
      )}
      {search.message && (
        <Notice variant="error">
          {search.message}
          <button type="button" onClick={search.retry}>
            重新搜尋
          </button>
        </Notice>
      )}
      {search.hasMore && <p>{CANDIDATE_TRUNCATED_HINT}</p>}
      <label htmlFor={`console-manager-${projectId}`}>經理人選</label>
      <select
        id={`console-manager-${projectId}`}
        value={selected}
        disabled={saving}
        onChange={(event) => {
          setSelected(event.target.value)
          setConfirmed(false)
        }}
      >
        <option value="">請選擇</option>
        {search.candidates.map((person) => (
          <option key={person.id} value={person.id}>
            {personLabel(person)}
          </option>
        ))}
      </select>
      <label className="console-confirm">
        <input
          type="checkbox"
          checked={confirmed}
          disabled={saving}
          onChange={(event) => setConfirmed(event.target.checked)}
        />
        確認指定此人為專案經理，可管理成員及專案
      </label>
      {reminder && (
        <Notice variant="info" autoReveal={false}>
          {reminder}
        </Notice>
      )}
      {disabledReason && (
        <p id={`assignment-reason-${projectId}`}>{disabledReason}</p>
      )}
      {error && <Notice variant="error">{error}</Notice>}
      <button
        type="button"
        disabled={saving || !selected || !confirmed}
        aria-describedby={
          disabledReason ? `assignment-reason-${projectId}` : undefined
        }
        onClick={() => void submit()}
      >
        確認指定
      </button>
    </section>
  )
}
