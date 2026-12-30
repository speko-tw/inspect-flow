import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'

import { ReportSteps } from './ReportSteps'

it('呈現五步驟、目前步驟及已完成標記', () => {
  render(<ReportSteps step={4} />)
  const list = screen.getByRole('list', { name: '報告的五個步驟' })
  for (const label of [
    '選查驗單',
    '確認資料',
    '產生、預覽',
    '核發',
    '登記送出',
  ]) {
    expect(list).toHaveTextContent(label)
  }
  expect(screen.getByText('核發').closest('li')).toHaveAttribute(
    'aria-current',
    'step',
  )
  expect(screen.getAllByText('已完成')).toHaveLength(3)
  expect(screen.getAllByText('專案經理做')).toHaveLength(2)
})

it('經理不顯示專案經理提示', () => {
  render(<ReportSteps step={4} manager />)
  expect(screen.queryByText('專案經理做')).toBeNull()
})

it('提供實際可見的手機目前步驟摘要', () => {
  render(<ReportSteps step={3} />)
  expect(document.querySelector('.report-progress__mobile')).toHaveTextContent(
    '步驟 3／5 ③ 產生、預覽',
  )
})

it('手機摘要包含經理專屬提示，desktop labels仍完整', () => {
  render(<ReportSteps step={4} />)
  expect(
    document.querySelector('.report-progress__mobile'),
  ).toBeInTheDocument()
  expect(document.querySelector('.report-progress__mobile')).toHaveTextContent(
    '步驟 4／5 ④ 核發（專案經理做）',
  )
  expect(
    screen.getByRole('list', { name: '報告的五個步驟' }),
  ).toHaveTextContent('登記送出')
})

it('送出登記完成後，步驟五顯示已完成而非目前步驟', () => {
  render(<ReportSteps step={5} complete />)
  const finalStep = screen.getByText('登記送出').closest('li')
  expect(finalStep).toHaveAttribute('data-done', 'true')
  expect(finalStep).not.toHaveAttribute('aria-current')
  expect(finalStep).toHaveTextContent('已完成')
  expect(document.querySelector('.report-progress__mobile')).toHaveTextContent(
    '步驟 5／5 ✓ 登記送出',
  )
})
