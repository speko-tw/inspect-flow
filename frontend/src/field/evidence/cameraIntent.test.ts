import { beforeEach, expect, it, vi } from 'vitest'
import {
  clearCameraIntent,
  cameraWasRebuilt,
  markCameraIntent,
  readCameraIntent,
} from './cameraIntent'

beforeEach(() => sessionStorage.clear())

it('純讀取不消耗記號，收到檔案或取消後才清除', () => {
  markCameraIntent('sheet-demo')
  expect(
    sessionStorage.getItem('inspectflow.field.camera-intent:sheet-demo'),
  ).toBe('1')
  expect(readCameraIntent('sheet-demo')).toBe(true)
  expect(readCameraIntent('sheet-demo')).toBe(true)

  clearCameraIntent('sheet-demo')
  expect(readCameraIntent('sheet-demo')).toBe(false)
})

it.each([
  'https://example.test/photo.jpg',
  'data:image/jpeg;base64,abc',
  'blob:https://example.test/id',
  '{"file":"photo.jpg"}',
  'x'.repeat(65),
])('invalid resource id %s does not create a storage key', (sheetId) => {
  markCameraIntent(sheetId)
  expect(readCameraIntent(sheetId)).toBe(false)
  expect(sessionStorage.length).toBe(0)
})

it('儲存失敗不會阻擋相機流程', () => {
  const setItem = vi
    .spyOn(Storage.prototype, 'setItem')
    .mockImplementation(() => {
      throw new DOMException('disabled', 'SecurityError')
    })
  expect(() => markCameraIntent('sheet-demo')).not.toThrow()
  expect(readCameraIntent('sheet-demo')).toBe(false)
  setItem.mockRestore()
})

it('只有新 document 讀到殘留記號才代表相機時頁面被重建', () => {
  markCameraIntent('live-sheet')
  expect(cameraWasRebuilt('live-sheet')).toBe(false)
  clearCameraIntent('live-sheet')
  sessionStorage.setItem('inspectflow.field.camera-intent:new-sheet', '1')
  expect(cameraWasRebuilt('new-sheet')).toBe(true)
})
