import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'

import { ACCOUNT_LABEL } from '../../layout/navigationLabels'
import {
  UnsavedLeaveBox,
  useUnsavedNavigationGuard,
} from '../../ui/navigation'
import UsersPage from '../UsersPage'
import ModulePermissionsPage from '../module-permissions/ModulePermissionsPage'
import { useCurrentUser } from '../../auth/useCurrentUser'
import { request } from '../api'
import { isResourceId } from '../../resourceId'
import RouteNotFound from '../../RouteNotFound'
import { routePath, ROUTES } from '../../routes'
import { BackLink } from '../../layout/BackLink'
import { Notice } from '../../ui/Notice'
import { Button, DataTable, EmptyState } from '../../components'
import TemporaryPassword from '../TemporaryPassword'
import AccessDeniedPage from '../../components/layout/AccessDeniedPage'
import { ConfirmBox } from '../../ui/ConfirmBox'
import './PeoplePage.css'

interface DelegatePerson {
  id: string
  username: string
  name_zh: string | null
}

interface DelegatePersonPage {
  items: DelegatePerson[]
  next_cursor: string | null
}

/**
 * 網址中的帳號編號解碼；壞掉的百分比編碼（如 `%E0%A4%A`）會讓
 * decodeURIComponent 丟例外，改回傳原字串，後續 isResourceId 會
 * 擋下並顯示「找不到這個帳號」，不讓整頁崩潰（ADM-R25，#713）。
 */
function decodePersonId(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

type CreationResult = {
  id: string
  username: string
  temporary_password: string
  name_zh: string | null
}

const CreationContext = createContext<{
  created: CreationResult | null
  setCreated: (result: CreationResult | null) => void
} | null>(null)

/** ADM-R56、ADM-R15、AUT-R36：一次性密碼只存記憶體，離頁清除。 */
export function AccountCreationProvider({
  children,
}: {
  children: ReactNode
}) {
  const location = useLocation()
  const [created, setCreated] = useState<CreationResult | null>(null)
  const [previousPath, setPreviousPath] = useState(location.pathname)
  if (previousPath !== location.pathname) {
    setPreviousPath(location.pathname)
    if (
      created &&
      location.pathname !==
        routePath(ROUTES.adminPeople, {
          personId: created.id,
        })
    )
      setCreated(null)
  }
  return (
    <CreationContext value={{ created, setCreated }}>
      {children}
    </CreationContext>
  )
}

/** ADM-R56：帳號路由重置草稿；一次性密碼不進入歷史或儲存。 */
export function PeoplePage(props: {
  onTemporaryPassword: (
    username: string,
    password: string,
    source?: 'created' | 'reset',
    displayName?: string,
  ) => void
}) {
  const location = useLocation()
  const result = useContext(CreationContext)
  if (!result) throw new Error('PeoplePage requires AccountCreationProvider')
  return (
    <PeopleRoute
      key={location.pathname}
      {...props}
      created={
        result.created &&
        location.pathname.replace(/\/$/, '') ===
          routePath(ROUTES.adminPeople, { personId: result.created.id })
          ? result.created
          : null
      }
      onCreated={(created) => result.setCreated(created)}
    />
  )
}

/** ADM-R56：清單、詳情與新增各用自己的網址及頁內草稿。 */
function PeopleRoute({
  onTemporaryPassword,
  created,
  onCreated,
}: {
  created: CreationResult | null
  onCreated: (result: CreationResult) => void
  onTemporaryPassword: (
    username: string,
    password: string,
    source?: 'created' | 'reset',
    displayName?: string,
  ) => void
}) {
  const location = useLocation()
  const navigate = useNavigate()
  const { user } = useCurrentUser()
  const [searchParams, setSearchParams] = useSearchParams()
  const [wizardDirty, setWizardDirty] = useState(false)
  const [wizardHasTemporaryPassword, setWizardHasTemporaryPassword] =
    useState(false)
  const [pendingPasswordLeave, setPendingPasswordLeave] = useState<
    (() => void) | null
  >(null)
  const [userFormsDirty, setUserFormsDirty] = useState(false)
  const [accessDenied, setAccessDenied] = useState(false)
  const [accountMissing, setAccountMissing] = useState(false)
  const pageGuard = useUnsavedNavigationGuard(
    wizardDirty ||
      userFormsDirty ||
      wizardHasTemporaryPassword ||
      Boolean(created),
    wizardHasTemporaryPassword || created
      ? '臨時密碼抄下了嗎？離開後就無法再查看。'
      : '有尚未儲存的變更。確定要離開嗎？',
  )
  const pathname = location.pathname.replace(/\/$/, '')
  const detailMatch = pathname.match(
    new RegExp(
      `^${ROUTES.adminPeople.path.replace('/:personId?', '')}/([^/]+)$`,
    ),
  )
  const isCreateRoute = pathname.toLowerCase() === ROUTES.adminAccountNew.path
  const personId =
    !isCreateRoute && detailMatch ? decodePersonId(detailMatch[1]) : null
  const createWizardOpen = user.is_admin && isCreateRoute
  const query = searchParams.get('q') ?? ''
  const listPath = `/accounts${query ? `?q=${encodeURIComponent(query)}` : ''}`

  function updateQuery(nextQuery: string) {
    const next = new URLSearchParams(searchParams)
    if (nextQuery.trim()) next.set('q', nextQuery.trim())
    else next.delete('q')
    setSearchParams(next, { replace: true })
  }

  function requestPasswordLeave(action: () => void) {
    if (wizardHasTemporaryPassword) {
      setPendingPasswordLeave(() => action)
      return
    }
    action()
  }

  function confirmPasswordLeave() {
    const action = pendingPasswordLeave
    setPendingPasswordLeave(null)
    if (action) pageGuard.allowNavigation(action)
  }

  // ADM-R56：委派不包含建立帳號，直接開網址也不能載入精靈選項。
  if (isCreateRoute && !user.is_admin) {
    return <AccessDeniedPage message="新增帳號只有系統管理者能操作。" />
  }
  // ADM-R56：只有載入遭拒才整頁提示；寫入失敗保留密碼與重試流程。
  if (accessDenied) return <AccessDeniedPage />

  // ADM-R25：解碼後的特製編號不得直接拼入 API 路徑。
  if (accountMissing || (personId && !isResourceId(personId))) {
    return (
      <section className="admin-page">
        <RouteNotFound
          message="網址可能輸入錯誤，或這個帳號已不存在。"
          title="找不到這個帳號"
        />
      </section>
    )
  }

  return (
    <section
      aria-labelledby={
        personId
          ? user.is_admin
            ? 'person-basic-heading'
            : 'delegated-person-heading'
          : 'people-heading'
      }
      className="admin-page"
    >
      {pendingPasswordLeave ? (
        <ConfirmBox
          cancelLabel="留在此頁"
          confirmLabel="離開此頁"
          onCancel={() => setPendingPasswordLeave(null)}
          onConfirm={confirmPasswordLeave}
          title="臨時密碼抄下了嗎？"
        >
          <p>離開後就無法再次查看臨時密碼。</p>
          <p>忘了抄也沒關係，可以在帳號頁按「重設臨時密碼」重新產生。</p>
        </ConfirmBox>
      ) : (wizardHasTemporaryPassword || created) && pageGuard.pending ? (
        <ConfirmBox
          cancelLabel="留在此頁"
          confirmLabel="離開此頁"
          onCancel={pageGuard.stay}
          onConfirm={pageGuard.leave}
          title="臨時密碼抄下了嗎？"
        >
          <p>離開後就無法再次查看臨時密碼。</p>
          <p>忘了抄也沒關係，可以在帳號頁按「重設臨時密碼」重新產生。</p>
        </ConfirmBox>
      ) : (
        <UnsavedLeaveBox guard={pageGuard} />
      )}
      {/* UDS-R38：回上一層放在頁首最上方，頁標題列右側（手機在標題下）
          放唯一的頁級主要動作。 */}
      {(personId || createWizardOpen) && (
        <BackLink to={listPath}>返回帳號清單</BackLink>
      )}
      {!personId && (
        <div className="people-page-header">
          <h1 id="people-heading">
            {createWizardOpen ? '新增帳號' : ACCOUNT_LABEL}
          </h1>
          {user.is_admin && !createWizardOpen && (
            <Link
              className="btn btn-primary"
              to={{
                pathname: ROUTES.adminAccountNew.path,
                search: location.search,
              }}
            >
              新增帳號
            </Link>
          )}
        </div>
      )}
      {created && (
        <section aria-label="建立完成" className="account-created-result">
          <Notice>
            <h2>已建立帳號：{created.name_zh || created.username}</h2>
          </Notice>
          <p>帳號：{created.username}</p>
          <div className="notice notice-warning" role="status">
            請複製這組密碼交給{created.name_zh || created.username}。
            {/* 吃掉 JSX 換行空白，避免全形句號後多出半形空白。 */}
            {''}
            對方第一次登入時必須改成自己的密碼。這組密碼只顯示這一次，離開這頁後就無法再查看。
          </div>
          <TemporaryPassword password={created.temporary_password} />
          <div className="account-created-actions">
            <Link
              className="btn btn-secondary"
              to={ROUTES.adminAccountNew.path}
            >
              新增另一個帳號
            </Link>
          </div>
        </section>
      )}
      {!user.is_admin && personId && (
        <DelegatedPersonHeading userId={personId} />
      )}
      {user.is_admin && !createWizardOpen ? (
        <UsersPage
          detailUserId={personId}
          initialQuery={query}
          externalNavigationGuard
          onDirtyChange={setUserFormsDirty}
          onNotFound={setAccountMissing}
          onQueryApplied={updateQuery}
          onTemporaryPassword={onTemporaryPassword}
        />
      ) : !user.is_admin ? (
        !personId && (
          <DelegatedPeopleList
            key={query}
            currentUserId={user.id}
            query={query}
            updateQuery={updateQuery}
            visible
          />
        )
      ) : null}
      {(personId || createWizardOpen) && (
        <ModulePermissionsPage
          embedded
          externalNavigationGuard
          onForbidden={() => setAccessDenied(true)}
          openWizardRequest={createWizardOpen ? 1 : 0}
          onWizardCancel={
            createWizardOpen
              ? () => navigate(listPath, { replace: true })
              : undefined
          }
          onCreationComplete={(result) => {
            onCreated(result)
            pageGuard.allowNavigation(() =>
              navigate(
                {
                  pathname: routePath(ROUTES.adminPeople, {
                    personId: result.id,
                  }),
                  search: location.search,
                },
                { replace: true },
              ),
            )
          }}
          onDirtyChange={setWizardDirty}
          onTemporaryPasswordVisible={setWizardHasTemporaryPassword}
          onRequestTemporaryPasswordLeave={requestPasswordLeave}
          onWizardBackToList={() => navigate(listPath)}
          onWizardViewUser={(id) => {
            navigate(routePath(ROUTES.adminPeople, { personId: id }))
          }}
          selectedUserId={personId ?? undefined}
        />
      )}
    </section>
  )
}

function DelegatedPersonHeading({ userId }: { userId: string }) {
  const [result, setResult] = useState<{
    userId: string
    person: DelegatePerson | null
    error: string
  } | null>(null)
  const currentResult = result?.userId === userId ? result : null

  useEffect(() => {
    let active = true
    void request<DelegatePerson>(
      `/module-delegate/users/${encodeURIComponent(userId)}`,
    )
      .then((person) => active && setResult({ userId, person, error: '' }))
      .catch(() => {
        if (active) {
          setResult({ userId, person: null, error: '目前無法查看此帳號。' })
        }
      })
    return () => {
      active = false
    }
  }, [userId])

  if (currentResult?.error) {
    return (
      <>
        <h1 id="delegated-person-heading">帳號詳情</h1>
        <Notice variant="error" autoReveal={false}>
          {currentResult.error}
        </Notice>
      </>
    )
  }
  if (!currentResult?.person)
    return (
      <>
        <h1 id="delegated-person-heading">帳號詳情</h1>
        <EmptyState
          headingLevel={2}
          kind="loading"
          subject="帳號"
          title="載入帳號…"
        />
      </>
    )
  const person = currentResult.person
  return (
    <header>
      <h1 id="delegated-person-heading">
        {person.name_zh || person.username}
      </h1>
      <p>帳號：{person.username}</p>
    </header>
  )
}

/**
 * 委派者的受限視圖：只列出可管理權限的帳號（ADM-R56）。
 * 清單沿用後端搜尋與 cursor（UDS-R33、R15），不新增頁碼契約。
 */
function DelegatedPeopleList({
  currentUserId,
  query,
  updateQuery,
  visible,
}: {
  currentUserId: string
  query: string
  updateQuery: (query: string) => void
  visible: boolean
}) {
  const [input, setInput] = useState(query)
  // 重新載入要重打同一組條件，所以把次數併進請求 key。
  const [reloadCount, setReloadCount] = useState(0)
  const requestKey = `${visible}:${query}:${reloadCount}`
  const [result, setResult] = useState<{
    key: string
    items: DelegatePerson[]
    cursor: string | null
    error: string
  }>({ key: '', items: [], cursor: null, error: '' })
  const [loadingMore, setLoadingMore] = useState(false)
  const loading = (visible && result.key !== requestKey) || loadingMore
  const items = result.key === requestKey ? result.items : []
  const cursor = result.key === requestKey ? result.cursor : null
  const error = result.key === requestKey ? result.error : ''

  useEffect(() => {
    if (!visible) return
    let active = true
    const key = `${visible}:${query}:${reloadCount}`
    const params = new URLSearchParams({ limit: '50' })
    if (query.trim()) params.set('q', query.trim())
    void request<DelegatePersonPage>(
      `/module-delegate/users?${params.toString()}`,
    )
      .then((page) => {
        if (!active) return
        setResult({
          key,
          items: page.items,
          cursor: page.next_cursor,
          error: '',
        })
      })
      .catch(
        () =>
          active &&
          setResult({
            key,
            items: [],
            cursor: null,
            error: '目前無法載入帳號清單，請重試。',
          }),
      )
    return () => {
      active = false
    }
  }, [query, visible, reloadCount])

  async function loadMore() {
    if (!cursor || loading) return
    setLoadingMore(true)
    setResult((current) => ({ ...current, error: '' }))
    try {
      const params = new URLSearchParams({ limit: '50', cursor })
      if (query.trim()) params.set('q', query.trim())
      const page = await request<DelegatePersonPage>(
        `/module-delegate/users?${params.toString()}`,
      )
      setResult((current) => ({
        ...current,
        items: [...current.items, ...page.items],
        cursor: page.next_cursor,
      }))
    } catch {
      setResult((current) => ({
        ...current,
        error: '目前無法載入更多帳號，請重試。',
      }))
    } finally {
      setLoadingMore(false)
    }
  }

  if (!visible) return null

  // 自己不在可授權名單內，列表只顯示他人。
  const people = items.filter((person) => person.id !== currentUserId)
  const initialLoading = loading && !loadingMore

  return (
    <section aria-label="可管理權限的帳號">
      {/* UDS-R32：搜尋框與搜尋鈕同一列，名稱用視覺隱藏的 label。 */}
      <form
        className="people-account-search"
        onSubmit={(event) => {
          event.preventDefault()
          updateQuery(input.trim())
        }}
      >
        <label className="visually-hidden" htmlFor="people-account-search">
          搜尋帳號
        </label>
        <input
          id="people-account-search"
          placeholder="輸入姓名或帳號"
          onChange={(event) => setInput(event.target.value)}
          value={input}
        />
        <Button type="submit" variant="secondary">
          搜尋帳號
        </Button>
      </form>
      {initialLoading ? (
        <EmptyState kind="loading" subject="帳號" />
      ) : error && items.length === 0 ? (
        <EmptyState
          action={{
            label: '重新載入',
            onClick: () => setReloadCount((count) => count + 1),
          }}
          description={error}
          kind="error"
          subject="帳號清單"
        />
      ) : (
        <>
          {error && (
            <Notice autoReveal={false} variant="error">
              {error}
            </Notice>
          )}
          {people.length === 0 && !error ? (
            query ? (
              <EmptyState
                action={{
                  label: '清除搜尋',
                  onClick: () => {
                    setInput('')
                    updateQuery('')
                  },
                }}
                description={`目前的搜尋條件：${query}`}
                kind="filtered"
                subject="帳號"
              />
            ) : (
              <EmptyState kind="empty" subject="可管理權限的帳號" />
            )
          ) : (
            <DataTable
              columns={[
                {
                  key: 'name',
                  label: '姓名',
                  render: (person) => (
                    <Link
                      className="users-account-name-link"
                      to={{
                        pathname: routePath(ROUTES.adminPeople, {
                          personId: person.id,
                        }),
                        search: query ? `?q=${encodeURIComponent(query)}` : '',
                      }}
                    >
                      {person.name_zh || person.username}
                    </Link>
                  ),
                },
                {
                  key: 'username',
                  label: '帳號',
                  render: (person) => person.username,
                },
              ]}
              label="帳號清單"
              rowKey={(person) => person.id}
              rows={people}
            />
          )}
        </>
      )}
      {cursor && (
        <Button
          className="people-load-more"
          disabled={loading}
          loading={loadingMore}
          loadingText="載入中…"
          onClick={() => void loadMore()}
          type="button"
          variant="secondary"
        >
          載入更多帳號
        </Button>
      )}
    </section>
  )
}

export default PeoplePage
