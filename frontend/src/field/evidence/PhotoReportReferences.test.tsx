import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { FieldPhoto } from './types'
import { PhotoReportReferences } from './PhotoReportReferences'

describe('PhotoReportReferences', () => {
  it('explains photo-only revision and reinspection correction paths', () => {
    const photo = {
      id: 'photo-1',
      report_references: [
        {
          report_id: 'report-1',
          document_number: 'DEMO-001',
          revision_label: 'A',
        },
      ],
    } as FieldPhoto

    render(<PhotoReportReferences photo={photo} />)

    expect(screen.getByText(/照片放錯、查核判定與實測值正確/)).toBeVisible()
    expect(screen.getByText(/出新版，並在挑選時取消這張照片/)).toBeVisible()
    expect(screen.getByText(/判定、實測值或現場查核也要更正/)).toBeVisible()
    expect(screen.getByText(/內業走重新查核流程/)).toBeVisible()
    expect(screen.getByText(/舊核發報告保持原內容/)).toBeVisible()
  })
})
