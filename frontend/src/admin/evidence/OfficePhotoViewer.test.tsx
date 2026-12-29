import { useRef, useState } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { OfficePhoto } from './api'
import { OfficePhotoViewer } from './OfficePhotoViewer'
import { waitForFocus } from '../../testing/focus'

const photo = {
  id: 'photo-1',
  labels: {
    project_name: '工程',
    item_title: '項目',
    uploaded_at: '2026-10-01T02:00:00Z',
  },
  point_ids: ['point-1'],
  point_sequences: [1],
  captured_at: null,
  uploaded_at: '2026-10-01T02:00:00Z',
  label_timezone: 'Asia/Taipei',
  is_overview: false,
  variants: {
    field: {
      sha256: 'a'.repeat(64),
      width: 1200,
      height: 800,
    },
    office: {
      sha256: 'b'.repeat(64),
      width: 1200,
      height: 800,
    },
  },
} as OfficePhoto

function ViewerFixture() {
  const trigger = useRef<HTMLButtonElement | null>(null)
  const [open, setOpen] = useState(false)
  return (
    <>
      <button onClick={() => setOpen(true)} ref={trigger} type="button">
        開啟照片大圖
      </button>
      {open && (
        <OfficePhotoViewer
          identity="林檢查員，2026年10月1日 上午10:00"
          onClose={() => setOpen(false)}
          photo={photo}
          taskId="task-1"
          triggerRef={trigger}
        />
      )}
    </>
  )
}

describe('OfficePhotoViewer', () => {
  it('shows saved images and restores focus after Escape', async () => {
    render(<ViewerFixture />)
    const trigger = screen.getByRole('button', { name: '開啟照片大圖' })
    fireEvent.click(trigger)

    const viewer = await screen.findByRole('dialog', {
      name: /查看大圖｜林檢查員/,
    })
    expect(viewer).toHaveAttribute('aria-modal', 'true')
    expect(
      screen.getByText('查看保存版本；下載維持原尺寸。'),
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '現場版' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '內業版' })).toBeInTheDocument()
    expect(screen.getByText('保存的現場版本')).toBeInTheDocument()
    for (const version of ['現場', '內業']) {
      expect(
        screen.getByRole('link', {
          name: `下載${version}版原尺寸`,
        }),
      ).toHaveAttribute(
        'download',
        `工程_項目_檢查項目1_20261001-1000_photo-1_${version}版.jpg`,
      )
    }
    await waitForFocus(() => screen.getByRole('button', { name: '關閉大圖' }))
    expect(screen.getByAltText(/現場版原尺寸/)).toHaveAttribute(
      'src',
      '/api/v1/inspection-tasks/task-1/photos/photo-1/image' +
        '?variant=field&v=aaaaaaaa',
    )
    expect(screen.getByAltText(/內業版原尺寸/)).toHaveAttribute(
      'src',
      '/api/v1/inspection-tasks/task-1/photos/photo-1/image' +
        '?variant=office&v=bbbbbbbb',
    )

    fireEvent(viewer, new Event('cancel', { cancelable: true }))
    await waitFor(() => expect(viewer).not.toBeInTheDocument())
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it('#1305: shows why a saved image cannot be read and keeps download', async () => {
    render(<ViewerFixture />)
    fireEvent.click(screen.getByRole('button', { name: '開啟照片大圖' }))
    await screen.findByRole('dialog', { name: /查看大圖｜林檢查員/ })
    fireEvent.error(screen.getByAltText(/現場版原尺寸/))
    expect(
      screen.getByRole('group', { name: /^照片讀不到：現場版原尺寸/ }),
    ).toHaveTextContent('請重新整理；仍不行請找系統管理員。')
    // 內業版不受影響，兩個下載連結都還在。
    expect(screen.getByAltText(/內業版原尺寸/)).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: '下載現場版原尺寸' }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重試' }))
    expect(screen.getByAltText(/現場版原尺寸/)).toHaveAttribute(
      'src',
      expect.stringContaining('&_retry=1'),
    )
  })
})
