/// <reference types="node" />
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

const stylesCss = readFileSync('src/styles.css', 'utf8')

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) ? [path] : []
  })
}

describe('required field asterisk (#1195)', () => {
  it('turns a label holding only a mark back into inline text', () => {
    // 全域 label 是 grid，標記若沒有這條規則會被排成第二列。
    expect(stylesCss).toMatch(
      /label:has\(> \.required-mark\):not\(:has\(input, select, textarea\)\) \{\n\s+display: block;/,
    )
  })

  it('has no hand-written asterisk inside a label', () => {
    const offenders = sourceFiles('src').filter((file) =>
      // 手寫的 aria-hidden 星號不會吃到上面的規則；一律用 RequiredMark。
      /<label[^>]*>[^<]*(?:\{[^}]*\}[^<]*)*[\s\S]{0,200}?<(?:span|strong)[^>]*aria-hidden="true"[^>]*>\s*\*\s*<\/(?:span|strong)>[\s\S]{0,40}?<\/label>/.test(
        readFileSync(file, 'utf8'),
      ),
    )
    expect(offenders).toEqual([])
  })
})
