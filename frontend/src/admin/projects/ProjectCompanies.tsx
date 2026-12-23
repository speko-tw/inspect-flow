import { useEffect, useRef, useState, type FormEvent } from 'react'

import { HttpError, httpErrorMessage } from '../../http'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { Notice } from '../../ui/Notice'
import { blockImeEnter } from '../../ui/submitGuard'

import { FormField, FormGroup } from '../../components'
import {
  RELATED_COMPANY_ROLES,
  getCompanyCandidates,
  getProjectCompanies,
  saveProjectCompanies,
  type CompanyCandidate,
  type CompanyRelation,
  type CompanySet,
  type RelatedCompanyRole,
} from './projectCompaniesApi'
import './ProjectCompanies.css'

type Draft = Partial<Record<RelatedCompanyRole, string>>

function draftOf(data: CompanySet): Draft {
  return Object.fromEntries(
    data.items.map((row) => [row.role_key, row.company_id]),
  )
}

function companyLabel(row: CompanyRelation): string {
  const suffix = row.company_deleted_at
    ? '（已刪除）'
    : row.company_is_active
      ? ''
      : '（已停用）'
  return `${row.company_name}${suffix}`
}

interface ProjectCompaniesProps {
  projectId: string
  readOnly?: boolean
  onDirtyChange?: (dirty: boolean) => void
}

/** ADM-R60：切換專案或讀寫身分時隔離草稿與在途請求。 */
export function ProjectCompanies(props: ProjectCompaniesProps) {
  return (
    <CompanyEditor key={`${props.projectId}:${props.readOnly}`} {...props} />
  )
}

/** 獨立公司設定，錯誤保留草稿，唯讀不查候選。 */
function CompanyEditor({
  projectId,
  readOnly = false,
  onDirtyChange,
}: ProjectCompaniesProps) {
  const [saved, setSaved] = useState<CompanySet | null>(null)
  const [draft, setDraft] = useState<Draft>({})
  const [candidates, setCandidates] = useState<CompanyCandidate[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [manualFeedback, setManualFeedback] = useState(false)
  const [retry, setRetry] = useState(0)
  const [confirmReload, setConfirmReload] = useState(false)
  const [search, setSearch] = useState('')
  const busy = useRef(false)
  const dirty =
    saved !== null &&
    RELATED_COMPANY_ROLES.some(
      ([role]) => (draft[role] ?? '') !== (draftOf(saved)[role] ?? ''),
    )
  useEffect(() => {
    onDirtyChange?.(!readOnly && dirty)
    return () => onDirtyChange?.(false)
  }, [dirty, readOnly, onDirtyChange])

  useEffect(() => {
    let active = true
    Promise.all([
      getProjectCompanies(projectId),
      readOnly ? Promise.resolve([]) : getCompanyCandidates(projectId),
    ])
      .then(([data, options]) => {
        if (!active) return
        setSaved(data)
        setDraft(draftOf(data))
        setCandidates(options)
      })
      .catch((caught: unknown) => {
        if (active) setError(httpErrorMessage(caught))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [projectId, readOnly, retry])

  function reload() {
    setManualFeedback(true)
    setLoading(true)
    setError('')
    setSuccess('')
    setSaved(null)
    setDraft({})
    setRetry((value) => value + 1)
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!saved || busy.current || readOnly) return
    busy.current = true
    setManualFeedback(true)
    setSaving(true)
    setSuccess('')
    setError('')
    try {
      const items = RELATED_COMPANY_ROLES.flatMap(([role_key]) =>
        draft[role_key] ? [{ role_key, company_id: draft[role_key]! }] : [],
      )
      const data = await saveProjectCompanies(projectId, saved.revision, items)
      setSaved(data)
      setDraft(draftOf(data))
      setSuccess('專案相關公司已儲存。')
    } catch (caught) {
      setError(
        caught instanceof HttpError && caught.status === 409
          ? '公司設定已由其他人修改。您的選擇已保留，請先重新載入最新設定，再調整並儲存。'
          : httpErrorMessage(caught),
      )
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  const matching = candidates.filter((row) =>
    row.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
  )
  return (
    <section className="project-companies" aria-label="專案相關公司">
      <h3>專案相關公司</h3>
      <p>
        選填，可留空。同一家公司可以擔任不同角色；這裡的設定不會授予專案存取權。
      </p>
      {loading && <p role="status">正在載入相關公司…</p>}
      {!loading &&
        saved &&
        (readOnly ? (
          <dl className="project-company-values">
            {RELATED_COMPANY_ROLES.map(([role, label]) => {
              const row = saved.items.find((item) => item.role_key === role)
              return (
                <div key={role}>
                  <dt>{label}</dt>
                  <dd>{row ? companyLabel(row) : '未設定'}</dd>
                </div>
              )
            })}
          </dl>
        ) : (
          <form
            className="project-create-form"
            onKeyDown={blockImeEnter}
            onSubmit={(event) => void save(event)}
          >
            <fieldset disabled={saving}>
              <FormGroup title="公司角色">
                <FormField id="related-company-search" label="搜尋可選公司">
                  {(control) => (
                    <input
                      {...control}
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      type="search"
                    />
                  )}
                </FormField>
                {RELATED_COMPANY_ROLES.map(([role, label]) => {
                  const original = saved.items.find(
                    (row) => row.role_key === role,
                  )
                  const retained =
                    original &&
                    !matching.some((row) => row.id === original.company_id)
                  const selected = candidates.find(
                    (row) => row.id === draft[role],
                  )
                  const hiddenSelection =
                    selected &&
                    !matching.includes(selected) &&
                    selected.id !== original?.company_id
                  return (
                    <FormField
                      id={`related-company-${role}`}
                      key={role}
                      label={label}
                    >
                      {(control) => (
                        <select
                          {...control}
                          value={draft[role] ?? ''}
                          onChange={(event) => {
                            setDraft((current) => ({
                              ...current,
                              [role]: event.target.value,
                            }))
                            setSuccess('')
                          }}
                        >
                          <option value="">未設定</option>
                          {retained && (
                            <option value={original.company_id}>
                              {companyLabel(original)}
                            </option>
                          )}
                          {hiddenSelection && (
                            <option value={selected.id}>
                              {selected.name}
                            </option>
                          )}
                          {matching.map((row) => (
                            <option key={row.id} value={row.id}>
                              {row.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </FormField>
                  )
                })}
              </FormGroup>
            </fieldset>
            {candidates.length === 0 && (
              <p>目前沒有可新增的公司，可保留原設定或留空。</p>
            )}
            <p className="field-hint">
              {dirty
                ? '公司設定請在此單獨儲存。'
                : '目前沒有尚未儲存的公司變更。'}
            </p>
            <div className="card-actions">
              <button
                className="btn"
                type="submit"
                disabled={saving || !dirty}
                aria-busy={saving}
              >
                {saving ? '儲存中…' : '儲存相關公司'}
              </button>
            </div>
          </form>
        ))}
      {error && (
        <Notice variant="error" autoReveal={manualFeedback}>
          {error}
        </Notice>
      )}
      {success && <Notice variant="success">{success}</Notice>}
      {!loading && (error || !readOnly) && (
        <button
          className="btn"
          type="button"
          disabled={saving}
          onClick={() => (dirty ? setConfirmReload(true) : reload())}
        >
          重新載入公司設定…
        </button>
      )}
      {confirmReload && (
        <ConfirmBox
          title="重新載入公司設定"
          headingLevel={3}
          cancelLabel="繼續編輯"
          confirmLabel="捨棄變更並重新載入"
          variant="danger"
          onCancel={() => setConfirmReload(false)}
          onConfirm={() => {
            setConfirmReload(false)
            reload()
          }}
        >
          <p>重新載入會捨棄尚未儲存的公司選擇。</p>
        </ConfirmBox>
      )}
    </section>
  )
}
