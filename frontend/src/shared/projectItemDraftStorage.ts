const PREFIX = 'inspect-flow:project-item-draft:'

/** IP-R35：草稿超過一天即失效，避免長期保留未建立資料。 */
export const PROJECT_ITEM_DRAFT_TTL_MS = 24 * 60 * 60 * 1000

/** 本機草稿的時間戳與頁面資料。 */
export type ProjectItemDraft<T> = {
  savedAt: number
  value: T
}

/** 依專案與登入者隔離尚未送到伺服器的專案項目草稿。 */
export function projectItemDraftKey(
  projectId: string,
  userId: string,
): string {
  return `${PREFIX}${encodeURIComponent(projectId)}:${encodeURIComponent(userId)}`
}

/** 讀取未過期草稿；格式錯誤或逾期資料會一併清除。 */
export function readProjectItemDraft<T>(
  projectId: string,
  userId: string,
  now = Date.now(),
): ProjectItemDraft<T> | null {
  const key = projectItemDraftKey(projectId, userId)
  let raw: string | null
  try {
    raw = localStorage.getItem(key)
  } catch {
    return null
  }
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as ProjectItemDraft<T>
    if (
      typeof parsed.savedAt !== 'number' ||
      now - parsed.savedAt >= PROJECT_ITEM_DRAFT_TTL_MS ||
      now < parsed.savedAt ||
      !('value' in parsed)
    ) {
      removeKey(key)
      return null
    }
    return parsed
  } catch {
    removeKey(key)
    return null
  }
}

/** 寫入指定專案與使用者的本機草稿，不建立伺服器資料。 */
export function writeProjectItemDraft<T>(
  projectId: string,
  userId: string,
  value: T,
  now = Date.now(),
): boolean {
  try {
    localStorage.setItem(
      projectItemDraftKey(projectId, userId),
      JSON.stringify({ savedAt: now, value } satisfies ProjectItemDraft<T>),
    )
    return true
  } catch {
    return false
  }
}

/** 刪除指定專案與使用者的本機草稿。 */
export function removeProjectItemDraft(
  projectId: string,
  userId: string,
): boolean {
  return removeKey(projectItemDraftKey(projectId, userId))
}

function removeKey(key: string): boolean {
  try {
    localStorage.removeItem(key)
    return true
  } catch {
    return false
  }
}

/** 登出成功時清理所有專案草稿，避免下一個帳號接觸前一人的資料。 */
export function clearProjectItemDrafts(): boolean {
  let succeeded = true
  try {
    for (let index = localStorage.length - 1; index >= 0; index -= 1) {
      const key = localStorage.key(index)
      if (key?.startsWith(PREFIX) && !removeKey(key)) succeeded = false
    }
  } catch {
    return false
  }
  return succeeded
}
