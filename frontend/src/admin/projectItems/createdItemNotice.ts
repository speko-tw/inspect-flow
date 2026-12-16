/**
 * IP-R34：新增成功後帶到項目詳情的一次性提示。
 * 放在導覽 state 而不是網址，重新整理與返回都不會再播放一次。
 */
export type CreatedItemNotice = {
  createdItemTitle: string
}

/** 從導覽 state 取出提示；形狀不符時視為沒有，避免 render 出怪字。 */
export function readCreatedItemNotice(
  state: unknown,
): CreatedItemNotice | null {
  const title = (state as Partial<CreatedItemNotice> | null)?.createdItemTitle
  return typeof title === 'string' && title
    ? { createdItemTitle: title }
    : null
}
