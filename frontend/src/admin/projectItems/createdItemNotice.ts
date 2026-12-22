/**
 * 標亮來源：「剛新增」來自新增頁，「剛套用」來自範本套用。
 * 清單的標亮文字依來源參數化，不寫死單一說法（IP-R35）。
 */
export type HighlightSource = 'created' | 'applied'

/** 標亮文字；沒有來源時沿用既有的範本套用說法。 */
export const HIGHLIGHT_LABEL: Record<HighlightSource, string> = {
  created: '剛新增',
  applied: '剛套用',
}

/**
 * IP-R35：新增成功後 replace 回清單的一次性導覽 state。
 * 放在導覽 state 而不是網址，重新整理與返回都不會再播放一次。
 */
export type CreatedItemNotice = {
  createdItemId: string
  createdItemTitle: string
  highlightedItemIds: string[]
  highlightSource: 'created'
}

/** 從導覽 state 取出標亮來源；缺值或不認得時視為範本套用。 */
export function readHighlightSource(state: unknown): HighlightSource {
  const source = (state as { highlightSource?: unknown } | null)
    ?.highlightSource
  return source === 'created' ? 'created' : 'applied'
}

/** 從導覽 state 取出新增成功提示；形狀不符時視為沒有，避免 render 出怪字。 */
export function readCreatedItemNotice(
  state: unknown,
): Pick<CreatedItemNotice, 'createdItemId' | 'createdItemTitle'> | null {
  const value = state as Partial<CreatedItemNotice> | null
  return typeof value?.createdItemId === 'string' &&
    value.createdItemId &&
    typeof value.createdItemTitle === 'string' &&
    value.createdItemTitle
    ? {
        createdItemId: value.createdItemId,
        createdItemTitle: value.createdItemTitle,
      }
    : null
}

/** 清掉一次性提示，保留標亮欄位；離頁返回與重新整理不再播放提示。 */
export function withoutCreatedItemNotice<T extends Record<string, unknown>>(
  state: T,
): Omit<T, 'createdItemId' | 'createdItemTitle'> {
  const remaining = { ...state }
  delete remaining.createdItemId
  delete remaining.createdItemTitle
  return remaining
}
