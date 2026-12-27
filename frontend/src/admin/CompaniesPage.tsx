import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { Link, useLocation, useMatch, useNavigate } from 'react-router'
import AccessDeniedPage from '../components/layout/AccessDeniedPage'
import RouteNotFound from '../RouteNotFound'
import { BackLink } from '../layout/BackLink'
import { isForbidden, isNotFound, RequestTimeoutError } from '../http'
import { isResourceId } from '../resourceId'

import { useCurrentUser } from '../auth/useCurrentUser'
import { BottomBar } from '../components/BottomBar'
import { Button } from '../components/Button'
import { StatusBadge } from '../ui/Badge'
import { ConfirmBox } from '../ui/ConfirmBox'
import { BatchActionBar } from '../ui/BatchActionBar'
import { Notice } from '../ui/Notice'
import { revealElement } from '../ui/reveal'
import { Form, FormError, FormSubmitButton, RequiredMark } from '../ui/Form'
import { activeStatus } from '../ui/statusBadge'
import { useSubmitGuard } from '../ui/submitGuard'
import { UnsavedLeaveBox } from '../ui/navigation'
import * as navigationGuard from '../ui/navigation'
import {
  createCompany,
  getCompany,
  ManagementApiError,
  type ListPageOptions,
  listActiveCompanyUsers,
  listCompaniesPage,
  managementErrorMessage,
  setCompaniesStatus,
  setCompanyActive,
  type ActiveCompanyUsers,
  type Company,
  type CompanyListItem,
} from './api'
import { CompanyDetail } from './CompanyDetail'
import { CompanyDeleteAction } from './CompanyDeleteAction'
import { PeopleCompanyTabs } from './PeopleCompanyTabs'
import { deletionNotice } from './deletionNotice'
import { CursorListSearch } from './CursorListSearch'
import { mapWithConcurrency } from './mapWithConcurrency'
import { useCursorList } from './useCursorList'
import { canManagePeople } from '../routes'
import type { CompanyDeleteResponse } from './lifecycleApi'

type CompanyMode = 'list' | 'detail' | 'new'

function hasNameConflict(error: unknown): boolean {
  if (!(error instanceof ManagementApiError) || error.status !== 409)
    return false
  const details = error.details
  return Boolean(
    details &&
    typeof details === 'object' &&
    'field' in details &&
    details.field === '/name' &&
    'reason' in details &&
    details.reason === 'conflict',
  )
}

/** ADM-R55、DOM-R90：清單、新增與詳情各有網址；詳情的資料區塊見 `CompanyDetail`。 */
export default function CompaniesPage() {
  const { user } = useCurrentUser()
  const location = useLocation()
  const list = useMatch('/companies')
  const creating = useMatch('/companies/new')
  const detail = useMatch('/companies/:companyId')
  const mode: CompanyMode = creating ? 'new' : detail ? 'detail' : 'list'
  const companyId = mode === 'detail' ? (detail?.params.companyId ?? '') : ''
  if (
    (!list && !creating && !detail) ||
    (companyId && !isResourceId(companyId))
  )
    return <RouteNotFound />
  if (!canManagePeople(user)) return <AccessDeniedPage />
  const initialQuery =
    new URLSearchParams(location.search).get('q')?.trim() ?? ''
  // 搜尋條件跟著網址與頁面身分，不修改其他線負責的共用 cursor hook。
  return (
    <CompanyScreen
      key={`${mode}:${companyId}:${initialQuery}`}
      mode={mode}
      companyId={companyId}
      initialQuery={initialQuery}
    />
  )
}

function CompanyScreen({
  mode,
  companyId,
  initialQuery,
}: {
  mode: CompanyMode
  companyId: string
  initialQuery: string
}) {
  const { user: currentUser } = useCurrentUser()
  const navigate = useNavigate()
  const location = useLocation()
  const [forbidden, setForbidden] = useState(false)
  const [notFound, setNotFound] = useState(false)
  const suffix = initialQuery ? `?q=${encodeURIComponent(initialQuery)}` : ''
  const listPath = `/companies${suffix}`
  const detailPath = (id: string) =>
    `/companies/${encodeURIComponent(id)}${suffix}`
  const [query, setQuery] = useState(initialQuery)
  // URL 是這一頁已套用的查詢；cursor 與 reload 仍由原 hook 管理。
  const fetchPage = useCallback(
    (options: ListPageOptions) =>
      mode === 'list'
        ? listCompaniesPage({ ...options, q: initialQuery })
        : Promise.resolve({ items: [], next_cursor: null }),
    [mode, initialQuery],
  )
  const loadError = useCallback((caught: unknown) => {
    if (isForbidden(caught)) setForbidden(true)
    return managementErrorMessage(caught)
  }, [])
  const companyList = useCursorList<CompanyListItem>(fetchPage, loadError)
  const [detailCompany, setDetailCompany] = useState<Company | null>(null)
  const [companyPeopleCount, setCompanyPeopleCount] = useState<
    number | undefined
  >()
  const [detailLoading, setDetailLoading] = useState(mode === 'detail')
  const [detailError, setDetailError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [nameError, setNameError] = useState('')
  const company = detailCompany
  const {
    items: listCompanies,
    error: listError,
    nextCursor,
    loading: listLoading,
    loadingMore,
    reload,
    loadMore,
  } = companyList
  const companies =
    mode === 'detail' && detailCompany ? [detailCompany] : listCompanies
  const loading =
    mode === 'detail' ? detailLoading : mode === 'list' ? listLoading : false
  const appliedQuery = initialQuery

  function search(value: string) {
    if (companyList.loading || companyList.loadingMore) return
    const next = value.trim()
    if (next === initialQuery) {
      void reload()
      return
    }
    navigate(`/companies${next ? `?q=${encodeURIComponent(next)}` : ''}`, {
      replace: true,
    })
  }
  const clearSearch = () => search('')

  useEffect(() => {
    if (mode !== 'detail') return
    let active = true
    void getCompany(companyId)
      .then(
        (item) => {
          if (active) setDetailCompany(item)
        },
        (caught: unknown) => {
          if (!active) return
          setForbidden(isForbidden(caught))
          setNotFound(isNotFound(caught))
          setDetailError(managementErrorMessage(caught))
        },
      )
      .finally(() => {
        if (active) setDetailLoading(false)
      })
    return () => {
      active = false
    }
  }, [mode, companyId, reloadKey])
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [operationNotice, setOperationNotice] = useState('')
  const [formNotice, setFormNotice] = useState(() => {
    const text = (location.state as { managementNotice?: unknown } | null)
      ?.managementNotice
    return typeof text === 'string' ? text : ''
  })
  const formRef = useRef<HTMLFormElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (mode !== 'new') return
    revealElement(formRef.current)
    nameRef.current?.focus({ preventScroll: true })
  }, [mode])
  // 新增的存檔錯誤：顯示在表單裡並聚焦。表單在頁面底部，放在頁頂
  // 的話使用者看不到，螢幕閱讀器也不會被帶過去（F-O02）。
  const [formError, setFormError] = useState<{
    message: string
    request: number
  } | null>(null)
  const [saving, setSaving] = useState(false)
  const [selectedCompanyIds, setSelectedCompanyIds] = useState<string[]>([])
  const [batchLoading, setBatchLoading] = useState(false)
  const [batchBusy, setBatchBusy] = useState(false)
  const [batchError, setBatchError] = useState('')
  const [batchNotice, setBatchNotice] = useState('')
  const [batchPreview, setBatchPreview] = useState<{
    companies: Company[]
    activeUsers: Record<string, ActiveCompanyUsers['users']>
    selectedUsers: Record<string, string[]>
    activate: boolean
  } | null>(null)
  const saveGuard = useSubmitGuard()
  const [profileDirty, setProfileDirty] = useState(false)
  const [sectionEditing, setSectionEditing] = useState(false)
  const hasUnsavedChanges = mode === 'new' && name !== ''
  const leaveGuard = navigationGuard.useUnsavedNavigationGuard(
    Boolean((hasUnsavedChanges || profileDirty) && !forbidden && !notFound),
  )
  const [deactivating, setDeactivating] = useState<{
    company: Company
    users: Array<{ id: string; username: string; name_zh: string | null }>
    count: number
    selected: string[]
    targetActive: boolean
  } | null>(null)

  const consumedNoticeKey = useRef<string | null>(null)
  useEffect(() => {
    const state = location.state as Record<string, unknown> | null
    if (!state || !Object.hasOwn(state, 'managementNotice')) return
    // 同一歷史紀錄只清理一次，避免重繪時的 replace 蓋掉使用者返回清單。
    if (consumedNoticeKey.current === location.key) return
    consumedNoticeKey.current = location.key
    const rest = { ...state }
    delete rest.managementNotice
    leaveGuard.allowNavigation(() =>
      navigate(location.pathname + location.search + location.hash, {
        replace: true,
        state: Object.keys(rest).length ? rest : null,
      }),
    )
  }, [
    location.key,
    location.state,
    location.pathname,
    location.search,
    location.hash,
    leaveGuard,
    navigate,
  ])

  useEffect(() => {
    if (!nameError) return
    revealElement(nameRef.current)
    nameRef.current?.focus({ preventScroll: true })
  }, [nameError])

  function fail(caught: unknown) {
    if (caught instanceof RequestTimeoutError && mode === 'new') {
      setFormError((previous) => ({
        message: '還不確定公司是否已新增，請先回公司清單重新確認。',
        request: (previous?.request ?? 0) + 1,
      }))
      return
    }
    if (isForbidden(caught)) {
      setForbidden(true)
      return
    }
    if (
      caught instanceof ManagementApiError &&
      caught.status === 404 &&
      companyId
    ) {
      setNotFound(true)
      return
    }
    const known =
      (caught instanceof ManagementApiError &&
        (caught.code === 'company.name_conflict' ||
          caught.fields?.some((field) => field.path === '/name'))) ||
      hasNameConflict(caught)
    if (known) setNameError('已刪除公司仍保留名稱與代碼，不能重複使用。')
    else
      setFormError((previous) => ({
        message: managementErrorMessage(caught),
        request: (previous?.request ?? 0) + 1,
      }))
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const savedName = name.trim()
    setFormNotice('')
    setFormError(null)
    setNameError('')
    if (!savedName) {
      setNameError('請輸入公司名稱。')
      return
    }
    if (savedName.length > 128) {
      setNameError('公司名稱最多 128 個字元。')
      return
    }
    setSaving(true)
    setError('')
    try {
      const created = await createCompany(savedName)
      leaveGuard.allowNavigation(() =>
        navigate(detailPath(created.id), {
          replace: true,
          state: { managementNotice: `已新增公司「${created.name}」。` },
        }),
      )
    } catch (caught) {
      fail(caught)
    } finally {
      setSaving(false)
    }
  }

  async function toggleActive(item: Company) {
    setOperationNotice('')
    setFormNotice('')
    if (!saveGuard.enter()) return
    setError('')
    setSaving(true)
    try {
      // 公司可能已被其他管理者變更，以最新狀態決定目標及受影響帳號。
      const fresh = await getCompany(item.id)
      const targetActive = !fresh.is_active
      const activeUsers = targetActive
        ? { users: [], count: 0 }
        : await listActiveCompanyUsers(item.id)
      setDeactivating({
        company: fresh,
        ...activeUsers,
        selected: [],
        targetActive,
      })
    } catch (caught) {
      if (isForbidden(caught)) setForbidden(true)
      else if (isNotFound(caught)) setNotFound(true)
      else setError(managementErrorMessage(caught))
    } finally {
      saveGuard.leave()
      setSaving(false)
    }
  }

  async function confirmDeactivation() {
    if (!deactivating || !saveGuard.enter()) return
    setError('')
    setSaving(true)
    try {
      const updated = await setCompanyActive(
        deactivating.company.id,
        deactivating.targetActive,
        deactivating.targetActive ? [] : deactivating.selected,
      )
      setDetailCompany(updated)
      setOperationNotice(
        updated.is_active
          ? `已啟用公司「${updated.name}」。`
          : `已停用公司「${updated.name}」。`,
      )
      setDeactivating(null)
    } catch (caught) {
      if (isForbidden(caught)) setForbidden(true)
      else setError(managementErrorMessage(caught))
    } finally {
      saveGuard.leave()
      setSaving(false)
    }
  }

  async function prepareBatchDeactivation(activate = false) {
    const selected = companies.filter((item) =>
      selectedCompanyIds.includes(item.id),
    )
    if (
      selected.length === 0 ||
      selected.some((item) => item.is_active === activate) ||
      batchLoading
    ) {
      return
    }
    setBatchError('')
    setBatchNotice('')
    setBatchLoading(true)
    try {
      // 預覽保留各公司的帳號歸屬，送出時才能只停用使用者勾選的帳號。
      const activeUsers = await mapWithConcurrency(selected, (item) =>
        activate
          ? Promise.resolve({ users: [], count: 0 })
          : listActiveCompanyUsers(item.id),
      )
      const usersByCompany: Record<string, ActiveCompanyUsers['users']> = {}
      selected.forEach((item, index) => {
        usersByCompany[item.id] = activeUsers[index].users
      })
      setBatchPreview({
        activate,
        companies: selected,
        activeUsers: usersByCompany,
        selectedUsers: Object.fromEntries(
          selected.map((item) => [item.id, []]),
        ),
      })
    } catch (caught) {
      if (isForbidden(caught)) setForbidden(true)
      else setBatchError(managementErrorMessage(caught))
    } finally {
      setBatchLoading(false)
    }
  }

  async function confirmBatchDeactivation() {
    if (!batchPreview || batchBusy || !saveGuard.enter()) return
    setBatchError('')
    setBatchBusy(true)
    try {
      await setCompaniesStatus(
        batchPreview.companies.map((item) => ({
          company_id: item.id,
          is_active: batchPreview.activate,
          disable_user_ids: batchPreview.activate
            ? []
            : (batchPreview.selectedUsers[item.id] ?? []),
        })),
      )
      const verb = batchPreview.activate ? '啟用' : '停用'
      setBatchNotice(`已${verb} ${batchPreview.companies.length} 間公司。`)
      setSelectedCompanyIds([])
      setBatchPreview(null)
      await reload()
    } catch (caught) {
      if (isForbidden(caught)) setForbidden(true)
      else setBatchError(managementErrorMessage(caught))
    } finally {
      saveGuard.leave()
      setBatchBusy(false)
    }
  }

  async function batchActivate() {
    await prepareBatchDeactivation(true)
  }

  function toggleBatchUser(
    companyId: string,
    userId: string,
    checked: boolean,
  ) {
    setBatchPreview((current) => {
      if (!current) return current
      const selected = current.selectedUsers[companyId] ?? []
      return {
        ...current,
        selectedUsers: {
          ...current.selectedUsers,
          [companyId]: checked
            ? [...selected, userId]
            : selected.filter((id) => id !== userId),
        },
      }
    })
  }

  const statusVerb = deactivating?.targetActive ? '啟用' : '停用'
  if (forbidden) return <AccessDeniedPage />
  if (notFound)
    return (
      <section>
        <PeopleCompanyTabs active="companies" />
        <BackLink replace={mode === 'new'} to={listPath}>
          返回公司清單
        </BackLink>
        <h1>找不到這家公司</h1>
      </section>
    )
  if (mode === 'detail' && company?.deleted_at) {
    return (
      <section aria-labelledby="companies-heading">
        <PeopleCompanyTabs active="companies" />
        <BackLink to={listPath}>返回公司清單</BackLink>
        <h1 id="companies-heading">{company.name}（已刪除）</h1>
        <p>此公司已永久退場，既有工程紀錄仍會保留。</p>
      </section>
    )
  }
  return (
    <section
      aria-labelledby="companies-heading"
      className={mode === 'detail' ? 'company-detail-page' : 'companies-page'}
    >
      <UnsavedLeaveBox guard={leaveGuard} />
      <PeopleCompanyTabs active="companies" />
      {mode !== 'list' && (
        <BackLink replace={mode === 'new'} to={listPath}>
          返回公司清單
        </BackLink>
      )}
      <div
        className={
          mode === 'list' ? 'companies-page-heading' : 'company-page-heading'
        }
      >
        <div>
          <h1 id="companies-heading">
            {mode === 'new'
              ? '新增公司'
              : mode === 'detail'
                ? loading
                  ? '載入中…'
                  : (company?.name ?? '公司詳情')
                : '人員與公司'}
          </h1>
          {mode === 'list' && <p>管理公司資料、聯絡窗口與旗下人員。</p>}
          {mode === 'detail' && company && (
            <p>
              狀態：
              <StatusBadge
                status={activeStatus(company.is_active)}
                parenthesized={!company.is_active}
              />
            </p>
          )}
        </div>
        {mode === 'list' && (
          <Link className="btn btn-primary" to={`/companies/new${suffix}`}>
            新增公司
          </Link>
        )}
      </div>
      {mode !== 'detail' && !loading && formNotice && (
        <Notice focusResult>{formNotice}</Notice>
      )}
      {detailError && (
        <>
          <Notice variant="error" autoReveal={false}>
            {detailError}
          </Notice>
          <button
            type="button"
            onClick={() => {
              setDetailLoading(true)
              setDetailError('')
              setReloadKey((key) => key + 1)
            }}
          >
            重新載入
          </button>
        </>
      )}
      {mode === 'list' && (
        <>
          {loading ? <p>載入中…</p> : null}
          <div className="companies-search">
            <CursorListSearch
              disabled={loading}
              label="搜尋公司"
              onQueryChange={setQuery}
              onSearch={(event) => {
                event.preventDefault()
                void search(query)
              }}
              query={query}
            />
          </div>
          {listError && (
            <>
              <Notice variant="error" autoReveal={false}>
                {listError}
              </Notice>
              <button type="button" onClick={() => void reload()}>
                重新載入
              </button>
            </>
          )}
          {!loading && !listError && companies.length === 0 ? (
            appliedQuery ? (
              <p>
                找不到符合「{appliedQuery}」的公司。{' '}
                <button onClick={() => void clearSearch()} type="button">
                  清除搜尋
                </button>
              </p>
            ) : (
              <p>目前沒有公司。</p>
            )
          ) : null}
          {companies.length > 0 && (
            <table className="companies-table">
              <thead>
                <tr>
                  <th scope="col">
                    <span className="visually-hidden">選取</span>
                  </th>
                  <th scope="col">公司名稱</th>
                  <th className="company-count" scope="col">
                    統一編號
                  </th>
                  <th scope="col">承接工項</th>
                  <th className="company-count" scope="col">
                    旗下人員
                  </th>
                  <th className="company-count" scope="col">
                    聯絡窗口
                  </th>
                  <th scope="col">狀態</th>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              <tbody>
                {listCompanies.map((company) => {
                  return (
                    <tr className="company-list-card-row" key={company.id}>
                      <td data-label="選取">
                        <label className="company-select-control">
                          <input
                            aria-label={`選取公司 ${company.name}`}
                            checked={selectedCompanyIds.includes(company.id)}
                            disabled={
                              saving ||
                              batchBusy ||
                              Boolean(company.deleted_at)
                            }
                            onChange={(event) =>
                              setSelectedCompanyIds((current) =>
                                event.target.checked
                                  ? [...current, company.id]
                                  : current.filter((id) => id !== company.id),
                              )
                            }
                            type="checkbox"
                            value={company.id}
                          />
                        </label>
                      </td>
                      <th scope="row">
                        <Link
                          className="company-list-name-link"
                          to={detailPath(company.id)}
                        >
                          {company.name}
                          {company.deleted_at ? '（已刪除）' : ''}
                        </Link>
                        {company.report_name && (
                          <span className="company-list-full-name">
                            {company.report_name}
                          </span>
                        )}
                      </th>
                      <td className="companies-mobile-summary-cell">
                        {(company.tax_id || company.work_scope?.trim()) && (
                          <span className="companies-mobile-summary">
                            {[
                              company.tax_id
                                ? `統一編號 ${company.tax_id}`
                                : null,
                              company.work_scope?.trim() || null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        )}
                        <span className="companies-mobile-counts">
                          旗下人員 {company.people_count} · 聯絡窗口{' '}
                          {company.contact_count}
                        </span>
                      </td>
                      <td className="company-count" data-label="統一編號">
                        {company.tax_id || '—'}
                      </td>
                      <td data-label="承接工項">
                        {company.work_scope || '—'}
                      </td>
                      <td className="company-count" data-label="旗下人員">
                        {company.people_count}
                      </td>
                      <td className="company-count" data-label="聯絡窗口">
                        {company.contact_count}
                      </td>
                      <td data-label="狀態">
                        {company.deleted_at ? (
                          '已刪除'
                        ) : (
                          <StatusBadge
                            status={activeStatus(company.is_active)}
                            parenthesized={!company.is_active}
                          />
                        )}
                      </td>
                      <td data-label="操作">
                        <Link
                          className="btn btn-secondary"
                          aria-label={`查看公司 ${company.name}`}
                          to={detailPath(company.id)}
                        >
                          查看
                        </Link>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
          {nextCursor && (
            <button
              disabled={loading || loadingMore}
              onClick={() => void loadMore()}
              type="button"
            >
              {loadingMore ? '載入中…' : '載入更多'}
            </button>
          )}
          {companies.length > 0 && (
            <BatchActionBar
              label="批次公司操作"
              actions={
                <>
                  <p>已選取 {selectedCompanyIds.length} 間公司。</p>
                  <button
                    className="btn"
                    disabled={
                      selectedCompanyIds.length === 0 ||
                      companies
                        .filter((item) => selectedCompanyIds.includes(item.id))
                        .some((item) => item.is_active) ||
                      batchBusy
                    }
                    onClick={() => void batchActivate()}
                    type="button"
                  >
                    {batchBusy ? '正在更新公司…' : '批次啟用公司'}
                  </button>
                  <button
                    className="btn-danger-outline"
                    disabled={
                      selectedCompanyIds.length === 0 ||
                      companies
                        .filter((item) => selectedCompanyIds.includes(item.id))
                        .some((item) => !item.is_active) ||
                      batchBusy ||
                      batchLoading
                    }
                    onClick={() => void prepareBatchDeactivation()}
                    type="button"
                  >
                    {batchLoading ? '正在檢查公司…' : '批次停用公司'}
                  </button>
                </>
              }
              feedback={
                <>
                  {' '}
                  {batchError && <Notice variant="error">{batchError}</Notice>}
                  {batchNotice && <Notice>{batchNotice}</Notice>}
                </>
              }
              confirmation={
                <>
                  {' '}
                  {batchPreview && (
                    <ConfirmBox
                      busy={batchBusy}
                      confirmLabel={
                        batchBusy
                          ? '正在更新公司…'
                          : batchPreview?.activate
                            ? '確認批次啟用公司'
                            : '確認批次停用公司'
                      }
                      label={
                        batchPreview.activate ? '批次啟用確認' : '批次停用確認'
                      }
                      onCancel={() => {
                        setBatchPreview(null)
                        setBatchError('')
                      }}
                      onConfirm={confirmBatchDeactivation}
                      role="region"
                      variant={batchPreview.activate ? 'neutral' : 'danger'}
                    >
                      {batchPreview.activate ? (
                        <p>選取的公司會啟用；不會變更任何帳號的啟用狀態。</p>
                      ) : (
                        <p>選取的公司會停用；只有勾選的帳號會一併停用。</p>
                      )}
                      {!batchPreview.activate && <p>選擇要一併停用的帳號</p>}
                      {!batchPreview.activate &&
                        batchPreview.companies.map((item) => (
                          <fieldset key={item.id}>
                            <legend>{item.name}</legend>
                            {batchPreview.activeUsers[item.id].length === 0 ? (
                              <p>沒有啟用中的帳號。</p>
                            ) : (
                              batchPreview.activeUsers[item.id].map((user) => (
                                <label
                                  className="company-user-selection"
                                  key={user.id}
                                >
                                  <input
                                    checked={batchPreview.selectedUsers[
                                      item.id
                                    ].includes(user.id)}
                                    disabled={
                                      batchBusy || user.id === currentUser.id
                                    }
                                    onChange={(event) =>
                                      toggleBatchUser(
                                        item.id,
                                        user.id,
                                        event.target.checked,
                                      )
                                    }
                                    type="checkbox"
                                    value={user.id}
                                  />
                                  {user.name_zh
                                    ? `${user.name_zh}（${user.username}）`
                                    : user.username}
                                  {user.id === currentUser.id && (
                                    <span className="field-hint">
                                      不能批次停用自己的帳號。
                                    </span>
                                  )}
                                </label>
                              ))
                            )}
                          </fieldset>
                        ))}
                    </ConfirmBox>
                  )}
                </>
              }
            />
          )}
        </>
      )}
      {mode === 'detail' && company && !loading && (
        <section aria-label="公司詳情">
          <CompanyDetail
            company={company}
            onCompanyChange={setDetailCompany}
            onDirty={setProfileDirty}
            onEditingChange={setSectionEditing}
            onPeopleLoaded={setCompanyPeopleCount}
            dangerActions={
              <>
                <div className="company-danger-row">
                  <div>
                    <h3>{company.is_active ? '停用公司' : '恢復公司'}</h3>
                    <p>
                      {company.is_active
                        ? '停用後不能再被新專案或新人員選用；既有專案仍顯示「（已停用）」。停用可恢復，既有工程紀錄不變。'
                        : '恢復後可再次被新專案或新人員選用；已停用的人員不會自動啟用。'}
                    </p>
                    <p className="field-hint">
                      聯絡人是公司的聯絡窗口，不是登入帳號；旗下人員是連結到這家公司的系統帳號。
                    </p>
                  </div>
                  <Button
                    variant={company.is_active ? 'danger' : 'primary'}
                    disabled={
                      saving || sectionEditing || Boolean(deactivating)
                    }
                    onClick={() => void toggleActive(company)}
                  >
                    {company.is_active ? '停用公司' : '啟用公司'}
                  </Button>
                </div>
                <CompanyDeleteAction
                  compact
                  company={company}
                  peopleCount={companyPeopleCount}
                  requireEmptyPeople
                  disabled={saving || sectionEditing || profileDirty}
                  onDeleted={(result: CompanyDeleteResponse) => {
                    setProfileDirty(false)
                    setSectionEditing(false)
                    const managementNotice = deletionNotice('company', result)
                    leaveGuard.allowNavigation(() =>
                      navigate(listPath, {
                        replace: true,
                        state: { managementNotice },
                      }),
                    )
                  }}
                />
              </>
            }
          />
          {formNotice && <Notice focusResult>{formNotice}</Notice>}
          {error && <Notice variant="error">{error}</Notice>}
          {operationNotice && <Notice>{operationNotice}</Notice>}
          {deactivating?.company.id === company.id && (
            <ConfirmBox
              busy={saving}
              key={deactivating.company.id}
              role="region"
              confirmLabel={
                deactivating.targetActive ? '確認啟用公司' : '確認停用公司'
              }
              onCancel={() => setDeactivating(null)}
              onConfirm={confirmDeactivation}
              title={`${statusVerb}「${deactivating.company.name}」`}
              variant={deactivating.targetActive ? 'neutral' : 'danger'}
            >
              {deactivating.targetActive ? (
                <p>啟用公司不會變更任何帳號的啟用狀態。</p>
              ) : (
                <p>
                  這家公司還有 {deactivating.count}{' '}
                  個啟用中的帳號。停用公司不會停用他們；要一併停用，請在下方勾選。
                </p>
              )}
              {!deactivating.targetActive && (
                <p>只有勾選的帳號會一併停用；未選取的帳號會維持啟用。</p>
              )}
              {!deactivating.targetActive && (
                <fieldset>
                  <legend>選擇要一併停用的帳號</legend>
                  {deactivating.users.map((user) => (
                    <label className="company-user-selection" key={user.id}>
                      <input
                        checked={deactivating.selected.includes(user.id)}
                        onChange={(event) => {
                          setDeactivating((current) => {
                            if (!current) return current
                            const selected = event.target.checked
                              ? [...current.selected, user.id]
                              : current.selected.filter((id) => id !== user.id)
                            return { ...current, selected }
                          })
                        }}
                        type="checkbox"
                        value={user.id}
                      />
                      {user.name_zh
                        ? `${user.name_zh}（${user.username}）`
                        : user.username}
                    </label>
                  ))}
                </fieldset>
              )}
            </ConfirmBox>
          )}
        </section>
      )}
      {mode === 'new' && (
        <Form
          ref={formRef}
          guard={saveGuard}
          onSubmit={save}
          noValidate
          aria-labelledby="companies-heading"
        >
          <label>
            <span className="required-label">
              公司名稱 <RequiredMark />
            </span>
            <input
              ref={nameRef}
              onChange={(event) => setName(event.target.value)}
              required
              maxLength={128}
              aria-invalid={Boolean(nameError)}
              aria-describedby={nameError ? 'company-name-error' : undefined}
              value={name}
            />
          </label>
          {nameError && (
            <p className="field-error" id="company-name-error" role="alert">
              {nameError}
            </p>
          )}
          <BottomBar aria-label="公司表單操作" desktopSticky>
            <Link replace className="btn" to={listPath}>
              取消
            </Link>
            <FormSubmitButton className="btn-primary" disabled={saving}>
              新增公司
            </FormSubmitButton>
          </BottomBar>
          <FormError focusRequest={formError?.request} tabIndex={-1}>
            {formError?.message}
          </FormError>
        </Form>
      )}
    </section>
  )
}
