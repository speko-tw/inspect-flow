// 第一批手冊與 Q&A 的實際內容（SUP-AC14、AC18、AC19、AC21、AC22）。
//
// 驗證的是 `support/content/` 底下真正的 Markdown：建置檢查全過、章節
// 與篇數符合第一批範圍、版型符合 SUP-R22、忘記密碼的說法一致、沒有
// 聯絡資料與個資樣式、也沒有從 `docs/user-guide/` 搬運文字。

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { ROUTES } from '../../routes'
import { getContent } from './content'
import { searchContent } from './search'
import { buildContent, type RawFile } from './validate'
import type { Block, FaqItem, ManualPage } from './types'

const CONTENT_DIR = 'src/support/content'

function readFiles(dir: string, base = dir): RawFile[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return readFiles(full, base)
    return entry.name.endsWith('.md')
      ? [
          {
            path: full.slice(base.length + 1),
            text: readFileSync(full, 'utf8'),
          },
        ]
      : []
  })
}

const files = readFiles(CONTENT_DIR)
const { manual, faq } = getContent()

function h2s(blocks: Block[]): string[] {
  return blocks.flatMap((block) => (block.t === 'h2' ? [block.text] : []))
}

/** 固定段落要依序出現；段落之間可以多一節（例如「為什麼這樣設計」）。 */
function inOrder(actual: string[], required: string[]): string[] {
  let cursor = 0
  return actual.filter((heading) => {
    if (heading !== required[cursor]) return false
    cursor += 1
    return true
  })
}

/**
 * 標題以「規定的字」開頭就算（例如「典型的一天（照做就會）」對「典型的一天」），
 * 回傳依序比對上的規定段落；比對不上的就不會出現在結果裡。
 */
function inOrderByPrefix(actual: string[], required: string[]): string[] {
  const matched: string[] = []
  for (const heading of actual) {
    const next = required[matched.length]
    if (next !== undefined && heading.startsWith(next)) matched.push(next)
  }
  return matched
}

describe('SUP-AC22：實際內容通過建置檢查', () => {
  it('沒有錯誤，route 都是系統的路由樣板', () => {
    const all = Object.values(ROUTES)
    const result = buildContent(files, {
      includeDrafts: false,
      knownRoutes: all.map((route) => route.path),
      productRoutes: all
        .filter((r) => r.permission !== 'public' && !r.path.includes('*'))
        .map((r) => r.path),
    })
    expect(result.errors).toEqual([])
    // 路由對應只是警告：第一批只涵蓋任務頁。
    expect(result.warnings.length).toBeGreaterThan(0)
    expect(result.warnings.map((w) => w.file)).not.toContain('/tasks')
  })
})

describe('SUP-AC18：正式目錄範圍', () => {
  it('只列二十四篇已發布手冊與十八則 Q&A，草稿不進正式目錄', () => {
    const production = buildContent(files, { includeDrafts: false })
    expect(production.errors).toEqual([])
    expect(
      production.content.manual.map((page) => [page.section, page.slug]),
    ).toEqual([
      ['A', 'basics-overview'],
      ['A', 'basics-login'],
      ['B', 'role-field'],
      ['B', 'role-office'],
      ['B', 'role-manager'],
      ['B', 'role-viewer'],
      ['C', 'page-tasks'],
      ['C', 'page-open-sheet'],
      ['C', 'page-field-fill'],
      ['C', 'page-deficiency'],
      ['C', 'page-correct-void'],
      ['C', 'page-project-items'],
      ['C', 'page-zones-batches'],
      ['C', 'page-overview-numbers'],
      ['C', 'page-members-roles'],
      ['C', 'page-report-selection'],
      ['C', 'page-report-download'],
      ['C', 'page-close-project'],
      ['C', 'page-template-library'],
      ['C', 'page-report-templates'],
      ['C', 'page-people-companies'],
      ['C', 'page-overdue-email'],
      ['D', 'page-incoming-and-install'],
      ['D', 'terms-words'],
    ])
    expect(production.content.manual.map((page) => page.title)).toEqual([
      '認識系統：一張查驗單怎麼走完',
      '登入與第一次改密碼',
      '現場人員入門',
      '內業人員入門（專案工程師與助理）',
      '專案經理入門',
      '業主代表能看什麼',
      '我的查驗單（現場的清單）',
      '開查驗單（單張、一次多張、Excel 貼上）',
      '現場填寫（暫存、照片、不適用、不符合、同事也在填）',
      '缺失與改善',
      '更正與作廢（填錯了怎麼辦）',
      '檢查表與範本（自己建、從範本挑）',
      '位置與批次',
      '概況的數字怎麼看',
      '成員與角色：誰能做什麼',
      '報告（一）：挑查驗單、確認資料、產生預覽',
      '報告（二）：核發、送出、業主回覆、可列印、紙本退回與版次',
      '結案、封存與恢復',
      '範本庫：查看、套用與建議',
      '報告樣板：上傳、檢查與版本管理',
      '管理人員與公司',
      '逾期查驗單彙整信',
      '進料查驗與施工查驗',
      '名詞與狀態對照',
    ])
    expect(production.content.faq).toHaveLength(18)
    expect(production.content.manual.every((page) => !page.draft)).toBe(true)

    const drafts = manual.filter((page) => page.draft)
    expect(drafts).toEqual([])
    expect(
      production.content.manual.some((page) =>
        drafts.some((draft) => draft.slug === page.slug),
      ),
    ).toBe(false)
  })

  it('常用詞都在第一篇', () => {
    const text = manual[0].text
    for (const word of [
      '人員',
      '公司',
      '專案',
      '成員',
      '角色',
      '管理權',
      '查驗單',
    ]) {
      expect(text, word).toContain(word)
    }
  })

  it('登入頁與任務頁各有頁面說明對應', () => {
    expect(manual.find((p) => p.route === '/login')?.slug).toBe('basics-login')
    expect(manual.find((p) => p.route === '/sheets')?.slug).toBe('page-tasks')
  })

  it('沒有搬運 docs/user-guide 的內容', () => {
    const guide = readdirSync('../docs/user-guide')
      .filter((name) => name.endsWith('.md'))
      .map((name) => readFileSync(join('../docs/user-guide', name), 'utf8'))
      .join('\n')
    const copied: string[] = []
    for (const file of files) {
      for (const line of file.text.split('\n')) {
        const text = line.trim()
        if (text.length >= 20 && guide.includes(text)) copied.push(text)
      }
    }
    expect(copied).toEqual([])
  })
})

describe('SUP-AC19：版型（SUP-R22）', () => {
  // 0.8 起章節型頁面改成「小故事、編號步驟、為什麼這樣設計、卡住了」；
  // 角色入門固定五段（SUP-R22）；範本庫、報告樣板、人員與公司、逾期信仍是
  // 七段頁面說明；名詞頁是查表型。
  const roleSections = [
    '你是誰',
    '你能做',
    '典型的一天',
    '會用到的頁面',
    '卡住了',
  ]
  const pageSections = [
    '誰看得到',
    '怎麼進來',
    '畫面導覽',
    '可以做的事',
    '狀態與標籤',
    '常見狀況',
    '相關頁面',
  ]
  const storyPages = new Set([
    'page-tasks',
    'page-open-sheet',
    'page-field-fill',
    'page-deficiency',
    'page-correct-void',
    'page-project-items',
    'page-zones-batches',
    'page-overview-numbers',
    'page-members-roles',
    'page-report-selection',
    'page-report-download',
    'page-close-project',
  ])

  it.each(manual.filter((p) => p.section === 'B'))(
    '角色入門「$title」先有一句話，有固定五段（依序），典型的一天是編號步驟，結尾是卡住了',
    (page: ManualPage) => {
      expect(page.blocks[0].t).toBe('p')
      const headings = h2s(page.blocks)
      expect(inOrderByPrefix(headings, roleSections)).toEqual(roleSections)
      expect(headings.at(-1)).toMatch(/^卡住了/)
      const dayAt = page.blocks.findIndex(
        (b) => b.t === 'h2' && b.text.startsWith('典型的一天'),
      )
      const afterDay = page.blocks.slice(dayAt + 1)
      expect(afterDay.find((b) => b.t === 'ol' || b.t === 'h2')?.t).toBe('ol')
      expect(page.updatedFor).toMatch(/^\d+\.\d+$/)
    },
  )

  it.each(manual.filter((p) => p.section === 'C' && storyPages.has(p.slug)))(
    '章節「$title」先有一句話，有小故事、編號步驟、為什麼這樣設計與卡住了',
    (page: ManualPage) => {
      expect(page.blocks[0].t).toBe('p')
      const headings = h2s(page.blocks)
      expect(headings.some((h) => h.startsWith('小故事'))).toBe(true)
      expect(headings).toContain('為什麼這樣設計')
      expect(headings.some((h) => h.startsWith('卡住了'))).toBe(true)
      expect(page.blocks.some((b) => b.t === 'ol')).toBe(true)
      expect(page.updatedFor).toMatch(/^\d+\.\d+$/)
    },
  )

  it.each(manual.filter((p) => p.section === 'C' && !storyPages.has(p.slug)))(
    '頁面說明「$title」先有一句話，再有固定七段（依序），並標 updated_for',
    (page: ManualPage) => {
      expect(page.blocks[0].t).toBe('p')
      const headings = h2s(page.blocks)
      expect(inOrder(headings, pageSections)).toEqual(pageSections)
      expect(page.updatedFor).toMatch(/^\d+\.\d+$/)
    },
  )

  it('名詞對照頁是查表型：先有一句話，有表格，標 updated_for', () => {
    const page = manual.find((p) => p.slug === 'terms-words')!
    expect(page.blocks[0].t).toBe('p')
    expect(page.blocks.some((b) => b.t === 'table')).toBe(true)
    expect(page.updatedFor).toMatch(/^\d+\.\d+$/)
  })

  it('有 route 的頁面說明以 / 開頭且互不重複', () => {
    const pages = manual.filter((page) => page.section === 'C')
    const routes = pages
      .map((page) => page.route)
      .filter((route) => route !== null && route !== undefined)

    expect(routes).toContain('/projects/:projectId/reports')
    for (const route of routes) {
      expect(route).toEqual(expect.any(String))
      expect(route).toMatch(/^\//)
    }
    expect(new Set(routes).size).toBe(routes.length)
    expect(
      manual.find((page) => page.slug === 'page-report-download')?.route,
    ).toBeNull()
  })

  it.each(faq)(
    'Q&A「$title」先一句短答，再有編號步驟，最後連到手冊、Q&A 或支援頁',
    (item: FaqItem) => {
      expect(item.blocks[0].t).toBe('p')
      expect(item.blocks.some((b) => b.t === 'ol')).toBe(true)
      expect(item.aliases.length).toBeGreaterThan(0)
    },
  )

  it('所有頁面都有現場情境故事，沒有圖片', () => {
    for (const entry of [...manual, ...faq]) {
      const text = entry.text
      const hasStory =
        /阿成|小美|示範廠|小安|老陳|阿偉|李主任/.test(text) ||
        entry.file.includes('c-pages') ||
        entry.file.includes('d-terms')
      expect(hasStory, entry.file).toBe(true)
    }
    for (const file of files) expect(file.text).not.toMatch(/!\[/)
  })
})

describe('SUP-AC14：忘記密碼的說法一致', () => {
  const forgot = faq.find((item) => item.id === 'faq-forgot')!
  const loginPage = readFileSync('src/auth/LoginPage.tsx', 'utf8')

  it('現場故事開頭，說明系統管理員設定臨時密碼、下次登入要改密碼、勿寄給開發商', () => {
    expect(forgot.title).toContain('忘記密碼')
    const sections = forgot.blocks.filter((b) => b.t === 'h2')
    expect(sections[0]).toMatchObject({ text: '一個常見的早晨' })
    expect(forgot.text).toContain('系統管理員')
    expect(forgot.text).toContain('臨時密碼')
    expect(forgot.text).toContain('改成自己的新密碼')
    expect(forgot.text).toMatch(/開發商無法代為重設一般帳號的密碼/)
    expect(forgot.text).toContain('請不要把密碼問題寄給開發商')
  })

  it('搜尋「忘記密碼」第一筆就是這一則', () => {
    expect(searchContent(getContent(), '忘記密碼')[0]).toMatchObject({
      kind: 'faq',
      path: '/support/faq/faq-forgot',
    })
  })

  it('手冊、Q&A 與登入頁沒有預告之後會有的字樣；說法依郵件模式一致', () => {
    const forbidden = /之後(會|將)(有|提供)|將來(會|將)|敬請期待/
    for (const file of files)
      expect(file.text, file.path).not.toMatch(forbidden)
    expect(loginPage).not.toMatch(forbidden)
    // AUT-R64：Email 重設只在郵件啟用時提供；手冊要同時交代兩種做法。
    expect(forgot.text).toContain('有開啟 Email 重設')
    expect(forgot.text).toContain('沒有開啟這項功能')
    expect(loginPage).toContain('ROUTES.forgotPassword.path')
  })

  it('登入頁只保留忘記密碼與需要協助入口', () => {
    expect(loginPage).toContain('忘記密碼？')
    expect(loginPage).toContain('需要協助？')
    expect(loginPage).not.toContain('請聯絡貴公司的系統管理員')
    expect(forgot.text).toContain('找公司的聯絡窗口')
  })
})

describe('SUP-AC21：內容不含真實資料', () => {
  it('沒有聯絡資料與個資樣式', () => {
    for (const file of files) {
      // repo 公開，真實名稱不寫進測試；只擋聯絡資料與個資樣式
      expect(file.text, file.path).not.toMatch(
        /speko\.tw|@[a-z0-9-]+\.(com|tw)\b|09\d{8}/i,
      )
    }
  })
})

describe('搜尋（SUP-R23）', () => {
  it.each([
    ['標題', '登入與第一次改密碼', 'manual', '/support/manual/basics-login'],
    ['別名', '重設密碼', 'faq', '/support/faq/faq-forgot'],
    ['內文', '看全部樓層', 'manual', '/support/manual/page-tasks'],
  ])('依%s找得到', (_name, query, kind, path) => {
    const results = searchContent(getContent(), query)
    expect(results.map((r) => r.path)).toContain(path)
    expect(results.find((r) => r.path === path)?.kind).toBe(kind)
  })

  it('多個詞要同時出現，沒有結果回傳空陣列', () => {
    expect(
      searchContent(getContent(), '臨時密碼 開發商').length,
    ).toBeGreaterThan(0)
    expect(searchContent(getContent(), '忘記 不存在的詞')).toEqual([])
    expect(searchContent(getContent(), '   ')).toEqual([])
  })

  it('Q&A 優先、標題命中優先於內文命中', () => {
    const results = searchContent(getContent(), '密碼')
    const kinds = results.map((r) => r.kind)
    expect(kinds).toEqual(
      [...kinds].sort((a, b) => (a === 'faq' ? -1 : b === 'faq' ? 1 : 0)),
    )
    expect(results[0].title).toContain('忘記密碼')
  })

  it('命中內文時片段包含關鍵字', () => {
    const hit = searchContent(getContent(), '看全部樓層').find(
      (r) => r.path === '/support/manual/page-tasks',
    )
    expect(hit?.snippet).toContain('看全部樓層')
  })
})

describe('#1186：報告下載頁的查驗照片頁說明', () => {
  it('寫明分組、每頁張數、時間來源與註記續頁', () => {
    const text = manual.find(
      (page) => page.slug === 'page-report-download',
    )!.text
    for (const phrase of [
      '依項目分組',
      '每頁最多 3 張',
      '拍攝時間',
      '上傳時間',
      '（註記續）',
    ]) {
      expect(text, phrase).toContain(phrase)
    }
  })
})

describe('REL1：手冊更正流程對照實際限制', () => {
  it('區分單項更正與判錯重做，核發新版後才作廢受保護的舊單', () => {
    const page = manual.find((entry) => entry.slug === 'page-report-download')!
    expect(page.text).toContain('實測值或備註有誤')
    expect(page.text).toContain('更正這一項')
    expect(page.text).toContain('只建立新版草稿不會解除舊報告的保護')
    expect(page.text).toMatch(
      /先用「照這張再開」[\s\S]*改收新單[\s\S]*新版核發後，再作廢舊單/,
    )
    const question = faq.find((entry) => entry.id === 'faq-report-tab')!
    expect(question.text).not.toContain('判定或實測值也要改，才要作廢')
  })

  it('更正草稿沿用收錄確認基準，照片標籤與新版列印一致', () => {
    const selection = manual.find(
      (entry) => entry.slug === 'page-report-selection',
    )!
    expect(selection.text).toContain('更正已核發的報告開出的新版草稿也一樣')
    expect(selection.text).toContain('只有重新儲存收錄範圍才會更新這個基準')
    const page = manual.find((entry) => entry.slug === 'page-report-download')!
    expect(page.text).toContain('涵蓋檢查項目')
    expect(page.text).not.toContain('涵蓋項次')
  })
})

describe('REL2：報告手冊對照實際欄位與步驟', () => {
  it('列印操作、收回預填與不接受／紙本退回的必填規則正確', () => {
    const page = manual.find((entry) => entry.slug === 'page-report-download')!
    expect(page.text).toContain('按「可列印紙本送審」')
    expect(page.text).toContain('按「收回通知」，原因預填「按錯了」')
    expect(page.text).toContain('不接受時，在「原因（必填）」')
    expect(page.text).toContain('可在「業主的意見（選填）」補充意見')
    expect(page.text).not.toContain('用「按錯了」')
    const manager = manual.find((entry) => entry.slug === 'role-manager')!
    expect(manager.text).toContain('按「可列印紙本送審」')
  })

  it('確認資料頁唯讀樣板，其他選項屬於建立草稿前的步驟①', () => {
    const page = manual.find(
      (entry) => entry.slug === 'page-report-selection',
    )!
    expect(page.text).toContain('這裡只能查看名稱與版次')
    expect(page.text).toContain('步驟①尚未建立草稿時打開「其他選項」')
    expect(page.text).toContain('草稿建立後不能更換')
    const templates = manual.find(
      (entry) => entry.slug === 'page-report-templates',
    )!
    expect(templates.text).not.toContain('出新版')
  })
})
