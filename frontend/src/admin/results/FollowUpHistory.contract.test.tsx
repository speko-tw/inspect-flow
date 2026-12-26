import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { FollowUpHistory } from './ResultHistory'

afterEach(() => vi.unstubAllGlobals())

it('改善歷程及照片換頁前顯示製作中，版本改變也不呼叫舊端點', () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  const view = render(
    <FollowUpHistory taskId="DEMO" pointId="DEMO" canReadPhotos version={0} />,
  )
  expect(screen.getByText('改善紀錄與改善照片製作中。')).toBeVisible()
  view.rerender(
    <FollowUpHistory taskId="DEMO" pointId="DEMO" canReadPhotos version={1} />,
  )
  expect(fetcher).not.toHaveBeenCalled()
  expect(screen.queryByRole('img')).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
})
