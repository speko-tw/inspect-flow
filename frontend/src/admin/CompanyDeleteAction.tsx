import { useRef, useState, type FormEvent } from 'react'

import { Button } from '../components/Button'
import { Notice } from '../ui/Notice'
import { managementErrorMessage, type Company } from './api'
import {
  deleteCompany,
  getCompanyDeleteImpact,
  type CompanyDeleteImpact,
  type CompanyDeleteResponse,
} from './lifecycleApi'

/** DOM-R75：永久退場前要求停用狀態與公司名稱確認。 */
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
  onDeleted: (result: CompanyDeleteResponse) => void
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
    value: CompanyDeleteImpact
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
      const result = await getCompanyDeleteImpact(company.id)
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
      !impact ||
      impact.employee_count !== 0
    )
      return
    setBusy(true)
    setError('')
    try {
      const result = await deleteCompany(company.id, {
        confirmation_name: confirmation,
      })
      onDeleted(result)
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
        <p>刪除後的處理結果會依系統實際保留的紀錄判定，並在完成後明確顯示。</p>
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
                        重新載入摘要
                      </Button>
                    </>
                  )}
                  {impact && (
                    <div aria-label="刪除影響摘要">
                      <p>旗下人員：{impact.employee_count}</p>
                      {impact.employee_count > 0 && (
                        <p role="alert">
                          全量盤點仍有 {impact.employee_count}{' '}
                          位旗下人員，請先移轉後再刪除公司。
                        </p>
                      )}
                      <p>相關公司設定專案：{impact.project_company_count}</p>
                      <p>報告映射專案：{impact.report_project_count}</p>
                      <p>未完成指派：{impact.unfinished_assignments}</p>
                      <p>
                        {impact.sole_project_manager
                          ? '刪除後有專案將沒有專案經理。'
                          : '不會使專案失去唯一專案經理。'}
                      </p>
                      <p>目前引用記錄：{impact.reference_count}</p>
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
                    !impact ||
                    impact.employee_count !== 0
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
