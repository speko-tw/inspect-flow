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
  const project = encodeURIComponent(projectId)
  return `${PREFIX}${project}:${encodeURIComponent(userId)}`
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

const clearListeners = new Set<() => void>()

/**
 * 訂閱「全部草稿被清除」（登出、登入逾時）；回傳取消訂閱函式。
 * 編輯頁收到後必須停止寫入，否則卸載時的暫存會把剛清掉的草稿寫回。
 */
export function onProjectItemDraftsCleared(listener: () => void): () => void {
  clearListeners.add(listener)
  return () => clearListeners.delete(listener)
}

/** 登出成功時清理所有專案草稿，避免下一個帳號接觸前一人的資料。 */
export function clearProjectItemDrafts(): boolean {
  // 先通知訂閱者停止寫入，再清除；順序反過來會留下被寫回的空窗。
  clearListeners.forEach((listener) => listener())
  return removeKeysWithPrefix(() => true)
}

/** 進入編輯頁時清掉所有已逾期或損壞的草稿（含其他專案、其他帳號）。 */
export function purgeExpiredProjectItemDrafts(now = Date.now()): boolean {
  return removeKeysWithPrefix((key) => {
    try {
      const raw = localStorage.getItem(key)
      if (!raw) return true
      const parsed = JSON.parse(raw) as Partial<ProjectItemDraft<unknown>>
      return (
        typeof parsed.savedAt !== 'number' ||
        now - parsed.savedAt >= PROJECT_ITEM_DRAFT_TTL_MS ||
        now < parsed.savedAt ||
        !('value' in parsed)
      )
    } catch {
      return true
    }
  })
}

/** 進入編輯頁時清掉不屬於目前使用者的草稿，換人登入後看不到前一人的資料。 */
export function purgeOtherUsersProjectItemDrafts(userId: string): boolean {
  const owner = `:${encodeURIComponent(userId)}`
  return removeKeysWithPrefix((key) => !key.endsWith(owner))
}

function removeKeysWithPrefix(
  shouldRemove: (key: string) => boolean,
): boolean {
  let succeeded = true
  try {
    for (let index = localStorage.length - 1; index >= 0; index -= 1) {
      const key = localStorage.key(index)
      if (key?.startsWith(PREFIX) && shouldRemove(key) && !removeKey(key)) {
        succeeded = false
      }
    }
  } catch {
    return false
  }
  return succeeded
}
