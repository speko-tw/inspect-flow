import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router'

import '../../styles.css'
import './showcase.css'
import { Showcase } from './Showcase'
import type { ShowcaseData } from './data'

/**
 * 元件展示頁入口（僅開發與測試）。
 *
 * 用 `npm run dev` 後開 `/src/components/showcase/index.html`；
 * 查詢參數：`data`（normal／long／zero／many）、`theme`（light／dark）、
 * `c`（只顯示某一組，`sticky` 是真的 sticky 底部列）。
 * 這個檔案不被任何正式入口引用，Vite 正式建置只收 `index.html`，
 * 測試 `showcase.test.ts` 會驗證這一點。
 */
const params = new URLSearchParams(window.location.search)
const theme = params.get('theme')
document.documentElement.dataset.theme = theme === 'dark' ? 'dark' : 'light'
const data = (params.get('data') ?? 'normal') as ShowcaseData
const only = params.get('c') ?? undefined

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MemoryRouter>
      <Showcase data={data} only={only} />
    </MemoryRouter>
  </StrictMode>,
)
