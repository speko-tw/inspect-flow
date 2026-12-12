import { useEffect, useRef, useState } from 'react'

/** {@link useTaskCreateDraft} 回傳的新增任務草稿與其 setter。 */
export type TaskCreateDraft = ReturnType<typeof useTaskCreateDraft>

/**
 * 新增任務表單的草稿狀態（勾選項目、名稱、分區、地點、建議指派人）。
 * 拆在這裡是因為主頁、載入資料的 hook 與表單元件都要讀寫這組值，
 * 集中後各處只拿同一個物件，不必逐欄轉傳。
 *
 * @param open 表單一開始是否展開（網址是 `task-new` 時為 true）。
 */
export function useTaskCreateDraft(open: boolean) {
  const [taskItems, setTaskItems] = useState<string[]>([])
  const [removedTaskItems, setRemovedTaskItems] = useState<string[]>([])
  // 重載完成時讀最新勾選，避免非同步請求保留較舊的選擇。
  const taskItemsRef = useRef(taskItems)
  useEffect(() => {
    taskItemsRef.current = taskItems
  }, [taskItems])
  const [taskName, setTaskName] = useState('')
  // 只有使用者碰過名稱欄才採用手動值，避免項目變動覆寫自訂名稱。
  const [taskNameTouched, setTaskNameTouched] = useState(false)
  const [taskFormOpen, setTaskFormOpen] = useState(open)
  const [taskZoneId, setTaskZoneId] = useState('')
  const [taskLocation, setTaskLocation] = useState('')
  const [assigneeId, setAssigneeId] = useState('')

  function toggleItem(id: string, checked: boolean) {
    setTaskItems((current) =>
      checked ? [...current, id] : current.filter((item) => item !== id),
    )
  }

  /** 清空所有欄位，但不改變表單是否展開。 */
  function resetFields(): void {
    setTaskItems([])
    setRemovedTaskItems([])
    setTaskName('')
    setTaskNameTouched(false)
    setTaskZoneId('')
    setTaskLocation('')
    setAssigneeId('')
  }

  return {
    taskItems,
    setTaskItems,
    removedTaskItems,
    setRemovedTaskItems,
    taskItemsRef,
    taskName,
    setTaskName,
    taskNameTouched,
    setTaskNameTouched,
    taskFormOpen,
    setTaskFormOpen,
    taskZoneId,
    setTaskZoneId,
    taskLocation,
    setTaskLocation,
    assigneeId,
    setAssigneeId,
    toggleItem,
    resetFields,
  }
}
