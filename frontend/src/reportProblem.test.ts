import { afterEach, describe, expect, it } from 'vitest'

import {
  buildReportMailto,
  buildReportTemplate,
  buildSystemInfoText,
  formatUtcSeconds,
  MAIL_DIVIDER,
  systemInfoLines,
  MAILTO_MAX_LENGTH,
  reportSiteHost,
  routePatternFor,
  UNMATCHED_ROUTE_LABEL,
} from './reportProblem'
import { ROUTES } from './routes'
import { SUPPORT_EMAIL, SUPPORT_SUBJECT } from './support'

const NOW = new Date('2026-12-08T03:04:05.678Z')

const INFO = {
  version: '0.7.0',
  commit: 'abc1234',
  routePattern: '/projects/:projectId',
  host: 'inspect.example.test',
  now: NOW,
}

function parse(href: string) {
  expect(href.startsWith(`mailto:${SUPPORT_EMAIL}?`)).toBe(true)
  const params = new URLSearchParams(href.slice(href.indexOf('?') + 1))
  return { subject: params.get('subject'), body: params.get('body') ?? '' }
}

describe('buildReportMailto', () => {
  it('sends to the support mailbox with a prefilled subject prompt', () => {
    const { subject } = parse(buildReportMailto(INFO))
    expect(subject).toBe(SUPPORT_SUBJECT)
    expect(subject).toBe('[InspectFlow] （請輸入問題主旨）')
  })

  it('starts with the prompt, leaves two blank lines, then details', () => {
    const { body } = parse(buildReportMailto(INFO))
    const lines = body.split('\r\n')
    expect(lines.slice(0, 7)).toEqual([
      '【問題描述】發生了什麼事？當時在做什麼操作？',
      '（可另外附上畫面截圖）',
      '',
      '',
      '----------',
      '系統資訊（自動帶入，請保留，方便我們查問題）',
      '版本：InspectFlow v0.7.0（abc1234）',
    ])
    expect(lines).toContain('版本：InspectFlow v0.7.0（abc1234）')
    expect(lines).toContain('頁面：/projects/:projectId')
    expect(lines).toContain('網站：inspect.example.test')
    expect(lines).toContain('時間（UTC）：2026-12-08T03:04:05Z')
  })

  it('omits the commit when none was injected', () => {
    const { body } = parse(buildReportMailto({ ...INFO, commit: '' }))
    expect(body).toContain('版本：InspectFlow v0.7.0\r\n')
    expect(body).not.toContain('v0.7.0（')
  })

  it('omits the time line when no click time is given', () => {
    const { body } = parse(buildReportMailto({ ...INFO, now: undefined }))
    expect(body).not.toContain('時間（UTC）：')
  })

  it('uses percent-encoding only: no plus signs, CRLF as %0D%0A', () => {
    const href = buildReportMailto(INFO)
    expect(href).not.toContain('+')
    expect(href).not.toContain(' ')
    expect(href).not.toContain('\n')
    expect(href).toContain('%0D%0A')
    expect(href).toContain(
      `subject=${encodeURIComponent('[InspectFlow] （請輸入問題主旨）')}&`,
    )
    expect(href).toContain('subject=%5BInspectFlow%5D%20')
  })

  it('encodes characters that would otherwise break the link', () => {
    const { body } = parse(
      buildReportMailto({ ...INFO, host: 'a&b=c#d?e+f.test' }),
    )
    expect(body).toContain('網站：a&b=c#d?e+f.test')
    const href = buildReportMailto({ ...INFO, host: 'a&b=c#d?e+f.test' })
    expect(href.split('#')).toHaveLength(1)
    expect(href.split('?')).toHaveLength(2)
  })

  it('stays within the length limit for ordinary and extreme input', () => {
    const ordinary = buildReportMailto(INFO).length
    // 實際長度約 880；若提示文字變長到接近上限，捨棄順序就會提早啟動。
    expect(ordinary).toBeGreaterThan(700)
    expect(ordinary).toBeLessThanOrEqual(1000)
    expect(ordinary).toBeLessThanOrEqual(MAILTO_MAX_LENGTH)
    const extreme = buildReportMailto({
      ...INFO,
      commit: 'f'.repeat(40),
      host: `${'a'.repeat(60)}.`.repeat(4) + 'example.test:65535',
      routePattern: '/x/:'.repeat(60),
    })
    expect(extreme.length).toBeLessThanOrEqual(MAILTO_MAX_LENGTH)
    expect(extreme).toContain('mailto:support@speko.tw?')
    expect(extreme).not.toContain('+')
  })

  it('never contains query, hash, or ids from the current page', () => {
    // 路由樣板由 routePatternFor 產生；樣板本身不含實際值。
    const pattern = routePatternFor(
      '/projects/2f9c6d7e-1234-4abc-8def-000000000001',
    )
    const body = parse(
      buildReportMailto({ ...INFO, routePattern: pattern }),
    ).body
    expect(body).toContain(':projectId')
    expect(body).not.toContain('2f9c6d7e')
    expect(body).not.toMatch(/[?#]/)
  })
})

describe('routePatternFor', () => {
  it('returns the route template instead of the concrete path', () => {
    const id = '2f9c6d7e-1234-4abc-8def-000000000001'
    expect(routePatternFor(`/projects/${id}`)).toBe(ROUTES.projectHome.path)
    expect(routePatternFor(`/projects/${id}`)).not.toContain(id)
    expect(routePatternFor('/login')).toBe('/login')
    expect(routePatternFor('/setup')).toBe('/setup')
  })

  it('reports an unknown path as unmatched without echoing it', () => {
    expect(routePatternFor('/no/such/page/secret-token')).toBe(
      UNMATCHED_ROUTE_LABEL,
    )
    expect(UNMATCHED_ROUTE_LABEL).toBe('未對應頁面')
  })
})

describe('formatUtcSeconds', () => {
  it('formats ISO 8601 UTC to the second without milliseconds', () => {
    expect(formatUtcSeconds(NOW)).toBe('2026-12-08T03:04:05Z')
    expect(formatUtcSeconds(NOW)).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/,
    )
  })
})

describe('reportSiteHost', () => {
  afterEach(() => {
    document
      .querySelectorAll('meta[name="inspectflow-base-path"]')
      .forEach((meta) => meta.remove())
  })

  function setBasePath(content: string) {
    const meta = document.createElement('meta')
    meta.name = 'inspectflow-base-path'
    meta.content = content
    document.head.append(meta)
  }

  it('is just the host when no base path is set', () => {
    expect(reportSiteHost()).toBe(window.location.host)
  })

  it('adds the base path of a sub-path deployment to the host', () => {
    setBasePath('/inspect-flow')
    expect(reportSiteHost()).toBe(`${window.location.host}/inspect-flow`)
  })

  it('never ends with a slash', () => {
    setBasePath('/inspect-flow/')
    expect(reportSiteHost()).toBe(`${window.location.host}/inspect-flow`)
  })

  it('shows up in the mail body and leaves the page line without it', () => {
    setBasePath('/inspect-flow')
    const { body } = parse(
      buildReportMailto({ ...INFO, host: reportSiteHost() }),
    )
    expect(body).toContain(`網站：${window.location.host}/inspect-flow\r\n`)
    expect(body).toContain('頁面：/projects/:projectId\r\n')
  })
})

describe('systemInfoLines 與複製用文字（SUP-R10、R11）', () => {
  it('系統資訊標題加四個欄位，時間欄位名稱為「時間（UTC）」', () => {
    expect(systemInfoLines(INFO)).toEqual([
      '系統資訊（自動帶入，請保留，方便我們查問題）',
      '版本：InspectFlow v0.7.0（abc1234）',
      '頁面：/projects/:projectId',
      '網站：inspect.example.test',
      '時間（UTC）：2026-12-08T03:04:05Z',
    ])
  })

  it('複製的系統資訊與信件內文的系統資訊逐行相同', () => {
    const { body } = parse(buildReportMailto(INFO))
    const lines = body.split('\r\n')
    const tail = lines.slice(lines.indexOf(MAIL_DIVIDER) + 1)
    expect(buildSystemInfoText(INFO)).toBe(tail.join('\n'))
  })

  it('整封範本含主旨、問題描述提示、分隔線與系統資訊', () => {
    const template = buildReportTemplate(INFO)
    expect(
      template.startsWith('主旨：[InspectFlow] （請輸入問題主旨）\n\n'),
    ).toBe(true)
    expect(template).toContain('【問題描述】發生了什麼事？當時在做什麼操作？')
    expect(template).toContain(`\n\n\n${MAIL_DIVIDER}\n`)
    expect(template.endsWith(buildSystemInfoText(INFO))).toBe(true)
  })
})
