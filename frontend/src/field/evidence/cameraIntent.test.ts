import { beforeEach, expect, it } from 'vitest'
import {
  clearCameraIntent,
  markCameraIntent,
  readCameraIntent,
} from './cameraIntent'

beforeEach(() => sessionStorage.clear())

it('純讀取不消耗記號，收到檔案或取消後才清除', () => {
  markCameraIntent('sheet-demo', 'point-demo')
  expect(readCameraIntent('sheet-demo')).toBe('point-demo')
  expect(readCameraIntent('sheet-demo')).toBe('point-demo')

  clearCameraIntent('sheet-demo')
  expect(readCameraIntent('sheet-demo')).toBeNull()
})
