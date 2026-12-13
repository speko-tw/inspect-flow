// 實際打包進來的清單可以被動態載入並通過驗證（SUP-AC37）。

import { expect, it } from 'vitest'

import { loadLicenses } from './loadLicenses'

it('載入建置產生的清單，前端與後端套件都在，且 LGPL 帶有補充聲明', async () => {
  const { packages } = await loadLicenses()
  expect(packages.some((p) => p.ecosystem === 'npm')).toBe(true)
  expect(packages.some((p) => p.ecosystem === 'python')).toBe(true)
  const psycopg = packages.find((p) => p.name === 'psycopg')!
  expect(psycopg.license).toBe('LGPL-3.0-only')
  expect(psycopg.texts.some((t) => t.includes('GNU GENERAL PUBLIC'))).toBe(
    true,
  )
  expect(psycopg.texts.some((t) => t.startsWith('補充聲明'))).toBe(true)
})
