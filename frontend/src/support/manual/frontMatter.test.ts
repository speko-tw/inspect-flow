import { describe, expect, it } from 'vitest'

import { parseFrontMatter } from './frontMatter'

describe('parseFrontMatter（SUP-R24）', () => {
  it('解析字串、布林、整數與行內陣列，並回傳內文與行號', () => {
    const result = parseFrontMatter(
      [
        '---',
        'slug: basics-login',
        'title: "登入, 與第一次改密碼"',
        'draft: false',
        'order: 3',
        'roles: [all, field]',
        'aliases: ["忘記, 密碼", 密碼]',
        '# 註解行',
        '---',
        '',
        '內文',
      ].join('\n'),
    )
    expect(result.errors).toEqual([])
    expect(result.data).toEqual({
      slug: 'basics-login',
      title: '登入, 與第一次改密碼',
      draft: false,
      order: 3,
      roles: ['all', 'field'],
      aliases: ['忘記, 密碼', '密碼'],
    })
    expect(result.body.trim()).toBe('內文')
    expect(result.bodyStartLine).toBe(10)
  })

  it('版本號 0.7 保持字串，不會變成數字', () => {
    expect(parseFrontMatter('---\nupdated_for: 0.7\n---\nx').data).toEqual({
      updated_for: '0.7',
    })
  })

  it.each([
    ['沒有檔頭', '內文\n', '缺少檔頭'],
    ['沒有結尾', '---\nslug: a\n', '沒有結尾'],
    ['欄位重複', '---\nslug: a\nslug: b\n---\n', '重複：slug'],
    ['沒有冒號', '---\nslug\n---\n', '格式不符'],
    ['陣列沒有收尾', '---\nroles: [all\n---\n', '無法解析'],
    ['引號沒有收尾', '---\ntitle: "abc\n---\n', '無法解析'],
    ['空值', '---\nslug:\n---\n', '無法解析'],
  ])('%s 會回報錯誤', (_name, source, expected) => {
    expect(parseFrontMatter(source).errors.join('|')).toContain(expected)
  })

  it('接受 CRLF 與 BOM', () => {
    const result = parseFrontMatter('﻿---\r\nslug: a\r\n---\r\n內文')
    expect(result.errors).toEqual([])
    expect(result.data.slug).toBe('a')
  })
})
