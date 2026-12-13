import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { isForbidden } from '../../../http'
import { managementErrorMessage } from '../../api'
import {
  getUserModulePermissions,
  getUserParticipatingProjects,
  type ParticipatingProject,
} from '../api'

/**
 * 目前選取帳號的功能權限快照、編輯草稿與委派模組。
 * 載入失敗時不標成已載入：否則開通控制項會以空的權限草稿啟用，
 * 使用者可能在不知道現況下送出覆寫（#711）。
 */
export function useUserAccess(
  selectedUser: string,
  setForbidden: Dispatch<SetStateAction<boolean>>,
) {
  const [userAccess, setUserAccess] = useState<string[]>([])
  const [accessDraft, setAccessDraft] = useState<string[]>([])
  const [delegatedModules, setDelegatedModules] = useState<string[]>([])
  const [accessLoadedFor, setAccessLoadedFor] = useState('')
  const [accessLoad, setAccessLoad] = useState<{
    userId: string
    status: 'loading' | 'ready' | 'error'
    error: string
  }>({ userId: '', status: 'loading', error: '' })
  const [accessRetry, setAccessRetry] = useState(0)
  const accessReady =
    accessLoad.userId === selectedUser &&
    accessLoad.status === 'ready' &&
    accessLoadedFor === selectedUser

  /**
   * 把載入狀態重設為「載入中」；retry 為真時一併觸發重新取得快照
   * （ADM-R47：同網址、同帳號的重新套用也要重新取得）。
   */
  function restartAccessLoad(userId: string, retry: boolean) {
    if (retry) setAccessRetry((value) => value + 1)
    setAccessLoadedFor('')
    setAccessLoad({ userId, status: 'loading', error: '' })
  }

  useEffect(() => {
    if (!selectedUser) return
    let active = true
    getUserModulePermissions(selectedUser)
      .then((access) => {
        if (active) {
          setUserAccess(access.permission_codes)
          setAccessDraft(access.permission_codes)
          setDelegatedModules(access.delegated_modules)
          setAccessLoadedFor(selectedUser)
          setAccessLoad({ userId: selectedUser, status: 'ready', error: '' })
        }
      })
      .catch((caught: unknown) => {
        if (active && isForbidden(caught)) setForbidden(true)
        // 載入失敗時不標成已載入：否則開通控制項會以空的權限
        // 草稿啟用，使用者可能在不知道現況下送出覆寫（#711）。
        if (active) {
          setAccessLoad({
            userId: selectedUser,
            status: 'error',
            error: managementErrorMessage(caught),
          })
        }
      })
    return () => {
      active = false
    }
  }, [selectedUser, accessRetry, setForbidden])

  return {
    userAccess,
    setUserAccess,
    accessDraft,
    setAccessDraft,
    delegatedModules,
    setDelegatedModules,
    accessLoadedFor,
    accessLoad,
    accessReady,
    restartAccessLoad,
  }
}

/** 選取帳號參與的專案與角色；結果帶帳號與重載序號，避免顯示舊資料。 */
export function useParticipation(selectedUser: string, isAdmin: boolean) {
  const [participationResult, setParticipationResult] = useState<{
    userId: string
    reloadRequest: number
    projects: ParticipatingProject[]
    error: string
  } | null>(null)
  const [participationReload, setParticipationReload] = useState(0)
  const participationForSelectedUser =
    participationResult?.userId === selectedUser &&
    participationResult.reloadRequest === participationReload
      ? participationResult
      : null

  useEffect(() => {
    if (!selectedUser || !isAdmin) return
    let active = true
    const reloadRequest = participationReload
    void getUserParticipatingProjects(selectedUser)
      .then((rows) => {
        if (active) {
          setParticipationResult({
            userId: selectedUser,
            reloadRequest,
            projects: rows,
            error: '',
          })
        }
      })
      .catch(() => {
        if (active) {
          setParticipationResult({
            userId: selectedUser,
            reloadRequest,
            projects: [],
            error: '目前無法載入參與專案。',
          })
        }
      })
    return () => {
      active = false
    }
  }, [isAdmin, participationReload, selectedUser])

  /** 重新載入參與專案（補上角色後、載入失敗後使用）。 */
  function reloadParticipation() {
    setParticipationReload((current) => current + 1)
  }

  return { participationForSelectedUser, reloadParticipation }
}
