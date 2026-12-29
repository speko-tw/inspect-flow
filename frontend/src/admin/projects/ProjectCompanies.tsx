import { useEffect, useRef, useState, type FormEvent } from 'react'

import { useCurrentUser } from '../../auth/useCurrentUser'
import { HttpError, httpErrorMessage } from '../../http'
import { projectLockLabel } from '../../projects/lifecycle'
import {
  ProjectReadTimeoutError,
  ProjectWriteTimeoutError,
  withProjectReadDeadline,
} from './api'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { Notice } from '../../ui/Notice'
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
const SCOPE_HELP =
  '這裡只會列出本專案已設定的公司和您所屬的公司。找不到業主或承包商時，請系統管理員到本專案的「修改專案」代為設定；也可以先留空。'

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
  disabled?: boolean
  onDirtyChange?: (dirty: boolean) => void
  /** 專案儲存被公司草稿擋下時，每次操作都就近重新揭露。 */
  saveRequest?: number
}

/** ADM-R60：切換專案或讀寫身分時隔離草稿與在途請求。 */
export function ProjectCompanies(props: ProjectCompaniesProps) {
  return (
    <CompanyEditor key={`${props.projectId}:${props.readOnly}`} {...props} />
  )
}

/** 公司獨立儲存；錯誤不清草稿，唯讀不查候選（ADM-R60）。 */
function CompanyEditor({
  projectId,
  readOnly = false,
  disabled = false,
  onDirtyChange,
  saveRequest = 0,
}: ProjectCompaniesProps) {
  const { user } = useCurrentUser()
  const [saved, setSaved] = useState<CompanySet | null>(null)
  const [draft, setDraft] = useState<Draft>({})
  const [candidates, setCandidates] = useState<CompanyCandidate[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [reloadAvailable, setReloadAvailable] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<Draft>({})
  const [success, setSuccess] = useState('')
  const [readVerificationMessage, setReadVerificationMessage] = useState('')
  const [writeUncertain, setWriteUncertain] = useState(false)
  const writeUncertainRef = useRef(false)
  const verificationPending = useRef(false)
  const boundedReloadPending = useRef(false)
  const [manualFeedback, setManualFeedback] = useState(false)
  const [retry, setRetry] = useState(0)
  const [confirmReload, setConfirmReload] = useState(false)
  const [confirmRemoval, setConfirmRemoval] = useState(false)
  // 儲存後重取候選期間，候選暫時為空，不能誤報「找不到符合的公司」。
  const [refreshing, setRefreshing] = useState(false)
  const [search, setSearch] = useState<Draft>({})
  const busy = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const dirty =
    saved !== null &&
    RELATED_COMPANY_ROLES.some(
      ([role]) => (draft[role] ?? '') !== (draftOf(saved)[role] ?? ''),
    )
  const removed =
    !user.is_admin && saved
      ? saved.items.filter(
          (row) =>
            row.company_id !== user.company?.id &&
            !Object.values(draft).includes(row.company_id),
        )
      : []
  useEffect(() => {
    onDirtyChange?.(!readOnly && dirty)
    return () => onDirtyChange?.(false)
  }, [dirty, readOnly, onDirtyChange])

  useEffect(() => {
    let active = true
    const boundedRead =
      verificationPending.current || boundedReloadPending.current
    boundedReloadPending.current = false
    const controller = boundedRead ? new AbortController() : null
    const read = Promise.all([
      getProjectCompanies(projectId, controller?.signal),
      readOnly ? Promise.resolve([]) : getCompanyCandidates(projectId),
    ])
    const pending = boundedRead
      ? withProjectReadDeadline(read, () => controller?.abort())
      : read
    void pending
      .then(([data, options]) => {
        if (!active) return
        setSaved(data)
        setDraft(draftOf(data))
        setCandidates(options)
        if (verificationPending.current) {
          verificationPending.current = false
          writeUncertainRef.current = false
          setWriteUncertain(false)
          setError('')
          setReadVerificationMessage(
            '已重新讀取目前保存的公司設定，請核對後再儲存；系統沒有重送更新。',
          )
        } else if (boundedRead) {
          setError('')
          setReadVerificationMessage(
            '已重新讀取目前公司設定與候選，請核對後再操作。',
          )
        }
      })
      .catch((caught: unknown) => {
        if (active) {
          setReadVerificationMessage('')
          setError(
            verificationPending.current
              ? caught instanceof ProjectReadTimeoutError
                ? '重新讀取逾時，儲存結果仍不確定；請稍後再讀取，系統不會重送更新。'
                : `重新讀取失敗，儲存結果仍不確定：${httpErrorMessage(caught)}`
              : caught instanceof ProjectReadTimeoutError
                ? '重新載入逾時，請稍後再讀取公司設定。'
                : httpErrorMessage(caught),
          )
          setReloadAvailable(true)
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
      controller?.abort()
    }
  }, [projectId, readOnly, retry])

  useEffect(() => {
    if (!retry || loading) return
    heading.current?.scrollIntoView?.({ block: 'nearest' })
    heading.current?.focus({ preventScroll: true })
  }, [retry, loading])

  function reload() {
    boundedReloadPending.current = true
    setManualFeedback(true)
    setLoading(true)
    setError('')
    setReloadAvailable(false)
    setFieldErrors({})
    setSuccess('')
    setReadVerificationMessage('')
    setSearch({})
    setRetry((value) => value + 1)
  }

  async function persist() {
    if (
      writeUncertainRef.current ||
      !saved ||
      busy.current ||
      readOnly ||
      disabled
    )
      return
    busy.current = true
    setManualFeedback(true)
    setSaving(true)
    setSuccess('')
    setReadVerificationMessage('')
    setError('')
    setReloadAvailable(false)
    setFieldErrors({})
    const items = RELATED_COMPANY_ROLES.flatMap(([role_key]) =>
      draft[role_key] ? [{ role_key, company_id: draft[role_key]! }] : [],
    )
    try {
      const data = await saveProjectCompanies(projectId, saved.revision, items)
      setSaved(data)
      setDraft(draftOf(data))
      // 儲存後關係範圍可能縮小，不讓舊候選繼續提供無法保存的選項。
      setCandidates([])
      setSuccess('專案相關公司已儲存。')
      setRefreshing(true)
      try {
        setCandidates(
          await withProjectReadDeadline(getCompanyCandidates(projectId)),
        )
      } catch (caught) {
        setReloadAvailable(true)
        setError(
          caught instanceof ProjectReadTimeoutError
            ? '公司已儲存，但候選未能取得；請重新載入公司設定。'
            : `公司已儲存，但候選載入失敗。${httpErrorMessage(caught)}`,
        )
        return
      } finally {
        setRefreshing(false)
      }
    } catch (caught) {
      if (caught instanceof ProjectWriteTimeoutError) {
        writeUncertainRef.current = true
        setWriteUncertain(true)
        setReadVerificationMessage('')
        setReloadAvailable(true)
        setError('儲存結果還不確定，請重新讀取公司設定。')
        return
      }
      setReloadAvailable(
        caught instanceof HttpError &&
          caught.code === 'project.company_revision_conflict',
      )
      const lock =
        caught instanceof HttpError ? projectLockLabel(caught.code) : null
      if (
        caught instanceof HttpError &&
        caught.status === 422 &&
        caught.fields?.length
      ) {
        const errors: Draft = {}
        for (const field of caught.fields) {
          const match = /^\/items\/(\d+)\/company_id$/.exec(field.path)
          const item = match ? items[Number(match[1])] : null
          if (item)
            errors[item.role_key] = '這家公司目前不能選用，請改選其他公司。'
        }
        setFieldErrors(errors)
        setError('部分公司目前不能選用，請依角色旁的提示調整。')
      } else {
        setError(
          lock
            ? `${lock}，您的選擇已保留。請到專案概況確認狀態。`
            : caught instanceof HttpError &&
                caught.code === 'project.company_revision_conflict'
              ? '公司設定已由其他人修改。您的選擇已保留，請先重新載入最新設定，再調整並儲存。'
              : httpErrorMessage(caught),
        )
      }
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (removed.length) setConfirmRemoval(true)
    else void persist()
  }

  return (
    <section
      className="project-companies project-settings-card"
      aria-label="專案相關公司"
    >
      <h3 ref={heading} tabIndex={-1}>
        專案相關公司
      </h3>
      <p>
        選填，可留空。同一家公司可以擔任不同角色；這裡的設定不會授予專案存取權。
      </p>
      <p>
        下方選擇用於報表帶入公司的統編、地址等資料；與專案資料中列印的「業主／委託單位」文字分開。
      </p>
      {!readOnly && !user.is_admin && <p>{SCOPE_HELP}</p>}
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
            onSubmit={save}
            onKeyDown={(event) => {
              // 下拉選單按 Enter 不應直接送出選到一半的公司設定。
              if (
                event.key === 'Enter' &&
                event.target instanceof HTMLSelectElement
              )
                event.preventDefault()
            }}
          >
            <fieldset disabled={saving || disabled || writeUncertain}>
              <FormGroup title="公司角色">
                {RELATED_COMPANY_ROLES.map(([role, label]) => {
                  const matching = candidates.filter((row) =>
                    row.name
                      .toLocaleLowerCase()
                      .includes(
                        (search[role] ?? '').trim().toLocaleLowerCase(),
                      ),
                  )
                  const original = saved.items.find(
                    (row) => row.role_key === role,
                  )
                  const selected = candidates.find(
                    (row) => row.id === draft[role],
                  )
                  const retained =
                    original &&
                    !matching.some((row) => row.id === original.company_id)
                  return (
                    <div key={role} className="project-company-role">
                      <FormField
                        id={`related-company-${role}-search`}
                        label={`搜尋${label}公司`}
                      >
                        {(control) => (
                          <input
                            {...control}
                            type="search"
                            value={search[role] ?? ''}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') event.preventDefault()
                            }}
                            onChange={(event) =>
                              setSearch((value) => ({
                                ...value,
                                [role]: event.target.value,
                              }))
                            }
                          />
                        )}
                      </FormField>
                      {matching.length === 0 && !refreshing && (
                        <p>
                          找不到符合的公司。
                          {!user.is_admin
                            ? SCOPE_HELP
                            : '可先留空，或到公司管理確認公司已啟用。'}
                        </p>
                      )}
                      <FormField
                        id={`related-company-${role}`}
                        label={label}
                        error={fieldErrors[role]}
                      >
                        {(control) => (
                          <select
                            {...control}
                            value={draft[role] ?? ''}
                            onChange={(event) => {
                              setDraft((value) => ({
                                ...value,
                                [role]: event.target.value,
                              }))
                              setFieldErrors((value) => ({
                                ...value,
                                [role]: '',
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
                            {selected &&
                              !matching.includes(selected) &&
                              selected.id !== original?.company_id && (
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
                    </div>
                  )
                })}
              </FormGroup>
            </fieldset>
            {refreshing && (
              <Notice variant="info" autoReveal={false}>
                正在更新公司選項…
              </Notice>
            )}
            {candidates.length === 0 && !refreshing && (
              <p>目前沒有可新增的公司，可保留原設定或留空。</p>
            )}
            {removed.length > 0 && (
              <p>儲存後您無法自行選回已移除的公司，需請系統管理員設定。</p>
            )}
            {saveRequest > 0 && dirty && !writeUncertain && (
              <Notice variant="error" requestKey={saveRequest}>
                相關公司還沒儲存，請先在此儲存相關公司，再儲存專案。
              </Notice>
            )}
            {error && (
              <Notice variant="error" autoReveal={manualFeedback}>
                {error}
              </Notice>
            )}
            {readVerificationMessage && (
              <Notice variant="info">{readVerificationMessage}</Notice>
            )}
            {success && <Notice variant="success">{success}</Notice>}
            <div className="card-actions">
              <button
                className="btn"
                type="submit"
                disabled={saving || disabled || writeUncertain || !dirty}
                aria-busy={saving}
              >
                {saving ? '儲存中…' : '儲存相關公司'}
              </button>
            </div>
          </form>
        ))}
      {(readOnly || !saved) && error && (
        <Notice variant="error" autoReveal={manualFeedback}>
          {error}
        </Notice>
      )}
      {!loading && error && reloadAvailable && (
        <button
          className="btn"
          type="button"
          disabled={saving || disabled}
          onClick={() => {
            if (writeUncertain) verificationPending.current = true
            if (dirty) setConfirmReload(true)
            else reload()
          }}
        >
          {writeUncertain ? '重新讀取已儲存公司設定…' : '重新載入公司設定…'}
        </button>
      )}
      {confirmReload && (
        <ConfirmBox
          title="重新載入公司設定"
          headingLevel={3}
          cancelLabel="繼續編輯"
          confirmLabel="捨棄變更"
          variant="danger"
          onCancel={() => {
            setConfirmReload(false)
            if (writeUncertain) verificationPending.current = false
          }}
          onConfirm={() => {
            setConfirmReload(false)
            reload()
          }}
        >
          <p>重新載入會捨棄尚未儲存的公司選擇。</p>
        </ConfirmBox>
      )}
      {confirmRemoval && (
        <ConfirmBox
          title="確認移除公司"
          headingLevel={3}
          busy={saving}
          cancelLabel="繼續編輯"
          confirmLabel="確認儲存相關公司"
          variant="danger"
          onCancel={() => setConfirmRemoval(false)}
          onConfirm={() => {
            setConfirmRemoval(false)
            void persist()
          }}
        >
          <p>
            儲存後您無法自行選回已移除的公司，需請系統管理員設定。確定繼續嗎？
          </p>
        </ConfirmBox>
      )}
    </section>
  )
}
