/// <reference types="node" />
import { readFileSync } from 'node:fs'
import type { ReactNode } from 'react'
import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { INITIAL_EDITOR_STATE, PhotoEditor } from './PhotoEditor'
import { TargetForm } from './TargetForm'
import { UploadList } from './UploadList'
import { COVERAGE, photo } from './testFixtures'

vi.mock('./imageEdit', async (original) => ({
  ...(await original<typeof import('./imageEdit')>()),
  renderBase: vi.fn(() => ({ width: 1200, height: 800 })),
  withBrightness: vi.fn((canvas) => canvas),
}))
vi.mock('./labelLayer', async (original) => ({
  ...(await original<typeof import('./labelLayer')>()),
  drawLabelLayer: vi.fn(),
}))

afterEach(() => vi.restoreAllMocks())

// 直接使用產品 CSS 的選擇器匹配元件 DOM，避免錯誤 class 也能通過測試。
function selectorsFor(file: string, declaration: string) {
  return [...readFileSync(file, 'utf8').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, , body]) => body.includes(declaration))
    .map(([, selector]) => selector.trim())
}

function renderWithFooter(content: ReactNode) {
  const view = render(
    <>
      <div className="field-redesign">{content}</div>
      <footer className="site-footer">頁尾</footer>
    </>,
  )
  const footer = screen.getByRole('contentinfo')
  const selectors = selectorsFor(
    'src/styles/site-footer.css',
    'padding-block-end: calc(',
  )
  expect(selectors).not.toHaveLength(0)
  return {
    ...view,
    footerHasSpace: () => selectors.some((rule) => footer.matches(rule)),
  }
}

// UDS-R24：現場照片流程的操作列是文流內 sticky 的 BottomBar，不再用
// position: fixed，所以頁尾不需要額外留白；舊的固定列規則不得再命中它。
it.each(['new', 'modify'] as const)(
  '照片歸屬 %s 的操作列是文流內底部列，不命中固定列與頁尾留白規則',
  (mode) => {
    const view = renderWithFooter(
      <TargetForm
        mode={mode}
        item={COVERAGE.items[0]}
        initial={{ overview: false, pointIds: ['point-1'], caption: '' }}
        busy={false}
        error=""
        onSubmit={vi.fn()}
        onBack={vi.fn()}
      />,
    )
    const action = screen
      .getByRole('button', {
        name: mode === 'new' ? '上傳這張照片' : '儲存修改',
      })
      .closest('[data-bottom-bar]')!
    expect(action).not.toBeNull()
    expect(action).toHaveAttribute('aria-label', '照片操作')
    expect(
      selectorsFor('src/field/evidence/evidence.css', 'position: fixed;').some(
        (selector) => action.matches(selector),
      ),
    ).toBe(false)
    expect(view.footerHasSpace()).toBe(false)
  },
)

it('照片編修的操作列是文流內底部列；確認捨棄時由樣式收起', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D)
  const view = renderWithFooter(
    <PhotoEditor
      source={{
        width: 1200,
        height: 800,
        image: {} as CanvasImageSource,
        release: vi.fn(),
      }}
      labels={photo().labels}
      state={INITIAL_EDITOR_STATE}
      busy={false}
      error=""
      onChange={vi.fn()}
      onCancel={vi.fn()}
      onConfirm={vi.fn()}
    />,
  )
  const action = screen
    .getByRole('button', { name: '下一步：歸屬與註記' })
    .closest('[data-bottom-bar]')!
  expect(action).not.toBeNull()
  expect(
    selectorsFor('src/field/evidence/evidence.css', 'position: fixed;').some(
      (selector) => action.matches(selector),
    ),
  ).toBe(false)
  expect(view.footerHasSpace()).toBe(false)
  // 確認狀態由外層 EvidenceSection 管理，依祖先 class 把編修列收起。
  expect(
    selectorsFor('src/field/evidence/evidence.css', 'display: none;').some(
      (selector) => selector.endsWith('.evidence-confirming .evidence-bar'),
    ),
  ).toBe(true)
})

it('文流內的照片重試列不會誤觸固定列的頁尾留白', () => {
  const view = renderWithFooter(
    <UploadList
      uploads={[
        {
          localId: 'upload-1',
          itemTitle: '鋼筋工程',
          targetText: '項次1',
          caption: '近照',
          previewUrl: 'blob:preview',
          status: 'failed',
          retry: 3,
          message: '請重試',
        },
      ]}
      onResend={vi.fn()}
      onAbandon={vi.fn()}
    />,
  )
  const action = screen.getByRole('button', {
    name: '手動重送',
  }).parentElement!
  expect(
    selectorsFor('src/field/evidence/evidence.css', 'position: fixed;').some(
      (selector) => action.matches(selector),
    ),
  ).toBe(false)
  expect(view.footerHasSpace()).toBe(false)
})

it('照片歸屬的確認放棄狀態不會保留已收起的固定列空間', () => {
  const view = renderWithFooter(
    <TargetForm
      mode="new"
      item={COVERAGE.items[0]}
      initial={{ overview: false, pointIds: ['point-1'], caption: '' }}
      busy={false}
      error=""
      onSubmit={vi.fn()}
      onBack={vi.fn()}
      confirmingAbandon
    />,
  )
  expect(view.footerHasSpace()).toBe(false)
})
