import { ROLE_LABELS, TERMS, type ProjectRoleKey } from '../../terms'
import { isForbidden } from '../../http'

import { ManagementApiError, managementErrorMessage } from '../api'

import { personLabel, type ProjectMember } from './api'

// ADM-R20：加入成員與修改角色必須選一個固定角色；資料層仍可能有尚未
// 轉換的舊成員（#1083），所以只有 API 會擋。
export const ROLES_REQUIRED_TEXT = '請選擇一個角色。'

// 訊息只顯示在發生的地方，並在下一次操作前清掉，不殘留舊訊息。
export type Scope = 'add' | 'edit' | 'remove'

/** 角色欄位的驗證錯誤（`/role_id`）要顯示在角色欄旁（ADM-R26）。 */
export function isRolesRequired(caught: unknown): boolean {
  return (
    caught instanceof ManagementApiError &&
    caught.status === 422 &&
    caught.fields?.some((field) => field.path === '/role_id') === true
  )
}

// 每支 API 各自記錄結果：任何一支失敗只影響它自己的區塊（#481）。
export type Loaded<T> =
  | { status: 'loading' }
  | { status: 'ready'; data: T }
  | {
      status: 'failed'
      message: string
      forbidden: boolean
      notFound: boolean
    }

export const LOADING = { status: 'loading' } as const

/** 將 API 失敗轉為區塊狀態，保留 403 與 404 的導向判斷。 */
export function failure(caught: unknown): Loaded<never> {
  return {
    status: 'failed',
    message: managementErrorMessage(caught),
    forbidden: isForbidden(caught),
    notFound: caught instanceof ManagementApiError && caught.status === 404,
  }
}

/** 載入完成才揭露名冊或選項，避免把失敗當成可操作資料。 */
export function dataOf<T>(state: Loaded<T[]>): T[] {
  return state.status === 'ready' ? state.data : []
}

export const REASON_REQUIRED_TEXT = '降級或移出專案經理須填寫原因。'
export const REASON_TOO_LONG_TEXT = '原因請在 500 字以內。'
// 批次只送角色、沒有原因欄；Admin 勾到經理要降級時後端回 `/reason`。
export const BATCH_REASON_TEXT =
  '降級專案經理須填寫原因，請改用該成員的「修改角色」。'

/** 後端指到 `/reason` 的欄位錯誤；系統管理員才會看到原因欄。 */
export function reasonFieldError(caught: unknown): string | null {
  if (!(caught instanceof ManagementApiError)) return null
  const field = caught.fields?.find((item) => item.path === '/reason')
  if (!field) return null
  return field.code === 'field.too_long'
    ? REASON_TOO_LONG_TEXT
    : REASON_REQUIRED_TEXT
}

/**
 * 把後端的成員規則錯誤碼轉成白話訊息；不是這幾種就回 `null`，由呼叫
 * 端走通用錯誤。後端才是限制的依據（DOM-R67、DOM-R70）。
 */
export function assignmentError(caught: unknown): string | null {
  if (!(caught instanceof ManagementApiError)) return null
  if (caught.code === 'project.member_self_role_change') {
    return '不能修改自己的專案角色。'
  }
  if (caught.code === 'project.manager_protected') {
    return '專案經理不能由一般操作降級或移出，請洽系統管理員。'
  }
  if (caught.code === 'project.last_manager') {
    return '這是專案最後一位經理，請先指定接手的經理。'
  }
  if (caught.code === 'project.manager_transfer_invalid') {
    return '目前或新的專案經理不符合轉移條件，請重新選擇。'
  }
  if (caught.code === 'project.manager_already_assigned') {
    return '這個專案已有啟用中的專案經理，請重新載入名冊。'
  }
  return null
}

/** 操作失敗時將焦點與捲動交給原本區塊內的訊息。 */
export function revealMemberAlert(alert: HTMLParagraphElement | null) {
  if (!alert) return
  // #734 T7：長訊息從頂端可讀，短訊息就近顯示，再以 preventScroll 聚焦。
  const block =
    alert.getBoundingClientRect().height > window.innerHeight * 0.8
      ? 'start'
      : 'nearest'
  alert.scrollIntoView?.({ block })
  alert.focus({ preventScroll: true })
}

/** 名冊管理者的人員詳情入口。 */
export function memberAccountPath(member: ProjectMember): string {
  const path = `/accounts/${encodeURIComponent(member.user_id)}`
  return path
}

/** 保留專案範圍的角色編輯入口。 */
export function memberEditPath(
  listPath: string,
  member: ProjectMember,
): string {
  const userId = encodeURIComponent(member.user_id)
  const path = `${listPath}/${userId}/edit`
  return path
}

/** 提供含人員身分的角色修改按鈕名稱。 */
export function memberEditLabel(member: ProjectMember): string {
  const label = `修改「${personLabel(member)}」的角色`
  return label
}

/** 提供含人員身分的移出按鈕名稱。 */
export function memberRemoveLabel(member: ProjectMember): string {
  const label = `將「${personLabel(member)}」移出專案`
  return label
}

/** 已刪除人員僅保留歷史名冊位置，不揭露原身分。 */
export function isDeletedMember(member: ProjectMember): boolean {
  return member.is_deleted
}

/** SHT-R90：固定角色一律顯示共用名稱；未知舊角色保留伺服器名稱。 */
export function projectMemberRoleLabel(
  key: string | null | undefined,
  fallback: string | null | undefined,
): string {
  return key && Object.hasOwn(ROLE_LABELS, key)
    ? ROLE_LABELS[key as ProjectRoleKey]
    : (fallback ?? '')
}

/** SHT-R91：舊角色目錄仍帶舊名詞時，只換畫面用詞，不改能力或 API。 */
export function projectMemberRoleDescription(description: string): string {
  return description
    .replaceAll('查核計畫、', '')
    .replaceAll(
      '規劃查核項目與分區',
      `編修${TERMS.checklist}與${TERMS.locShort}`,
    )
    .replaceAll('新增計畫與任務', TERMS.open)
    .replaceAll('查核項目', TERMS.checklist)
    .replaceAll('派出任務', `派出${TERMS.sheet}`)
}
