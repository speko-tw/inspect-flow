// 載入第三方授權清單（SUP-R44）。
//
// 清單含授權全文，體積不小；用動態 import 讓它自成一個 chunk，只有
// 使用者展開「開源授權」時才下載，不拖慢支援頁首屏。

import { parseLicenseList, type LicenseList } from './data'

/** 下載並驗證清單；失敗（網路或格式）時 reject。 */
export async function loadLicenses(): Promise<LicenseList> {
  const module = await import('./third-party-licenses.json')
  return parseLicenseList(module.default)
}
