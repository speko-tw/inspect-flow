import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

import policies from './feedbackPolicies.json'

/** UDS-R18：逐節點審核例外；新頁面與 helper 的裸回饋都須明確裁定。 */
function feedbackNodes(source: string) {
  const ast = ts.createSourceFile(
    'page.tsx',
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  )
  const nodes: string[] = []
  const shared = new Set(['Notice', 'FormError', 'FieldError'])
  for (const statement of ast.statements) {
    if (!ts.isImportDeclaration(statement)) continue
    const imports = statement.importClause?.namedBindings
    if (!imports || !ts.isNamedImports(imports)) continue
    if (
      !/ui\/Notice|\.\/Notice/.test(statement.moduleSpecifier.getText(ast))
    ) {
      continue
    }
    for (const item of imports.elements) {
      if ((item.propertyName ?? item.name).text === 'Notice') {
        shared.add(item.name.text)
      }
    }
  }
  function visit(node: ts.Node) {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node
      const name = opening.tagName.getText(ast)
      const feedback = opening.attributes.properties.some((attribute) => {
        if (!ts.isJsxAttribute(attribute)) return false
        const value = attribute.initializer?.getText(ast) ?? ''
        return (
          attribute.name.getText(ast) === 'aria-live' ||
          (attribute.name.getText(ast) === 'role' &&
            /['"](?:alert|status)['"]/.test(value)) ||
          (attribute.name.getText(ast) === 'className' &&
            /notice-(?:success|error|info|warning)/.test(value))
        )
      })
      if (feedback && !shared.has(name)) {
        nodes.push(node.getText(ast).replace(/\s+/g, ' ').trim())
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(ast)
  return nodes
}

/** 使用整個節點內容識別例外，新增同檔訊息不能繼承既有例外。 */
function signature(text: string) {
  let hash = 2166136261
  for (const character of text) {
    hash ^= character.charCodeAt(0)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16)
}

function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = join(directory, entry.name)
    return entry.isDirectory()
      ? files(file)
      : file.endsWith('.tsx') && !file.includes('.test.')
        ? [file]
        : []
  })
}

describe('UDS-R18 全站回饋接線防漏', () => {
  it('新頁面、helper、動態 tag 與只有樣式的回饋都會被抓到', () => {
    for (const source of [
      'const Page = () => <p role="status">已儲存</p>',
      'function result() { return <p className="notice-success">已儲存</p> }',
      'const Tag = "p"; const Page = () => <Tag role="alert">失敗</Tag>',
    ]) {
      expect(feedbackNodes(source)).toHaveLength(1)
      expect(
        policies.some(
          (entry) =>
            entry.file === 'new/Page.tsx' &&
            entry.signature === signature(feedbackNodes(source)[0]),
        ),
      ).toBe(false)
    }
    expect(
      feedbackNodes(
        'import { Notice as Result } from "../ui/Notice";' +
          'const Page = () => <Result>已儲存</Result>',
      ),
    ).toEqual([])
  })

  it('已接 hook 的同頁新增裸回饋仍需獨立例外', () => {
    const file = 'auth/AppearanceSettings.tsx'
    const source =
      readFileSync(`src/${file}`, 'utf8') +
      'const Missed = () => <p role="status">新增動作已儲存</p>'
    const unknown = feedbackNodes(source).filter(
      (text) =>
        !policies.some(
          (entry) =>
            entry.file === file && entry.signature === signature(text),
        ),
    )
    expect(unknown).toHaveLength(1)
    expect(unknown[0]).toContain('新增動作已儲存')
  })

  it('所有裸 live region 與 notice 樣式節點皆有逐節點例外理由', () => {
    const missing: string[] = []
    const remaining = [...policies]
    for (const file of files('src')) {
      for (const text of feedbackNodes(readFileSync(file, 'utf8'))) {
        const index = remaining.findIndex(
          (entry) =>
            entry.file === relative('src', file) &&
            entry.signature === signature(text),
        )
        const policy = index < 0 ? undefined : remaining.splice(index, 1)[0]
        if (!policy?.reason || policy.reason === 'REVIEW') {
          missing.push(`${file}: ${text.slice(0, 160)}`)
        }
      }
    }
    expect(missing).toEqual([])
  })
})
