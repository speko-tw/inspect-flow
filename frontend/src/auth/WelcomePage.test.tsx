// 無權限歡迎頁（#1155、SUP-AC38～AC40）。只用示範資料。

import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  FULL_PROFILE_BODY,
  GENERIC_PROFILE_BODY,
  stubSupportBackend,
} from '../testing/supportBackend'
import WelcomePage from './WelcomePage'

function LocationProbe() {
  const location = useLocation()
  return (
    <p data-testid="probe">
      {location.pathname}|{JSON.stringify(location.state)}
    </p>
  )
}

async function renderWelcome() {
  await act(async () => {
    render(
      <MemoryRouter initialEntries={['/welcome']}>
        <Routes>
          <Route element={<WelcomePage />} path="/welcome" />
          <Route element={<LocationProbe />} path="/support/*" />
        </Routes>
      </MemoryRouter>,
    )
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('SUP-AC38：有設定窗口', () => {
  it('顯示識別、說明與兩位窗口的欄位；電話與信箱是連結', async () => {
    stubSupportBackend({ profile: FULL_PROFILE_BODY })
    await renderWelcome()

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: '先確認你的帳號可以使用哪些功能',
      }),
    ).toBeVisible()
    expect(screen.getByText('示範公司')).toBeVisible()
    expect(screen.getByText('InspectFlow 工程查核系統')).toBeVisible()
    expect(
      screen.getByRole('heading', { name: '你現在可以做什麼' }),
    ).toBeVisible()

    const panel = screen.getByRole('complementary', { name: '聯絡窗口' })
    expect(panel).toHaveTextContent('系統管理組')
    expect(panel).toHaveTextContent('帳號與密碼、權限、加入專案')
    expect(panel).toHaveTextContent('週一至週五 08:30–17:30')
    expect(panel).toHaveTextContent('示範廠擴建工程 專案窗口')
    expect(panel).toHaveTextContent('現場緊急狀況請直接來電')
    // 第一位有 tel、第二位沒有：只有第一位的電話是撥號連結。
    expect(
      screen.getByRole('link', { name: '(02) 0000-0000 分機 101' }),
    ).toHaveAttribute('href', 'tel:%2B886200000000%2C101')
    expect(
      screen.getByRole('link', { name: 'it-admin@example.test' }),
    ).toHaveAttribute('href', 'mailto:it-admin%40example.test')
    expect(screen.queryByRole('link', { name: /分機 205/ })).toBeNull()
    expect(screen.getByText('(02) 0000-0000 分機 205')).toBeVisible()
    expect(screen.getByRole('button', { name: '聯絡公司窗口' })).toBeVisible()
    expect(screen.queryByText(/目前沒有設定聯絡窗口/)).toBeNull()
  })

  it('「聯絡公司窗口」把焦點移到窗口卡', async () => {
    stubSupportBackend({ profile: FULL_PROFILE_BODY })
    await renderWelcome()

    fireEvent.click(screen.getByRole('button', { name: '聯絡公司窗口' }))

    expect(
      screen.getByRole('complementary', { name: '聯絡窗口' }),
    ).toHaveFocus()
  })

  it('窗口內容當純文字、不合法的 tel 與信箱不產生連結（SUP-R12）', async () => {
    stubSupportBackend({
      profile: {
        ...GENERIC_PROFILE_BODY,
        support: {
          contacts: [
            {
              title: '<script>alert(1)</script>',
              name: null,
              scope: null,
              phone: '0000',
              tel: 'javascript:alert(1)',
              email: 'not-an-email',
              hours: null,
              note: null,
            },
          ],
        },
      },
    })
    await renderWelcome()

    expect(screen.getByText('<script>alert(1)</script>')).toBeVisible()
    const panel = screen.getByRole('complementary', { name: '聯絡窗口' })
    expect(panel.querySelector('a')).toBeNull()
    expect(panel).toHaveTextContent('not-an-email')
  })
})

describe('SUP-AC39：沒有設定窗口', () => {
  it('通用模式：只有產品名，窗口卡說明向提供帳號的人詢問', async () => {
    stubSupportBackend({ profile: GENERIC_PROFILE_BODY })
    await renderWelcome()

    expect(screen.getByText('InspectFlow 工程查核系統')).toBeVisible()
    expect(document.querySelector('.deployment-identity__name')).toBeNull()
    expect(document.querySelector('img')).toBeNull()
    const panel = screen.getByRole('complementary', { name: '聯絡窗口' })
    expect(panel).toHaveTextContent('目前沒有設定聯絡窗口。')
    expect(panel).toHaveTextContent('請詢問提供你帳號的人')
    expect(panel).toHaveTextContent('系統管理員')
    expect(screen.queryByRole('button')).toBeNull()
    // 對使用者說人話：不出現設定檔、環境變數等技術字眼（SUP-AC06 同級）。
    expect(document.body).not.toHaveTextContent(/設定檔|環境變數/)
  })

  it('profile 失敗：識別區只剩產品名、無主要按鈕、不斷言「沒有窗口」', async () => {
    stubSupportBackend({ profile: 'server-error' })
    await renderWelcome()

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: '先確認你的帳號可以使用哪些功能',
      }),
    ).toBeVisible()
    expect(document.querySelector('.deployment-identity__name')).toBeNull()
    expect(document.querySelector('img')).toBeNull()
    expect(screen.getByText('InspectFlow 工程查核系統')).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
    const panel = screen.getByRole('complementary', { name: '聯絡窗口' })
    expect(panel).toHaveTextContent('暫時無法載入聯絡窗口資料。')
    expect(panel).toHaveTextContent('請詢問提供你帳號的人')
    // 讀取失敗時不知道有沒有窗口，不能當成「沒有設定」。
    expect(panel).not.toHaveTextContent('目前沒有設定聯絡窗口')
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
      '重新載入',
    ])
    expect(screen.getByRole('button', { name: '重新載入' })).toHaveClass('btn')
    expect(document.body).not.toHaveTextContent(/設定檔|環境變數/)
  })

  it('重新載入：焦點移到窗口卡，成功後仍在窗口卡', async () => {
    const backend = stubSupportBackend({ profile: 'server-error' })
    await renderWelcome()
    const panel = screen.getByRole('complementary', { name: '聯絡窗口' })
    expect(panel).not.toHaveFocus()

    // 先失敗一次：按鈕留在原處，焦點在窗口卡。
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
    })
    expect(panel).toHaveFocus()
    expect(screen.getByText('暫時無法載入聯絡窗口資料。')).toBeVisible()

    backend.set({ profile: FULL_PROFILE_BODY })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
    })
    expect(screen.getByText('系統管理組')).toBeVisible()
    expect(screen.queryByText('暫時無法載入聯絡窗口資料。')).toBeNull()
    expect(panel).toHaveFocus()
  })

  it('載入中：顯示載入提示，尚未決定時不放主要按鈕', async () => {
    stubSupportBackend({ profile: 'hang' })
    await act(async () => {
      render(
        <MemoryRouter initialEntries={['/welcome']}>
          <WelcomePage />
        </MemoryRouter>,
      )
    })

    expect(screen.getByText('載入窗口資料中…')).toBeVisible()
    expect(screen.queryByRole('button')).toBeNull()
    // 步驟 2 用中性文案，不指名窗口或提供帳號的人；並預留按鈕空間。
    const step = screen.getAllByRole('listitem')[1]
    expect(step).toHaveTextContent('請聯絡能幫你開通權限的人')
    expect(step).not.toHaveTextContent('公司窗口')
    expect(document.querySelector('.welcome-actions-reserve')).not.toBeNull()
  })
})

describe('SUP-AC40：Logo 與資源連結', () => {
  it('有 Logo 與名稱：兩張 <img> 的 alt 為空，名稱以文字顯示', async () => {
    stubSupportBackend({ profile: FULL_PROFILE_BODY })
    await renderWelcome()

    const images = Array.from(document.querySelectorAll('img'))
    expect(images).toHaveLength(2)
    expect(images.map((img) => img.getAttribute('alt'))).toEqual(['', ''])
    expect(images[0].getAttribute('src')).toBe(
      '/api/v1/deployment/logo/light?v=aaaaaaaaaaaa',
    )
  })

  it('只有 Logo 沒有名稱：alt 取 logo_alt', async () => {
    stubSupportBackend({
      profile: {
        ...GENERIC_PROFILE_BODY,
        branding: {
          logo: {
            alt: '示範標誌',
            light: { version: 'aaaaaaaaaaaa', width: 100, height: 40 },
            dark: null,
          },
        },
      },
    })
    await renderWelcome()

    expect(screen.getByRole('img', { name: '示範標誌' })).toBeVisible()
  })

  it('Logo 載入失敗：改顯示名稱文字，不顯示錯誤', async () => {
    stubSupportBackend({ profile: FULL_PROFILE_BODY })
    await renderWelcome()

    for (const img of Array.from(document.querySelectorAll('img'))) {
      fireEvent.error(img)
    }

    expect(document.querySelector('img')).toBeNull()
    expect(screen.getByText('示範公司')).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('三個資源連結帶來源頁，連到手冊、Q&A、支援頁', async () => {
    stubSupportBackend({ profile: GENERIC_PROFILE_BODY })
    await renderWelcome()
    const links = [
      ['閱讀操作手冊', '/support/manual'],
      ['查看常見問題', '/support/faq'],
      ['開啟支援資訊', '/support'],
    ] as const

    for (const [name, path] of links) {
      expect(screen.getByRole('link', { name })).toHaveAttribute('href', path)
    }
    await act(async () => {
      fireEvent.click(screen.getByRole('link', { name: '閱讀操作手冊' }))
    })
    expect(screen.getByTestId('probe')).toHaveTextContent(
      '/support/manual|{"from":"/welcome"}',
    )
  })

  it('只讀公開 profile，不請求任何專案或公司資料（SUP-R47）', async () => {
    const backend = stubSupportBackend({ profile: FULL_PROFILE_BODY })
    await renderWelcome()

    expect(backend.requested).toEqual(['/api/v1/deployment/profile'])
  })
})

describe('SUP-AC40：清單與識別區排版', () => {
  it('有窗口：步驟 2 指向公司窗口，不出現「窗口尚未設定」', async () => {
    stubSupportBackend({ profile: FULL_PROFILE_BODY })
    await renderWelcome()

    const steps = screen.getAllByRole('listitem')
    expect(steps).toHaveLength(2)
    expect(steps[1]).toHaveTextContent('請聯絡負責開通權限的公司窗口')
    expect(screen.queryByText(/窗口尚未設定/)).toBeNull()
  })

  it('沒有窗口：步驟 2 改為詢問提供帳號的人，窗口卡只有一段說明', async () => {
    stubSupportBackend({ profile: GENERIC_PROFILE_BODY })
    await renderWelcome()

    const steps = screen.getAllByRole('listitem')
    expect(steps).toHaveLength(2)
    expect(steps[1]).toHaveTextContent('請詢問提供你帳號的人或系統管理員')
    const panel = screen.getByRole('complementary', { name: '聯絡窗口' })
    expect(panel.querySelectorAll('p')).toHaveLength(1)
    expect(panel).not.toHaveTextContent('公司尚未提供聯絡窗口')
  })

  it('名稱與產品名垂直堆疊在同一個文字區塊，Logo 在其左側', async () => {
    stubSupportBackend({ profile: FULL_PROFILE_BODY })
    await renderWelcome()

    const text = document.querySelector('.deployment-identity__text')!
    expect(text.children).toHaveLength(2)
    expect(text.children[0]).toHaveTextContent('示範公司')
    expect(text.children[1]).toHaveTextContent('InspectFlow 工程查核系統')
    expect(
      document.querySelector('.deployment-logo')!.nextElementSibling,
    ).toBe(text)
  })

  it('三個資源連結在導覽區內依序排列', async () => {
    stubSupportBackend({ profile: GENERIC_PROFILE_BODY })
    await renderWelcome()

    const nav = screen.getByRole('navigation', { name: '操作資源' })
    expect(
      Array.from(nav.querySelectorAll('a')).map((a) => a.textContent),
    ).toEqual(['閱讀操作手冊', '查看常見問題', '開啟支援資訊'])
  })

  /** 讓 profile 請求停在手上，測試自己決定何時回應。 */
  function deferProfile(body: unknown) {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        await gate
        return Response.json(body)
      }),
    )
    return release
  }

  async function renderBare() {
    await act(async () => {
      render(
        <MemoryRouter initialEntries={['/welcome']}>
          <WelcomePage />
        </MemoryRouter>,
      )
    })
  }

  it('有名稱與 Logo 的 profile 回來後，識別區重新掛載（淡入重跑）', async () => {
    const release = deferProfile(FULL_PROFILE_BODY)
    await renderBare()
    const loading = document.querySelector('.deployment-identity')!
    expect(loading).toBeInstanceOf(HTMLElement)
    expect(loading.querySelector('.deployment-identity__name')).toBeNull()

    await act(async () => {
      release()
    })

    expect(loading.isConnected).toBe(false)
    const branded = document.querySelector('.deployment-identity')!
    expect(branded).not.toBe(loading)
    expect(branded.querySelector('.deployment-identity__name')).not.toBeNull()
  })

  it('預設部署（沒有名稱與 Logo）profile 回來後，識別區不重掛', async () => {
    const release = deferProfile(GENERIC_PROFILE_BODY)
    await renderBare()
    const loading = document.querySelector('.deployment-identity')!

    await act(async () => {
      release()
    })

    expect(loading.isConnected).toBe(true)
    expect(document.querySelector('.deployment-identity')).toBe(loading)
    expect(screen.getByText('InspectFlow 工程查核系統')).toBeVisible()
  })
})
