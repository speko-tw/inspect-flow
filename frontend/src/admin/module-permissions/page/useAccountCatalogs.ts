import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { isForbidden } from '../../../http'
import { listAllPages, managementErrorMessage, request } from '../../api'
import type { User, UserDetail } from '../../api'
import { listModulePermissions, type ModulePermission } from '../api'

/** 目錄（帳號、功能權限）的載入狀態與錯誤訊息。 */
export type CatalogState = {
  status: 'loading' | 'ready' | 'error'
  error: string
}

/** {@link useUsersCatalog} 需要的輸入。 */
export type UsersCatalogOptions = {
  embedded: boolean
  isAdmin: boolean
  selectedUserId: string | undefined
  /** 非內嵌或非管理員時列表所用的 API 路徑。 */
  userPath: string
  /** 精靈開啟時不載入帳號目錄。 */
  wizardOpen: boolean
  setForbidden: Dispatch<SetStateAction<boolean>>
}

/**
 * 帳號目錄：內嵌管理員檢視只載入目標帳號詳情（#712），其餘情況
 * 載入整份列表；同時保留載入、失敗與重試狀態。
 */
export function useUsersCatalog({
  embedded,
  isAdmin,
  selectedUserId,
  userPath,
  wizardOpen,
  setForbidden,
}: UsersCatalogOptions) {
  const [users, setUsers] = useState<User[]>([])
  const [usersCatalogState, setUsersCatalogState] = useState<CatalogState>({
    status: 'loading',
    error: '',
  })
  const [usersCatalogRetry, setUsersCatalogRetry] = useState(0)

  useEffect(() => {
    if (embedded && isAdmin && wizardOpen) return
    let active = true
    // #712：詳情只載入目標帳號，同時保留目錄的載入、失敗與重試狀態。
    const usersRequest =
      embedded && isAdmin && selectedUserId
        ? request<UserDetail>(
            `/users/${encodeURIComponent(selectedUserId)}`,
          ).then((user) => [user])
        : listAllPages<User>(userPath)
    void usersRequest
      .then((rows) => {
        if (!active) return
        setUsers(rows)
        setUsersCatalogState({ status: 'ready', error: '' })
      })
      .catch((caught: unknown) => {
        if (!active) return
        if (active && isForbidden(caught)) setForbidden(true)
        setUsersCatalogState({
          status: 'error',
          error: managementErrorMessage(caught),
        })
      })
    return () => {
      active = false
    }
  }, [
    embedded,
    isAdmin,
    selectedUserId,
    setForbidden,
    userPath,
    usersCatalogRetry,
    wizardOpen,
  ])

  /** 帳號目錄載入失敗後重試。 */
  function reloadUsersCatalog() {
    setUsersCatalogState({ status: 'loading', error: '' })
    setUsersCatalogRetry((retry) => retry + 1)
  }

  return { users, setUsers, usersCatalogState, reloadUsersCatalog }
}

/** 功能權限目錄：載入登記表中全部可開通的功能。 */
export function usePermissionsCatalog(
  setForbidden: Dispatch<SetStateAction<boolean>>,
) {
  const [permissions, setPermissions] = useState<ModulePermission[]>([])
  const [permissionsCatalogState, setPermissionsCatalogState] =
    useState<CatalogState>({ status: 'loading', error: '' })
  const [permissionsCatalogRetry, setPermissionsCatalogRetry] = useState(0)

  useEffect(() => {
    let active = true
    void listModulePermissions()
      .then((rows) => {
        if (!active) return
        setPermissions(rows)
        setPermissionsCatalogState({ status: 'ready', error: '' })
      })
      .catch((caught: unknown) => {
        if (!active) return
        if (active && isForbidden(caught)) setForbidden(true)
        setPermissionsCatalogState({
          status: 'error',
          error: managementErrorMessage(caught),
        })
      })
    return () => {
      active = false
    }
  }, [permissionsCatalogRetry, setForbidden])

  /** 功能權限目錄載入失敗後重試。 */
  function reloadPermissionsCatalog() {
    setPermissionsCatalogState({ status: 'loading', error: '' })
    setPermissionsCatalogRetry((retry) => retry + 1)
  }

  return { permissions, permissionsCatalogState, reloadPermissionsCatalog }
}
