import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

import '@testing-library/jest-dom/vitest'

import { resetMaintenance } from './maintenance/maintenanceState'

afterEach(() => {
  cleanup()
  // 維護狀態是模組層級的共用狀態，案例之間必須還原。
  resetMaintenance()
})
