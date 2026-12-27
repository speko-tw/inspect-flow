import postcss from 'postcss'

/**
 * #1305 頁面 CSS 守門的計數器：用 postcss 解析宣告，不靠文字比對。
 * postcss 是 vite 帶進來的相依（沒有新增套件）；只在測試裡用。
 *
 * 算「自訂值」的條件（頁面 CSS 一律該用 token）：
 * - 顏色：十六進位、rgb／hsl／hwb／lab／lch／oklab／oklch／color／color-mix
 *   函式，以及顏色屬性（color、background、border*、outline*、box-shadow、
 *   text-shadow、fill、stroke 等）裡的具名顏色；`transparent`、
 *   `currentColor`、`inherit` 不算。
 * - 字級：`font-size` 用數字加單位或字級關鍵字；`font` 簡寫裡出現數字加單位。
 * - 圓角：所有 `border-*-radius`、`border-radius` 屬性，數值不是 0。
 * `var(--token)` 內的值不算，但 `var(--x, #fff)` 的後備值算。
 */
export interface CustomValueCounts {
  color: number
  fontSize: number
  radius: number
}

const NAMED_COLORS = new Set(
  (
    'aliceblue antiquewhite aqua aquamarine azure beige bisque black ' +
    'blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse ' +
    'chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan ' +
    'darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta ' +
    'darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen ' +
    'darkslateblue darkslategray darkslategrey darkturquoise darkviolet ' +
    'deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite ' +
    'forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green ' +
    'greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender ' +
    'lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan ' +
    'lightgoldenrodyellow lightgray lightgreen lightgrey lightpink ' +
    'lightsalmon lightseagreen lightskyblue lightslategray lightslategrey ' +
    'lightsteelblue lightyellow lime limegreen linen magenta maroon ' +
    'mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen ' +
    'mediumslateblue mediumspringgreen mediumturquoise mediumvioletred ' +
    'midnightblue mintcream mistyrose moccasin navajowhite navy oldlace ' +
    'olive olivedrab orange orangered orchid palegoldenrod palegreen ' +
    'paleturquoise palevioletred papayawhip peachpuff peru pink plum ' +
    'powderblue purple rebeccapurple red rosybrown royalblue saddlebrown ' +
    'salmon sandybrown seagreen seashell sienna silver skyblue slateblue ' +
    'slategray slategrey snow springgreen steelblue tan teal thistle tomato ' +
    'turquoise violet wheat white whitesmoke yellow yellowgreen'
  ).split(' '),
)
const COLOR_FUNCTION =
  /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\(/gi
const HEX = /#[0-9a-f]{3,8}\b/gi
// 關鍵字前後不得接 `-` 或字母，免得 `small-caps` 被當成 `small`。
const SIZE_WORDS =
  /(?<![\w-])(?:xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|larger|smaller)(?![\w-])/i
// 百分比的 `%` 後面沒有字元，不能用 `\b` 收尾，所以單獨處理。
const LENGTH =
  /(?<![\w-])\d*\.?\d+(?:(?:px|rem|em|pt|vw|vh|vmin|vmax|ch|ex|cm|mm|in|pc)(?![\w-])|%)/i
const COLOR_PROPERTIES =
  /^(?:color|background(?:-color|-image)?|border(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?(?:-color)?|outline(?:-color)?|box-shadow|text-shadow|text-decoration(?:-color)?|fill|stroke|caret-color|accent-color|column-rule(?:-color)?)$/
const RADIUS_PROPERTY =
  /^border(?:-(?:top|bottom|start|end)-(?:left|right|start|end))?-radius$/

/** 去掉 `var(--token)` 本身，只留後備值；其餘照舊。 */
function withoutVarNames(value: string): string {
  return value.replace(/var\(\s*--[\w-]+\s*(?:,|\))/g, (match) =>
    match.endsWith(',') ? '' : '',
  )
}

export function countCustomValues(source: string): CustomValueCounts {
  const counts: CustomValueCounts = { color: 0, fontSize: 0, radius: 0 }
  const root = postcss.parse(source)
  root.walkDecls((declaration) => {
    const property = declaration.prop.toLowerCase()
    if (property.startsWith('--') || property === 'content') return
    const value = withoutVarNames(declaration.value.trim())
    if (property === 'font-size') {
      if (LENGTH.test(value) || SIZE_WORDS.test(value)) counts.fontSize += 1
    } else if (property === 'font') {
      // 簡寫裡的字級可以是長度、百分比或關鍵字（`font: large serif`）。
      if (LENGTH.test(value) || SIZE_WORDS.test(value)) counts.fontSize += 1
    }
    if (RADIUS_PROPERTY.test(property)) {
      const parts = value.split(/[\s/]+/).filter(Boolean)
      if (
        parts.some(
          (part) =>
            LENGTH.test(part) &&
            Number.parseFloat(part.replace(/[^\d.]/g, '')) !== 0,
        )
      )
        counts.radius += 1
    }
    const colors =
      (value.match(HEX)?.length ?? 0) +
      (value.match(COLOR_FUNCTION)?.length ?? 0)
    let named = 0
    if (COLOR_PROPERTIES.test(property)) {
      for (const word of value.toLowerCase().match(/[a-z]+/g) ?? []) {
        if (NAMED_COLORS.has(word)) named += 1
      }
    }
    counts.color += colors + named
  })
  return counts
}
