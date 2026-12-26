/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const shell = readFileSync('src/styles/g7-shell.css', 'utf8')
const project = readFileSync(
  'src/admin/projectHome/ProjectSectionShell.css',
  'utf8',
)

it('B3 頁首使用 56px 品牌列與獨立高對比焦點 token', () => {
  expect(shell).toContain('min-height: calc(56px - 3px)')
  expect(shell).toContain('grid-template-rows: 56px auto')
  expect(shell).toContain('outline: 3px solid var(--color-header-focus)')
  expect(shell).toContain('outline-offset: 1px')
  expect(shell).toContain('min-height: 44px')
  expect(shell).toContain('max-width: 1200px')
  expect(shell).toContain('min-height: 0')
  expect(shell).toContain('text-overflow: ellipsis')
})

const peopleTabs = readFileSync('src/admin/PeopleCompanyTabs.css', 'utf8')

it('人員與公司頁籤與專案頁籤同外觀：無連結底線、手機可橫向捲動', () => {
  expect(peopleTabs).toContain('overflow-x: auto')
  expect(peopleTabs).toContain('text-decoration: none')
  expect(peopleTabs).toContain("a[aria-current='page']")
  expect(peopleTabs).toContain('min-height: 44px')
  expect(peopleTabs).toContain('outline-offset: -3px')
})

it('專案頁籤是單列路由連結，手機直接顯示可橫向滑動且焦點環不被裁切', () => {
  expect(project).toContain('overflow-x: auto')
  expect(project).toContain("a[aria-current='page']")
  expect(project).toContain('outline-offset: -3px')
  expect(project).toContain('border-inline-start: 0')
  expect(project).toContain('@media (max-width: 40rem)')
  // SHT-R89：手機不再收進抽屜，頁籤列隱藏捲軸、仍可橫向滑動。
  expect(project).not.toContain('menu-button')
  expect(project).toContain('scrollbar-width: none')
})

it('頁尾只調整殼層寬度，舊 fixed 留白條件仍排除 sticky BottomBar', () => {
  const footer = readFileSync('src/styles/site-footer.css', 'utf8')
  expect(footer).toContain('width: min(100%, 1200px)')
  expect(footer).toContain('margin-inline: auto')
  expect(footer).toContain(':not([data-bottom-bar])')
  expect(footer).toContain('var(--field-action-bar-height)')
  expect(footer).toContain('env(safe-area-inset-bottom)')
})
