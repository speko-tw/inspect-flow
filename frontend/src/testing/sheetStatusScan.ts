import ts from 'typescript'

/**
 * #1305 查驗單狀態守門的掃描器：用 TypeScript 編譯器 API 解析原始碼，
 * 找出「頁面自己寫查驗單狀態的文字或顏色」。只在測試裡用。
 *
 * 抓三種寫法：
 * 1. 對照表：鍵是狀態碼，值是含 label／variant／tone／color 的物件，或是狀態
 *    文字、顏色字串（文字表與顏色表分開寫也算）；另外同一個物件裡既有狀態碼
 *    又有狀態文字或顏色（`{ value: 'IN_PROGRESS', label: '進行中' }`）。
 * 2. 依狀態碼回傳文字或顏色的 if／switch。
 * 3. 依狀態碼挑文字或顏色的三元運算。
 * 狀態比較後做非顯示邏輯（能不能按、要不要送出）不算。
 */
export const STATUS_CODES = new Set([
  'DRAFT',
  'PENDING',
  'IN_PROGRESS',
  'COMPLETED',
  'VOIDED',
  'DEFICIENCY_OPEN',
  'OVERDUE',
])
const DISPLAY_KEYS = new Set(['label', 'variant', 'tone', 'color'])
const VARIANTS = new Set([
  'neutral',
  'success',
  'warning',
  'danger',
  'info',
  'outline',
])
// 狀態詞本身（整句就是狀態名稱）；長句訊息不算。
const STATUS_WORD =
  /^[✓✗–\s]*(?:草稿|待填|待開始|進行中|已完成|已作廢|已取消|缺失待處理|已查完，缺失待處理|逾期(?:\s*\d+\s*天)?)$/

export interface Violation {
  line: number
  kind: 'map' | 'branch' | 'ternary' | 'option'
  text: string
}

function literalText(node: ts.Node | undefined): string | null {
  let current = node
  while (
    current &&
    (ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current) ||
      ts.isParenthesizedExpression(current))
  ) {
    current = current.expression
  }
  if (
    current &&
    (ts.isStringLiteral(current) ||
      ts.isNoSubstitutionTemplateLiteral(current))
  ) {
    return current.text
  }
  return null
}

function isDisplayText(text: string | null): boolean {
  return text !== null && (VARIANTS.has(text) || STATUS_WORD.test(text))
}

function isStatusCode(text: string | null): boolean {
  return text !== null && STATUS_CODES.has(text)
}

function propertyName(name: ts.PropertyName): string | null {
  if (
    ts.isIdentifier(name) ||
    ts.isStringLiteral(name) ||
    ts.isNoSubstitutionTemplateLiteral(name)
  ) {
    return name.text
  }
  if (ts.isComputedPropertyName(name)) return literalText(name.expression)
  return null
}

/** 這個表達式（含三元兩邊、物件）是不是一個狀態文字或顏色。 */
function yieldsDisplay(node: ts.Node | undefined): boolean {
  if (!node) return false
  if (isDisplayText(literalText(node))) return true
  let current: ts.Node = node
  while (
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isParenthesizedExpression(current)
  ) {
    current = current.expression
  }
  if (ts.isConditionalExpression(current)) {
    return yieldsDisplay(current.whenTrue) || yieldsDisplay(current.whenFalse)
  }
  if (ts.isObjectLiteralExpression(current)) {
    return current.properties.some(
      (property) =>
        ts.isPropertyAssignment(property) &&
        DISPLAY_KEYS.has(propertyName(property.name) ?? '') &&
        isDisplayText(literalText(property.initializer)),
    )
  }
  return false
}

/** 條件式裡有沒有拿狀態碼字面值做比較。 */
function mentionsStatusCode(node: ts.Node): boolean {
  let found = false
  const visit = (child: ts.Node) => {
    if (found) return
    if (
      ts.isBinaryExpression(child) &&
      [
        ts.SyntaxKind.EqualsEqualsEqualsToken,
        ts.SyntaxKind.EqualsEqualsToken,
        ts.SyntaxKind.ExclamationEqualsEqualsToken,
        ts.SyntaxKind.ExclamationEqualsToken,
      ].includes(child.operatorToken.kind) &&
      (isStatusCode(literalText(child.left)) ||
        isStatusCode(literalText(child.right)))
    ) {
      found = true
      return
    }
    ts.forEachChild(child, visit)
  }
  visit(node)
  return found
}

/** 語句區塊裡（不進入內層函式）有沒有 return／指派出狀態文字或顏色。 */
function statementsYieldDisplay(nodes: readonly ts.Node[]): boolean {
  let found = false
  const visit = (node: ts.Node) => {
    if (found) return
    if (ts.isFunctionLike(node)) return
    if (ts.isReturnStatement(node) && yieldsDisplay(node.expression)) {
      found = true
      return
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      yieldsDisplay(node.right)
    ) {
      found = true
      return
    }
    ts.forEachChild(node, visit)
  }
  nodes.forEach(visit)
  return found
}

export function findViolations(source: string, fileName: string): Violation[] {
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const file = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    kind,
  )
  const found: Violation[] = []
  const add = (node: ts.Node, type: Violation['kind']) => {
    const { line } = file.getLineAndCharacterOfPosition(node.getStart(file))
    found.push({
      line: line + 1,
      kind: type,
      text: node.getText(file).slice(0, 80),
    })
  }
  const visit = (node: ts.Node) => {
    // 1a. 鍵是狀態碼的對照表
    if (ts.isPropertyAssignment(node)) {
      const key = propertyName(node.name)
      if (isStatusCode(key)) {
        const value = literalText(node.initializer)
        if (
          value !== null
            ? isDisplayText(value)
            : yieldsDisplay(node.initializer)
        ) {
          add(node, 'map')
        }
      }
    }
    // 1b. 同一個物件裡既有狀態碼又有狀態文字或顏色
    if (ts.isObjectLiteralExpression(node)) {
      const hasCode = node.properties.some(
        (property) =>
          ts.isPropertyAssignment(property) &&
          !DISPLAY_KEYS.has(propertyName(property.name) ?? '') &&
          isStatusCode(literalText(property.initializer)),
      )
      const hasDisplay = node.properties.some(
        (property) =>
          ts.isPropertyAssignment(property) &&
          DISPLAY_KEYS.has(propertyName(property.name) ?? '') &&
          isDisplayText(literalText(property.initializer)),
      )
      if (hasCode && hasDisplay) add(node, 'option')
    }
    // 2a. if
    if (ts.isIfStatement(node) && mentionsStatusCode(node.expression)) {
      const branches = [node.thenStatement, node.elseStatement].filter(
        (branch): branch is ts.Statement => branch !== undefined,
      )
      if (statementsYieldDisplay(branches)) add(node, 'branch')
    }
    // 2b. switch：case 標籤是狀態碼
    if (ts.isCaseClause(node) && isStatusCode(literalText(node.expression))) {
      if (statementsYieldDisplay(node.statements)) add(node, 'branch')
    }
    // 3. 三元
    if (
      ts.isConditionalExpression(node) &&
      mentionsStatusCode(node.condition) &&
      (isDisplayText(literalText(node.whenTrue)) ||
        isDisplayText(literalText(node.whenFalse)))
    ) {
      add(node, 'ternary')
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}
