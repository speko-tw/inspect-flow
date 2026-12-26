import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { markSignedOut, rememberUser } from '../../auth/sessionMemory'
import { disableSheetsMock } from '../../sheets'
import { prepareAlbumPhoto } from '../evidence/albumImages'
import {
  UploadQueueRoot,
  useUploadQueueApi,
} from '../uploadQueue/UploadQueueProvider'
import { DeficienciesTab } from './DeficienciesTab'
import { setupDeficiencies } from './testSupport'

vi.mock('../evidence/albumImages', () => ({ prepareAlbumPhoto: vi.fn() }))

beforeAll(() => {
  URL.createObjectURL = vi.fn(() => 'blob:demo-preview')
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => {
  markSignedOut()
  disableSheetsMock()
  vi.clearAllMocks()
})

function QueueStatus() {
  const queue = useUploadQueueApi()
  return <output data-testid="queue-size">{queue.entries.length}</output>
}
let identity = 'demo'
function Root({ children }: { children?: ReactNode }) {
  return (
    <UploadQueueRoot currentUserId={async () => identity}>
      <QueueStatus />
      {children}
    </UploadQueueRoot>
  )
}

async function start() {
  identity = 'demo'
  const context = await setupDeficiencies()
  vi.mocked(prepareAlbumPhoto).mockResolvedValue({
    blob: new Blob(['DEMO JPEG'], { type: 'image/jpeg' }),
    sha256: 'd'.repeat(64),
    capturedAt: null,
  })
  const view = render(
    <Root>
      <DeficienciesTab sheet={context.sheet} userId="demo" />
    </Root>,
  )
  act(() => rememberUser('demo'))
  const user = userEvent.setup()
  await user.click(
    (await screen.findAllByRole('button', { name: '登記處置' }))[0],
  )
  await user.type(screen.getByRole('textbox', { name: /說明/ }), '改善完成')
  return { ...context, view, user }
}

async function upload(user: ReturnType<typeof userEvent.setup>) {
  await user.upload(
    screen.getByLabelText('從相簿選改善後照片'),
    new File(['DEMO RAW'], 'demo.jpg', { type: 'image/jpeg' }),
  )
}

describe('改善照片使用原現場佇列', () => {
  it('真 provider、T1 mock：處理 JPEG、上傳、綁定 receipt，成功後清除佇列', async () => {
    const { user, controls } = await start()
    await user.click(screen.getByRole('radio', { name: '已改善' }))
    await upload(user)
    await screen.findByText('已上傳')
    expect(screen.getByTestId('queue-size')).toHaveTextContent('0')
    await user.click(screen.getByRole('button', { name: '確認登記' }))
    await screen.findByText('已登記：已改善')
    const uploads = controls.calls.filter(
      (call) => call.id === 'follow_ups.upload_photo',
    )
    const followUps = controls.calls.filter(
      (call) => call.id === 'follow_ups.create',
    )
    expect(uploads).toHaveLength(1)
    expect(followUps).toHaveLength(1)
    expect(uploads[0].args.path?.deficiency_id).toBe(
      followUps[0].args.path?.deficiency_id,
    )
    expect(uploads[0].args.body?.capture_source).toBe('library')
    expect(followUps[0].args.body?.photo_ids).toHaveLength(1)
    expect(prepareAlbumPhoto).toHaveBeenCalledTimes(1)
  })

  it('上傳 401 保留照片與說明，同人登入沿用原鍵同檔續傳', async () => {
    const { user, controls } = await start()
    controls.failNext('follow_ups.upload_photo', { status: 401 })
    await upload(user)
    await screen.findByText('傳送失敗')
    expect(screen.getByRole('textbox', { name: /說明/ })).toHaveValue(
      '改善完成',
    )
    expect(screen.getByTestId('queue-size')).toHaveTextContent('1')
    act(() => rememberUser('demo'))
    await screen.findByText('已上傳')
    const calls = controls.calls.filter(
      (call) => call.id === 'follow_ups.upload_photo',
    )
    expect(calls).toHaveLength(2)
    expect(calls[0].args.idempotencyKey).toBe(calls[1].args.idempotencyKey)
    expect(calls[0].args.file).toBe(calls[1].args.file)
    expect(prepareAlbumPhoto).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('radio', { name: '已改善' }))
    await user.click(screen.getByRole('button', { name: '確認登記' }))
    await screen.findByText('已登記：已改善')
  })

  it('分頁卸載仍上傳，回來保留已傳 receipt 與輸入', async () => {
    const { user, controls, view, sheet } = await start()
    controls.setLatency(100)
    await upload(user)
    view.rerender(<Root />)
    await waitFor(() =>
      expect(screen.getByTestId('queue-size')).toHaveTextContent('0'),
    )
    expect(
      controls.calls.some((call) => call.id === 'follow_ups.upload_photo'),
    ).toBe(true)
    view.rerender(
      <Root>
        <DeficienciesTab sheet={sheet} userId="demo" />
      </Root>,
    )
    await user.click(
      (await screen.findAllByRole('button', { name: '登記處置' }))[0],
    )
    await screen.findByText('已上傳')
    expect(screen.getByRole('textbox', { name: /說明/ })).toHaveValue(
      '改善完成',
    )
  })

  it('JPEG 處理期間另一分頁換帳號，真正送出前再驗證並保留照片', async () => {
    const { user, controls } = await start()
    type Prepared = Awaited<ReturnType<typeof prepareAlbumPhoto>>
    let finish!: (photo: Prepared) => void
    vi.mocked(prepareAlbumPhoto).mockReturnValueOnce(
      new Promise<Prepared>((resolve) => {
        finish = resolve
      }),
    )
    await upload(user)
    await waitFor(() => expect(prepareAlbumPhoto).toHaveBeenCalledTimes(1))
    act(() => {
      identity = 'another-demo'
      finish({
        blob: new Blob(['DEMO JPEG'], { type: 'image/jpeg' }),
        sha256: 'd'.repeat(64),
        capturedAt: null,
      })
    })
    await screen.findByText('傳送失敗')
    expect(
      controls.calls.some((call) => call.id === 'deficiencies.list'),
    ).toBe(true)
    expect(
      controls.calls.filter((call) => call.id === 'follow_ups.upload_photo'),
    ).toHaveLength(0)
    expect(screen.getByTestId('queue-size')).toHaveTextContent('1')
    expect(screen.getByRole('textbox', { name: /說明/ })).toHaveValue(
      '改善完成',
    )
  })

  it('切帳號後舊畫面選取的照片不排進新帳號佇列', async () => {
    const { user, controls } = await start()
    act(() => {
      identity = 'another-demo'
      rememberUser('another-demo')
    })
    await upload(user)
    expect(screen.getByTestId('queue-size')).toHaveTextContent('0')
    expect(prepareAlbumPhoto).not.toHaveBeenCalled()
    expect(
      controls.calls.some((call) => call.id === 'deficiencies.list'),
    ).toBe(true)
    expect(
      controls.calls.filter((call) => call.id === 'follow_ups.upload_photo'),
    ).toHaveLength(0)
  })

  it('不可重送的拒絕保留照片供明確放棄；不把一般改選項目套在改善照片', async () => {
    const { user, controls } = await start()
    controls.failNext('follow_ups.upload_photo', { status: 403 })
    await upload(user)
    await screen.findByText('傳送失敗')
    const dialog = screen.getByRole('dialog')
    expect(
      within(dialog).queryByRole('button', { name: '手動重送' }),
    ).toBeNull()
    await user.click(
      within(dialog).getByRole('button', { name: '放棄這張照片' }),
    )
    expect(screen.getByTestId('queue-size')).toHaveTextContent('0')
    expect(screen.getByRole('textbox', { name: /說明/ })).toHaveValue(
      '改善完成',
    )
  })
})
