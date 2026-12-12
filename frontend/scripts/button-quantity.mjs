// @ts-check
// UDS-AC22：只報來源可證明的數量下限，動態群組不能假裝已通過矩陣。
import ts from 'typescript'

/** @typedef {'primary'|'secondary'|'text'|'danger'|'entry'} Kind */
/** @typedef {Record<Kind, number> & {visible: number}} Counts */
/** @typedef {{file:string,line:number,scope:string,counts:Counts,
 *   reason:string}} Quantity */

const rules = {
  page: { primary: 1, secondary: 2, danger: 0, entry: 0 },
  actions: {
    primary: 1,
    secondary: 2,
    text: 0,
    danger: 0,
    entry: 0,
    visible: 3,
  },
  mobile: {
    primary: 1,
    secondary: 2,
    text: 0,
    danger: 0,
    entry: 0,
    visible: 2,
  },
  row: { primary: 0, secondary: 1, text: 1, danger: 1, entry: 0, visible: 2 },
  card: { primary: 0, secondary: 1, text: 0, danger: 0, entry: 1, visible: 2 },
  photo: {
    primary: 0,
    secondary: 2,
    text: 0,
    danger: 0,
    entry: 0,
    visible: 2,
  },
}

/** @param {ts.Node} node */
function opening(node) {
  if (ts.isJsxElement(node)) return node.openingElement
  if (ts.isJsxSelfClosingElement(node)) return node
  return undefined
}

/** @param {ts.Node} node @param {string} name */
function attribute(node, name) {
  return opening(node)?.attributes.properties.find(
    (attr) => ts.isJsxAttribute(attr) && attr.name.getText() === name,
  )
}

/** @param {ts.Node} node @param {string} name */
function literal(node, name) {
  const attr = attribute(node, name)
  if (!attr || !ts.isJsxAttribute(attr)) return undefined
  if (!attr.initializer) return 'true'
  if (ts.isStringLiteral(attr.initializer)) return attr.initializer.text
  if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
    const value = attr.initializer.expression
    if (ts.isStringLiteralLike(value)) return value.text
    if (value.kind === ts.SyntaxKind.TrueKeyword) return 'true'
    if (value.kind === ts.SyntaxKind.FalseKeyword) return 'false'
  }
  return undefined
}

/** @param {ts.Node} node
 * @returns {keyof typeof rules | 'skip' | undefined}
 */
function scopeOf(node) {
  const tag = opening(node)?.tagName.getText() ?? ''
  const classes = literal(node, 'className') ?? ''
  if (tag === 'ConfirmBox' || /confirm-box|menu/.test(classes)) return 'skip'
  if (tag === 'tr') return 'row'
  if (/photo.*(?:card|actions)|(?:card|actions).*photo/.test(classes)) {
    return 'photo'
  }
  if (tag === 'Card' || /(?:^|[-\s])card(?:[-\s]|$)/.test(classes)) {
    return 'card'
  }
  if (/actions|button-row|footer/.test(classes) || tag === 'footer') {
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (ts.isFunctionDeclaration(parent) || ts.isArrowFunction(parent)) break
      const inherited = scopeOf(parent)
      if (inherited && inherited !== 'actions' && inherited !== 'mobile') {
        return inherited
      }
    }
    return /bottom|mobile/.test(classes) ? 'mobile' : 'actions'
  }
  return undefined
}

/** @param {ts.Node} node */
function buttonKind(node) {
  const tag = opening(node)?.tagName.getText() ?? ''
  const classes = literal(node, 'className') ?? ''
  if (
    !/^(?:button|Button|IconButton|FormSubmitButton)$/.test(tag) &&
    !(
      /^(?:a|Link|NavLink)$/.test(tag) &&
      (/\bbtn\b/.test(classes) || literal(node, 'role') === 'button')
    )
  ) {
    return undefined
  }
  const variant = literal(node, 'variant')
  if (variant === 'primary' || /\bbtn-primary\b/.test(classes))
    return 'primary'
  if (/destructive/.test(variant ?? '') || /\bbtn-danger/.test(classes)) {
    return 'danger'
  }
  if (variant === 'tertiary' || /\bbtn-(?:text|link)\b/.test(classes)) {
    return 'text'
  }
  if (/\bbtn-emphasis\b/.test(classes)) return 'entry'
  if (
    (attribute(node, 'variant') && !variant) ||
    (attribute(node, 'className') && !literal(node, 'className'))
  ) {
    return 'unknown'
  }
  return 'secondary'
}

/** 動態文字不是動態控制項，避免版本號與一般說明灌入待核對清單。
 * @param {ts.Node} node
 * @returns {boolean}
 */
function hasControl(node) {
  if (buttonKind(node)) return true
  return Boolean(ts.forEachChild(node, hasControl))
}

/** 頁級只分析具名元件自己的 return，不跨入回呼或把各列累加成一頁。
 * @param {ts.Node | undefined} node
 */
function componentFunction(node) {
  if (!node) return false
  if (ts.isFunctionDeclaration(node))
    return /^[A-Z]/.test(node.name?.text ?? '')
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    return (
      ts.isVariableDeclaration(node.parent) &&
      /^[A-Z]/.test(node.parent.name.getText())
    )
  }
  return false
}

/** @param {ts.Node} node */
function owner(node) {
  let parent = node.parent
  while (
    parent &&
    !(
      ts.isFunctionDeclaration(parent) ||
      ts.isArrowFunction(parent) ||
      ts.isFunctionExpression(parent)
    )
  ) {
    parent = parent.parent
  }
  return parent
}

/** 輸出矩陣候選與不確定群組，兩者均不是可見頁面的最終裁定。
 * @param {string} file
 * @param {ts.SourceFile} ast
 */
export function scanQuantity(file, ast) {
  /** @type {Quantity[]} */
  const candidates = []
  /** @type {Quantity[]} */
  const manual = []
  const seen = new Set()

  /** @param {ts.Node} root @param {keyof typeof rules} scope */
  function inspect(root, scope) {
    /** @type {Counts} */
    const counts = {
      primary: 0,
      secondary: 0,
      text: 0,
      danger: 0,
      entry: 0,
      visible: 0,
    }
    const uncertain = new Set()
    let conditionalParent = false
    for (let parent = root.parent; parent; parent = parent.parent) {
      if (literal(parent, 'hidden') === 'true') return
      if (
        ts.isJsxExpression(parent) ||
        (attribute(parent, 'hidden') && !literal(parent, 'hidden'))
      ) {
        conditionalParent = true
        uncertain.add('條件／map／動態可見性祖先')
      }
      if (ts.isFunctionDeclaration(parent) || ts.isArrowFunction(parent)) break
    }
    /** @type {number[]} */
    const positions = []
    /** @param {ts.Node} node */
    function collect(node) {
      if (node !== root && scopeOf(node)) {
        // 同一卡片／表格列的內層操作列仍屬該筆資料，不能套用較寬鬆上限。
        const sameRecord =
          scopeOf(node) === scope &&
          /^(?:card|row|photo)$/.test(scope) &&
          /actions|button-row|footer/.test(literal(node, 'className') ?? '')
        if (!sameRecord) return
      }
      if (literal(node, 'hidden') === 'true') return
      if (attribute(node, 'hidden') && !literal(node, 'hidden')) {
        uncertain.add('動態 hidden')
        return
      }
      const kind = buttonKind(node)
      if (kind) {
        positions.push(node.getStart(ast))
        if (kind === 'unknown') {
          uncertain.add('動態層級／class')
          return
        }
        counts.visible++
        counts[kind]++
        return
      }
      if (ts.isJsxExpression(node)) {
        const expression = node.expression
        if (
          expression &&
          (hasControl(expression) ||
            /\b(?:children|actions|buttons|controls|render\w*)\b/i.test(
              expression.getText(ast),
            ))
        ) {
          uncertain.add(
            /\.map\s*\(/.test(expression.getText(ast))
              ? 'map／迴圈，逐筆與整頁數量需核對'
              : '條件／動態子內容',
          )
        }
        return
      }
      if (
        ts.isFunctionDeclaration(node) ||
        ts.isArrowFunction(node) ||
        ts.isFunctionExpression(node)
      )
        return
      if (opening(node)) {
        // 不遍歷屬性中的 handler／render callback，以免把另一畫面加進本列。
        if (ts.isJsxElement(node)) node.children.forEach(collect)
      } else ts.forEachChild(node, collect)
    }
    collect(root)
    const item = {
      file,
      line: ast.getLineAndCharacterOfPosition(root.getStart(ast)).line + 1,
      scope,
      counts,
    }
    const limits = rules[scope]
    const exceeded = Object.entries(limits).filter(
      ([name, limit]) => counts[/** @type {keyof Counts} */ (name)] > limit,
    )
    const signature = scope + ':' + positions.join(',')
    if (exceeded.length && !conditionalParent && !seen.has(signature)) {
      seen.add(signature)
      candidates.push({
        ...item,
        reason: exceeded
          .map(
            ([name, limit]) =>
              `${name}=${counts[/** @type {keyof Counts} */ (name)]}>${limit}`,
          )
          .join('；'),
      })
    }
    if (uncertain.size)
      manual.push({ ...item, reason: [...uncertain].join('；') })
  }

  /** @param {ts.Node} node */
  function visit(node) {
    const scope = scopeOf(node)
    if (scope && scope !== 'skip') inspect(node, scope)
    if (
      ts.isReturnStatement(node) &&
      node.expression &&
      componentFunction(owner(node))
    )
      inspect(node.expression, 'page')
    if (
      ts.isArrowFunction(node) &&
      componentFunction(node) &&
      !ts.isBlock(node.body)
    )
      inspect(node.body, 'page')
    ts.forEachChild(node, visit)
  }
  visit(ast)
  return { candidates, manual }
}
