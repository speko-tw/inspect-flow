// 手冊與 Q&A 的載入與建置檢查（SUP-R24、R25）。
//
// 載入（`buildContent`）與建置檢查共用同一套邏輯：執行期用 Vite 的
// `import.meta.glob` 取得原始文字，`scripts/check-manual.mjs` 則從
// 檔案系統讀入，兩邊餵進同一個函式，規則不會分叉。
//
// 錯誤（`errors`）要擋 CI：檔頭欄位缺漏或型別不對、slug 與 id 不唯一
// 或格式不符、站內連結找不到目標、不支援的語法與連結。警告
// （`warnings`）不擋：需要登入的產品路由還沒有頁面說明。

import { parseFrontMatter, type FrontMatterValue } from './frontMatter'
import { blocksText, classifyHref, parseMarkdown } from './markdown'
import {
  FAQ_CATEGORIES,
  MANUAL_ROLES,
  MANUAL_SECTIONS,
  type Block,
  type ContentSet,
  type FaqCategory,
  type FaqItem,
  type Inline,
  type ManualPage,
  type ManualRole,
} from './types'

/** 一個內容檔：路徑相對於 `content/`，例如 `manual/a-start/01-x.md`。 */
export interface RawFile {
  path: string
  text: string
}

export interface Problem {
  file: string
  message: string
}

export interface BuildOptions {
  /** 開發與測試保留 `draft: true` 的頁面；正式建置要排除。 */
  includeDrafts: boolean
  /** 需要登入的產品路由樣板，用來產生「缺頁面說明」警告。 */
  productRoutes?: string[]
  /** 系統所有路由樣板；頁面的 `route` 不在其中就是拼錯，視為錯誤。 */
  knownRoutes?: string[]
  /**
   * 空檔（或全空白）視為「正式建置已排除的草稿」而略過。只有載入端在
   * 正式建置時明示開啟；建置檢查讀磁碟時必須關閉，空檔是錯誤。
   */
  allowEmpty?: boolean
}

export interface BuildResult {
  content: ContentSet
  errors: Problem[]
  warnings: Problem[]
}

const ID_PATTERN = /^[a-z0-9-]+$/
const VERSION_PATTERN = /^\d+\.\d+$/
const FILE_PATTERN = /^(\d{2})-[a-z0-9-]+\.md$/

const DRAFT_TARGET_NOTE = '（目標是草稿，不會上線）'
const MANUAL_KEYS = ['slug', 'title', 'route', 'roles', 'updated_for', 'draft']
const FAQ_KEYS = ['id', 'title', 'category', 'roles', 'aliases', 'draft']

type Data = Record<string, FrontMatterValue>

function isStringArray(
  value: FrontMatterValue | undefined,
): value is string[] {
  return Array.isArray(value)
}

/** 取必填字串欄位；不合時記錄錯誤並回傳 null。 */
function requireString(
  data: Data,
  key: string,
  fail: (message: string) => void,
  pattern?: RegExp,
  hint = '',
): string | null {
  const value = data[key]
  if (typeof value !== 'string' || value.trim() === '') {
    fail(`檔頭缺少 ${key}，或不是文字`)
    return null
  }
  if (pattern && !pattern.test(value)) {
    fail(`檔頭 ${key} 格式不符：${value}${hint}`)
    return null
  }
  return value
}

function readRoles(
  data: Data,
  fail: (message: string) => void,
): ManualRole[] | null {
  const value = data.roles
  if (!isStringArray(value) || value.length === 0) {
    fail('檔頭 roles 必須是非空陣列，例如 [all]')
    return null
  }
  const unknown = value.filter(
    (role) => !(MANUAL_ROLES as readonly string[]).includes(role),
  )
  if (unknown.length > 0) {
    fail(`檔頭 roles 有未知角色：${unknown.join('、')}`)
    return null
  }
  return value as ManualRole[]
}

function readDraft(data: Data, fail: (message: string) => void): boolean {
  if (data.draft === undefined) return false
  if (typeof data.draft !== 'boolean') {
    fail('檔頭 draft 必須是 true 或 false')
    return false
  }
  return data.draft
}

function checkUnknownKeys(
  data: Data,
  allowed: string[],
  fail: (message: string) => void,
) {
  for (const key of Object.keys(data)) {
    if (!allowed.includes(key)) fail(`檔頭有未知欄位：${key}`)
  }
}

/** 逐一走訪所有行內元素。 */
function walkInline(blocks: Block[], visit: (inline: Inline) => void) {
  const each = (items: Inline[]) => {
    for (const item of items) {
      visit(item)
      if (item.t === 'bold') each(item.children)
    }
  }
  for (const block of blocks) {
    switch (block.t) {
      case 'p':
        each(block.inline)
        break
      case 'ul':
      case 'ol':
        for (const item of block.items) each(item)
        break
      case 'table':
        for (const cell of block.head) each(cell)
        for (const row of block.rows) for (const cell of row) each(cell)
        break
      case 'callout':
        walkInline(block.blocks, visit)
        break
    }
  }
}

interface Parsed {
  kind: 'manual' | 'faq'
  file: string
  blocks: Block[]
  draft: boolean
  page?: ManualPage
  faq?: FaqItem
}

/**
 * 把原始內容檔轉成手冊與 Q&A，同時做建置檢查。
 *
 * 空檔預設是錯誤；只有 `allowEmpty`（正式建置的草稿替換）才略過。
 */
export function buildContent(
  files: RawFile[],
  options: BuildOptions,
): BuildResult {
  const errors: Problem[] = []
  const warnings: Problem[] = []
  const parsed: Parsed[] = []

  for (const file of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
    const fail = (message: string) => errors.push({ file: file.path, message })
    if (file.text.trim() === '') {
      if (!options.allowEmpty) fail('檔案是空的')
      continue
    }
    const segments = file.path.split('/')
    const name = segments[segments.length - 1]
    const order = FILE_PATTERN.exec(name)
    if (!order) {
      fail('檔名必須是「兩位數字-英文小寫與連字號.md」，例如 01-overview.md')
    }

    const front = parseFrontMatter(file.text)
    for (const message of front.errors) fail(message)
    const markdown = parseMarkdown(front.body, front.bodyStartLine)
    for (const issue of markdown.issues) {
      fail(`第 ${issue.line} 行：${issue.message}`)
    }
    if (markdown.blocks.length === 0) fail('內文是空的')
    const orderNumber = order ? Number(order[1]) : 0

    if (segments[0] === 'manual' && segments.length === 3) {
      const section = MANUAL_SECTIONS.find((item) => item.dir === segments[1])
      if (!section) {
        fail(
          `手冊資料夾必須是 ${MANUAL_SECTIONS.map((s) => s.dir).join('、')} 之一`,
        )
      }
      checkUnknownKeys(front.data, MANUAL_KEYS, fail)
      const slug = requireString(
        front.data,
        'slug',
        fail,
        ID_PATTERN,
        '（限 a-z、0-9、-）',
      )
      const title = requireString(front.data, 'title', fail)
      const roles = readRoles(front.data, fail)
      const updatedFor = requireString(
        front.data,
        'updated_for',
        fail,
        VERSION_PATTERN,
        '（例如 0.7）',
      )
      let route: string | null = null
      if (front.data.route !== undefined) {
        route = requireString(
          front.data,
          'route',
          fail,
          /^\//,
          '（要以 / 開頭）',
        )
      }
      const draft = readDraft(front.data, fail)
      const entry: Parsed = {
        kind: 'manual',
        file: file.path,
        blocks: markdown.blocks,
        draft,
      }
      if (slug && title && roles && updatedFor && section) {
        entry.page = {
          slug,
          title,
          route,
          roles,
          updatedFor,
          draft,
          section: section.key,
          order: orderNumber,
          blocks: markdown.blocks,
          text: '',
          file: file.path,
        }
      }
      parsed.push(entry)
    } else if (segments[0] === 'faq' && segments.length === 2) {
      checkUnknownKeys(front.data, FAQ_KEYS, fail)
      const id = requireString(
        front.data,
        'id',
        fail,
        ID_PATTERN,
        '（限 a-z、0-9、-）',
      )
      const title = requireString(front.data, 'title', fail)
      const category = requireString(front.data, 'category', fail)
      if (
        category &&
        !(FAQ_CATEGORIES as readonly string[]).includes(category)
      ) {
        fail(`檔頭 category 必須是：${FAQ_CATEGORIES.join('、')}`)
      }
      const roles = readRoles(front.data, fail)
      const aliases = front.data.aliases
      if (!isStringArray(aliases)) {
        fail('檔頭 aliases 必須是陣列（可以是空的 []）')
      }
      const draft = readDraft(front.data, fail)
      const entry: Parsed = {
        kind: 'faq',
        file: file.path,
        blocks: markdown.blocks,
        draft,
      }
      if (
        id &&
        title &&
        category &&
        (FAQ_CATEGORIES as readonly string[]).includes(category) &&
        roles &&
        isStringArray(aliases)
      ) {
        entry.faq = {
          id,
          title,
          category: category as FaqCategory,
          roles,
          aliases,
          draft,
          blocks: markdown.blocks,
          text: '',
          file: file.path,
        }
      }
      parsed.push(entry)
    } else {
      fail('內容檔必須放在 manual/<章節資料夾>/ 或 faq/ 底下')
    }
  }

  // slug、id 與 route 唯一。
  const seen = new Map<string, string>()
  const unique = (key: string, label: string, file: string) => {
    const previous = seen.get(key)
    if (previous) {
      errors.push({
        file,
        message: `${label}重複，另一個檔案是 ${previous}`,
      })
    } else {
      seen.set(key, file)
    }
  }
  for (const entry of parsed) {
    if (entry.page) {
      unique(
        `slug:${entry.page.slug}`,
        `slug「${entry.page.slug}」`,
        entry.file,
      )
      if (entry.page.route) {
        unique(
          `route:${entry.page.route}`,
          `route「${entry.page.route}」`,
          entry.file,
        )
      }
    }
    if (entry.faq) {
      unique(`faq:${entry.faq.id}`, `Q&A id「${entry.faq.id}」`, entry.file)
    }
  }

  // 站內連結：目標必須存在於會上線的內容（草稿頁可連到其他草稿）。
  const all = parsed.filter((entry) => entry.page || entry.faq)
  const publishedPages = new Map(
    all
      .filter((entry) => entry.page && !entry.draft)
      .map((entry) => [entry.page!.slug, entry.page!]),
  )
  const publishedFaq = new Map(
    all
      .filter((entry) => entry.faq && !entry.draft)
      .map((entry) => [entry.faq!.id, entry.faq!]),
  )
  const draftPages = new Set(
    all.filter((entry) => entry.page && entry.draft).map((e) => e.page!.slug),
  )
  const draftFaq = new Set(
    all.filter((entry) => entry.faq && entry.draft).map((e) => e.faq!.id),
  )

  for (const entry of all) {
    const fail = (message: string) =>
      errors.push({ file: entry.file, message })
    walkInline(entry.blocks, (inline) => {
      if (inline.t === 'page') {
        const target = publishedPages.get(inline.slug)
        if (target) {
          inline.label ??= target.title
        } else if (!(entry.draft && draftPages.has(inline.slug))) {
          fail(
            `站內連結找不到手冊頁：[[${inline.slug}]]` +
              (draftPages.has(inline.slug) ? DRAFT_TARGET_NOTE : ''),
          )
          inline.label ??= inline.slug
        }
      } else if (inline.t === 'faq') {
        const target = publishedFaq.get(inline.id)
        if (target) {
          inline.label ??= target.title
        } else if (!(entry.draft && draftFaq.has(inline.id))) {
          fail(
            `站內連結找不到 Q&A：[[faq:${inline.id}]]` +
              (draftFaq.has(inline.id) ? DRAFT_TARGET_NOTE : ''),
          )
          inline.label ??= inline.id
        }
      } else if (inline.t === 'link') {
        const href = classifyHref(inline.href)
        if (href.kind === 'blocked') {
          fail(
            `連結網址不在白名單（只收 /support 站內路徑與 https）：${inline.href}`,
          )
        } else if (href.kind === 'internal') {
          const match = /^\/support\/(manual|faq)\/([a-z0-9-]+)$/.exec(
            href.pathname,
          )
          if (match?.[1] === 'manual' && !publishedPages.has(match[2])) {
            fail(
              `站內連結找不到手冊頁：${inline.href}` +
                (draftPages.has(match[2]) ? DRAFT_TARGET_NOTE : ''),
            )
          } else if (match?.[1] === 'faq' && !publishedFaq.has(match[2])) {
            fail(
              `站內連結找不到 Q&A：${inline.href}` +
                (draftFaq.has(match[2]) ? DRAFT_TARGET_NOTE : ''),
            )
          } else if (
            href.hash !== '' &&
            href.pathname === '/support' &&
            !['#contact', '#help', '#report'].includes(href.hash)
          ) {
            fail(`支援頁沒有這個錨點：${inline.href}`)
          }
        }
      }
    })
  }

  // 路由對應：只警告，不擋。
  const covered = new Set(
    [...publishedPages.values()].map((page) => page.route).filter(Boolean),
  )
  for (const route of options.productRoutes ?? []) {
    if (!covered.has(route)) {
      warnings.push({ file: route, message: '這條路由還沒有頁面說明' })
    }
  }
  if (options.knownRoutes) {
    for (const page of publishedPages.values()) {
      if (page.route && !options.knownRoutes.includes(page.route)) {
        errors.push({
          file: page.file,
          message: `route「${page.route}」不是系統的路由樣板（可能拼錯）`,
        })
      }
    }
  }

  const included = (entry: Parsed) => options.includeDrafts || !entry.draft
  const manual = all
    .filter((entry) => entry.page && included(entry))
    .map((entry) => entry.page!)
    .sort(
      (a, b) =>
        a.section.localeCompare(b.section) ||
        a.order - b.order ||
        a.slug.localeCompare(b.slug),
    )
  const faq = all
    .filter((entry) => entry.faq && included(entry))
    .map((entry) => entry.faq!)
  for (const page of manual) page.text = blocksText(page.blocks)
  for (const item of faq) item.text = blocksText(item.blocks)
  return { content: { manual, faq }, errors, warnings }
}
