import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { SheetEditBoundary } from './SheetEditBoundary'

/** 模擬編修器本機持有的解碼影像與預覽，父層只知道尚未儲存。 */
function Editor() {
  const [preview, setPreview] = useState('')
  return (
    <SheetEditBoundary dirty={Boolean(preview)}>
      <label>
        照片預覽
        <input
          value={preview}
          onChange={(event) => setPreview(event.target.value)}
        />
      </label>
      {preview && <p>預覽：{preview}</p>}
    </SheetEditBoundary>
  )
}

describe('更正導覽保護', () => {
  it('真 DataRouter 待決導覽後繼續編輯，不卸載本機草稿與預覽', async () => {
    const router = createMemoryRouter([
      { path: '/', element: <Editor /> },
      { path: '/next', element: <p>另一頁</p> },
    ])
    render(<RouterProvider router={router} />)
    const input = screen.getByLabelText('照片預覽')
    fireEvent.change(input, { target: { value: 'DEMO近照' } })
    void router.navigate('/next')
    await screen.findByRole('button', { name: '繼續編輯' })
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
    await waitFor(() => expect(input).toBeVisible())
    expect(screen.getByLabelText('照片預覽')).toBe(input)
    expect(input).toHaveValue('DEMO近照')
    expect(screen.getByText('預覽：DEMO近照')).toBeVisible()
    expect(router.state.location.pathname).toBe('/')
  })
})
