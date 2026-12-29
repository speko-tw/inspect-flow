import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { build } from 'vite'
import type { Rollup } from 'vite'
import { afterEach, describe, expect, it } from 'vitest'

import {
  disableSheetsMock,
  enableSheetsMock,
  sheetsApi,
  sheetsMockControls,
} from './index'
import { MOCK_PROJECT_CODE } from './mock'

const frontendRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
)

afterEach(() => disableSheetsMock())

describe('測試假資料注入', () => {
  it('開發與測試時可以切換，關掉後回到真實傳輸', async () => {
    expect(sheetsMockControls()).toBeNull()
    const controls = await enableSheetsMock({ role: 'manager' })
    expect(controls).not.toBeNull()
    expect(sheetsMockControls()).toBe(controls)
    const page = await sheetsApi.list(controls!.world().project.id)
    expect(page.items.length).toBeGreaterThan(0)
    disableSheetsMock()
    expect(sheetsMockControls()).toBeNull()
  })

  it('再次啟用會換掉前一份假資料，不疊加', async () => {
    const first = await enableSheetsMock({ scenario: 'large' })
    const second = await enableSheetsMock({ scenario: 'empty' })
    expect(second).not.toBe(first)
    const page = await sheetsApi.list(second!.world().project.id)
    expect(page.items).toEqual([])
  })
})

async function bundleCode(nodeEnv: 'production' | 'development') {
  const dir = mkdtempSync(path.join(tmpdir(), 'sheets-bundle-'))
  const entry = path.join(dir, 'entry.ts')
  writeFileSync(
    entry,
    `import * as sheets from ${JSON.stringify(
      path.join(frontendRoot, 'src/sheets/index.ts'),
    )}\n(globalThis as Record<string, unknown>).sheets = sheets\n`,
  )
  // Vite 依 NODE_ENV 決定 import.meta.env.DEV；vitest 預設是 test，
  // 所以這裡明確指定，才是真正的正式打包。
  const previous = process.env.NODE_ENV
  process.env.NODE_ENV = nodeEnv
  try {
    const result = await build({
      root: frontendRoot,
      configFile: false,
      logLevel: 'silent',
      mode: nodeEnv,
      build: {
        write: false,
        minify: false,
        emptyOutDir: false,
        rollupOptions: { input: entry },
      },
    })
    const outputs = (Array.isArray(result) ? result : [result]) as Array<
      Rollup.RollupOutput | Rollup.RollupWatcher
    >
    return outputs
      .flatMap((item) => ('output' in item ? item.output : []))
      .filter((item): item is Rollup.OutputChunk => item.type === 'chunk')
      .map((chunk) => chunk.code)
      .join('\n')
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = previous
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('假資料不進正式打包', () => {
  it('正式打包只含真實 client，沒有任何假資料', async () => {
    const code = await bundleCode('production')
    // 真實 client 在，證明打包不是空的。
    expect(code).toContain('Idempotency-Key')
    expect(code).not.toContain('inspectflow.sheets.mock')
    expect(code).not.toContain('VITE_SHEETS_MOCK')
    // 假資料的識別字串、示範資料與引擎都不在。
    expect(code).not.toContain(MOCK_PROJECT_CODE)
    expect(code).not.toContain('示範廠機電工程')
    expect(code).not.toContain('createMockSheets')
    expect(code).not.toContain('材料進場檢查表')
  }, 60_000)

  it('同一份程式在開發模式打包時，假資料確實會被帶進去', async () => {
    const code = await bundleCode('development')
    expect(code).toContain(MOCK_PROJECT_CODE)
    expect(code).toContain('createMockSheets')
  }, 60_000)
})
