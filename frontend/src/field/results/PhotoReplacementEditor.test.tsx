import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { photo } from '../evidence/testFixtures'
import { PhotoReplacementEditor } from './PhotoReplacementEditor'
import { readCaptureTime } from '../evidence/captureTime'

vi.mock('../evidence/imageEdit', () => ({
  canvasToJpeg: vi.fn(async () => new Blob(['processed'])),
  loadImageSource: vi.fn(async () => ({
    image: document.createElement('img'),
    width: 640,
    height: 480,
    release: vi.fn(),
  })),
  renderFieldVersion: vi.fn(() => document.createElement('canvas')),
  sha256Hex: vi.fn(async () => 'a'.repeat(64)),
}))

vi.mock('../evidence/PhotoEditor', () => ({
  INITIAL_EDITOR_STATE: {
    rotation: 0,
    brightness: 0,
    layer: { enabled: true, corner: 'bottom_left' },
  },
  PhotoEditor: ({
    onConfirm,
    confirmLabel,
  }: {
    onConfirm: () => void
    confirmLabel: string
  }) => <button onClick={onConfirm}>{confirmLabel}</button>,
}))

vi.mock('../evidence/captureTime', () => ({
  readCaptureTime: vi.fn(async () => null),
}))

vi.mock('./photoCorrectionsApi', () => ({
  fetchFieldPhotoHash: vi.fn(async () => 'b'.repeat(64)),
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('PhotoReplacementEditor', () => {
  it.each(['camera', null] as const)(
    '以新相簿照片來源與新檔時間替換舊來源 %s',
    async (oldSource) => {
      vi.stubGlobal('URL', {
        createObjectURL: vi.fn(() => 'blob:replacement'),
        revokeObjectURL: vi.fn(),
      })
      const onPrepared = vi.fn()
      const original = photo({
        capture_source: oldSource,
        captured_at: '2026-12-01T03:00:00Z',
      })
      render(
        <PhotoReplacementEditor
          onCancel={vi.fn()}
          onPrepared={onPrepared}
          photo={original}
          taskId="task-1"
        />,
      )
      const choose = await screen.findByRole('button', {
        name: '從相簿選擇',
      })
      expect(choose).toBeEnabled()
      const file = new File(['new photo'], 'replacement.jpg', {
        type: 'image/jpeg',
      })
      fireEvent.change(screen.getByLabelText('從相簿替換現場照片'), {
        target: { files: [file] },
      })
      fireEvent.click(
        await screen.findByRole('button', { name: '下一步：預覽現場版' }),
      )
      await waitFor(() => expect(onPrepared).toHaveBeenCalledTimes(1))
      expect(readCaptureTime).toHaveBeenCalledWith(file)
      expect(onPrepared).toHaveBeenCalledWith(
        expect.objectContaining({
          captureSource: 'library',
          capturedAt: null,
          expectedSha256: 'b'.repeat(64),
          sha256: 'a'.repeat(64),
        }),
      )
    },
  )
})

it('已核發引用就地列出報告，沒有相機或相簿入口', () => {
  render(
    <PhotoReplacementEditor
      taskId="t1"
      photo={photo({
        report_references: [
          {
            report_id: 'r1',
            document_number: 'DEMO-001',
            revision_label: 'A',
          },
        ],
      })}
      onPrepared={vi.fn()}
      onCancel={vi.fn()}
    />,
  )
  expect(screen.getByText('DEMO-001 版次 A')).toBeVisible()
  expect(screen.getByText(/照片放錯、查核判定與實測值正確/)).toBeVisible()
  expect(
    screen.getByText(/更正這份報告」，並在挑選時取消這張照片/),
  ).toBeVisible()
  expect(screen.getByText(/實測值或備註有誤，可在查驗單上更正/)).toBeVisible()
  expect(screen.getByText(/先用「照這張再開」重做查驗單/)).toBeVisible()
  expect(screen.queryByText(/新增正確照片/)).toBeNull()
  expect(screen.queryByRole('button', { name: '拍照' })).toBeNull()
})
