// 建置檢查指令（SUP-AC22）：實際執行 `scripts/check-manual.mjs`，
// 看結束碼與輸出。壞資料要讓指令失敗並指出檔案；草稿不收進正式建置；
// 缺頁面說明的路由只警告，不擋 CI。

import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

const roots: string[] = []

function runCheck(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'manual-check-'))
  roots.push(dir)
  for (const [name, text] of Object.entries(files)) {
    const path = join(dir, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  const result = spawnSync(
    process.execPath,
    ['scripts/check-manual.mjs', '--dir', dir],
    { cwd: process.cwd(), encoding: 'utf8', timeout: 25_000 },
  )
  return {
    status: result.status,
    out: `${result.stdout}${result.stderr}`,
  }
}

const GOOD = (slug: string, extra = '') =>
  `---\nslug: ${slug}\ntitle: 標題\nroles: [all]\nupdated_for: 0.7\n${extra}---\n內文。\n`

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

describe('scripts/check-manual.mjs', () => {
  it('合法內容結束碼 0，並提示路由對應只是警告', () => {
    const { status, out } = runCheck({
      'manual/a-start/01-a.md': GOOD('a', 'route: /sheets\n'),
    })
    expect(status).toBe(0)
    expect(out).toContain('手冊檢查通過：1 頁手冊、0 則 Q&A')
    expect(out).toContain('還沒有頁面說明（不擋 CI）')
  }, 30_000)

  it.each([
    [
      '缺欄位的檔頭',
      { 'manual/a-start/01-a.md': '---\nslug: a\n---\n內文。\n' },
      '01-a.md：檔頭缺少 title',
    ],
    [
      '站內連結指向不存在的頁面',
      {
        'manual/a-start/01-a.md': GOOD('a').replace('內文。', '看[[ghost]]'),
      },
      '01-a.md：站內連結找不到手冊頁：[[ghost]]',
    ],
    [
      '重複的 slug',
      {
        'manual/a-start/01-a.md': GOOD('same'),
        'manual/a-start/02-b.md': GOOD('same'),
      },
      '02-b.md：slug「same」重複',
    ],
    [
      '空檔（審查 A2）',
      {
        'manual/a-start/01-a.md': GOOD('a'),
        'manual/a-start/02-b.md': '',
      },
      '02-b.md：檔案是空的',
    ],
    [
      '全空白的檔（審查 A2）',
      {
        'manual/a-start/01-a.md': GOOD('a'),
        'manual/a-start/02-b.md': '  \n\n',
      },
      '02-b.md：檔案是空的',
    ],
    [
      '不合法的 ::: 寫法（審查 A1，不可卡死）',
      {
        'manual/a-start/01-a.md': GOOD('a').replace(
          '內文。',
          '::: tip\n內容\n:::',
        ),
      },
      '不支援的 ::: 寫法',
    ],
    [
      '含大寫的 slug',
      { 'manual/a-start/01-a.md': GOOD('Bad') },
      '01-a.md：檔頭 slug 格式不符',
    ],
  ])(
    '%s 讓指令失敗並指出檔案',
    (_name, files, expected) => {
      const { status, out } = runCheck(files)
      expect(status).toBe(1)
      expect(out).toContain(expected)
      expect(out).toContain('手冊檢查失敗')
    },
    30_000,
  )

  it('draft 頁不進正式建置，也不會被別的頁面連結', () => {
    const ok = runCheck({
      'manual/a-start/01-a.md': GOOD('a'),
      'manual/a-start/02-d.md': GOOD('d', 'draft: true\n'),
    })
    expect(ok.status).toBe(0)
    expect(ok.out).toContain('1 頁手冊、0 則 Q&A，1 個草稿不收進正式建置')

    const linked = runCheck({
      'manual/a-start/01-a.md': GOOD('a').replace('內文。', '看[[d]]'),
      'manual/a-start/02-d.md': GOOD('d', 'draft: true\n'),
    })
    expect(linked.status).toBe(1)
    expect(linked.out).toContain('[[d]]')
  }, 30_000)
})
