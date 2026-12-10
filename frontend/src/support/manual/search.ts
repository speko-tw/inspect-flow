// 手冊與 Q&A 的前端搜尋（SUP-R23）。
//
// 第一批是子字串比對（標題、別名、內文）：用空白分開的多個詞要同時
// 出現。Q&A 排在手冊前面；同類之中標題命中優先於別名、別名優先於
// 內文。內容在建置時就打進套件，所以索引是現成的，不需要呼叫 API。

import type { ContentSet } from './types'

/** 搜尋結果的一筆；類型用來在結果上標示「手冊」或「Q&A」。 */
export interface SupportSearchResult {
  kind: 'manual' | 'faq'
  /** 站內路徑，例如 `/support/manual/basics-login`。 */
  path: string
  title: string
  /** 命中片段，純文字。 */
  snippet: string
}

/** 把輸入拆成要比對的詞（小寫、去掉空白）。 */
export function searchTerms(query: string): string[] {
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter((term) => term !== '')
}

function snippetOf(text: string, terms: string[]): string {
  const lower = text.toLowerCase()
  const hit = terms
    .map((term) => ({ term, at: lower.indexOf(term) }))
    .filter((entry) => entry.at >= 0)
    .sort((a, b) => a.at - b.at)[0]
  if (!hit) {
    return text.length > 60 ? `${text.slice(0, 60)}…` : text
  }
  const start = Math.max(0, hit.at - 20)
  const end = Math.min(text.length, hit.at + hit.term.length + 40)
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
}

interface Candidate {
  result: SupportSearchResult
  rank: number
}

/** 在內容集合裡搜尋；沒有任何詞時回傳空陣列。 */
export function searchContent(
  content: ContentSet,
  query: string,
): SupportSearchResult[] {
  const terms = searchTerms(query)
  if (terms.length === 0) return []
  const faq: Candidate[] = []
  const manual: Candidate[] = []

  const consider = (
    list: Candidate[],
    kind: 'manual' | 'faq',
    path: string,
    title: string,
    aliases: string[],
    text: string,
  ) => {
    const inTitle = title.toLowerCase()
    const inAliases = aliases.join('\n').toLowerCase()
    const inText = text.toLowerCase()
    const everywhere = `${inTitle}\n${inAliases}\n${inText}`
    if (!terms.every((term) => everywhere.includes(term))) return
    const rank = terms.every((term) => inTitle.includes(term))
      ? 0
      : terms.every((term) => `${inTitle}\n${inAliases}`.includes(term))
        ? 1
        : 2
    list.push({
      rank,
      result: { kind, path, title, snippet: snippetOf(text, terms) },
    })
  }

  for (const item of content.faq) {
    consider(
      faq,
      'faq',
      `/support/faq/${item.id}`,
      item.title,
      item.aliases,
      item.text,
    )
  }
  for (const page of content.manual) {
    consider(
      manual,
      'manual',
      `/support/manual/${page.slug}`,
      page.title,
      [],
      page.text,
    )
  }
  // Array.prototype.sort 是穩定排序，同分維持內容檔的原始順序。
  const byRank = (a: Candidate, b: Candidate) => a.rank - b.rank
  return [...faq.sort(byRank), ...manual.sort(byRank)].map((c) => c.result)
}
