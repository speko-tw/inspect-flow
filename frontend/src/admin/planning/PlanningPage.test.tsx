import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import PlanningPage from './PlanningPage'

describe('查驗單占位頁', () => {
  it('保留舊入口並說明管理功能尚在製作中', () => {
    render(<PlanningPage />)

    expect(screen.getByRole('heading', { name: '查驗單' })).toBeVisible()
    expect(screen.getByRole('status')).toHaveTextContent(
      '查驗單管理功能製作中。',
    )
  })
})
