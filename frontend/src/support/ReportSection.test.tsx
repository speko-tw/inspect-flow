// 支援頁區塊 ③ 寄信工具（SUP-AC04、AC08、AC09、AC36）。

import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { buildSystemInfoText } from '../reportProblem'
import ReportSection, { MAIL_ESCALATE_MS } from './ReportSection'

const CLICK_TIME = '2026-12-09T03:04:05.678Z'

/** 郵件連結在 jsdom 沒有導覽能力；攔下預設動作避免雜訊。 */
function swallowNavigation() {
  const stop = (event: Event) => event.preventDefault()
  document.addEventListener('click', stop)
  return () => document.removeEventListener('click', stop)
}

function mailLink() {
  return screen.getByRole<HTMLAnchorElement>('link', {
    name: '用郵件 App 寫信',
  })
}

function decodedBody(href: string) {
  const body = new URLSearchParams(href.slice(href.indexOf('?') + 1)).get(
    'body',
  )
  return body ?? ''
}

let removeStop: () => void

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(CLICK_TIME))
  removeStop = swallowNavigation()
})
afterEach(() => {
  removeStop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('SUP-AC08：方法一（郵件 App）', () => {
  it('按下後就地顯示「信件尚未寄出」，仍在前景約 1.2 秒後升級提示', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    render(<ReportSection from="/sheets" />)
    fireEvent.click(mailLink())
    const status = screen.getAllByRole('status')[0]
    expect(status).toHaveTextContent('正在嘗試開啟郵件 App，信件尚未寄出')
    act(() => {
      vi.advanceTimersByTime(MAIL_ESCALATE_MS + 10)
    })
    expect(status).toHaveTextContent('沒有跳出郵件 App 嗎？')
    expect(status.textContent).not.toContain('失敗了')
    expect(
      screen.getByRole('link', { name: '改用方法二：手動寄信' }),
    ).toBeInTheDocument()
  })

  it('頁面已失去焦點（郵件 App 開了）就不升級提示', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    render(<ReportSection from={null} />)
    fireEvent.click(mailLink())
    act(() => {
      vi.advanceTimersByTime(MAIL_ESCALATE_MS + 10)
    })
    expect(screen.getAllByRole('status')[0]).not.toHaveTextContent(
      '沒有跳出郵件 App 嗎？',
    )
  })

  it('常駐的跳轉連結把焦點移到方法二', () => {
    render(<ReportSection from={null} />)
    fireEvent.click(
      screen.getByRole('link', { name: '沒有郵件 App？直接跳到手動寄信' }),
    )
    expect(document.activeElement).toBe(
      document.getElementById('support-manual-send'),
    )
    expect(
      screen.getByRole('heading', { level: 3, name: /方法二/ }),
    ).toBeVisible()
  })

  it('連結是真的 mailto（不加 target），時間在按下當下才寫入', () => {
    render(<ReportSection from="/sheets" />)
    const link = mailLink()
    expect(link.getAttribute('href')).toMatch(/^mailto:support@speko\.tw\?/)
    expect(link).not.toHaveAttribute('target')

    vi.setSystemTime(new Date('2026-12-09T05:06:07.000Z'))
    fireEvent.pointerDown(link)
    expect(decodedBody(link.href)).toContain(
      '時間（UTC）：2026-12-09T05:06:07Z',
    )

    vi.setSystemTime(new Date('2026-12-09T05:06:30.000Z'))
    fireEvent.click(link)
    expect(decodedBody(link.href)).toContain(
      '時間（UTC）：2026-12-09T05:06:30Z',
    )
  })

  it('預覽的「時間」每秒更新', () => {
    render(<ReportSection from={null} />)
    expect(screen.getByText('時間（UTC）：2026-12-09T03:04:05Z')).toBeVisible()
    act(() => {
      vi.setSystemTime(new Date('2026-12-09T03:04:06.100Z'))
      vi.advanceTimersByTime(1000)
    })
    expect(screen.getByText('時間（UTC）：2026-12-09T03:04:07Z')).toBeVisible()
  })

  it('預覽完整顯示收件者、主旨、問題描述提示與系統資訊', () => {
    render(<ReportSection from="/projects/abc-123" />)
    expect(screen.getAllByText('support@speko.tw').length).toBeGreaterThan(0)
    expect(
      screen.getAllByText('[InspectFlow] （請輸入問題主旨）').length,
    ).toBeGreaterThan(0)
    expect(
      screen.getByText('【問題描述】發生了什麼事？當時在做什麼操作？'),
    ).toBeVisible()
    expect(screen.getByText('（可另外附上畫面截圖）')).toBeVisible()
    expect(
      screen.getByText('系統資訊（自動帶入，請保留，方便我們查問題）'),
    ).toBeVisible()
    expect(screen.getByText('頁面：/projects/:projectId')).toBeVisible()
  })
})

describe('SUP-R06：分流句在區塊 ③ 最前面', () => {
  it('分流句排在說明段與寄信工具之前', () => {
    render(<ReportSection from={null} />)
    const triage = screen.getByText(/請先找上面 ① 的窗口/, {
      selector: 'p',
    })
    const lead = screen.getByText(/系統本身的問題請寫信給 SPEKO 支援/)
    const heading = screen.getByRole('heading', { level: 2 })
    const method = screen.getByRole('heading', { level: 3, name: /方法一/ })
    const follows = (a: Node, b: Node) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(follows(heading, triage)).toBe(true)
    expect(follows(triage, lead)).toBe(true)
    expect(follows(lead, method)).toBe(true)
    // 寄信工具不因分流而隱藏。
    expect(mailLink()).toBeVisible()
  })
})

describe('郵件 App 提示在回到前景後清除', () => {
  it('頁面進過背景再回來，「信件尚未寄出」就不再顯示', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    render(<ReportSection from={null} />)
    fireEvent.click(mailLink())
    const status = screen.getAllByRole('status')[0]
    expect(status).toHaveTextContent('信件尚未寄出')
    const setVisibility = (state: 'hidden' | 'visible') => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: state,
      })
      document.dispatchEvent(new Event('visibilitychange'))
    }
    act(() => setVisibility('hidden'))
    act(() => {
      vi.advanceTimersByTime(MAIL_ESCALATE_MS + 10)
    })
    // 在背景時不會升級成「沒有跳出郵件 App」。
    expect(status).not.toHaveTextContent('沒有跳出郵件 App 嗎？')
    act(() => setVisibility('visible'))
    expect(status).toBeEmptyDOMElement()
  })
})

describe('郵件 App 提示：失去焦點也收回', () => {
  it('計時器到點時頁面已失去焦點（視窗式郵件 App），提示改回空白', () => {
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    render(<ReportSection from={null} />)
    fireEvent.click(mailLink())
    const status = screen.getAllByRole('status')[0]
    expect(status).toHaveTextContent('信件尚未寄出')
    hasFocus.mockReturnValue(false)
    act(() => {
      vi.advanceTimersByTime(MAIL_ESCALATE_MS + 10)
    })
    expect(status).toBeEmptyDOMElement()
  })
})

describe('SUP-AC08：方法二（手動寄信）', () => {
  function stubClipboard(writeText: (text: string) => Promise<void>) {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
  }

  it('四個複製鈕各自就地顯示「已複製」，內容正確', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    stubClipboard(writeText)
    render(<ReportSection from="/sheets" />)

    const cases: [string, (text: string) => void][] = [
      ['複製信箱', (text) => expect(text).toBe('support@speko.tw')],
      [
        '複製主旨',
        (text) => expect(text).toBe('[InspectFlow] （請輸入問題主旨）'),
      ],
      [
        '複製系統資訊',
        (text) => {
          expect(text.split('\n')[0]).toBe(
            '系統資訊（自動帶入，請保留，方便我們查問題）',
          )
          expect(text).toContain('頁面：/sheets')
        },
      ],
      [
        '複製整封範本',
        (text) => {
          expect(
            text.startsWith('主旨：[InspectFlow] （請輸入問題主旨）\n\n'),
          ).toBe(true)
          expect(text).toContain('【問題描述】發生了什麼事？')
        },
      ],
    ]
    for (const [name, check] of cases) {
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name }))
      })
      check(writeText.mock.calls.at(-1)![0] as string)
      const row = screen.getByRole('button', { name }).parentElement!
      expect(row.querySelector('[role="status"]')).toHaveTextContent('已複製')
      expect(row.querySelector('[role="status"]')).toHaveClass(
        'notice-success',
      )
    }
  })

  it('「複製系統資訊」與信件內文的系統資訊逐字相同', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    stubClipboard(writeText)
    render(<ReportSection from="/sheets" />)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '複製系統資訊' }))
    })
    const copied = writeText.mock.calls[0][0] as string
    const bodyLines = decodedBody(mailLink().href).split('\r\n')
    const tail = bodyLines.slice(bodyLines.indexOf('----------') + 1)
    expect(copied).toBe(tail.join('\n'))
    // 與組字函式的輸出一致（同一個函式產生）。
    expect(copied).toBe(
      buildSystemInfoText({
        version: __INSPECTFLOW_VERSION__,
        commit: __INSPECTFLOW_COMMIT__,
        routePattern: '/sheets',
        host: window.location.host,
        now: new Date(CLICK_TIME),
      }),
    )
  })

  it('剪貼簿失敗：自動反白並提示手動選取，不退回 execCommand', async () => {
    stubClipboard(vi.fn().mockRejectedValue(new Error('denied')))
    const exec = vi.fn()
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: exec,
    })
    render(<ReportSection from={null} />)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '複製信箱' }))
    })
    const row = screen.getByRole('button', { name: '複製信箱' }).parentElement!
    expect(row.querySelector('[role="alert"]')).toHaveTextContent(
      '無法自動複製，請長按上方文字手動選取',
    )
    expect(window.getSelection()?.toString()).toBe('support@speko.tw')
    expect(exec).not.toHaveBeenCalled()
  })

  it('沒有 Clipboard API 時走同一條失敗路徑', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined })
    render(<ReportSection from={null} />)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '複製主旨' }))
    })
    const row = screen.getByRole('button', { name: '複製主旨' }).parentElement!
    expect(row.querySelector('[role="alert"]')).toHaveTextContent(
      '無法自動複製，請長按上方文字手動選取',
    )
  })

  it('提醒寄出前改主旨並寫下描述', () => {
    render(<ReportSection from={null} />)
    expect(
      screen.getByText(
        '把主旨裡的括號提示改成一句話，並寫下「你在做什麼、預期如何、實際發生什麼」。',
      ),
    ).toBeVisible()
  })
})

describe('SUP-AC04、AC09：信件的頁面與網站欄', () => {
  it.each([
    ['/sheets', '頁面：/sheets'],
    ['/projects/abc-123', '頁面：/projects/:projectId'],
    ['/login', '頁面：/login'],
    ['/setup', '頁面：/setup'],
    [null, '頁面：/support'],
    ['/no/such/route', '頁面：未對應頁面'],
  ])('來源 %s 寫成 %s，且不含實際 ID', (from, line) => {
    render(<ReportSection from={from} />)
    const body = decodedBody(mailLink().href)
    expect(body.split('\r\n')).toContain(line)
    expect(body).not.toMatch(/abc-123/)
  })

  it('信件內只有版本、頁面、網站、UTC 時間四項系統資訊', () => {
    render(<ReportSection from="/sheets" />)
    const lines = decodedBody(mailLink().href).split('\r\n')
    const info = lines.slice(lines.indexOf('----------') + 2)
    expect(info.map((line) => line.split('：')[0])).toEqual([
      '版本',
      '頁面',
      '網站',
      '時間（UTC）',
    ])
  })
})

describe('SUP-AC36：回報區的回饋方式', () => {
  it('結果用 role=status，不用 alert，也不呼叫 confirm', () => {
    const confirm = vi.spyOn(window, 'confirm')
    const alertFn = vi.spyOn(window, 'alert')
    render(<ReportSection from={null} />)
    fireEvent.click(mailLink())
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getAllByRole('status').length).toBeGreaterThan(0)
    expect(confirm).not.toHaveBeenCalled()
    expect(alertFn).not.toHaveBeenCalled()
  })
})
