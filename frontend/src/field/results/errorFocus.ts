/** 依 `data-error-path` 找出畫面上對應的欄位。 */
export function findErrorField(path: string): HTMLElement | null {
  return (
    Array.from(
      document.querySelectorAll<HTMLElement>('[data-error-path]'),
    ).find((field) => field.dataset.errorPath === path) ?? null
  )
}

/**
 * CMV-AC27：多欄同時出錯時聚焦「畫面上第一個」錯誤欄位。
 * 伺服器回傳 fields 的順序不等於畫面順序，所以不能取陣列第一筆，
 * 要依 DOM 順序在出錯欄位中挑最前面的。
 */
export function findFirstErrorField(paths: string[]): HTMLElement | null {
  const wanted = new Set(paths)
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>('[data-error-path]'),
  ).filter((field) => wanted.has(field.dataset.errorPath ?? ''))
  // 群組與子欄位同時出錯時，聚焦具體欄位；群組只當無法定位的退路。
  return (
    candidates.find(
      (field) =>
        !candidates.some((other) => other !== field && field.contains(other)),
    ) ?? null
  )
}
