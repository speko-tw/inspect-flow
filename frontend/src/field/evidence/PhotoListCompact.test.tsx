import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { PhotoList } from './PhotoList'
import { COVERAGE, photo } from './testFixtures'

vi.mock('./PhotoThumb', () => ({
  PhotoThumb: ({ alt, onOpen }: { alt: string; onOpen?: () => void }) => (
    <button onClick={onOpen}>{alt}</button>
  ),
}))
it('OF1 F31：精簡縮圖保留說明與一步修改，展開可看完整辨識資訊', () => {
  const modify = vi.fn()
  const item = photo({
    caption: 'DEMO 現場',
    point_ids: ['point-1', 'point-2'],
    uploaded_by: { name_zh: 'DEMO', is_me: true },
  })
  render(
    <PhotoList
      compact
      taskId="demo"
      coverage={COVERAGE}
      photos={[item]}
      canChange
      feedback={null}
      onModify={modify}
    />,
  )
  expect(screen.getByText('檢查項目 1、2')).toBeVisible()
  expect(screen.getByRole('heading', { name: 'DEMO 現場' })).toBeVisible()
  expect(screen.getByText(/DEMO於/)).not.toBeVisible()
  expect(screen.getByRole('button', { name: /修改說明/ })).toBeVisible()
  expect(screen.getByRole('button', { name: /修改說明/ })).toHaveTextContent(
    '修改說明',
  )
  fireEvent.click(screen.getByRole('button', { name: 'DEMO 現場' }))
  expect(screen.getByText(/DEMO於/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: /修改說明與檢查項目/ }))
  expect(modify).toHaveBeenCalledWith(item)
})
it('精簡唯讀縮圖仍進原有照片詳情，不出現修改', () => {
  const detail = vi.fn()
  const item = photo({ caption: 'DEMO 唯讀' })
  render(
    <PhotoList
      compact
      taskId="demo"
      coverage={COVERAGE}
      photos={[item]}
      canChange={false}
      feedback={null}
      onModify={vi.fn()}
      onDetail={detail}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: 'DEMO 唯讀' }))
  expect(detail).toHaveBeenCalledWith(item)
  expect(
    screen.queryByRole('button', { name: /修改說明/ }),
  ).not.toBeInTheDocument()
})
