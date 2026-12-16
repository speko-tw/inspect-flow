import { useRef, useState, type FormEvent } from 'react'

import { Button } from '../components/Button'
import { Notice } from '../ui/Notice'
import { request, managementErrorMessage, type Company } from './api'

type DeletionImpact = {
  referenced_project_count: number
  incomplete_assignment_count: number
  sole_project_manager: boolean
  visible_projects: Array<{ id: string; name: string }>
}

/** DOM-R lifecycle：永久退場前要求停用狀態與公司名稱確認。 */
export function CompanyDeleteAction({
  company,
  disabled = false,
  onDeleted,
  compact = false,
  requireEmptyPeople = false,
  peopleCount,
}: {
  company: Company
  disabled?: boolean
  onDeleted: () => void
  compact?: boolean
  requireEmptyPeople?: boolean
  peopleCount?: number
}) {
  const [expanded, setExpanded] = useState(false)
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [impactState, setImpactState] = useState<{
    companyId: string
    value: DeletionImpact
  } | null>(null)
  const [impactErrorState, setImpactErrorState] = useState<{
    companyId: string
    value: string
  } | null>(null)
  const [impactLoading, setImpactLoading] = useState(false)
  const impactRequestId = useRef(0)
  const impact =
    impactState?.companyId === company.id ? impactState.value : null
  const impactError =
    impactErrorState?.companyId === company.id ? impactErrorState.value : ''

  if (company.deleted_at) {
    return (
      <section className="company-delete-action">
        <h3>公司已刪除</h3>
        <p>此公司已永久退場，既有工程紀錄仍會保留。</p>
      </section>
    )
  }

  async function loadImpact() {
    const requestId = ++impactRequestId.current
    setImpactLoading(true)
    setImpactErrorState(null)
    try {
      const result = await request<DeletionImpact>(
        `/companies/${encodeURIComponent(company.id)}/delete-impact`,
      )
      if (requestId === impactRequestId.current)
        setImpactState({ companyId: company.id, value: result })
    } catch (caught) {
      if (requestId === impactRequestId.current) {
        setImpactErrorState({
          companyId: company.id,
          value: managementErrorMessage(caught),
        })
      }
    } finally {
      if (requestId === impactRequestId.current) setImpactLoading(false)
    }
  }

  async function remove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (
      disabled ||
      company.is_active ||
      confirmation !== company.name ||
      busy ||
      !impact
    )
      return
    setBusy(true)
    setError('')
    try {
      await request<void>(`/companies/${encodeURIComponent(company.id)}`, {
        method: 'DELETE',
        body: JSON.stringify({ confirmation_name: confirmation }),
      })
      onDeleted()
    } catch (caught) {
      setError(managementErrorMessage(caught))
    } finally {
      setBusy(false)
    }
  }

  const Wrapper = compact ? 'div' : 'section'
  return (
    <Wrapper
      className={
        compact
          ? 'company-danger-row'
          : 'company-section company-delete-action'
      }
    >
      <div>
        {compact ? <h3>永久刪除公司</h3> : <h2>永久刪除公司</h2>}
        <p>
          既有工程紀錄與已核發報告仍會保留。被引用的公司會以「（已刪除）」
          顯示；未被引用且符合條件的公司才會實體刪除。
        </p>
        {company.is_active ? (
          <p className="field-hint">請先停用公司，再進行永久刪除。</p>
        ) : requireEmptyPeople && peopleCount === undefined ? (
          <p className="field-hint">確認旗下人員後才能刪除公司。</p>
        ) : requireEmptyPeople && peopleCount !== 0 ? (
          <p className="field-hint">
            仍有 {peopleCount} 位旗下人員，請先移轉後再永久刪除。
          </p>
        ) : (
          <>
            <p className="field-hint">
              刪除前須確認旗下沒有任何人員。刪除無法復原。
            </p>
            {!expanded ? (
              <Button
                disabled={disabled || busy}
                variant="destructiveOutline"
                onClick={() => {
                  setExpanded(true)
                  setImpactState(null)
                  setImpactErrorState(null)
                  void loadImpact()
                }}
              >
                刪除公司…
              </Button>
            ) : (
              <form onSubmit={(event) => void remove(event)}>
                <div aria-live="polite">
                  {impactLoading && <p role="status">正在載入刪除影響…</p>}
                  {impactError && (
                    <>
                      <Notice variant="error">{impactError}</Notice>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => void loadImpact()}
                      >
                        重試載入摘要
                      </Button>
                    </>
                  )}
                  {impact && (
                    <div aria-label="刪除影響摘要">
                      <p>引用專案：{impact.referenced_project_count}</p>
                      <p>未完成指派：{impact.incomplete_assignment_count}</p>
                      <p>
                        {impact.sole_project_manager
                          ? '刪除後有專案將沒有專案經理。'
                          : '不會使專案失去唯一專案經理。'}
                      </p>
                      {impact.visible_projects.length > 0 && (
                        <ul>
                          {impact.visible_projects.map((project) => (
                            <li key={project.id}>{project.name}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
                <label htmlFor="company-delete-confirmation">
                  輸入公司名稱「{company.name}」以確認
                </label>
                <input
                  autoComplete="off"
                  disabled={disabled || busy}
                  id="company-delete-confirmation"
                  onChange={(event) => setConfirmation(event.target.value)}
                  value={confirmation}
                />
                {error && <Notice variant="error">{error}</Notice>}
                <Button
                  disabled={
                    disabled ||
                    busy ||
                    confirmation !== company.name ||
                    !impact
                  }
                  type="submit"
                  variant="dangerConfirm"
                >
                  {busy ? '正在刪除…' : '永久刪除公司'}
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => {
                    setExpanded(false)
                    setConfirmation('')
                    setError('')
                  }}
                  type="button"
                  variant="secondary"
                >
                  取消
                </Button>
              </form>
            )}
          </>
        )}
      </div>
    </Wrapper>
  )
}
