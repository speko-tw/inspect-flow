import { describe, expect, it } from 'vitest'

import { countCustomValues } from './pageCssCount'

const one = (declarations: string) =>
  countCustomValues(`.page { ${declarations} }`)

describe('#1305 頁面 CSS 自訂值計數（解析宣告，不靠文字比對）', () => {
  it('抓得到各種顏色寫法', () => {
    for (const value of [
      'color: #ff0000',
      'color: red',
      'background: linear-gradient(white, #eee)',
      'border: 1px solid rebeccapurple',
      'color: rgb(1 2 3)',
      'color: hsl(10 20% 30%)',
      'color: oklch(60% 0.2 30)',
      'color: lab(50% 40 59)',
      'color: color-mix(in srgb, red 40%, blue)',
      'box-shadow: 0 0 4px black',
      'border-top-color: navy',
      'background: var(--color-bg-surface, #fff)',
    ]) {
      expect(one(value).color, value).toBeGreaterThan(0)
    }
  })

  it('抓得到各種字級寫法', () => {
    for (const value of [
      'font-size: 19px',
      'font-size: 1.2rem',
      'font-size: larger',
      'font: 19px sans-serif',
      'font: italic 700 1.1rem/1.4 "Noto Sans TC"',
      'font-size: 117%',
      'font-size: 1.1em',
      'font-size: x-large',
      'font: large serif',
      'font: 120% sans-serif',
      'font: bold small sans-serif',
      'font-size: calc(1rem + 2%)',
    ]) {
      expect(one(value).fontSize, value).toBe(1)
    }
  })

  it('抓得到所有圓角屬性', () => {
    for (const value of [
      'border-radius: 9px',
      'border-top-left-radius: 9px',
      'border-bottom-right-radius: 0.5rem',
      'border-start-start-radius: 6px',
      'border-end-end-radius: 12px',
      'border-radius: 4px 8px',
      'border-radius: 50%',
      'border-top-left-radius: 50% 20%',
      'border-radius: 10% / 20%',
    ]) {
      expect(one(value).radius, value).toBe(1)
    }
  })

  it('token、繼承、0 與無關文字不算', () => {
    expect(
      one(
        'color: var(--color-text-primary); background: var(--color-bg-muted);' +
          'font-size: var(--font-size-small); font: inherit; border-radius: 0;' +
          'border-radius: var(--radius-md); border-top-left-radius: 0;' +
          'font: small-caps inherit; font-variant: small-caps;' +
          'border-radius: 0%; font-size: 0;' +
          'color: currentColor; background: transparent; font-family: red;' +
          "content: 'red #fff 19px'; --x: #fff",
      ),
    ).toEqual({ color: 0, fontSize: 0, radius: 0 })
  })

  it('媒體查詢裡的宣告也算', () => {
    expect(
      countCustomValues('@media (max-width: 40rem) { .a { color: #123456 } }')
        .color,
    ).toBe(1)
  })
})
