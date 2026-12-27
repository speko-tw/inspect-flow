// @vitest-environment node
// 防呆：產品程式不得直接呼叫 `crypto.randomUUID()`。
//
// 它只在安全環境（HTTPS 或 localhost）存在；區網用 HTTP 開啟時是
// `undefined`，直接呼叫會丟 TypeError，連「產生報告」這類要帶冪等鍵的
// 寫入都送不出去。一律用 `field/uploadQueue/idempotencyKey.ts` 的
// `newIdempotencyKey()`（沒有 randomUUID 時改用 getRandomValues）。

import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..')
/** 這兩支本身就是「有 randomUUID 用、沒有就退回」的實作。 */
const ALLOWED = new Set([
  'field/uploadQueue/idempotencyKey.ts',
  'field/evidence/imageEdit.ts',
])

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = join(directory, entry.name)
    if (entry.isDirectory()) return sources(file)
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\./.test(entry.name)
      ? [file]
      : []
  })
}

describe('不在產品程式直接呼叫 crypto.randomUUID()', () => {
  it('全站搜尋，只有退回實作本身可以', () => {
    const offenders = sources(SRC)
      .filter((file) => !ALLOWED.has(relative(SRC, file)))
      .filter((file) =>
        /crypto\.randomUUID\(\)/.test(readFileSync(file, 'utf8')),
      )
      .map((file) => relative(SRC, file))
    expect(offenders).toEqual([])
  })
})
