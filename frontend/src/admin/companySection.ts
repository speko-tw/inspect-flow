import { useEffect, useRef } from 'react'

/** 公司詳情頁各區塊共用的協調參數。 */
export type SectionProps = {
  /** 目前正在修改的區塊；同一時間只開一個，頁面才不會同時出現多個主要按鈕（UDS-R23）。 */
  activeSection: string | null
  onActiveSectionChange: (section: string | null) => void
  /** 回報此區塊是否有尚未儲存的變更，供離開頁面時確認。 */
  onDirty: (dirty: boolean) => void
  /** 儲存後通知上層重新取得「作為廠商尚缺的資料」。 */
  onChanged: () => void
}

/** 區塊自己的修改狀態：自己正在修改、或被另一個區塊鎖住。 */
export function useSectionEditing(
  id: string,
  props: Pick<SectionProps, 'activeSection' | 'onActiveSectionChange'>,
) {
  const active = props.activeSection === id
  const was = useRef(false)
  useEffect(() => {
    // 結束修改（儲存或取消）後把焦點還給「修改」鈕，鍵盤使用者不必重找位置。
    if (was.current && !active)
      document
        .getElementById(`company-${id}-edit`)
        ?.focus({ preventScroll: true })
    was.current = active
  }, [active, id])
  const locked = props.activeSection !== null && !active
  return {
    active,
    locked,
    // 另一個區塊正在修改時一律拒絕，空狀態等其他入口也不能繞過鎖定。
    start: () => {
      if (!locked) props.onActiveSectionChange(id)
    },
    stop: () => props.onActiveSectionChange(null),
  }
}
