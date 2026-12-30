import { act, screen, waitFor, within } from '@testing-library/react'
import { renderWithUploadQueue as render } from '../testing/renderWithUploadQueue'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { markSignedOut } from '../auth/sessionMemory'
import { deficienciesApi, disableSheetsMock } from '../sheets'
import { DeficienciesTab } from './DeficienciesTab'
import { queueProjection, setupDeficiencies } from './testSupport'
import type { DeficiencyPhoto } from './types'

afterEach(() => {
  markSignedOut()
  disableSheetsMock()
  vi.restoreAllMocks()
})

async function start() {
  const context = await setupDeficiencies()
  const projection = queueProjection()
  const view = render(
    <DeficienciesTab
      sheet={context.sheet}
      userId="demo"
      photoQueue={projection.queue}
    />,
  )
  const user = userEvent.setup()
  await user.click(
    (await screen.findAllByRole('button', { name: '再登記一次' }))[0],
  )
  const dialog = screen.getByRole('dialog')
  const title = dialog.getAttribute('aria-labelledby')!
  const name = document.getElementById(title)!.textContent!
  const deficiency = context.items.find((item) => {
    const point = context.sheet.points.find(
      (point) => point.point_id === item.point_id,
    )!
    return (
      name.includes(`#${point.sequence} ${point.title}`) &&
      (!name.includes('（第 ') || name.endsWith(`（第 ${item.seq} 處）`))
    )
  })!
  await user.click(within(dialog).getByRole('radio', { name: '改善中' }))
  return { ...context, ...projection, view, user, dialog, deficiency }
}

describe('處置資料安全與改善照片接點', () => {
  it('雙擊只登記一次；進行中停用輸入與確認', async () => {
    const { controls, user, dialog } = await start()
    await user.type(
      within(dialog).getByRole('textbox', { name: /說明/ }),
      '修復中',
    )
    controls.setLatency(150)
    const confirm = within(dialog).getByRole('button', { name: '確認登記' })
    await user.dblClick(confirm)
    expect(confirm).toBeDisabled()
    expect(
      within(dialog).getByRole('textbox', { name: /說明/ }),
    ).toBeDisabled()
    await screen.findByText('已登記：改善中')
    expect(
      controls.calls.filter((call) => call.id === 'follow_ups.create'),
    ).toHaveLength(1)
  })

  it('伺服器寫入後回應遺失，原鍵原內容重送且只新增一筆', async () => {
    const { sheet, deficiency, user, dialog, controls } = await start()
    const before = deficiency.follow_ups.length
    const original = deficienciesApi.registerFollowUp
    vi.spyOn(deficienciesApi, 'registerFollowUp').mockImplementationOnce(
      async (...args) => {
        await original(...args)
        throw new TypeError('DEMO connection lost')
      },
    )
    await user.type(
      within(dialog).getByRole('textbox', { name: /說明/ }),
      '修復中',
    )
    await user.click(within(dialog).getByRole('button', { name: '確認登記' }))
    const error = await screen.findByText(/尚未確認登記結果/)
    expect(error).toHaveClass('notice-error')
    expect(error).toHaveAttribute('role', 'alert')
    expect(within(dialog).getByRole('textbox', { name: /說明/ })).toHaveValue(
      '修復中',
    )
    expect(
      within(dialog).getByRole('textbox', { name: /說明/ }),
    ).toBeDisabled()
    await user.click(within(dialog).getByRole('button', { name: '確認登記' }))
    await screen.findByText('已登記：改善中')
    const calls = controls.calls.filter(
      (call) => call.id === 'follow_ups.create',
    )
    expect(calls).toHaveLength(2)
    expect(calls[0].args.idempotencyKey).toBe(calls[1].args.idempotencyKey)
    expect(calls[0].args.body).toEqual(calls[1].args.body)
    const after = (await deficienciesApi.list(sheet.id)).items.find(
      (item) => item.id === deficiency.id,
    )!
    expect(after.follow_ups).toHaveLength(before + 1)
    expect(
      after.follow_ups.filter((row) => row.note === '修復中'),
    ).toHaveLength(1)
  })

  it('401 後卸載與同人重新登入，輸入和原鍵都保留', async () => {
    const { sheet, controls, user, dialog, view, queue } = await start()
    controls.failNext('follow_ups.create', { status: 401 })
    await user.type(
      within(dialog).getByRole('textbox', { name: /說明/ }),
      '待續',
    )
    await user.click(within(dialog).getByRole('button', { name: '確認登記' }))
    await screen.findByText(/登入已過期，輸入已保留/)
    const first = controls.calls.find(
      (call) => call.id === 'follow_ups.create',
    )!
    view.unmount()
    render(<DeficienciesTab sheet={sheet} userId="demo" photoQueue={queue} />)
    await user.click(
      (await screen.findAllByRole('button', { name: '再登記一次' }))[0],
    )
    expect(screen.getByRole('textbox', { name: /說明/ })).toHaveValue('待續')
    await user.click(screen.getByRole('button', { name: '確認登記' }))
    await screen.findByText('已登記：改善中')
    const calls = controls.calls.filter(
      (call) => call.id === 'follow_ups.create',
    )
    expect(calls[1].args.idempotencyKey).toBe(first.args.idempotencyKey)
  })

  it('上傳中與失敗都擋登記，手動重送委託共享佇列，不丟說明', async () => {
    const { sheet, deficiency, user, dialog, update, retried } = await start()
    await user.type(
      within(dialog).getByRole('textbox', { name: /說明/ }),
      '保留說明',
    )
    const photo: DeficiencyPhoto = {
      key: 'demo-photo',
      sheetId: sheet.id,
      deficiencyId: deficiency.id,
      previewUrl: 'data:image/svg+xml,<svg/>',
      status: 'uploading',
    }
    await user.click(within(dialog).getByRole('radio', { name: '已改善' }))
    act(() => update([photo]))
    expect(
      within(dialog).getByRole('button', { name: '確認登記' }),
    ).toBeDisabled()
    expect(screen.getByText('還有 1 張照片上傳中')).toBeVisible()
    act(() => update([{ ...photo, status: 'failed', message: '示範斷線' }]))
    expect(
      within(dialog).getByRole('button', { name: '確認登記' }),
    ).toBeDisabled()
    await user.click(screen.getByRole('button', { name: /手動重送第/ }))
    expect(retried).toEqual(['demo-photo'])
    expect(within(dialog).getByRole('textbox', { name: /說明/ })).toHaveValue(
      '保留說明',
    )
  })

  it('多張失敗照片切換結果後仍各自提供重送與放棄', async () => {
    const { sheet, deficiency, user, dialog, update, retried, discarded } =
      await start()
    act(() =>
      update(
        ['demo-one', 'demo-two'].map((key) => ({
          key,
          sheetId: sheet.id,
          deficiencyId: deficiency.id,
          previewUrl: 'data:image/svg+xml,<svg/>',
          status: 'failed' as const,
          message: '示範斷線',
        })),
      ),
    )
    for (const state of ['已改善', '改善中']) {
      await user.click(within(dialog).getByRole('radio', { name: state }))
      expect(
        within(dialog).getByRole('button', { name: '確認登記' }),
      ).toBeDisabled()
      for (const index of [1, 2]) {
        expect(
          screen.getByRole('button', {
            name: `手動重送第 ${index} 張改善後照片`,
          }),
        ).toBeVisible()
        expect(
          screen.getByRole('button', {
            name: `放棄第 ${index} 張改善後照片`,
          }),
        ).toBeVisible()
      }
    }
    await user.click(
      screen.getByRole('button', { name: '手動重送第 2 張改善後照片' }),
    )
    await user.click(
      screen.getByRole('button', { name: '放棄第 1 張改善後照片' }),
    )
    expect(retried).toEqual(['demo-two'])
    expect(discarded).toEqual(['demo-one'])
  })

  it('只綁定本缺失已完成的改善照片，成功後只釋放已綁定的佇列項目', async () => {
    const { sheet, deficiency, user, dialog, update, acknowledged, controls } =
      await start()
    const receipt = await deficienciesApi.uploadPhoto(
      sheet.id,
      deficiency.id,
      { sha256: 'd'.repeat(64), capture_source: 'library' },
      new Blob(['DEMO'], { type: 'image/jpeg' }),
      '71c79b66-3867-4cb6-9a60-53f85ef915c6',
    )
    act(() =>
      update([
        {
          key: 'own',
          sheetId: sheet.id,
          deficiencyId: deficiency.id,
          previewUrl: 'data:image/svg+xml,<svg/>',
          status: 'uploaded',
          photoId: receipt.data.id,
        },
        {
          key: 'other',
          sheetId: sheet.id,
          deficiencyId: 'another-deficiency',
          previewUrl: 'data:image/svg+xml,<svg/>',
          status: 'uploaded',
          photoId: 'another-photo',
        },
      ]),
    )
    await user.click(within(dialog).getByRole('radio', { name: '已改善' }))
    await user.type(
      within(dialog).getByRole('textbox', { name: /說明/ }),
      '改善完成',
    )
    await user.click(within(dialog).getByRole('button', { name: '確認登記' }))
    await screen.findByText('已登記：已改善')
    const call = controls.calls.find(
      (call) => call.id === 'follow_ups.create',
    )!
    expect(call.args.body?.photo_ids).toEqual([receipt.data.id])
    expect(acknowledged).toEqual(['own'])
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('拍照與相簿入口交給同一佇列並標記來源；相簿可一次多張', async () => {
    const { user, sheet, deficiency, enqueued, dialog } = await start()
    await user.click(within(dialog).getByRole('radio', { name: '已改善' }))
    const camera = screen.getByLabelText('拍照上傳改善後照片')
    const library = screen.getByLabelText('從相簿選改善後照片')
    const one = new File(['DEMO'], 'demo.jpg', { type: 'image/jpeg' })
    const two = new File(['DEMO'], 'demo-2.jpg', { type: 'image/jpeg' })
    await user.upload(camera, one)
    await user.upload(library, [one, two])
    expect(enqueued.map((item) => item.captureSource)).toEqual([
      'camera',
      'library',
      'library',
    ])
    expect(
      enqueued.every(
        (item) =>
          item.sheetId === sheet.id && item.deficiencyId === deficiency.id,
      ),
    ).toBe(true)
    expect(new Set(enqueued.map((item) => item.key)).size).toBe(3)
  })
})
