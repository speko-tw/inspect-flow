// 郵件連結 token 的記憶體暫存（AUT-R57）。
//
// token 只放在網址 fragment（#token=…），fragment 不會送到伺服器。頁面
// 一進來就把它讀進記憶體，並立刻用 `history.replaceState` 從網址移
// 除，避免進入瀏覽器歷程、被書籤或截圖帶走。之後要完成動作時才由
// 明確的 POST 帶出去。
//
// 暫存放在模組變數而不是 router state 或 sessionStorage：需要登入的確
// 認頁會先被導去登入頁再回來，這期間 token 仍要在，但不能寫進任何持
// 久儲存。

let held: { purpose: string; token: string } | null = null

/** 從目前網址的 fragment 取出 token（只在有值時覆蓋暫存），並清掉網址片段。 */
export function captureFragmentToken(purpose: string): string | null {
  const hash = window.location.hash
  if (hash.startsWith('#')) {
    const params = new URLSearchParams(hash.slice(1))
    const token = params.get('token')
    if (token) {
      held = { purpose, token }
    }
    // 不論是否讀到都移除片段；replaceState 不會觸發導覽。
    window.history.replaceState(
      window.history.state,
      '',
      window.location.pathname + window.location.search,
    )
  }
  return held !== null && held.purpose === purpose ? held.token : null
}

/** 動作成功或確認 token 已失效後丟掉暫存，不讓同一個連結再被送出。 */
export function discardHeldToken(): void {
  held = null
}
