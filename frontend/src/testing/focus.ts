// 焦點交接的測試輔助（#1188）。

import { act, waitFor } from '@testing-library/react'
import { expect } from 'vitest'

/**
 * 等到指定元素取得焦點。
 *
 * 錯誤與成功結果的焦點是在 `useEffect` 或 rAF 交接的，但
 * `findBy*` 在 DOM 出現的當下就 resolve，這時 effect 可能還沒跑完；
 * 緊接著同步斷言 `toHaveFocus()` 就是整套平行負載時偶發失敗的來源。
 * 元素可能被重新渲染而換成新節點，所以也接受 getter，每次重新查詢。
 *
 * 預設 `waitFor` 逾時 1 秒，負載高時不夠；這裡放寬到 3 秒，仍小於
 * vitest 單一案例的 5 秒，逾時時會看到斷言訊息而不是案例逾時。
 */
export async function waitForFocus(
  target: HTMLElement | (() => HTMLElement | null),
  timeout = 3000,
): Promise<void> {
  await waitFor(
    () =>
      expect(typeof target === 'function' ? target() : target).toHaveFocus(),
    { timeout },
  )
}

/**
 * 讓已 commit 但尚未執行的 passive effect 先跑完。
 *
 * 用在「先等到第一個錯誤出現，再立刻按重試」的測試：`findBy*` 可能在
 * 第一個錯誤的 effect 之前就 resolve，此時按下重試會被那個舊 effect
 * 搶先消耗掉「使用者已要求重試」的旗標，第二次失敗就不會聚焦。
 * 重試鈕與錯誤在同一次 commit 才出現，passive effect 在 commit 後的
 * 下一個 task 就會執行，真人點擊必然更晚，所以這是測試時序，
 * 不是產品缺陷。
 */
export async function flushEffects(): Promise<void> {
  await act(async () => {})
}
