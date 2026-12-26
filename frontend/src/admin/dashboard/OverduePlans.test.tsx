import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { OverduePlans } from './OverduePlans'

afterEach(() => vi.unstubAllGlobals())

it('逾期計畫退場後顯示製作中，不發出已撤回的端點請求', () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  const view = render(<OverduePlans projectId="DEMO-1" />)
  expect(screen.getByText('逾期查驗單明細製作中。')).toBeVisible()
  view.rerender(<OverduePlans projectId="DEMO-2" />)
  expect(fetcher).not.toHaveBeenCalled()
  expect(screen.queryByRole('alert')).toBeNull()
})
