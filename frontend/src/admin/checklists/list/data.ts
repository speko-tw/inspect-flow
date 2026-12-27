import { HttpError } from '../../../http'
import { checklistsApi, SheetsTimeoutError } from '../../../sheets'
import type { ChecklistOut, TemplateOption } from '../../../sheets'

/** SHT 類型在清單與挑選頁使用一致的現場用語。 */
export const TYPE_LABELS = {
  INTAKE: '進料',
  BUILD: '施工',
  TEST: '測試',
} as const

/** 篩選順序沿用示範頁：全部、進料、施工、測試。 */
export const TYPE_OPTIONS = [
  { value: 'all', label: '全部' },
  ...Object.entries(TYPE_LABELS).map(([value, label]) => ({ value, label })),
]

/** 清單篩選涵蓋所有頁，避免把下一頁的檢查表誤判為不存在。 */
export async function loadChecklists(pid: string): Promise<ChecklistOut[]> {
  const items: ChecklistOut[] = []
  let cursor: string | null = null
  do {
    const page = await checklistsApi.list(pid, { limit: 100, cursor })
    items.push(...page.items)
    cursor = page.next_cursor
  } while (cursor)
  return items
}

/** 範本搜尋在完整候選清單進行，不改造資料層的契約。 */
export async function loadTemplates(pid: string): Promise<TemplateOption[]> {
  const items: TemplateOption[] = []
  let cursor: string | null = null
  do {
    const page = await checklistsApi.templates(pid, {
      limit: 100,
      cursor,
      include: 'points',
    })
    items.push(...page.items)
    cursor = page.next_cursor
  } while (cursor)
  return items
}

/**
 * 寫入失敗要誠實說：逾時表示不知道有沒有成功（不能說失敗也不能說成功），
 * 要重讀核對；其他錯誤才是「沒有成功，可以再試」。
 */
export function writeFailure(error: unknown): {
  message: string
  uncertain: boolean
} {
  if (error instanceof SheetsTimeoutError) {
    return error.uncertain
      ? {
          message: '還不確定有沒有成功，已重新讀取清單，請核對後再決定。',
          uncertain: true,
        }
      : { message: '這次等太久，請稍後再試。', uncertain: false }
  }
  return { message: '操作未成功，請重試。', uncertain: false }
}

/** 一份範本沒加進專案的原因（逐份說明，不讓人猜）。 */
export interface ApplyFailure {
  message: string
  /** 同名檢查表已停用：給「去恢復」的連結。 */
  restore: boolean
}

/**
 * 套用範本被拒時的白話原因。連線不確定的另外處理（`writeFailure`），
 * 不會進到這裡。
 */
export function applyFailure(error: unknown): ApplyFailure {
  if (error instanceof HttpError) {
    if (error.status === 409 && error.code?.endsWith('inactive_name'))
      return {
        message: '專案裡有同名的檢查表，但已停用；恢復它，或改名後再加入。',
        restore: true,
      }
    if (error.status === 409 && error.code?.endsWith('duplicate_name'))
      return {
        message: '專案裡已經有同名的檢查表；已加入的不會重複加入。',
        restore: false,
      }
    if (error.status === 404)
      return {
        message: '這份範本已停用或不存在，請重新載入範本清單。',
        restore: false,
      }
    if (error.status === 403)
      return {
        message: '你沒有把範本加進這個專案的權限。',
        restore: false,
      }
  }
  return { message: '沒有加入成功，請再試一次。', restore: false }
}
