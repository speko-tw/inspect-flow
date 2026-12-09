// 使用單位識別（SUP-AC15～AC17）。

import { act, fireEvent, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import AuthLayout from '../auth/AuthLayout'
import {
  FULL_PROFILE_BODY,
  GENERIC_PROFILE_BODY,
  stubSupportBackend,
} from '../testing/supportBackend'
import type { DeploymentProfile } from './api'

async function renderCard(options?: { badge?: boolean }) {
  await act(async () => {
    render(
      <MemoryRouter>
        <AuthLayout
          deploymentIdentity
          environmentBadge={options?.badge ?? true}
          title="登入"
        >
          <p>內容</p>
        </AuthLayout>
      </MemoryRouter>,
    )
  })
}

function withLogo(
  patch: Partial<DeploymentProfile['identity']>,
  logo: DeploymentProfile['branding']['logo'],
): DeploymentProfile {
  return {
    ...GENERIC_PROFILE_BODY,
    identity: { ...GENERIC_PROFILE_BODY.identity, ...patch },
    branding: { logo },
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  document.head.querySelector('meta[name="inspectflow-base-path"]')?.remove()
})

describe('SUP-AC15：Logo 與名稱', () => {
  it('完整設定：Logo 加名稱，兩張 <img> 由 CSS 切換、alt 為空', async () => {
    stubSupportBackend({ profile: FULL_PROFILE_BODY })
    await renderCard()
    const images = Array.from(document.querySelectorAll('img'))
    expect(images).toHaveLength(2)
    expect(images.map((img) => img.getAttribute('alt'))).toEqual(['', ''])
    expect(images[0].getAttribute('src')).toBe(
      '/api/v1/deployment/logo/light?v=aaaaaaaaaaaa',
    )
    expect(images[1].getAttribute('src')).toBe(
      '/api/v1/deployment/logo/dark?v=bbbbbbbbbbbb',
    )
    // 依寬高預留空間，避免版面位移。
    expect(images[0]).toHaveAttribute('width', '480')
    expect(images[0]).toHaveAttribute('height', '120')
    expect(images[0].style.aspectRatio).toBe('480 / 120')
    expect(screen.getByText('示範公司')).toBeVisible()
    expect(document.querySelector('.deployment-logo--plate')).toBeNull()
  })

  it('子路徑部署：Logo 網址用 withBasePath 組出', async () => {
    const meta = document.createElement('meta')
    meta.name = 'inspectflow-base-path'
    meta.content = '/inspect-flow'
    document.head.append(meta)
    stubSupportBackend({ profile: FULL_PROFILE_BODY })
    await renderCard()
    expect(document.querySelector('img')?.getAttribute('src')).toBe(
      '/inspect-flow/api/v1/deployment/logo/light?v=aaaaaaaaaaaa',
    )
  })

  it('只有淺色版：同一張圖在深色主題放在白底板上', async () => {
    stubSupportBackend({
      profile: withLogo(
        { display_name: '示範公司' },
        {
          alt: '示範公司',
          light: { version: 'aaaaaaaaaaaa', width: 100, height: 50 },
          dark: null,
        },
      ),
    })
    await renderCard()
    expect(document.querySelectorAll('img')).toHaveLength(1)
    expect(document.querySelector('.deployment-logo--plate')).not.toBeNull()
  })

  it.each([
    ['有 logo_alt', '示範公司標誌', '示範公司標誌'],
    ['沒有任何文字', null, '使用單位標誌'],
  ])(
    '只有 Logo（%s）：alt 依序取 logo_alt、固定文字',
    async (_n, alt, want) => {
      stubSupportBackend({
        profile: withLogo(
          {},
          {
            alt,
            light: { version: 'aaaaaaaaaaaa', width: 100, height: 50 },
            dark: null,
          },
        ),
      })
      await renderCard()
      expect(document.querySelector('img')).toHaveAttribute('alt', want)
    },
  )

  it('只有名稱：沒有圖，只顯示名稱', async () => {
    stubSupportBackend({
      profile: withLogo({ display_name: '示範公司' }, null),
    })
    await renderCard()
    expect(document.querySelector('img')).toBeNull()
    expect(screen.getByText('示範公司')).toBeVisible()
  })

  it('Logo 載入失敗：改顯示名稱文字', async () => {
    stubSupportBackend({ profile: FULL_PROFILE_BODY })
    await renderCard()
    fireEvent.error(document.querySelector('img')!)
    expect(document.querySelector('img')).toBeNull()
    expect(screen.getByText('示範公司')).toBeVisible()
  })

  it.each([
    ['無設定（通用模式）', GENERIC_PROFILE_BODY],
    ['profile 500', 'server-error'],
    ['格式不符', { identity: 7 }],
  ])('%s：通用版，沒有識別區塊也沒有錯誤', async (_n, profile) => {
    stubSupportBackend({ profile })
    await renderCard()
    expect(document.querySelector('.deployment-identity')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('InspectFlow 工程查核系統')).toBeVisible()
    expect(screen.getByRole('heading', { name: '登入' })).toBeVisible()
  })
})

describe('SUP-AC16：環境標籤徽章與系統名稱', () => {
  it('有 environment_label 時顯示純文字徽章，沒有就不顯示', async () => {
    stubSupportBackend({ profile: FULL_PROFILE_BODY })
    await renderCard()
    const badge = screen.getByText('試用環境')
    expect(badge).toHaveClass('deployment-env-badge')
    expect(badge.getAttribute('style')).toBeNull()
  })

  it('沒有 environment_label 就沒有徽章；系統名稱不被名稱取代', async () => {
    stubSupportBackend({
      profile: withLogo({ display_name: '示範公司' }, null),
    })
    await renderCard()
    expect(document.querySelector('.deployment-env-badge')).toBeNull()
    expect(screen.getByText('InspectFlow 工程查核系統')).toBeVisible()
  })

  it('首次設定頁式的版面（不要求徽章）不顯示徽章', async () => {
    stubSupportBackend({ profile: FULL_PROFILE_BODY })
    await renderCard({ badge: false })
    expect(document.querySelector('.deployment-env-badge')).toBeNull()
    expect(screen.getByText('示範公司')).toBeVisible()
  })

  it('只換 display_name：識別區以外的畫面完全相同（名稱只是顯示文字）', async () => {
    // 行為測試取代原本的原始碼正規式：後者只是啟發式，擋不住換寫法。
    // 限制：這裡只比對登入外殼的輸出，不證明所有程式路徑都沒有用名稱分支。
    async function outside(name: string) {
      stubSupportBackend({
        profile: withLogo({ display_name: name }, null),
      })
      const view = render(
        <MemoryRouter>
          <AuthLayout deploymentIdentity environmentBadge title="登入">
            <p>內容</p>
          </AuthLayout>
        </MemoryRouter>,
      )
      await act(async () => {})
      await screen.findByText(name)
      const clone = view.container.cloneNode(true) as HTMLElement
      clone.querySelector('.deployment-identity')?.remove()
      const html = clone.innerHTML
      view.unmount()
      vi.unstubAllGlobals()
      return html
    }
    const first = await outside('甲公司')
    const second = await outside('乙公司')
    expect(first).toBe(second)
  })
})

describe('SUP-AC17：SPEKO 頁尾不受設定影響', () => {
  it('頁尾元件不接受設定輸入、不 import 部署資料', () => {
    const footer = readFileSync('src/VersionFooter.tsx', 'utf8')
    expect(footer).not.toMatch(/deployment|useDeploymentProfile|profile/i)
    expect(readFileSync('src/styles/site-footer.css', 'utf8')).not.toMatch(
      /deployment/,
    )
  })

  it('使用單位 Logo 的樣式不用 fixed、absolute 或 sticky', () => {
    const css = readFileSync('src/deployment/deployment.css', 'utf8')
    expect(css).not.toMatch(/position:\s*(fixed|absolute|sticky)/)
    expect(css).toMatch(/max-height:\s*56px/)
  })
})

describe('SUP-AC15：主題切換不靠 JavaScript', () => {
  it('CSS 以三組選擇器切換淺深色圖與白底板', () => {
    const css = readFileSync('src/deployment/deployment.css', 'utf8')
    expect(css).toContain(
      ":root[data-theme='dark'] .deployment-logo__img--dark",
    )
    expect(css).toContain(
      ':root:not([data-theme]) .deployment-logo__img--dark',
    )
    expect(css).toContain("[data-theme='system']")
    expect(css).toContain('.deployment-logo--plate')
    const source = readFileSync(
      'src/deployment/DeploymentIdentity.tsx',
      'utf8',
    )
    expect(source).not.toMatch(/matchMedia|data-theme|prefers-color-scheme/)
  })
})
