/* global window, document, getComputedStyle, NodeFilter, HTMLElement */
// @ts-nocheck — 這支函式在瀏覽器內執行，用到 DOM 型別；tsconfig.node 沒有 DOM lib。
// UDS-R42 版面量測：六條規則的頁內檢查。
//
// `auditInPage` 會被 Playwright 序列化後在瀏覽器裡執行，所以它必須自成
// 一體：不能引用模組層級的變數或 import，輔助函式全部放在函式裡面。
// 這個檔案在 Node 端只匯出 RULES（規則清單）與 auditInPage（交給
// page.evaluate）。規則的來源是 docs/specs/ui-design-system/spec.md
// 的 UDS-R42，改規則時兩邊一起改。

/** 規則清單：id 與中文名稱，報告與自我測試都用它。 */
export const RULES = {
  'R42-1':
    '文字或控制項相交、被容器裁切或超出容器邊界，或底部列蓋住輸入中的欄位',
  'R42-2':
    '小鈕直排、間距不足 8px、相鄰標籤黏在一起，或 10 字內的按鈕文字折行',
  'R42-3': '日期、編號、版次、n/m、數量加單位斷行',
  'R42-4': '標籤不在欄位正上方，或同列左側的間距不在 4～12px',
  'R42-5':
    '同列控制項上下緣不齊、表格欄位未對齊或數字未靠右，或短句欄被擠成多行',
  'R42-6': '40rem 以下橫向捲動（表格或整頁），或手機第一筆資料起點過低',
}

/**
 * 在目前頁面上量測 UDS-R42 的六條規則。
 * @param {{
 *   width: number,
 *   firstRow?: string[],
 *   barSelector?: string,
 *   maxPerRule?: number,
 * }} config
 * @returns {{
 *   violations: { rule: string, message: string, targets: string[],
 *     section: string | null, level: 'error' | 'warn' }[],
 *   stats: Record<string, number>,
 * }}
 */
export function auditInPage(config) {
  const MAX = config.maxPerRule ?? 25
  const violations = []
  const stats = {}
  const MOBILE_MAX = 640 // 40rem

  // ---------- 共用輔助 ----------
  const CONTROL_SEL =
    'button, a[href], input:not([type=hidden]), select, textarea, ' +
    '[role=button], summary'
  const TEXT_ENTRY_SEL =
    'input:not([type=hidden]):not([type=radio]):not([type=checkbox])' +
    ':not([type=button]):not([type=submit]), textarea, select'

  function isVisible(el) {
    try {
      return el.checkVisibility({
        checkOpacity: true,
        checkVisibilityCSS: true,
      })
    } catch {
      const style = getComputedStyle(el)
      return (
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        style.opacity !== '0'
      )
    }
  }

  /** 螢幕閱讀器專用文字（視覺上只剩 1px 且被裁切）不參與版面量測。 */
  function srOnly(el) {
    for (let p = el; p && p !== document.body; p = p.parentElement) {
      const style = getComputedStyle(p)
      const box = p.getBoundingClientRect()
      const tiny = box.width <= 2 || box.height <= 2
      const cuts =
        style.clip !== 'auto' ||
        style.clipPath !== 'none' ||
        style.overflowX !== 'visible'
      if (tiny && cuts) return true
    }
    return false
  }

  /** 把矩形裁到會裁切內容的祖先（捲動容器、overflow: hidden）之內。 */
  function clipped(el, rect) {
    let left = rect.left
    let top = rect.top
    let right = rect.right
    let bottom = rect.bottom
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (p === document.documentElement || p === document.body) break
      const style = getComputedStyle(p)
      if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
        const box = p.getBoundingClientRect()
        left = Math.max(left, box.left)
        top = Math.max(top, box.top)
        right = Math.min(right, box.right)
        bottom = Math.min(bottom, box.bottom)
      }
    }
    return right - left > 0 && bottom - top > 0
      ? { left, top, right, bottom, width: right - left, height: bottom - top }
      : null
  }

  /**
   * 內容被「overflow: hidden／clip」的祖先裁掉多少（捲動容器不算，
   * 那是刻意的；用刪節號收尾的文字也不算）。回傳被裁掉的最大像素與容器。
   */
  function cutBy(el, rect) {
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (p === document.documentElement || p === document.body) break
      const style = getComputedStyle(p)
      const hides = (v) => v === 'hidden' || v === 'clip'
      if (!hides(style.overflowX) && !hides(style.overflowY)) continue
      if (style.textOverflow === 'ellipsis') continue
      if (p.hasAttribute('data-audit-ignore')) continue
      const box = p.getBoundingClientRect()
      if (box.width <= 2 || box.height <= 2) continue
      const cuts = []
      if (hides(style.overflowX)) {
        cuts.push(rect.right - box.right, box.left - rect.left)
      }
      if (hides(style.overflowY)) {
        cuts.push(rect.bottom - box.bottom, box.top - rect.top)
      }
      const cut = Math.max(...cuts)
      if (cut > 2) return { cut, container: p }
    }
    return null
  }

  /**
   * 內容跑出「有框的容器」（卡片、表格外框）的左右邊界。這種溢出不會被
   * overflow 裁掉，但畫面上就是按鈕或文字伸到框外面，同樣算違規。
   */
  function escapeBy(el, rect) {
    if (getComputedStyle(el).position === 'absolute') return null
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (p === document.documentElement || p === document.body) break
      const style = getComputedStyle(p)
      if (style.display === 'contents') continue
      const scrolls = (v) => v === 'auto' || v === 'scroll'
      if (scrolls(style.overflowX)) return null
      const bordered = [
        style.borderLeftWidth,
        style.borderRightWidth,
        style.borderTopWidth,
        style.borderBottomWidth,
      ].some((w) => parseFloat(w) >= 0.5)
      if (!bordered) continue
      const box = p.getBoundingClientRect()
      if (box.width <= 2) return null
      const over = Math.max(rect.right - box.right, box.left - rect.left)
      return over > 2 ? { over, container: p } : null
    }
    return null
  }

  function describe(el) {
    const id = el.id ? `#${el.id}` : ''
    const classes = [...el.classList]
      .slice(0, 2)
      .map((name) => `.${name.replace(/_[a-z0-9]{5,}_\d+$/i, '')}`)
      .join('')
    const text = (el.textContent ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 24)
    return `${el.tagName.toLowerCase()}${id}${classes}${text ? `「${text}」` : ''}`
  }

  function section(el) {
    const host = el.closest('[data-showcase]')
    return host ? host.getAttribute('data-showcase') : null
  }

  function add(rule, message, els, level = 'error') {
    const same = violations.filter((v) => v.rule === rule && v.level === level)
    if (same.length >= MAX) return
    for (const el of els) el.setAttribute('data-audit-violation', rule)
    violations.push({
      rule,
      message,
      targets: els.map(describe),
      section: section(els[0]),
      level,
    })
  }

  const overlap = (a, b) => ({
    w: Math.min(a.right, b.right) - Math.max(a.left, b.left),
    h: Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top),
  })

  function isOverlay(el) {
    for (let p = el; p && p !== document.body; p = p.parentElement) {
      const position = getComputedStyle(p).position
      if (position === 'fixed' || position === 'sticky') return true
    }
    return false
  }

  /** 文字的連續片段（只往下走 inline 子孫，區塊子孫自成一段）。 */
  function textRuns(root) {
    const runs = []
    const all = [root, ...root.querySelectorAll('*')]
    for (const host of all) {
      if (!(host instanceof HTMLElement)) continue
      const display = getComputedStyle(host).display
      if (display === 'inline' || display === 'contents') continue
      if (!isVisible(host)) continue
      const nodes = []
      const walk = (node) => {
        for (const child of node.childNodes) {
          if (child.nodeType === 3) {
            if (child.data.length) nodes.push(child)
          } else if (child instanceof HTMLElement) {
            const childDisplay = getComputedStyle(child).display
            if (childDisplay === 'inline' && isVisible(child)) walk(child)
          }
        }
      }
      walk(host)
      if (nodes.some((n) => n.data.trim())) runs.push({ host, nodes })
    }
    return runs
  }

  function runText(run) {
    let text = ''
    const map = []
    for (const node of run.nodes) {
      map.push({ node, start: text.length })
      text += node.data
    }
    return { text, map }
  }

  function rangeFor(map, from, to) {
    const range = document.createRange()
    const locate = (index, end) => {
      for (let i = map.length - 1; i >= 0; i -= 1) {
        const item = map[i]
        if (index > item.start || (!end && index === item.start)) {
          return [
            item.node,
            Math.min(index - item.start, item.node.data.length),
          ]
        }
      }
      return [map[0].node, 0]
    }
    const [sn, so] = locate(from, false)
    const [en, eo] = locate(to, true)
    range.setStart(sn, so)
    range.setEnd(en, eo)
    return range
  }

  /** 把一組 client rect 數成幾行。 */
  function lineCount(rects) {
    const list = [...rects]
      .filter((r) => r.width > 0.5 && r.height > 0.5)
      .sort((a, b) => a.top - b.top)
    let lines = 0
    let last = null
    for (const r of list) {
      if (!last || r.top > last.top + Math.min(last.height, r.height) * 0.6) {
        lines += 1
        last = r
      }
    }
    return lines
  }

  const controls = [...document.querySelectorAll(CONTROL_SEL)].filter((el) =>
    isVisible(el),
  )
  const visibleControls = controls
    .map((el) => ({ el, rect: clipped(el, el.getBoundingClientRect()) }))
    .filter((item) => item.rect && item.rect.width > 2 && item.rect.height > 2)
  stats.controls = visibleControls.length

  // ---------- 規則 1：相交與裁切 ----------
  {
    const items = []
    const cutSeen = new Set()
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
    )
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.data.trim()) continue
      const el = node.parentElement
      if (
        !el ||
        !isVisible(el) ||
        srOnly(el) ||
        el.closest('[data-audit-ignore]')
      )
        continue
      const range = document.createRange()
      range.selectNodeContents(node)
      for (const r of range.getClientRects()) {
        if (r.width > 2 && r.height > 2) {
          const hit = cutBy(el, r)
          if (hit && !cutSeen.has(el)) {
            cutSeen.add(el)
            add(
              'R42-1',
              `內容被容器裁切 ${Math.round(hit.cut)}px（容器 overflow: hidden）`,
              [el, hit.container],
            )
          }
        }
        if (r.width > 2 && r.height > 2 && !cutSeen.has(el)) {
          const out = escapeBy(el, r)
          if (out) {
            cutSeen.add(el)
            add(
              'R42-1',
              `內容超出容器邊界 ${Math.round(out.over)}px（容器有框，文字或按鈕伸到框外）`,
              [el, out.container],
            )
          }
        }
        const rect = clipped(el, r)
        if (rect && rect.width > 2 && rect.height > 2) {
          items.push({ kind: 'text', el, rect, overlay: isOverlay(el) })
        }
      }
    }
    for (const item of visibleControls) {
      if (item.el.closest('[data-audit-ignore]')) continue
      const own = item.el.getBoundingClientRect()
      const hit = cutBy(item.el, own)
      if (hit && !cutSeen.has(item.el)) {
        cutSeen.add(item.el)
        add(
          'R42-1',
          `控制項被容器裁切 ${Math.round(hit.cut)}px（容器 overflow: hidden）`,
          [item.el, hit.container],
        )
      }
      if (!cutSeen.has(item.el)) {
        const out = escapeBy(item.el, own)
        if (out) {
          cutSeen.add(item.el)
          add(
            'R42-1',
            `控制項超出容器邊界 ${Math.round(out.over)}px（容器有框，按鈕伸到框外）`,
            [item.el, out.container],
          )
        }
      }
      items.push({
        kind: 'control',
        el: item.el,
        rect: item.rect,
        overlay: isOverlay(item.el),
      })
    }
    stats.boxes = items.length
    items.sort((a, b) => a.rect.top - b.rect.top)
    const seen = new Set()
    for (let i = 0; i < items.length; i += 1) {
      const a = items[i]
      for (let j = i + 1; j < items.length; j += 1) {
        const b = items[j]
        if (b.rect.top >= a.rect.bottom - 2) break
        if (a.overlay !== b.overlay) continue // 固定列蓋內容由下方的焦點檢查負責
        if (a.el === b.el && a.kind === b.kind) continue
        const hasControl = a.kind === 'control' || b.kind === 'control'
        if (hasControl && (a.el.contains(b.el) || b.el.contains(a.el)))
          continue
        const o = overlap(a.rect, b.rect)
        if (o.w <= 2 || o.h <= 2) continue
        const key = `${describe(a.el)}|${describe(b.el)}`
        if (seen.has(key)) continue
        seen.add(key)
        add('R42-1', `相交 ${Math.round(o.w)}×${Math.round(o.h)}px`, [
          a.el,
          b.el,
        ])
      }
    }

    // 底部列不得蓋住輸入中的欄位：逐一聚焦文字欄位，再量與固定列的交集。
    const bars = [
      ...document.querySelectorAll(
        config.barSelector ?? '[data-bottom-bar], [data-sticky-bar]',
      ),
    ].filter((bar) => {
      if (!isVisible(bar)) return false
      const position = getComputedStyle(bar).position
      return position === 'sticky' || position === 'fixed'
    })
    stats.stickyBars = bars.length
    if (
      config.expectSticky &&
      window.innerWidth <= MOBILE_MAX &&
      bars.length === 0
    ) {
      add(
        'R42-1',
        '找不到 sticky 的底部列：「底部列不蓋住欄位」的檢查沒有實際執行',
        [document.body],
      )
    }
    if (bars.length > 0) {
      const fields = [...document.querySelectorAll(TEXT_ENTRY_SEL)].filter(
        (el) => isVisible(el) && !el.disabled,
      )
      const sample =
        fields.length > 40
          ? fields.filter(
              (_, index) => index % Math.ceil(fields.length / 40) === 0,
            )
          : fields
      for (const field of sample) {
        // 由上往下 Tab 時瀏覽器把欄位捲到視窗最底（block: end），
        // 這是底部列最容易蓋住欄位的位置；scroll-padding 要讓它停在列上方。
        window.scrollTo(0, 0)
        field.focus({ preventScroll: true })
        field.scrollIntoView({ block: 'end' })
        const rect = field.getBoundingClientRect()
        for (const bar of bars) {
          const box = bar.getBoundingClientRect()
          const o = overlap(rect, box)
          if (o.w > 2 && o.h > 2) {
            add('R42-1', `底部列蓋住輸入中的欄位 ${Math.round(o.h)}px`, [
              field,
              bar,
            ])
          }
        }
      }
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur()
      }
      window.scrollTo(0, 0)
    }
  }

  // ---------- 規則 2：小鈕直排、間距、短文字折行 ----------
  {
    const buttons = visibleControls.filter(({ el }) => {
      if (el.matches('input, select, textarea')) return false
      return (
        el.matches('button, [role=button]') ||
        el.classList.contains('btn') ||
        [...el.classList].some((name) => /^_?(chip|btn)/i.test(name))
      )
    })
    const small = buttons.filter((item) => item.rect.width < 120)
    const groups = new Map()
    for (const item of small) {
      const parent = item.el.parentElement
      if (!groups.has(parent)) groups.set(parent, [])
      groups.get(parent).push(item)
    }
    for (const group of groups.values()) {
      if (group.length < 2) continue
      const sameRow = (a, b) => {
        const o = overlap(a.rect, b.rect)
        return o.h > Math.min(a.rect.height, b.rect.height) * 0.5
      }
      const anyRow = group.some((a, i) =>
        group.some((b, j) => i !== j && sameRow(a, b)),
      )
      if (!anyRow) {
        const stacked = group.every((a, i) =>
          group.every((b, j) => {
            if (i === j) return true
            const o = overlap(a.rect, b.rect)
            return o.w > Math.min(a.rect.width, b.rect.width) * 0.5
          }),
        )
        if (stacked) {
          add(
            'R42-2',
            `小鈕（寬 < 120px）直排，應並排`,
            group.map((item) => item.el),
          )
        }
      }
      for (let i = 0; i < group.length; i += 1) {
        for (let j = i + 1; j < group.length; j += 1) {
          const a = group[i]
          const b = group[j]
          const row = sameRow(a, b)
          const gap = row
            ? Math.max(a.rect.left - b.rect.right, b.rect.left - a.rect.right)
            : Math.max(a.rect.top - b.rect.bottom, b.rect.top - a.rect.bottom)
          const adjacent = row
            ? true
            : overlap(a.rect, b.rect).w >
              Math.min(a.rect.width, b.rect.width) * 0.5
          if (adjacent && gap < 7.5) {
            add('R42-2', `小鈕間距 ${Math.round(gap * 10) / 10}px，需 ≥ 8px`, [
              a.el,
              b.el,
            ])
          }
        }
      }
    }
    for (const { el } of buttons) {
      const label = (el.innerText ?? '').replace(/\s+/g, '')
      if (label.length === 0 || label.length > 10) continue
      for (const run of textRuns(el)) {
        const range = document.createRange()
        range.setStartBefore(run.nodes[0])
        range.setEndAfter(run.nodes[run.nodes.length - 1])
        if (lineCount(range.getClientRects()) > 1) {
          add('R42-2', `按鈕文字「${label}」折行`, [el])
          break
        }
      }
    }
  }

  // ---------- 規則 2（續）：相鄰標籤（徽章、標籤、膠囊）不能黏在一起 ----------
  {
    const PILL = /(^|_)(badge|tag|pill)(_|$)/i
    const pills = [...document.querySelectorAll('*')]
      .filter(
        (el) =>
          [...el.classList].some((name) => PILL.test(name)) &&
          isVisible(el) &&
          !srOnly(el),
      )
      .map((el) => ({ el, rect: el.getBoundingClientRect() }))
      .filter((item) => item.rect.height <= 40 && item.rect.width > 2)
      .sort((a, b) => a.rect.top - b.rect.top)
    for (let i = 0; i < pills.length; i += 1) {
      for (let j = i + 1; j < pills.length; j += 1) {
        const a = pills[i]
        const b = pills[j]
        if (b.rect.top > a.rect.bottom) break
        const o = overlap(a.rect, b.rect)
        if (o.h < Math.min(a.rect.height, b.rect.height) * 0.5) continue
        const gap = Math.max(
          a.rect.left - b.rect.right,
          b.rect.left - a.rect.right,
        )
        if (gap > -2 && gap < 3.5) {
          add(
            'R42-2',
            `相鄰標籤間距 ${Math.round(gap * 10) / 10}px，需 ≥ 4px`,
            [a.el, b.el],
          )
        }
      }
    }
  }

  // ---------- 規則 3：日期、編號、n/m、數量加單位不斷行 ----------
  {
    const PATTERNS = [
      /\d{4}[/.-]\d{1,2}[/.-]\d{1,2}/g, // 日期
      /\d{1,3}(?:,\d{3})*\/\d{1,3}(?:,\d{3})*/g, // n/m 與月/日
      /\b[A-Z]+[-–]\d{2,}(?:[-–]\d+)*/g, // 編號
      /第\s?\d+\s?次/g, // 版次
      /\d+(?:[.,]\d+)?\s?(?:張|份|項|個|支|台|組|筆|人|天|mm|cm|kg|MPa|kPa|bar|%|m³)/g, // 數量加單位
    ]
    const reported = new Set()
    for (const run of textRuns(document.body)) {
      const { text, map } = runText(run)
      const clip = clipped(run.host, run.host.getBoundingClientRect())
      if (!clip) continue
      for (const pattern of PATTERNS) {
        pattern.lastIndex = 0
        for (const match of text.matchAll(pattern)) {
          const range = rangeFor(
            map,
            match.index,
            match.index + match[0].length,
          )
          if (lineCount(range.getClientRects()) > 1) {
            const key = `${describe(run.host)}|${match[0]}`
            if (reported.has(key)) continue
            reported.add(key)
            add('R42-3', `「${match[0]}」被斷成多行`, [run.host])
          }
        }
      }
    }
  }

  // ---------- 規則 5（前置）：短句欄被擠成多行 ----------
  // 1. 元件標了 data-audit-single 的欄位與標籤（DataTable 的 fit 欄、Tag、
  //    Badge）不論字數，折成 2 行以上就違規；
  // 2. 沒標記的文字：表格儲存格內 ≤ 16 字折 2 行以上、任何 ≤ 40 字折 3 行
  //    以上也違規。名稱、位置這類長文字超過 40 字不在此限；標了 `.card-name`、
  //    `.item-name` 或 `data-audit-name` 的名稱（真正的表格欄除外；手機列卡的
  //    滿寬儲存格算）改以自然行數判斷，不看字數。
  {
    const reported = new Set()
    for (const run of textRuns(document.body)) {
      const text = run.nodes
        .map((n) => n.data)
        .join('')
        .replace(/\s+/g, '')
      if (text.length === 0) continue
      const single = run.host.closest('[data-audit-single]')
      // 名稱（`.card-name`、`.item-name`、`data-audit-name`，真正的表格欄除外，
      // 那裡沿用下面的欄位規則）不看字數，改看「是不是被擠壓」：
      // 自然行數＝單行寬度 ÷ 名稱框所在容器的內寬（進位）；實際行數超過自然
      // 行數，或名稱框窄到不到容器內寬的一半卻折成 2 行以上，就是被旁邊的
      // 東西擠窄了。真的長到需要換行的名稱（例如 40 字在 375 寬自然 3 行）放行。
      const nameHost = run.host.closest(
        '.card-name, .item-name, [data-audit-name]',
      )
      const nameCell = run.host.closest('td, th')
      // 儲存格仍是表格欄（display: table-cell）時沿用欄位規則；手機列卡把儲存格
      // 變成滿寬區塊，名稱就和一般卡片名稱一樣用自然行數判斷。
      const inRealColumn =
        nameCell && getComputedStyle(nameCell).display === 'table-cell'
      if (!single && nameHost && !inRealColumn) {
        const parent = nameHost.parentElement
        const style = getComputedStyle(parent)
        const available =
          parent.clientWidth -
          parseFloat(style.paddingLeft) -
          parseFloat(style.paddingRight)
        // 標了 data-audit-name 且在橫排 flex 容器裡的名稱（例如晶片裡的標籤，旁邊有
        // ✓ 與張數）：可用寬度要扣掉同列兄弟元素與間距，才是名稱真正能用的寬度。
        let usable = available
        if (
          nameHost.hasAttribute('data-audit-name') &&
          /flex/.test(style.display) &&
          !/column/.test(style.flexDirection)
        ) {
          const siblings = [...parent.children].filter(
            (child) =>
              child !== nameHost && getComputedStyle(child).display !== 'none',
          )
          usable -=
            siblings.reduce(
              (sum, child) => sum + child.getBoundingClientRect().width,
              0,
            ) +
            (Number.parseFloat(style.columnGap) || 0) * siblings.length
        }
        const hostWidth = nameHost.getBoundingClientRect().width
        const before = nameHost.style.whiteSpace
        nameHost.style.whiteSpace = 'nowrap'
        const oneLine = nameHost.scrollWidth
        nameHost.style.whiteSpace = before
        const natural = Math.max(1, Math.ceil(oneLine / usable - 0.01))
        const nameRange = document.createRange()
        nameRange.selectNodeContents(nameHost)
        const actual = lineCount(nameRange.getClientRects())
        const narrow = hostWidth < usable * 0.5 && actual >= 2
        if ((actual > natural || narrow) && !reported.has(nameHost)) {
          reported.add(nameHost)
          add(
            'R42-5',
            `名稱「${text.slice(0, 12)}」被擠成 ${actual} 行（自然 ${natural} 行，名稱框 ${Math.round(hostWidth)}px／容器 ${Math.round(usable)}px）`,
            [nameHost],
          )
        }
        continue
      }
      if (!single && text.length > 40) continue
      const cell = run.host.closest('td, th')
      const inTableCell =
        cell && getComputedStyle(cell).display === 'table-cell'
      const range = document.createRange()
      range.setStartBefore(run.nodes[0])
      range.setEndAfter(run.nodes[run.nodes.length - 1])
      const lines = lineCount(range.getClientRects())
      const squeezed =
        (single && lines >= 2) ||
        (inTableCell && text.length <= 16 && lines >= 2) ||
        lines >= 3
      if (squeezed && !reported.has(run.host)) {
        reported.add(run.host)
        add(
          'R42-5',
          single
            ? `標記為單行的「${text.slice(0, 12)}」被折成 ${lines} 行`
            : `短句「${text.slice(0, 12)}」被擠成 ${lines} 行（${text.length} 字）`,
          [run.host],
        )
      }
    }
  }

  // ---------- 規則 4：標籤位置 ----------
  {
    const labelled = []
    for (const label of document.querySelectorAll('label')) {
      const control = label.control
      if (!control || label.contains(control)) continue
      if (!isVisible(label) || !isVisible(control)) continue
      labelled.push({ label, control })
    }
    for (const legend of document.querySelectorAll('fieldset > legend')) {
      const control = legend.parentElement?.querySelector(CONTROL_SEL)
      if (!control || !isVisible(legend) || !isVisible(control)) continue
      labelled.push({ label: legend, control })
    }
    for (const { label, control } of labelled) {
      const l = label.getBoundingClientRect()
      const c = control.getBoundingClientRect()
      if (l.width <= 2 || l.height <= 2 || c.width <= 2 || c.height <= 2)
        continue
      const horizontal = overlap(l, c).w > 0
      const vertical = overlap(l, c).h > Math.min(l.height, c.height) * 0.5
      const above = c.top - l.bottom
      const left = c.left - l.right
      const okAbove = horizontal && above >= 3.5 && above <= 12.5
      const okLeft = vertical && left >= 3.5 && left <= 12.5
      if (!okAbove && !okLeft) {
        const detail = vertical
          ? `同列左側間距 ${Math.round(left * 10) / 10}px`
          : `與欄位上下距離 ${Math.round(above * 10) / 10}px`
        add('R42-4', `標籤位置不合規：${detail}（需 4～12px）`, [
          label,
          control,
        ])
      }
    }
  }

  // ---------- 規則 5：同列對齊、表格欄位 ----------
  {
    const rowControls = visibleControls.filter(
      ({ el }) =>
        !el.matches('input[type=radio], input[type=checkbox]') &&
        !el.closest('table'),
    )
    const groups = new Map()
    for (const item of rowControls) {
      let host = item.el.parentElement
      for (let depth = 0; host && depth < 3; depth += 1) {
        const display = getComputedStyle(host).display
        const count = rowControls.filter((other) =>
          host.contains(other.el),
        ).length
        if ((display === 'flex' || display === 'grid') && count >= 2) break
        host = host.parentElement
      }
      if (!host) continue
      const display = getComputedStyle(host).display
      if (display !== 'flex' && display !== 'grid') continue
      if (!groups.has(host)) groups.set(host, [])
      groups.get(host).push(item)
    }
    for (const group of groups.values()) {
      for (let i = 0; i < group.length; i += 1) {
        for (let j = i + 1; j < group.length; j += 1) {
          const a = group[i]
          const b = group[j]
          const o = overlap(a.rect, b.rect)
          if (o.h < Math.min(a.rect.height, b.rect.height) * 0.6) continue
          if (a.el.contains(b.el) || b.el.contains(a.el)) continue
          const top = Math.abs(a.rect.top - b.rect.top)
          const bottom = Math.abs(a.rect.bottom - b.rect.bottom)
          if (top > 1.01 || bottom > 1.01) {
            add(
              'R42-5',
              `同列控制項上緣差 ${Math.round(top * 10) / 10}px、下緣差 ${Math.round(bottom * 10) / 10}px（需 ≤ 1px）`,
              [a.el, b.el],
            )
          }
        }
      }
    }

    for (const table of document.querySelectorAll('table')) {
      const display = getComputedStyle(table).display
      if (display !== 'table' || !isVisible(table)) continue
      const rows = [...table.querySelectorAll('tbody tr, tfoot tr')].filter(
        (row) => isVisible(row),
      )
      if (rows.length < 2) continue
      const width = Math.max(...rows.map((row) => row.cells.length))
      for (let index = 0; index < width; index += 1) {
        const cells = rows
          .map((row) => row.cells[index])
          .filter(
            (cell) => cell && cell.textContent.trim() && cell.colSpan === 1,
          )
        if (cells.length < 2) continue
        const info = cells.map((cell) => {
          const range = document.createRange()
          range.selectNodeContents(cell)
          const rects = [...range.getClientRects()].filter(
            (r) => r.width > 0.5 && r.height > 0.5,
          )
          const box = cell.getBoundingClientRect()
          const children = [...cell.children]
            .filter((child) => isVisible(child))
            .map((child) => child.getBoundingClientRect())
          const all = [...rects, ...children]
          const left = Math.min(...all.map((r) => r.left), box.right)
          const right = Math.max(...all.map((r) => r.right), box.left)
          return {
            cell,
            left,
            right,
            center: (left + right) / 2,
            align: getComputedStyle(cell).textAlign,
            numeric: /^[\d,.]+$/.test(cell.textContent.trim()),
          }
        })
        const aligns = new Set(
          info.map(({ align }) =>
            align === 'start' || align === 'left'
              ? 'left'
              : align === 'end' || align === 'right'
                ? 'right'
                : align,
          ),
        )
        const span = (values) => Math.max(...values) - Math.min(...values)
        if (aligns.size > 1) {
          add(
            'R42-5',
            '同一欄的文字對齊方式不一致',
            info.map((i) => i.cell).slice(0, 4),
          )
        } else {
          const align = [...aligns][0]
          const values =
            align === 'right'
              ? info.map((i) => i.right)
              : align === 'center'
                ? info.map((i) => i.center)
                : info.map((i) => i.left)
          if (span(values) > 1.01) {
            add(
              'R42-5',
              `同欄內容的${align === 'right' ? '右' : align === 'center' ? '中' : '左'}緣不一致（差 ${Math.round(span(values) * 10) / 10}px）`,
              info.map((i) => i.cell).slice(0, 4),
            )
          }
        }
        const badNumbers = info.filter(
          (i) => i.numeric && !['right', 'end'].includes(i.align),
        )
        if (badNumbers.length > 0) {
          add(
            'R42-5',
            '純數字的儲存格沒有靠右',
            badNumbers.map((i) => i.cell).slice(0, 4),
          )
        }
      }
    }
  }

  // ---------- 規則 6：橫向捲動與第一筆資料起點 ----------
  {
    const root = document.documentElement
    if (root.scrollWidth > window.innerWidth + 1) {
      const culprits = [...document.body.querySelectorAll('*')]
        .filter((el) => isVisible(el))
        .map((el) => ({ el, rect: clipped(el, el.getBoundingClientRect()) }))
        .filter((item) => item.rect && item.rect.right > window.innerWidth + 1)
        .slice(0, 4)
        .map((item) => item.el)
      add(
        'R42-6',
        `整頁橫向捲動：內容寬 ${root.scrollWidth}px，視窗 ${window.innerWidth}px`,
        culprits.length ? culprits : [document.body],
      )
    }
    if (window.innerWidth <= MOBILE_MAX) {
      for (const table of document.querySelectorAll('table')) {
        if (!isVisible(table)) continue
        if (getComputedStyle(table).display !== 'table') continue
        const box = table.getBoundingClientRect()
        let scrolls = false
        for (let p = table.parentElement; p; p = p.parentElement) {
          const style = getComputedStyle(p)
          if (
            (style.overflowX === 'auto' || style.overflowX === 'scroll') &&
            p.scrollWidth > p.clientWidth + 1
          ) {
            scrolls = true
          }
        }
        if (scrolls || box.right > window.innerWidth + 1) {
          add('R42-6', '40rem 以下仍是會橫向捲動的表格，應轉成列卡', [table])
        }
      }
    }
    for (const selector of config.firstRow ?? []) {
      const el = document.querySelector(selector)
      if (!el) continue
      const top = el.getBoundingClientRect().top + window.scrollY
      stats[`firstRow:${selector}`] = Math.round(top)
      if (window.innerWidth <= MOBILE_MAX && top > 400) {
        add(
          'R42-6',
          `手機第一筆資料起點 ${Math.round(top)}px，建議 ≤ 400px（超過須在 PR 說明理由）`,
          [el],
          'warn',
        )
      }
    }
  }

  return { violations, stats }
}
