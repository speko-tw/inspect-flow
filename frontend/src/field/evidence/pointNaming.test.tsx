import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

import { TargetForm } from './TargetForm'
import { UploadList } from './UploadList'
import { COVERAGE } from './testFixtures'

const item = COVERAGE.items[0]

function form(initialPointIds: string[], overview = false) {
  return render(
    <TargetForm
      mode="new"
      item={item}
      initial={{ overview, pointIds: initialPointIds, caption: '' }}
      busy={false}
      error=""
      onSubmit={vi.fn()}
      onBack={vi.fn()}
    />,
  )
}

// #1267：照片歸屬以檢查項目名稱為主、項目名稱為輔，避免只看到項目名稱而
// 以為標錯。
it('歸屬頁先寫目前選的檢查項目名稱，項目名稱改為輔助說明', () => {
  form(['point-1'])
  const summary = screen.getByTestId('evidence-target-summary')
  expect(summary).toHaveTextContent('檢查項目 1：鋼筋間距')
  expect(summary).not.toHaveTextContent('鋼筋工程')
  const item = screen.getByText(/屬於查核項目：鋼筋工程/)
  expect(item).toBeVisible()
  // 檢查項目名稱排在項目名稱之前。
  expect(
    summary.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
})

it('一張照片選多個檢查項目時列出每個名稱，並隨勾選更新', () => {
  form(['point-1'])
  fireEvent.click(screen.getByRole('checkbox', { name: /續接器鎖固/ }))
  const summary = screen.getByTestId('evidence-target-summary')
  expect(summary).toHaveTextContent('檢查項目 1：鋼筋間距')
  expect(summary).toHaveTextContent('檢查項目 2：續接器鎖固')
  expect(summary).toHaveAttribute('data-wrap', 'anywhere')
})

it('總覽照片寫「總覽照片」並說明屬於哪個項目', () => {
  form([], true)
  expect(screen.getByTestId('evidence-target-summary')).toHaveTextContent(
    '總覽照片',
  )
  expect(screen.getByText(/屬於查核項目：鋼筋工程/)).toBeVisible()
})

it('尚未選檢查項目時提示尚未選擇', () => {
  form([])
  expect(screen.getByTestId('evidence-target-summary')).toHaveTextContent(
    '尚未選擇檢查項目',
  )
})

it('上傳清單先寫檢查項目名稱，再寫項目名稱', () => {
  render(
    <UploadList
      uploads={[
        {
          localId: 'u1',
          itemTitle: '鋼筋工程',
          targetText: '檢查項目 1：鋼筋間距、檢查項目 2：續接器鎖固',
          caption: '',
          previewUrl: '/x.jpg',
          status: 'sending',
          retry: 0,
          message: '',
        },
      ]}
      onResend={vi.fn()}
      onAbandon={vi.fn()}
    />,
  )
  const line = screen
    .getByText('檢查項目 1：鋼筋間距、檢查項目 2：續接器鎖固')
    .closest('p')!
  expect(line.textContent).toBe(
    '檢查項目 1：鋼筋間距、檢查項目 2：續接器鎖固・屬於鋼筋工程',
  )
})

it('相簿確認頁每張照片先寫檢查項目名稱，項目名稱為輔', async () => {
  const { AlbumSelection } = await import('./AlbumSelection')
  vi.stubGlobal('URL', {
    createObjectURL: vi.fn(() => 'blob:small'),
    revokeObjectURL: vi.fn(),
  })
  render(
    <AlbumSelection
      files={[new File(['DEMO'], 'a.jpg', { type: 'image/jpeg' })]}
      item={item}
      initial={{ overview: false, pointIds: ['point-1', 'point-2'] }}
      onReady={vi.fn()}
      onDone={vi.fn()}
      onCancel={vi.fn()}
    />,
  )
  const row = screen.getByText(/^對應：/).closest('p')!
  expect(row).toHaveTextContent('檢查項目 1：鋼筋間距、檢查項目 2：續接器鎖固')
  expect(row).toHaveClass('evidence-album-target')
  expect(screen.getByText(/屬於查核項目：鋼筋工程/)).toBeVisible()
})
