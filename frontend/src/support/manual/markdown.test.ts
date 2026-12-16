import { describe, expect, it } from 'vitest'

import {
  blocksText,
  classifyHref,
  inlineText,
  parseMarkdown,
} from './markdown'

function messages(source: string) {
  return parseMarkdown(source).issues.map((issue) => issue.message)
}

describe('parseMarkdown 語法子集（SUP-R24）', () => {
  it('解析標題、段落、清單、表格與提示框', () => {
    const { blocks, issues } = parseMarkdown(
      [
        '## 第一節',
        '',
        '一行**粗體**與[[basics-login]]。',
        '接續的一行',
        '',
        '1. 步驟一',
        '   接續說明',
        '2. 步驟二',
        '',
        '- 項目甲',
        '- 項目乙',
        '',
        '| 詞 | 說明 |',
        '|---|---|',
        '| 帳號 | 登入用 |',
        '',
        ':::tip',
        '小提醒內容',
        ':::',
        '',
        '### 小節',
      ].join('\n'),
    )
    expect(issues).toEqual([])
    expect(blocks.map((block) => block.t)).toEqual([
      'h2',
      'p',
      'ol',
      'ul',
      'table',
      'callout',
      'h3',
    ])
    expect(blocks[0]).toMatchObject({ id: 'section-1', text: '第一節' })
    expect(blocks[6]).toMatchObject({ id: 'section-2' })
    const paragraph = blocks[1]
    expect(paragraph.t === 'p' && inlineText(paragraph.inline)).toBe(
      '一行粗體與。接續的一行',
    )
    const ordered = blocks[2]
    expect(ordered.t === 'ol' && ordered.items).toHaveLength(2)
    expect(ordered.t === 'ol' && inlineText(ordered.items[0])).toBe(
      '步驟一接續說明',
    )
    expect(blocksText(blocks)).toContain('登入用')
  })

  it('中文換行不補空白，英文換行補空白', () => {
    const paragraph = parseMarkdown('中文一行\n中文二行\nabc\ndef').blocks[0]
    expect(paragraph.t === 'p' && inlineText(paragraph.inline)).toBe(
      '中文一行中文二行 abc def',
    )
  })

  it('[[slug|文字]] 與 [[faq:id]] 解析成站內連結', () => {
    const paragraph = parseMarkdown('[[a-b|顯示]] 和 [[faq:q-1]]').blocks[0]
    expect(paragraph.t === 'p' && paragraph.inline).toEqual([
      { t: 'page', slug: 'a-b', label: '顯示' },
      { t: 'text', text: ' 和 ' },
      { t: 'faq', id: 'q-1', label: null },
    ])
  })

  it.each([
    ['原始 HTML', '<script>alert(1)</script>', '原始 HTML'],
    ['行內 HTML', '你好 <b>粗</b>', '原始 HTML'],
    ['圖片', '![圖](https://example.test/a.png)', '圖片'],
    ['一級標題', '# 標題', '二、三級'],
    ['四級標題', '#### 標題', '二、三級'],
    ['巢狀清單', '- 甲\n  - 乙', '巢狀'],
    ['未結尾的提示框', ':::tip\n內容', '沒有結尾'],
    ['未知提示框', ':::note\n內容\n:::', '不支援的區塊'],
    ['沒有分隔線的表格', '| a | b |\n| c | d |', '分隔線'],
    ['欄數不符的表格', '| a | b |\n|---|---|\n| c |', '欄數'],
    ['沒結尾的粗體', '一句**沒結尾', '沒有正確結尾'],
  ])('%s 列為問題', (_name, source, expected) => {
    expect(messages(source).join('|')).toContain(expected)
  })

  it('問題帶行號', () => {
    expect(parseMarkdown('正常\n\n<div>', 5).issues[0].line).toBe(7)
  })

  // 審查 A1：以前 `::: tip` 會讓段落分支一行都不吃，解析器無窮迴圈。
  // 同步迴圈無法被 vitest 的逾時中斷，所以這裡的保證是「會回傳」。
  it.each([
    ['::: tip\n內容\n:::', 1],
    [':::tip 標題\n內容\n:::', 1],
    [':::\n內容\n:::', 1],
    [':::tip\n::: warn\n內容\n:::', 1],
  ])('不合法的 ::: 寫法回報問題而不卡死：%j', (source, line) => {
    const result = parseMarkdown(source)
    expect(result.issues.length).toBeGreaterThan(0)
    expect(result.issues.some((issue) => issue.line >= line)).toBe(true)
    expect(result.issues.some((issue) => issue.message.includes(':::'))).toBe(
      true,
    )
  })

  it.each([
    ['這是 *斜體* 字', '斜體'],
    ['請輸入 `abc` 之後', '反引號'],
    ['> 引用的話', '引用'],
    ['段落\n\n---\n\n下一段', '分隔線'],
    ['## 標題含 **粗體**', '標題'],
    ['## 標題含 [[overview]]', '標題'],
    ['這是 ~~刪除~~ 字', '刪除線'],
  ])('不支援的語法由檢查報錯而不是變字面：%j', (source, keyword) => {
    const { issues } = parseMarkdown(source)
    expect(issues.some((issue) => issue.message.includes(keyword))).toBe(true)
  })

  it('算式裡的星號與底線不誤判', () => {
    expect(parseMarkdown('3 * 4 = 12，my_var_name').issues).toEqual([])
  })

  it('合法的提示框仍可解析', () => {
    const result = parseMarkdown(':::tip\n內容\n:::')
    expect(result.issues).toEqual([])
    expect(result.blocks[0]).toMatchObject({ t: 'callout', kind: 'tip' })
  })
})

describe('classifyHref 白名單（SUP-R12、AC21）', () => {
  it.each([
    ['/support', '/support', ''],
    ['/support#contact', '/support', '#contact'],
    ['/support/manual', '/support/manual', ''],
    ['/support/manual/basics-login', '/support/manual/basics-login', ''],
    ['/support/faq/faq-forgot#a', '/support/faq/faq-forgot', '#a'],
  ])('站內路徑 %s 放行', (href, pathname, hash) => {
    expect(classifyHref(href)).toEqual({ kind: 'internal', pathname, hash })
  })

  it('https 放行並正規化', () => {
    expect(classifyHref('https://example.test/a')).toEqual({
      kind: 'external',
      href: 'https://example.test/a',
    })
  })

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:text/html,<script>1</script>',
    'http://example.test',
    'mailto:a@example.test',
    'tel:0212345678',
    '//example.test',
    '/login',
    '/support/../login',
    '/support/manual/Bad_Slug',
    'support/manual',
    'https://user:pw@example.test',
    '',
  ])('封鎖 %s', (href) => {
    expect(classifyHref(href)).toEqual({ kind: 'blocked' })
  })
})
