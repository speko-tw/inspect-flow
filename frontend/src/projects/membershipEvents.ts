// 專案成員角色變動的通知：頁首顯示「這個專案」的角色（SHT-R90），成員頁
// 改角色、轉移經理、加入或移出成員成功後，頁首要重讀自己的角色。
// 用 window 事件，避免頁首與成員頁互相引用。

const EVENT = 'inspectflow:project-membership-changed'

/** 成員、角色或經理變動成功後呼叫，讓顯示角色的地方重讀。 */
export function notifyProjectMembershipChanged(projectId: string): void {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { projectId } }))
}

/** 訂閱成員變動；回傳取消訂閱函式。 */
export function onProjectMembershipChanged(
  handler: (projectId: string) => void,
): () => void {
  const listener = (event: Event) => {
    const projectId = (event as CustomEvent<{ projectId?: string }>).detail
      ?.projectId
    if (projectId) handler(projectId)
  }
  window.addEventListener(EVENT, listener)
  return () => window.removeEventListener(EVENT, listener)
}
