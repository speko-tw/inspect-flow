// 工程標示的內容排版（FEV-R22），與後端 `evidence_images.layout_label`
// 同一套規則，兩邊以 `fixtures/label-layout-cases.json` 驗證。

import {
  getLayerBox,
  type LayerBox,
  type LayerImageSize,
} from './layerGeometry'

/** 瀏覽器端量字與繪字共用的字型；與後端隨附字型允許視覺差異。 */
export const LABEL_FONT_FAMILY =
  '"Noto Sans CJK TC", "PingFang TC", "Microsoft JhengHei", sans-serif'

const MAX_LINES = 2
/** 「檢驗項目」（分項名稱與檢查項目）在五欄中的位置。 */
const ITEM_ROW = 1

/** 標示上附印的檢查項目。 */
export type LabelPoint = { sequence: number; title: string }

/** 量文字寬度的函式；實際繪製用畫布，測試可注入固定寬度。 */
export type Measure = (text: string, fontSize: number) => number

/** 一列的欄名與內容換行結果。 */
export interface LayoutRow {
  titleLines: string[]
  valueLines: string[]
  height: number
}

type LayoutLayer = Parameters<typeof getLayerBox>[1] & {
  overrides?: { item_name?: string | null }
}

/** 名稱內的換行改成空白，避免打亂列高。 */
function singleLine(text: string): string {
  return text.replace(/[\r\n\t\v\f\u2028\u2029]+/g, ' ')
}

function ellipsize(
  text: string,
  maxWidth: number,
  fontSize: number,
  measure: Measure,
): string {
  if (measure(text, fontSize) <= maxWidth) return text
  const chars = Array.from(text)
  while (
    chars.length > 0 &&
    measure(`${chars.join('')}…`, fontSize) > maxWidth
  ) {
    chars.pop()
  }
  return `${chars.join('')}…`
}

/** 逐字貪婪換行，最多兩行，超出以「…」結尾，完整內容不受影響。 */
export function wrapText(
  text: string,
  maxWidth: number,
  fontSize: number,
  measure: Measure,
): string[] {
  const chars = Array.from(text)
  let current = ''
  for (let i = 0; i < chars.length; i++) {
    const next = current + chars[i]
    if (current && measure(next, fontSize) > maxWidth) {
      const rest = chars.slice(i).join('')
      return [current, ellipsize(rest, maxWidth, fontSize, measure)].slice(
        0,
        MAX_LINES,
      )
    }
    current = next
  }
  return [current]
}

/** 檢查項目的印法，由最詳細排到最精簡。 */
function itemLabels(points: readonly LabelPoint[]): string[] {
  const numbers = points.map((point) => String(point.sequence))
  if (points.length === 1) {
    const title = singleLine(points[0].title)
    return title ? [title] : [`檢查項目 ${numbers[0]}`, numbers[0]]
  }
  const total = numbers.length
  const partial = numbers.slice(1).map((_, index) => {
    const kept = numbers.slice(0, total - 1 - index).join('、')
    return `檢查項目 ${kept} 等${total}項`
  })
  return [
    `檢查項目 ${numbers.join('、')}`,
    ...partial,
    `檢查項目 共${total}項`,
    `共${total}項`,
  ]
}

/**
 * 分項名稱後接檢查項目：一個印名稱，多個印編號。併成一行放得下就一行，
 * 否則各占一行。編號放不下時只保留完整的前幾個並註明總數，再不行只印
 * 總數；任何情況都不把編號切半，否則看起來像另一個檢查項目。
 */
function itemLines(
  name: string,
  points: readonly LabelPoint[],
  maxWidth: number,
  fontSize: number,
  measure: Measure,
): string[] {
  if (points.length === 0) {
    return wrapText(name, maxWidth, fontSize, measure)
  }
  const candidates = itemLabels(points)
  const joined = `${name}／${candidates[0]}`
  if (measure(joined, fontSize) <= maxWidth) return [joined]
  // 由詳到略取第一個放得下的；只有名稱本身的候選會走到省略號。
  const label =
    candidates.find((text) => measure(text, fontSize) <= maxWidth) ??
    candidates[candidates.length - 1]
  return [
    ellipsize(name, maxWidth, fontSize, measure),
    ellipsize(label, maxWidth, fontSize, measure),
  ]
}

/**
 * 由照片尺寸、圖層與五欄內容算出框與各列排版；內業覆寫「檢驗項目」時
 * 整格改印覆寫文字，不再附系統的檢查項目。
 */
export function layoutLabel(
  image: LayerImageSize,
  layer: LayoutLayer,
  cells: ReadonlyArray<{ title: string; value: string }>,
  points: readonly LabelPoint[],
  measure: Measure,
): { box: LayerBox; rows: LayoutRow[] } {
  const base = getLayerBox(image, layer)
  const { fontSize, inner, lineHeight } = base
  const leftWidth = base.titleColumnWidth + inner
  const titleMax = leftWidth - 2 * inner
  const valueMax = base.width - leftWidth - 4 * inner
  const shown = layer.overrides?.item_name != null ? [] : points
  const rows = cells.map((cell, index) => {
    const titleLines = wrapText(cell.title, titleMax, fontSize, measure)
    const value = singleLine(cell.value)
    const valueLines =
      index === ITEM_ROW
        ? itemLines(value, shown, valueMax, fontSize, measure)
        : wrapText(value, valueMax, fontSize, measure)
    const lines = Math.max(titleLines.length, valueLines.length)
    return {
      titleLines,
      valueLines,
      height: lines * lineHeight + 2 * inner,
    }
  })
  const box = getLayerBox(
    image,
    layer,
    rows.map((row) => Math.max(row.titleLines.length, row.valueLines.length)),
  )
  return { box, rows }
}

let context: CanvasRenderingContext2D | null | undefined

/** 畫面上的預覽用瀏覽器字型量寬；沒有畫布時以字數估算。 */
export const measureLabelText: Measure = (text, fontSize) => {
  if (context === undefined) {
    context = document.createElement('canvas').getContext('2d')
  }
  if (!context?.measureText) {
    return Array.from(text).reduce(
      (width, char) =>
        width + (char.charCodeAt(0) < 128 ? 0.55 : 1) * fontSize,
      0,
    )
  }
  context.font = `${fontSize}px ${LABEL_FONT_FAMILY}`
  return context.measureText(text).width
}
