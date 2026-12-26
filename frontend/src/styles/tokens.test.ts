import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

const tokensCss = readFileSync('src/styles/tokens.css', 'utf8')
const stylesCss = readFileSync('src/styles.css', 'utf8')

function variablesIn(rule: string) {
  return Object.fromEntries(
    [...rule.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, key, value]) => [
      key,
      value.trim(),
    ]),
  )
}

function declarationsIn(rule: string) {
  return Object.fromEntries(
    rule
      .split(';')
      .map((declaration) => {
        const separator = declaration.indexOf(':')
        return [
          declaration.slice(0, separator).trim(),
          declaration.slice(separator + 1).trim(),
        ]
      })
      .filter(([name]) => name),
  )
}

function matchedVariables(pattern: RegExp) {
  const match = pattern.exec(tokensCss)
  expect(match, '找不到指定的主題 token 區塊').not.toBeNull()
  return variablesIn(match?.[1] ?? '')
}

function contrastRatio(foreground: string, background: string) {
  function luminance(color: string) {
    const channels = color.match(/[\da-f]{2}/gi)
    expect(channels, `無效的色值 ${color}`).toHaveLength(3)
    const [red, green, blue] = channels!.map((channel) => {
      const value = Number.parseInt(channel, 16) / 255
      return value <= 0.04045
        ? value / 12.92
        : ((value + 0.055) / 1.055) ** 2.4
    })

    return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!
  }

  const values = [luminance(foreground), luminance(background)].sort(
    (first, second) => second - first,
  )
  return (values[0]! + 0.05) / (values[1]! + 0.05)
}

const light = matchedVariables(
  /:root,\s*:root\[data-theme='light'\]\s*\{([^}]*)\}/,
)
const darkOverrides = matchedVariables(
  /:root\[data-theme='dark'\]\s*\{([^}]*)\}/,
)
const dark = { ...light, ...darkOverrides }
const systemDarkOverrides = matchedVariables(
  /:root:not\(\[data-theme\]\),\s*:root\[data-theme='system'\]\s*\{([^}]*)\}/,
)
const systemDark = { ...light, ...systemDarkOverrides }

const requiredTokens = [
  '--color-brand-primary',
  '--color-brand-accent',
  '--color-bg-page',
  '--color-bg-surface',
  '--color-bg-raised',
  '--color-bg-muted',
  '--color-bg-photo',
  '--color-text-primary',
  '--color-text-secondary',
  '--color-text-inverse',
  '--color-text-disabled',
  '--color-text-on-accent',
  '--color-text-on-primary',
  '--color-text-on-danger',
  '--color-border',
  '--color-border-control',
  '--color-border-strong',
  '--color-focus',
  '--color-selected-bg',
  '--color-selected-fill',
  '--color-selected-text',
  '--color-divider',
  '--color-group-line',
  '--color-selection',
  '--color-link',
  '--color-action-primary',
  '--color-action-primary-hover',
  '--color-action-danger-hover',
  '--color-status-success',
  '--color-status-success-bg',
  '--color-status-success-border',
  '--color-status-warning',
  '--color-status-warning-bg',
  '--color-status-warning-border',
  '--color-status-danger',
  '--color-status-danger-bg',
  '--color-status-danger-border',
  '--color-status-info',
  '--color-status-info-bg',
  '--color-status-info-border',
  '--color-status-neutral',
  '--color-status-neutral-bg',
  '--color-status-neutral-border',
  '--space-1',
  '--space-2',
  '--space-3',
  '--space-4',
  '--space-5',
  '--space-6',
  '--space-8',
  '--space-10',
  '--space-12',
  '--radius-sm',
  '--radius-md',
  '--radius-lg',
  '--radius-xl',
  '--radius-full',
  '--font-size-h1-mobile',
  '--font-size-h1',
  '--font-size-h2',
  '--font-size-h3',
  '--font-size-name',
  '--font-size-micro',
  '--font-size-kpi',
  '--color-action-primary-pressed',
  '--color-action-secondary-pressed',
  '--color-action-danger-pressed',
  '--color-header-focus',
  '--shadow-header-focus',
  '--shadow-header',
  '--shadow-panel',
  '--shadow-focus',
  '--font-family-sans',
  '--font-size-body',
  '--font-size-small',
  '--font-size-heading',
  '--line-height-body',
  '--line-height-heading',
  '--motion-fast',
  '--motion-medium',
]

describe('semantic design tokens', () => {
  it('maps every required role for explicit light and dark themes', () => {
    for (const name of requiredTokens) {
      expect(light[name], `light mapping for ${name}`).toBeDefined()
      expect(dark[name], `dark mapping for ${name}`).toBeDefined()
    }
  })

  it('uses the approved prototype values for the shared palette', () => {
    expect(light).toMatchObject({
      '--color-brand-primary': '#002060',
      '--color-brand-accent': '#ffc200',
      '--color-action-primary': '#002060',
      '--color-action-primary-hover': '#123b79',
      '--color-bg-page': '#f3f6fa',
      '--color-bg-surface': '#ffffff',
      '--color-bg-muted': '#eaf0f7',
      '--color-text-primary': '#101828',
      '--color-text-secondary': '#536174',
      '--color-border': '#b4c0d2',
    })
    expect(dark).toMatchObject({
      '--color-bg-page': '#0b1422',
      '--color-bg-surface': '#111f32',
      '--color-bg-raised': '#172941',
      '--color-bg-muted': '#1c3049',
      '--color-text-primary': '#eff4fb',
      '--color-text-secondary': '#b8c5d6',
      '--color-focus': '#82c9f2',
      '--color-selection': '#8cc4ff',
      '--color-action-primary': '#8cc4ff',
      '--color-action-primary-hover': '#a8d2ff',
      '--color-border': '#344960',
    })
  })

  it('follows the system when theme is absent or set to system', () => {
    expect(tokensCss).toContain('@media (prefers-color-scheme: dark)')
    expect(systemDark['--color-bg-page']).toBe(dark['--color-bg-page'])
    expect(systemDark['--color-text-primary']).toBe(
      dark['--color-text-primary'],
    )
    for (const name of requiredTokens) {
      expect(systemDark[name], `system mapping for ${name}`).toBe(dark[name])
    }
    expect(tokensCss).toContain(":root[data-theme='light']")
    expect(tokensCss).toContain(":root[data-theme='dark']")
  })

  it('retains the reduced-motion override', () => {
    expect(tokensCss).toContain('@media (prefers-reduced-motion: reduce)')
    const reducedRule =
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*([^{}]+)\s*\{([^}]*)\}/.exec(
        tokensCss,
      )
    expect(reducedRule?.[1]).toContain(":root[data-theme='light']")
    expect(reducedRule?.[1]).toContain(":root[data-theme='dark']")
    const reduced = variablesIn(reducedRule?.[2] ?? '')
    expect(reduced).toMatchObject({
      '--motion-fast': '0ms',
      '--motion-medium': '0ms',
    })
  })

  it('maps legacy stylesheet variables to neutral semantic tokens', () => {
    expect(stylesCss).toContain("@import './styles/tokens.css';")
    const aliases = variablesIn(
      /:root\s*\{([^}]*)\}/.exec(stylesCss)?.[1] ?? '',
    )
    expect(aliases).toMatchObject({
      '--bg': 'var(--color-bg-page)',
      '--surface': 'var(--color-bg-surface)',
      '--surface-alt': 'var(--color-bg-muted)',
      '--text': 'var(--color-text-primary)',
      '--text-muted': 'var(--color-text-secondary)',
      '--border': 'var(--color-border)',
      '--border-strong': 'var(--color-border-control)',
      '--primary': 'var(--color-action-primary)',
      '--danger': 'var(--color-status-danger)',
      '--focus': 'var(--color-focus)',
      '--shadow': 'none',
    })
    const fieldStart = stylesCss.indexOf("input:not([type='checkbox']")
    const fieldOpen = stylesCss.indexOf('{', fieldStart)
    const fieldClose = stylesCss.indexOf('}', fieldOpen)
    const fieldRule = stylesCss.slice(fieldOpen + 1, fieldClose)
    const buttonStart = stylesCss.indexOf('button,\n.btn {')
    const buttonOpen = stylesCss.indexOf('{', buttonStart)
    const buttonClose = stylesCss.indexOf('}', buttonOpen)
    const buttonRule = stylesCss.slice(buttonOpen + 1, buttonClose)
    expect(stylesCss.slice(fieldStart, fieldOpen)).toContain('textarea')
    expect(declarationsIn(fieldRule).border).toBe(
      '1px solid var(--border-strong)',
    )
    expect(declarationsIn(buttonRule).border).toBe(
      '1px solid var(--border-strong)',
    )
    expect(stylesCss).not.toMatch(/--(?:owner|company)-/i)
  })
})

describe('semantic token contrast', () => {
  it.each([
    ['light', light],
    ['dark', dark],
  ])('%s text and controls meet WCAG contrast thresholds', (_theme, map) => {
    for (const text of [
      '--color-text-primary',
      '--color-text-secondary',
      '--color-text-disabled',
      '--color-link',
    ]) {
      for (const surface of [
        '--color-bg-page',
        '--color-bg-surface',
        '--color-bg-muted',
      ]) {
        expect(
          contrastRatio(map[text]!, map[surface]!),
          `${text} on ${surface}`,
        ).toBeGreaterThanOrEqual(4.5)
      }
    }

    for (const [foreground, background] of [
      ['--color-text-on-primary', '--color-action-primary'],
      ['--color-text-on-danger', '--color-status-danger'],
      ['--color-text-on-accent', '--color-brand-accent'],
      ['--color-text-inverse', '--color-brand-primary'],
      ['--color-status-success', '--color-status-success-bg'],
      ['--color-status-warning', '--color-status-warning-bg'],
      ['--color-status-danger', '--color-status-danger-bg'],
      ['--color-status-info', '--color-status-info-bg'],
      ['--color-status-neutral', '--color-status-neutral-bg'],
    ]) {
      expect(
        contrastRatio(map[foreground]!, map[background]!),
        `${foreground} on ${background}`,
      ).toBeGreaterThanOrEqual(4.5)
    }

    for (const surface of ['--color-bg-page', '--color-bg-surface']) {
      expect(
        contrastRatio(map['--color-border-control']!, map[surface]!),
        `control boundary on ${surface}`,
      ).toBeGreaterThanOrEqual(3)
    }

    for (const boundary of [
      '--color-border-control',
      '--color-border-strong',
    ]) {
      for (const surface of ['--color-bg-page', '--color-bg-surface']) {
        expect(
          contrastRatio(map[boundary]!, map[surface]!),
          `${boundary} on ${surface}`,
        ).toBeGreaterThanOrEqual(3)
      }
    }

    for (const surface of [
      '--color-bg-page',
      '--color-bg-surface',
      '--color-bg-muted',
    ]) {
      expect(
        contrastRatio(map['--color-focus']!, map[surface]!),
        `focus on ${surface}`,
      ).toBeGreaterThanOrEqual(3)
    }

    for (const status of ['success', 'warning', 'danger', 'info', 'neutral']) {
      expect(
        contrastRatio(
          map[`--color-status-${status}-border`]!,
          map[`--color-status-${status}-bg`]!,
        ),
        `${status} boundary on status background`,
      ).toBeGreaterThanOrEqual(3)
    }
  })
})

describe('selected segment background', () => {
  function luminance(color: string) {
    const [red, green, blue] = color
      .match(/[\da-f]{2}/gi)!
      .map((channel) => Number.parseInt(channel, 16) / 255)
      .map((value) =>
        value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
      )
    return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!
  }

  it.each([
    ['light', light],
    ['dark', dark],
    ['system dark', systemDark],
  ])('is lighter than the track and readable in %s', (_name, map) => {
    // 負責人裁定：深淺色層級行為相似，選取的分段都要比軌道更亮。
    expect(luminance(map['--color-selected-bg']!)).toBeGreaterThan(
      luminance(map['--color-bg-muted']!),
    )
    expect(
      contrastRatio(map['--color-text-primary']!, map['--color-selected-bg']!),
    ).toBeGreaterThanOrEqual(4.5)
    expect(
      contrastRatio(map['--color-selection']!, map['--color-selected-bg']!),
    ).toBeGreaterThanOrEqual(3)
  })
})

describe('B0 pressed and header focus roles', () => {
  it.each([
    ['light', light],
    ['dark', dark],
    ['system', systemDark],
  ])('%s keeps pressed distinct and header focus readable', (_name, map) => {
    expect(map['--color-action-primary-pressed']).not.toBe(
      map['--color-action-primary-hover'],
    )
    for (const kind of ['primary', 'danger']) {
      expect(
        contrastRatio(
          map[`--color-text-on-${kind}`]!,
          map[`--color-action-${kind}-pressed`]!,
        ),
      ).toBeGreaterThanOrEqual(4.5)
    }
    expect(
      contrastRatio(
        map['--color-text-inverse']!,
        map['--color-brand-primary']!,
      ),
    ).toBeGreaterThanOrEqual(3)
  })
})

describe('#1305 clarity contrast', () => {
  const themes = [
    ['light', light],
    ['dark', dark],
    ['system dark', systemDark],
  ] as const
  const statuses = ['success', 'warning', 'danger', 'info', 'neutral']

  it.each(themes)(
    '%s container border separates cards from page and surface',
    (_name, map) => {
      // 容器邊框不是控制項邊界（那是 3:1），但卡片與頁底要分得出來：
      // 淺色原值 #d4dce7 對白卡只有 1.38:1，深色約 1.8:1，兩者要相當。
      for (const surface of ['--color-bg-page', '--color-bg-surface']) {
        expect(
          contrastRatio(map['--color-border']!, map[surface]!),
          `container border on ${surface}`,
        ).toBeGreaterThanOrEqual(1.6)
      }
    },
  )

  it.each(themes)(
    '%s selected fill is readable and visibly different from the surface',
    (_name, map) => {
      // 原則 2：名稱對比 ≥ 12；選中底色上用專用的選中文字色。
      expect(
        contrastRatio(
          map['--color-selected-text']!,
          map['--color-selected-fill']!,
        ),
      ).toBeGreaterThanOrEqual(12)
      expect(
        contrastRatio(
          map['--color-selection']!,
          map['--color-selected-fill']!,
        ),
      ).toBeGreaterThanOrEqual(4.5)
      expect(
        contrastRatio(
          map['--color-selected-fill']!,
          map['--color-bg-surface']!,
        ),
        'selected fill vs unselected surface',
      ).toBeGreaterThanOrEqual(1.35)
      expect(
        contrastRatio(map['--color-selected-fill']!, map['--color-bg-muted']!),
        'selected fill vs segment track',
      ).toBeGreaterThanOrEqual(1.1)
    },
  )

  it.each(themes)(
    '%s outline badge (待填) differs from the grey-filled ones',
    (_name, map) => {
      // 外框標籤：白底（surface）、主文字色、較深的框；灰底的草稿與作廢
      // 底色不同，黑白下也分得出來。
      expect(
        contrastRatio(
          map['--color-text-primary']!,
          map['--color-bg-surface']!,
        ),
      ).toBeGreaterThanOrEqual(4.5)
      expect(
        contrastRatio(
          map['--color-border-strong']!,
          map['--color-bg-surface']!,
        ),
        'outline border on surface',
      ).toBeGreaterThanOrEqual(3)
      expect(map['--color-status-neutral-bg']).not.toBe(
        map['--color-bg-surface'],
      )
    },
  )

  it.each(themes)(
    '%s judge colors (pass, fail, na) read as text and as frame',
    (_name, map) => {
      for (const status of ['success', 'danger', 'neutral']) {
        const color = map[`--color-status-${status}`]!
        const fill = map[`--color-status-${status}-bg`]!
        expect(
          contrastRatio(color, fill),
          `${status} text on fill`,
        ).toBeGreaterThanOrEqual(4.5)
        for (const surface of ['--color-bg-page', '--color-bg-surface']) {
          expect(
            contrastRatio(color, map[surface]!),
            `${status} frame on ${surface}`,
          ).toBeGreaterThanOrEqual(3)
        }
      }
    },
  )

  it.each(themes)(
    '%s notice body uses primary text on every status background',
    (_name, map) => {
      for (const status of statuses) {
        const fill = map[`--color-status-${status}-bg`]!
        expect(
          contrastRatio(map['--color-text-primary']!, fill),
          `primary text on ${status} background`,
        ).toBeGreaterThanOrEqual(4.5)
        // 前綴符號是 12–16px 的圖形文字，仍以 4.5:1 要求。
        expect(
          contrastRatio(map[`--color-status-${status}`]!, fill),
          `${status} prefix on ${status} background`,
        ).toBeGreaterThanOrEqual(4.5)
      }
    },
  )

  it.each(themes)(
    '%s dividers are one step lighter than container borders',
    (_name, map) => {
      for (const surface of ['--color-bg-page', '--color-bg-surface']) {
        const border = contrastRatio(map['--color-border']!, map[surface]!)
        const divider = contrastRatio(map['--color-divider']!, map[surface]!)
        expect(divider, `divider on ${surface}`).toBeGreaterThanOrEqual(1.15)
        expect(
          divider,
          `divider lighter than border on ${surface}`,
        ).toBeLessThan(border)
      }
    },
  )

  it.each(themes)(
    '%s group heading line is visible against the page and the card',
    (_name, map) => {
      for (const surface of ['--color-bg-page', '--color-bg-surface']) {
        expect(
          contrastRatio(map['--color-group-line']!, map[surface]!),
          `group line on ${surface}`,
        ).toBeGreaterThanOrEqual(3)
      }
    },
  )

  it('uses the mobile heading size even when data-theme is explicit', () => {
    // `--font-size-heading` 是頁標題別名；手機覆寫必須與淺色區塊同特異性，
    // 否則使用者明選淺色時別名會被蓋回 28px，頁標題擠到旁邊的元件。
    expect(tokensCss).toMatch(
      /@media \(max-width: 40rem\) \{[^}]*:root,\s*:root\[data-theme='light'\] \{[^}]*--font-size-heading: var\(--font-size-h1-mobile\)/s,
    )
  })

  it('keeps the page and section title sizes at the demo scale', () => {
    expect(light['--font-size-h1']).toBe('1.75rem')
    expect(light['--font-size-h1-mobile']).toBe('1.375rem')
    expect(light['--font-size-h2']).toBe('1.25rem')
    expect(light['--font-size-h2-mobile']).toBe('1.125rem')
  })
})
