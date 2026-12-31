import assert from 'node:assert/strict'
import path from 'node:path'
import { writeFile } from 'node:fs/promises'

/** 畫面與圖片均完成才取證；載入失敗不能用空畫面代替。 */
export async function ready(page) {
  await page.waitForFunction(async () => {
    const main = document.querySelector('main')
    if (!main || !main.innerText.trim()) return false
    const visible = (element) => element.getClientRects().length > 0
    const loading =
      /正在載入|載入中|數字更新中|正在確認專案權限|正在更新查驗單|正在讀取初查照片/
    if (loading.test(main.innerText)) return false
    // 縮圖使用 lazy loading，先像使用者捲入照片，不能等一張尚未觸發的圖。
    for (const image of main.querySelectorAll('img[loading="lazy"]')) {
      if (!image.complete || image.naturalWidth === 0) {
        image.scrollIntoView({ block: 'center' })
        await new Promise((resolve) => requestAnimationFrame(resolve))
      }
    }
    const settled = () => {
      if (loading.test(main.innerText) || /載入照片中/.test(main.innerText)) {
        return false
      }
      if ([...main.querySelectorAll('[aria-busy="true"]')].some(visible)) {
        return false
      }
      return [...main.querySelectorAll('img')]
        .filter(visible)
        .every((image) => image.complete && image.naturalWidth > 0)
    }
    if (!settled()) return false
    // 重新核對 React 落版後的狀態，不能在新照片掛載前一刻取證。
    await new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve))
    })
    return settled()
  })
}

/** 全頁圖之外保留手機實際底部畫面，量測最後內容是否被固定操作列遮住。 */
export async function capture(page, directory, name) {
  await ready(page)
  await page.screenshot({
    path: path.join(directory, `${name}.png`),
    fullPage: true,
  })
  const mobile = page.viewportSize().width < 600
  const checks = []
  if (!mobile) return checks
  const scroll = await page.evaluate(() => ({ x: scrollX, y: scrollY }))
  await page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  )
  await ready(page)
  // 清單會在資料完成後還原捲動位置；等實際到底再量，不靠兩個 frame 猜時序。
  await page.waitForFunction(async () => {
    window.scrollTo(0, document.documentElement.scrollHeight)
    await new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve))
    })
    return scrollY + innerHeight >= document.documentElement.scrollHeight - 1
  })
  const metrics = await page.evaluate(() => {
    const visible = (element) => element.getClientRects().length > 0
    const fixedParent = (element) => {
      for (let at = element; at; at = at.parentElement) {
        if (getComputedStyle(at).position === 'fixed') return true
      }
      return false
    }
    const leaves = [
      ...document.querySelectorAll(
        'main button, main input, main textarea, main select, main p, main dd',
      ),
    ].filter((element) => visible(element) && !fixedParent(element))
    const last = leaves.at(-1)
    const rect = last?.getBoundingClientRect()
    const bars = [...document.querySelectorAll('body *')].filter((element) => {
      const box = element.getBoundingClientRect()
      return (
        visible(element) &&
        getComputedStyle(element).position === 'fixed' &&
        box.bottom >= innerHeight &&
        box.height < innerHeight / 2
      )
    })
    const covered =
      !!rect &&
      bars.some((bar) => {
        const box = bar.getBoundingClientRect()
        return (
          rect.bottom > box.top &&
          rect.top < box.bottom &&
          rect.right > box.left &&
          rect.left < box.right
        )
      })
    return {
      width: innerWidth,
      scrollY,
      innerHeight,
      documentHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
      touch: navigator.maxTouchPoints,
      lastText: last?.textContent?.trim(),
      covered,
      bottom:
        scrollY + innerHeight >= document.documentElement.scrollHeight - 1,
      smallButtons: [...document.querySelectorAll('main button')]
        .filter(visible)
        .map((button) => {
          const box = button.getBoundingClientRect()
          return {
            text: button.textContent.trim(),
            width: box.width,
            height: box.height,
          }
        })
        .filter((box) => box.width < 44 || box.height < 44),
    }
  })
  const filename = `${name}-bottom.png`
  await page.screenshot({ path: path.join(directory, filename) })
  checks.push({ name, screenshot: filename, ...metrics })
  await writeFile(
    path.join(directory, `${name}-layout.json`),
    JSON.stringify(checks[0], null, 2),
  )
  await page.evaluate(({ x, y }) => window.scrollTo(x, y), scroll)
  assert.ok(metrics.bottom, `${name}：未捲到底`)
  assert.ok(!metrics.covered, `${name}：最後內容被固定操作列遮住`)
  assert.ok(metrics.scrollWidth <= metrics.width, `${name}：整頁橫向捲動`)
  return checks
}
