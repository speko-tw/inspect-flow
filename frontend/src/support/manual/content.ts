// 手冊與 Q&A 的載入（SUP-R24）：內容是 `support/content/` 底下的
// Markdown，用 Vite 的 `import.meta.glob`（`?raw`）在建置時打進前端
// 套件，隨系統版本發行，不存資料庫、不用外部 wiki。
//
// 正式建置時 `draft: true` 的檔案在 Vite 外掛（`manualDraftPlugin`）
// 就被換成空字串，連原文都不會進套件；這裡再用 `includeDrafts` 保險。
// 內容有錯代表建置檢查（`npm run check:manual`）被繞過了，直接丟錯，
// 不要在畫面上顯示半套內容。

import { buildContent, type RawFile } from './validate'
import type { ContentSet, FaqItem, ManualPage } from './types'

const CONTENT_PREFIX = '../content/'

const modules = import.meta.glob('../content/**/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

function load(): ContentSet {
  const files: RawFile[] = Object.entries(modules).map(([path, text]) => ({
    path: path.startsWith(CONTENT_PREFIX)
      ? path.slice(CONTENT_PREFIX.length)
      : path,
    text,
  }))
  const result = buildContent(files, { includeDrafts: !import.meta.env.PROD })
  if (result.errors.length > 0) {
    throw new Error(
      '手冊內容有誤：\n' +
        result.errors.map((e) => `${e.file}：${e.message}`).join('\n'),
    )
  }
  return result.content
}

let cached: ContentSet | null = null

/** 目前上線的手冊與 Q&A（第一次呼叫時才解析）。 */
export function getContent(): ContentSet {
  cached ??= load()
  return cached
}

export function findManualPage(slug: string): ManualPage | undefined {
  return getContent().manual.find((page) => page.slug === slug)
}

export function findFaq(id: string): FaqItem | undefined {
  return getContent().faq.find((item) => item.id === id)
}
