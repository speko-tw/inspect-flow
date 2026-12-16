// 第三方開源授權清單的資料形狀、驗證與搜尋（SUP-R44）。
//
// 清單由 `scripts/licenses.py` 在建置前從鎖定檔與已安裝套件產生，
// 不手寫；檔案內容仍當不可信輸入：只認白名單欄位，連結只收 https，
// 授權全文一律當純文字渲染（SUP-R12）。

/** 套件來源：前端 npm 或後端 Python。 */
export type LicenseEcosystem = 'npm' | 'python'

export interface LicensePackage {
  ecosystem: LicenseEcosystem
  name: string
  version: string
  /** SPDX 識別字或套件自述的授權名稱，例如 `MIT`。 */
  license: string
  /** 專案首頁或原始碼網址；沒有可用的 https 網址時是 `null`。 */
  url: string | null
  /** 授權全文，依產生器的順序；同內容的全文在清單中共用一份。 */
  texts: string[]
}

export interface LicenseList {
  packages: LicensePackage[]
}

/** 目前讀得懂的檔案格式版本；與 `scripts/licenses.py` 同步。 */
export const LICENSE_SCHEMA_VERSION = 1

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function httpsUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    return new URL(value).protocol === 'https:' ? value : null
  } catch {
    return null
  }
}

/**
 * 驗證並展開產生器的輸出（全文以 id 共用）。
 * 格式不符時丟出錯誤，由呼叫端顯示載入失敗。
 */
export function parseLicenseList(raw: unknown): LicenseList {
  if (!isRecord(raw) || raw.schema_version !== LICENSE_SCHEMA_VERSION) {
    throw new Error('授權清單的格式版本不符')
  }
  const store = raw.texts
  if (!isRecord(store) || !Array.isArray(raw.packages)) {
    throw new Error('授權清單缺少欄位')
  }
  const packages = raw.packages.map((item): LicensePackage => {
    if (!isRecord(item)) throw new Error('授權清單的套件格式不符')
    const { ecosystem, name, version, license, texts } = item
    if (
      (ecosystem !== 'npm' && ecosystem !== 'python') ||
      typeof name !== 'string' ||
      typeof version !== 'string' ||
      typeof license !== 'string' ||
      !Array.isArray(texts)
    ) {
      throw new Error('授權清單的套件欄位不符')
    }
    return {
      ecosystem,
      name,
      version,
      license,
      url: httpsUrl(item.url),
      texts: texts.map((id) => {
        const text = typeof id === 'string' ? store[id] : undefined
        if (typeof text !== 'string') throw new Error('授權全文找不到')
        return text
      }),
    }
  })
  return { packages }
}

/** 篩選條件：來源與關鍵字（比對套件名與授權名稱，不分大小寫）。 */
export function filterPackages(
  packages: readonly LicensePackage[],
  ecosystem: LicenseEcosystem | 'all',
  query: string,
): LicensePackage[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  return packages.filter((item) => {
    if (ecosystem !== 'all' && item.ecosystem !== ecosystem) return false
    const haystack = `${item.name} ${item.license}`.toLowerCase()
    return terms.every((term) => haystack.includes(term))
  })
}

/** 各授權名稱的套件數，多的在前；同數量照名稱排序。 */
export function licenseCounts(
  packages: readonly LicensePackage[],
): Array<{ license: string; count: number }> {
  const counts = new Map<string, number>()
  for (const item of packages) {
    counts.set(item.license, (counts.get(item.license) ?? 0) + 1)
  }
  return [...counts]
    .map(([license, count]) => ({ license, count }))
    .sort((a, b) => b.count - a.count || a.license.localeCompare(b.license))
}
