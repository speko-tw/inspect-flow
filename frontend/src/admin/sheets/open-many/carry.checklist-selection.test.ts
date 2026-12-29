import { expect, it } from 'vitest'
import { emptyForm } from '../open/openForm'
import { startFromCarry } from './carry'
import { blankRow } from './manyForm'
import { EMPTY_PASTE } from './ManyPaste'

it('#1305：跨單張切換類型也保留其餘列親選的檢查表', () => {
  const shared = { ...emptyForm(), checklist_id: 'DEMO-shared' }
  const result = startFromCarry({
    carry: { ...shared, inspection_type: 'TEST', name: 'DEMO-first' },
    draft: {
      shared,
      rows: [
        { ...blankRow(), name: 'DEMO-first' },
        { ...blankRow(), name: 'DEMO-second', checklist_id: 'DEMO-own' },
      ],
      paste: EMPTY_PASTE,
    },
  })
  expect(
    result?.rows.find((row) => row.name === 'DEMO-second'),
  ).toHaveProperty('checklist_id', 'DEMO-own')
})
