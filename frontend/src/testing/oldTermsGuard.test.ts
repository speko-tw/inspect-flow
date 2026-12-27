import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import allowlist from './oldTermsAllowlist.json'
import { findOldTerms, OLD_TERMS } from './oldTermsScan'

/**
 * #1305 全站用語統一的守門：正式畫面文字（字串、模板字串、JSX 文字）
 * 不得再出現「任務」「查核項目」「查核項次」「項次」「查核計畫」「分區」。
 *
 * 例外有兩種，都要寫理由：
 * - 同一行加 `// old-terms-ok: 原因`（例如轉換舊來源的字串）。
 * - 列入 `oldTermsAllowlist.json`（檔案 → 數量與原因，只減不增）；
 *   那是尚待別的分支換詞的畫面，換完要立刻從清單移除。
 * 測試檔與 `src/testing/` 的假資料不算正式畫面。
 */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      return name === 'testing' ? [] : files(path)
    }
    return /\.tsx?$/.test(name) &&
      !/\.test\.tsx?$/.test(name) &&
      !name.endsWith('.d.ts')
      ? [path]
      : []
  })
}

function offenders(): Record<string, string[]> {
  const found: Record<string, string[]> = {}
  for (const file of files('src')) {
    const hits = findOldTerms(readFileSync(file, 'utf8'), file)
    if (hits.length > 0) {
      found[file.replace(/^src\//, '')] = hits.map(
        (hit) => `${hit.line}:${hit.text}`,
      )
    }
  }
  return found
}

describe('#1305 正式畫面不得再用舊詞', () => {
  it('舊詞的偵測規則本身可用', () => {
    expect(OLD_TERMS.test('你有一張任務')).toBe(true)
    expect(OLD_TERMS.test('我的查驗單')).toBe(false)
  })

  it('沒有未列入例外的舊詞（既有處只減不增）', () => {
    const found = offenders()
    const allowed = allowlist as Record<
      string,
      { count: number; reason: string }
    >
    const problems: string[] = []
    for (const [file, hits] of Object.entries(found)) {
      if (hits.length > (allowed[file]?.count ?? 0)) {
        problems.push(
          `${file} 的畫面文字還有舊詞：${hits.join('、')}。請改成新詞；` +
            '確有理由才在同一行加 old-terms-ok: 原因',
        )
      }
    }
    for (const [file, entry] of Object.entries(allowed)) {
      const now = found[file]?.length ?? 0
      if (now !== entry.count) {
        problems.push(
          `${file} 的舊詞數量與例外清單不符（清單 ${entry.count}、` +
            `實際 ${now}）；換完請同步更新 oldTermsAllowlist.json`,
        )
      }
    }
    expect(problems).toEqual([])
  })

  it('例外清單每筆都寫了原因', () => {
    for (const [file, entry] of Object.entries(
      allowlist as Record<string, { reason: string }>,
    )) {
      expect(entry.reason.trim().length, file).toBeGreaterThan(5)
    }
  })
})
