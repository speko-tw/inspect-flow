// @vitest-environment node
// 防呆：不得在「非同步等待之後」同步斷言焦點（#1256）。
//
// `findBy*` 在 DOM 提交時就 resolve，但焦點多半由之後的 effect 設定，
// 兩者之間有空窗；整套測試平行跑、負載高時，緊接著的
// `expect(el).toHaveFocus()` 就會偶發失敗。要驗焦點請用
// `testing/focus.ts` 的 `waitForFocus`。
//
// 這是靜態啟發式檢查，不做完整的資料流分析：只看同一個函式裡「最後一個
// 非 act 的 await，之後沒有任何 fireEvent／focus() 等同步觸發」就斷言焦點。
// 以下情況視為安全，不報：
// - 在 waitFor／waitForFocus 的 callback 裡；
// - 目標元素先由測試自己 `.focus()`，斷言的是焦點「沒被搶走」；
// - 目標是 document.body，或前一句是用 Tab 走到目標的迴圈；
// - 最後的 await 是等 focus 事件的 waitFor。
// 真的是同步移焦、或刻意驗證焦點留在原處而被誤報時，在該行上方加
// `// focus-sync: <原因>`。

import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..')
const MARKER = /focus-sync\s*:/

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

type Step = { start: number; end: number; kind: 'await' | 'act' | 'sync' }

/** 回傳違規的行號（1 起算）。 */
function findUnwaitedFocusAssertions(
  fileName: string,
  text: string,
): number[] {
  // 絕大多數測試檔沒有焦點斷言；先用文字過濾，避免整批解析在負載高時逾時。
  if (!/toHaveFocus|document\.activeElement/.test(text)) return []
  const kind = fileName.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sf = ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.Latest,
    true,
    kind,
  )
  const stepsOf = new Map<ts.Node, Step[]>()

  function steps(fn: ts.Node): Step[] {
    const cached = stepsOf.get(fn)
    if (cached) return cached
    const list: Step[] = []
    const visit = (node: ts.Node) => {
      // 巢狀函式（例如 act 內的 callback）算在外層那個 await 裡。
      if (node !== fn && isFunction(node)) return
      if (ts.isAwaitExpression(node)) {
        const code = node.expression.getText(sf)
        const act = /^(act|flushEffects|vi\.advanceTimers)/.test(code)
        list.push({
          start: node.getStart(sf),
          end: node.getEnd(),
          kind: act ? 'act' : 'await',
        })
      } else if (ts.isCallExpression(node)) {
        const callee = node.expression.getText(sf)
        if (/^fireEvent\b/.test(callee) || /\.focus$/.test(callee)) {
          list.push({
            start: node.getStart(sf),
            end: node.getEnd(),
            kind: 'sync',
          })
        }
      }
      ts.forEachChild(node, visit)
    }
    ts.forEachChild(fn, visit)
    stepsOf.set(fn, list)
    return list
  }

  const hits: number[] = []
  const visit = (node: ts.Node) => {
    const target = focusTarget(node)
    if (target && ts.isExpressionStatement(node.parent)) {
      check(node.parent, target)
    }
    ts.forEachChild(node, visit)
  }

  /** 取出 expect(X).toHaveFocus() 或 expect(document.activeElement).toBe(X) 的 X。 */
  function focusTarget(node: ts.Node): ts.Expression | null {
    if (!ts.isCallExpression(node)) return null
    const access = node.expression
    if (!ts.isPropertyAccessExpression(access)) return null
    const subject = access.expression
    if (!ts.isCallExpression(subject)) return null // `.not.` 也在這裡被排除
    if (subject.expression.getText(sf) !== 'expect') return null
    const received = subject.arguments[0]
    if (!received) return null
    if (access.name.text === 'toHaveFocus') return received
    if (
      access.name.text === 'toBe' &&
      received.getText(sf) === 'document.activeElement'
    ) {
      return node.arguments[0] ?? null
    }
    return null
  }

  function check(statement: ts.ExpressionStatement, target: ts.Expression) {
    let fn: ts.Node | undefined = statement.parent
    while (fn && !isFunction(fn)) fn = fn.parent
    if (!fn) return
    if (
      ts.isCallExpression(fn.parent) &&
      /waitFor/.test(fn.parent.expression.getText(sf))
    ) {
      return
    }
    const start = statement.getStart(sf)
    const before = steps(fn)
      .filter((step) => step.end <= start)
      .sort((a, b) => b.end - a.end)
    const last = before[0]
    if (!last || last.kind !== 'await') return

    const leading = text.slice(statement.getFullStart(), start)
    if (MARKER.test(leading)) return

    const code = target.getText(sf)
    if (code === 'document.body') return
    if (
      ts.isIdentifier(target) &&
      before.some(
        (step) =>
          step.kind === 'sync' &&
          text.slice(step.start, step.end) === `${code}.focus()`,
      )
    ) {
      return
    }
    const awaited = text.slice(last.start, last.end)
    if (/^await waitFor\b/.test(awaited) && /focus/i.test(awaited)) return
    const previous = statement.parent
    if (ts.isBlock(previous) || ts.isSourceFile(previous)) {
      const index = previous.statements.indexOf(statement)
      const sibling = previous.statements[index - 1]
      if (
        sibling &&
        ts.isForStatement(sibling) &&
        /document\.activeElement\s*===/.test(sibling.getText(sf))
      ) {
        return
      }
    }
    hits.push(sf.getLineAndCharacterOfPosition(start).line + 1)
  }

  visit(sf)
  return hits
}

describe('焦點斷言要等待（#1256）', () => {
  it('偵測得到 await 之後的同步焦點斷言，並放過安全寫法', () => {
    const bad = `
      it('x', async () => {
        fireEvent.click(button)
        expect(await screen.findByText('錯誤')).toBeVisible()
        expect(field).toHaveFocus()
      })`
    expect(findUnwaitedFocusAssertions('a.test.tsx', bad)).toEqual([5])
    const safe = [
      `it('x', async () => {
        await screen.findByText('錯誤')
        await waitForFocus(field)
      })`,
      `it('x', async () => {
        await screen.findByText('錯誤')
        await waitFor(() => expect(field).toHaveFocus())
      })`,
      `it('x', async () => {
        field.focus()
        await screen.findByText('錯誤')
        expect(field).toHaveFocus()
      })`,
      `it('x', async () => {
        await screen.findByText('錯誤')
        fireEvent.click(button)
        expect(field).toHaveFocus()
      })`,
      `it('x', async () => {
        await act(async () => {})
        expect(field).toHaveFocus()
      })`,
      `it('x', async () => {
        await screen.findByText('錯誤')
        expect(field).not.toHaveFocus()
      })`,
      `it('x', async () => {
        await screen.findByText('錯誤')
        // focus-sync: 同步移焦
        expect(field).toHaveFocus()
      })`,
    ]
    for (const code of safe) {
      expect(findUnwaitedFocusAssertions('a.test.tsx', code)).toEqual([])
    }
  })

  it('所有測試檔都沒有 await 之後的同步焦點斷言', () => {
    const offenders: string[] = []
    for (const file of testFiles(SRC)) {
      const lines = findUnwaitedFocusAssertions(
        file,
        readFileSync(file, 'utf8'),
      )
      for (const line of lines)
        offenders.push(`${relative(SRC, file)}:${line}`)
    }
    expect(
      offenders,
      '改用 waitForFocus（testing/focus.ts）；同步移焦或刻意驗證焦點留在原處' +
        '時，在該行上方加 `// focus-sync: <原因>`',
    ).toEqual([])
    // 解析整個 src 的 AST，與焦點時序無關；高負載時預設 5 秒不夠。
  }, 30_000)
})
