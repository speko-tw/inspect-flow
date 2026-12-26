/// <reference types="node" />
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

const dirs = ['src/field/uploadQueue', 'src/field/deficiencies']

/** 去掉註解，避免說明文字裡提到的 API 名稱造成誤判。 */
const code = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

describe('現場上傳佇列的靜態守衛（SHT-R72、FEV-R08、FEV-AC11）', () => {
  it('佇列只在記憶體：不使用任何持久儲存或背景同步', () => {
    const files = dirs.flatMap((dir) =>
      readdirSync(dir)
        .filter(
          (name) =>
            /\.(ts|tsx)$/.test(name) &&
            !name.includes('.test.') &&
            name !== 'testSupport.ts',
        )
        .map((name) => path.join(dir, name)),
    )
    expect(files.length).toBeGreaterThan(0)
    for (const name of files) {
      const text = code(readFileSync(name, 'utf8'))
      expect(text, name).not.toMatch(
        /\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b|\bIDB[A-Z]|\bcaches\b|\bserviceWorker\b|\bSyncManager\b/,
      )
    }
  })

  it('佇列在整個應用程式之上，現場與管理端換頁時不會卸載；各外殼都告知使用者', () => {
    // 路徑裡的 `/*` 會被誤當成註解開頭，所以這裡讀原文。
    const app = readFileSync('src/App.tsx', 'utf8')
    expect(app).toMatch(
      /<UploadQueueRoot>[\s\S]*<AppShell\s*\/>[\s\S]*<\/UploadQueueRoot>/,
    )
    for (const key of ['settings', 'product-pages', 'field']) {
      expect(app, key).toMatch(
        new RegExp(`<RequireAuth key="${key}"[^>]*>\\s*<UploadQueueUser>`),
      )
    }
  })
})
