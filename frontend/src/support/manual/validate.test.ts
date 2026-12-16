// 建置檢查（SUP-AC22）：故意製造的壞資料要讓檢查失敗並指出檔案；
// 草稿不進正式建置；缺頁面說明的路由只警告。

import { describe, expect, it } from 'vitest'

import { buildContent, type RawFile } from './validate'

function page(
  slug: string,
  extra: {
    title?: string
    front?: string[]
    body?: string
    path?: string
    omit?: string[]
  } = {},
): RawFile {
  const front = [
    `slug: ${slug}`,
    `title: ${extra.title ?? '標題'}`,
    'roles: [all]',
    'updated_for: 0.7',
  ]
    .filter((line) => !(extra.omit ?? []).some((key) => line.startsWith(key)))
    .concat(extra.front ?? [])
  return {
    path: extra.path ?? `manual/a-start/01-${slug}.md`,
    text: `---\n${front.join('\n')}\n---\n${extra.body ?? '內文。'}\n`,
  }
}

function faq(id: string, extra: { front?: string[]; body?: string } = {}) {
  return {
    path: `faq/01-${id}.md`,
    text: `---\nid: ${id}\ntitle: 問題\ncategory: 登入與密碼\nroles: [all]\naliases: []\n${(extra.front ?? []).join('\n')}\n---\n${extra.body ?? '短答。'}\n`,
  }
}

const OPTIONS = { includeDrafts: false } as const

function errorsOf(files: RawFile[]) {
  return buildContent(files, OPTIONS).errors
}

describe('buildContent 檢查（SUP-R25）', () => {
  it('合法的內容沒有錯誤，並依章節與檔名順序排列', () => {
    const result = buildContent(
      [
        page('b', { path: 'manual/a-start/02-b.md' }),
        page('a', { path: 'manual/a-start/01-a.md' }),
        page('r', { path: 'manual/b-roles/01-r.md' }),
        faq('q1'),
      ],
      OPTIONS,
    )
    expect(result.errors).toEqual([])
    expect(result.content.manual.map((p) => [p.section, p.slug])).toEqual([
      ['A', 'a'],
      ['A', 'b'],
      ['B', 'r'],
    ])
    expect(result.content.faq.map((q) => q.id)).toEqual(['q1'])
  })

  it.each([
    ['缺 slug', page('x', { omit: ['slug'] }), '缺少 slug'],
    ['缺 title', page('x', { omit: ['title'] }), '缺少 title'],
    ['缺 roles', page('x', { omit: ['roles'] }), 'roles'],
    ['缺 updated_for', page('x', { omit: ['updated_for'] }), 'updated_for'],
    [
      'updated_for 格式不符',
      page('x', { omit: ['updated_for'], front: ['updated_for: v7'] }),
      'updated_for 格式不符',
    ],
    [
      'roles 有未知角色',
      page('x', { omit: ['roles'], front: ['roles: [boss]'] }),
      '未知角色',
    ],
    ['draft 型別不對', page('x', { front: ['draft: yes'] }), 'draft'],
    ['未知欄位', page('x', { front: ['colour: red'] }), '未知欄位'],
    ['slug 含大寫', page('Bad-Slug'), 'slug 格式不符'],
    ['slug 含空白', page('bad slug'), 'slug 格式不符'],
    [
      '檔名沒有數字前綴',
      page('x', { path: 'manual/a-start/x.md' }),
      '檔名必須',
    ],
    [
      '未知章節資料夾',
      page('x', { path: 'manual/z-other/01-x.md' }),
      '手冊資料夾',
    ],
    ['內容放錯位置', page('x', { path: 'other/01-x.md' }), '必須放在'],
    ['內文是空的', page('x', { body: '' }), '內文是空的'],
  ])('%s 讓檢查失敗並指出檔案', (_name, file, expected) => {
    const errors = errorsOf([file])
    expect(errors.map((e) => e.message).join('|')).toContain(expected)
    expect(errors.every((e) => e.file === file.path)).toBe(true)
  })

  it('slug 重複時指出另一個檔案', () => {
    const errors = errorsOf([
      page('same', { path: 'manual/a-start/01-same.md' }),
      page('same', { path: 'manual/a-start/02-same.md' }),
    ])
    expect(errors).toHaveLength(1)
    expect(errors[0].message).toContain('重複')
    expect(errors[0].message).toContain('01-same.md')
  })

  it('Q&A 的 id 與 category 要合規，id 重複也會擋', () => {
    expect(
      errorsOf([faq('Bad_Id')])
        .map((e) => e.message)
        .join('|'),
    ).toContain('id 格式不符')
    const wrongCategory = {
      path: 'faq/01-x.md',
      text: '---\nid: x\ntitle: 問\ncategory: 其他\nroles: [all]\naliases: []\n---\n答。\n',
    }
    expect(errorsOf([wrongCategory])[0].message).toContain('category')
    const noAliases = {
      path: 'faq/01-y.md',
      text: '---\nid: y\ntitle: 問\ncategory: 登入與密碼\nroles: [all]\n---\n答。\n',
    }
    expect(errorsOf([noAliases])[0].message).toContain('aliases')
    expect(
      errorsOf([faq('dup'), { ...faq('dup'), path: 'faq/02-dup.md' }])[0]
        .message,
    ).toContain('重複')
  })

  it('站內連結指向不存在的頁面或 Q&A 時失敗', () => {
    const errors = errorsOf([
      page('a', {
        body: '看[[missing]]、[[faq:nope]]，還有[壞連結](/support/manual/ghost)。',
      }),
    ])
    expect(errors.map((e) => e.message)).toEqual([
      expect.stringContaining('[[missing]]'),
      expect.stringContaining('[[faq:nope]]'),
      expect.stringContaining('/support/manual/ghost'),
    ])
  })

  it('有效的站內連結通過，並補上目標標題當顯示文字', () => {
    const result = buildContent(
      [
        page('a', { body: '看[[b]]與[[faq:q1]]。' }),
        page('b', { title: '第二頁', path: 'manual/a-start/02-b.md' }),
        faq('q1'),
      ],
      OPTIONS,
    )
    expect(result.errors).toEqual([])
    expect(result.content.manual[0].text).toContain('第二頁')
    expect(result.content.manual[0].text).toContain('問題')
  })

  it('非白名單連結、原始 HTML 與不支援的語法都失敗', () => {
    const errors = errorsOf([
      page('a', {
        body: '[點我](javascript:alert(1))\n\n<script>alert(1)</script>\n\n![圖](x.png)',
      }),
    ])
    const text = errors.map((e) => e.message).join('|')
    expect(text).toContain('不在白名單')
    expect(text).toContain('原始 HTML')
    expect(text).toContain('圖片')
  })

  it('支援頁錨點只能是 #contact、#help、#report', () => {
    expect(
      errorsOf([page('a', { body: '[窗口](/support#contact)' })]),
    ).toEqual([])
    expect(
      errorsOf([page('a', { body: '[壞](/support#nowhere)' })])[0].message,
    ).toContain('錨點')
  })

  it('route 重複、或不是系統路由樣板時失敗', () => {
    const duplicated = errorsOf([
      page('a', { front: ['route: /tasks'] }),
      page('b', { front: ['route: /tasks'], path: 'manual/a-start/02-b.md' }),
    ])
    expect(duplicated[0].message).toContain('route「/tasks」重複')
    const typo = buildContent([page('a', { front: ['route: /taks'] })], {
      ...OPTIONS,
      knownRoutes: ['/tasks'],
    })
    expect(typo.errors[0].message).toContain('不是系統的路由樣板')
  })
})

describe('draft 與路由對應', () => {
  const files = [
    page('live'),
    page('hidden', {
      front: ['draft: true'],
      path: 'manual/a-start/02-hidden.md',
    }),
  ]

  it('正式建置排除 draft，開發與測試可保留', () => {
    expect(
      buildContent(files, OPTIONS).content.manual.map((p) => p.slug),
    ).toEqual(['live'])
    expect(
      buildContent(files, { includeDrafts: true }).content.manual.map(
        (p) => p.slug,
      ),
    ).toEqual(['live', 'hidden'])
  })

  it('明示 allowEmpty 時，已排除的草稿（空字串）直接略過', () => {
    const result = buildContent(
      [page('live'), { path: 'manual/a-start/02-x.md', text: '' }],
      { ...OPTIONS, allowEmpty: true },
    )
    expect(result.errors).toEqual([])
    expect(result.content.manual).toHaveLength(1)
  })

  // 審查 A2：磁碟上的空檔不能被當成草稿默默吃掉。
  it.each(['', '   \n\n  '])('預設空檔是錯誤：%j', (text) => {
    const errors = errorsOf([
      page('live'),
      { path: 'manual/a-start/02-x.md', text },
    ])
    expect(errors).toEqual([
      { file: 'manual/a-start/02-x.md', message: '檔案是空的' },
    ])
  })

  it('連到草稿的錯誤訊息說明目標是草稿', () => {
    const draft = page('hidden', {
      front: ['draft: true'],
      path: 'manual/a-start/02-hidden.md',
    })
    const bracket = errorsOf([page('live', { body: '[[hidden]]' }), draft])
    expect(bracket[0].message).toContain('目標是草稿，不會上線')
    const href = errorsOf([
      page('live', { body: '[看這裡](/support/manual/hidden)' }),
      draft,
    ])
    expect(href[0].message).toContain('目標是草稿，不會上線')
    const missing = errorsOf([page('live', { body: '[[nowhere]]' })])
    expect(missing[0].message).not.toContain('草稿')
  })

  it('上線頁面不能連到草稿，草稿頁自己可以', () => {
    const live = errorsOf([page('live', { body: '[[hidden]]' }), files[1]])
    expect(live[0].message).toContain('[[hidden]]')
    const draftToDraft = errorsOf([
      page('a', { front: ['draft: true'], body: '[[b]]' }),
      page('b', {
        front: ['draft: true'],
        path: 'manual/a-start/02-b.md',
      }),
    ])
    expect(draftToDraft).toEqual([])
  })

  it('草稿的檔頭錯誤照樣擋下', () => {
    expect(
      errorsOf([page('x', { front: ['draft: true'], omit: ['title'] })]),
    ).not.toEqual([])
  })

  it('需要登入的路由沒有頁面說明只警告，不算錯誤', () => {
    const result = buildContent([page('a', { front: ['route: /tasks'] })], {
      ...OPTIONS,
      productRoutes: ['/tasks', '/projects'],
    })
    expect(result.errors).toEqual([])
    expect(result.warnings).toEqual([
      { file: '/projects', message: '這條路由還沒有頁面說明' },
    ])
  })
})
