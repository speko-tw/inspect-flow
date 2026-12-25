/// <reference types="node" />
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

const dir = 'src/field/uploadQueue'

/** 去掉註解，避免說明文字裡提到的 API 名稱造成誤判。 */
const code = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

describe('現場上傳佇列的靜態守衛（SHT-R72、FEV-R08、FEV-AC11）', () => {
  it('佇列只在記憶體：不使用任何持久儲存或背景同步', () => {
    const files = readdirSync(dir).filter(
      (name) => /\.(ts|tsx)$/.test(name) && !name.includes('.test.'),
    )
    expect(files.length).toBeGreaterThan(0)
    for (const name of files) {
      const text = code(readFileSync(path.join(dir, name), 'utf8'))
      expect(text, name).not.toMatch(
        /\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b|\bIDB[A-Z]|\bcaches\b|\bserviceWorker\b|\bSyncManager\b/,
      )
    }
  })

  it('現場路由外層掛了 provider，換頁時佇列不會跟著卸載', () => {
    const app = code(readFileSync('src/App.tsx', 'utf8'))
    expect(app).toMatch(
      /<FieldUploadQueueProvider>[\s\S]*<FieldPage\s*\/>[\s\S]*<\/FieldUploadQueueProvider>/,
    )
  })
})
