// @vitest-environment node
// 防呆：不得在「固定毫秒的真實睡眠」之後同步斷言結果（#1296）。
//
// 例如元件的計時器是 300ms，測試睡 650ms 就直接斷言網址已更新：
// 整套測試平行跑、負載高時，計時器或之後的查詢會晚於這個固定時間，
// 斷言就偶發失敗。固定睡眠只能保證「至少過了這麼久」，不能保證
// 「事情已經發生」；要驗結果請在睡眠之後用 `waitFor` 包住斷言。
//
// 這是靜態啟發式檢查：睡眠 ≥ 100ms 的 `await`（含包了
// `new Promise(... setTimeout ...)` 的同檔輔助函式，例如 `pause()`）之後、
// 下一個 `await` 之前，同一個函式裡的同步 `expect(...)` 都要不是正向斷言。
// 以下情況視為安全，不報：
// - 在 waitFor 的 callback 裡；
// - 驗證「沒發生」的否定寫法（`.not.`、`toBeNull`、`toBe(false)`、
//   `toBeUndefined`、`toHaveLength(0)`、`toEqual([])`），因為事情晚發生
//   只會讓測試漏抓、不會讓它偶發失敗。
// 斷言的是測試自己設好的狀態、不依賴計時器完成時，在該行上方加
// `// sleep-sync: <原因>`。

import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..')
const MARKER = /sleep-sync\s*:/
const MIN_SLEEP_MS = 100
const NEGATIVE =
  /\.not\.|toBeNull\(\)|toBeUndefined\(\)|toBe\(\s*false\s*,?\s*\)|toHaveLength\(\s*0\s*\)|toEqual\(\s*\[\]\s*\)/

function testFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) testFiles(path, out)
    else if (/\.test\.tsx?$/.test(entry.name)) out.push(path)
  }
  return out
}

function isFunction(node: ts.Node): node is ts.FunctionLikeDeclaration {
  return (
    ts.isArrowFunction(node) ||
    ts.isFunctionExpression(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node)
  )
}

/** 回傳違規的行號（1 起算）。 */
function findAssertionsAfterFixedSleep(
  fileName: string,
  text: string,
): number[] {
  // 沒有真實計時器的檔案佔絕大多數；先用文字過濾，避免整批解析逾時。
  if (!/setTimeout/.test(text)) return []
  const kind = fileName.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sf = ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.Latest,
    true,
    kind,
  )

  /** `new Promise(... setTimeout(x, N))` 的 N；不是這種寫法回傳 0。 */
  function sleepMs(node: ts.Node): number {
    let ms = 0
    const visit = (n: ts.Node) => {
      if (
        ts.isCallExpression(n) &&
        /^(window\.)?setTimeout$/.test(n.expression.getText(sf))
      ) {
        const delay = n.arguments[1]
        if (delay && ts.isNumericLiteral(delay)) ms = Math.max(ms, +delay.text)
      }
      ts.forEachChild(n, visit)
    }
    if (/new Promise/.test(node.getText(sf))) visit(node)
    return ms
  }

  // 同檔輔助函式：const pause = () => new Promise(... setTimeout(..., 650))
  const sleepHelpers = new Set<string>()
  const collect = (n: ts.Node) => {
    if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.initializer &&
      isFunction(n.initializer) &&
      sleepMs(n.initializer) >= MIN_SLEEP_MS
    ) {
      sleepHelpers.add(n.name.text)
    }
    ts.forEachChild(n, collect)
  }
  collect(sf)

  function isFixedSleepStatement(statement: ts.Statement): boolean {
    if (!ts.isExpressionStatement(statement)) return false
    const expr = statement.expression
    if (!ts.isAwaitExpression(expr)) return false
    const inner = expr.expression
    if (sleepMs(inner) >= MIN_SLEEP_MS) return true
    return (
      ts.isCallExpression(inner) &&
      ts.isIdentifier(inner.expression) &&
      sleepHelpers.has(inner.expression.text)
    )
  }

  function containsAwait(node: ts.Node): boolean {
    let found = false
    const visit = (n: ts.Node) => {
      if (found || isFunction(n)) return
      if (ts.isAwaitExpression(n)) found = true
      else ts.forEachChild(n, visit)
    }
    visit(node)
    return found
  }

  /** 不在巢狀函式（waitFor 的 callback 等）裡的 expect(...) 敘述。 */
  function syncExpects(statement: ts.Statement): ts.Statement[] {
    const found: ts.Statement[] = []
    const visit = (n: ts.Node) => {
      if (isFunction(n)) return
      if (
        ts.isExpressionStatement(n) &&
        /^expect(\.soft)?\(/.test(n.getText(sf))
      ) {
        found.push(n)
        return
      }
      ts.forEachChild(n, visit)
    }
    visit(statement)
    return found
  }

  const hits: number[] = []
  const scan = (statements: readonly ts.Statement[]) => {
    for (let i = 0; i < statements.length; i++) {
      if (!isFixedSleepStatement(statements[i])) continue
      for (let j = i + 1; j < statements.length; j++) {
        if (containsAwait(statements[j])) break
        for (const expectation of syncExpects(statements[j])) {
          const code = expectation.getText(sf)
          if (NEGATIVE.test(code)) continue
          const leading = text.slice(
            expectation.getFullStart(),
            expectation.getStart(sf),
          )
          if (MARKER.test(leading)) continue
          hits.push(
            sf.getLineAndCharacterOfPosition(expectation.getStart(sf)).line +
              1,
          )
        }
      }
    }
  }
  const visit = (n: ts.Node) => {
    if (ts.isBlock(n) || ts.isSourceFile(n)) scan(n.statements)
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return hits
}

describe('固定睡眠後的斷言要等待（#1296）', () => {
  it('偵測得到睡眠之後的同步正向斷言，並放過安全寫法', () => {
    const bad = `
      const pause = () => new Promise((done) => setTimeout(done, 650))
      it('x', async () => {
        await pause()
        expect(api.list).toHaveBeenLastCalledWith(1)
      })
      it('y', async () => {
        await new Promise((resolve) => setTimeout(resolve, 300))
        expect(screen.getByText('完成')).toBeVisible()
      })`
    expect(findAssertionsAfterFixedSleep('a.test.tsx', bad)).toEqual([5, 9])
    const safe = [
      `const pause = () => new Promise((done) => setTimeout(done, 650))
       it('x', async () => {
        await pause()
        await waitFor(() => expect(api.list).toHaveBeenCalled())
      })`,
      `it('x', async () => {
        await new Promise((resolve) => setTimeout(resolve, 600))
        expect(api.list).not.toHaveBeenCalled()
        expect(calls.some(isWrite)).toBe(false)
        expect(screen.queryByText('完成')).toBeNull()
      })`,
      `it('x', async () => {
        await new Promise((resolve) => setTimeout(resolve, 20))
        expect(api.list).toHaveBeenCalledTimes(1)
      })`,
      `it('x', async () => {
        await new Promise((resolve) => setTimeout(resolve, 600))
        // sleep-sync: 斷言的是測試自己設好的值
        expect(input).toHaveValue('a')
      })`,
      `it('x', async () => {
        await new Promise((resolve) => setTimeout(resolve, 600))
        await waitFor(() => expect(input).toHaveValue('a'))
        expect(input).toHaveValue('a')
      })`,
    ]
    for (const code of safe) {
      expect(findAssertionsAfterFixedSleep('a.test.tsx', code)).toEqual([])
    }
  })

  it('所有測試檔都沒有固定睡眠之後的同步正向斷言', () => {
    const offenders: string[] = []
    for (const file of testFiles(SRC)) {
      const lines = findAssertionsAfterFixedSleep(
        file,
        readFileSync(file, 'utf8'),
      )
      for (const line of lines)
        offenders.push(`${relative(SRC, file)}:${line}`)
    }
    expect(
      offenders,
      '睡眠之後改用 waitFor 包住斷言；斷言的是測試自己設好的狀態時，' +
        '在該行上方加 `// sleep-sync: <原因>`',
    ).toEqual([])
    // 解析整個 src 的 AST；高負載時預設 5 秒不夠。
  }, 30_000)
})
