import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { FieldPhoto } from './types'
import { PhotoReportReferences } from './PhotoReportReferences'

describe('PhotoReportReferences', () => {
  it('說明報告更正、單項更正與判錯重做的實際入口', () => {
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
    expect(screen.getByText(/請專案經理按「更正這份報告」/)).toBeVisible()
    expect(screen.getByText(/實測值或備註有誤/)).toBeVisible()
    expect(screen.getByText(/判定有誤.*照這張再開.*作廢舊單/)).toBeVisible()
    expect(screen.getByText(/舊核發報告保持原內容/)).toBeVisible()
  })
})
