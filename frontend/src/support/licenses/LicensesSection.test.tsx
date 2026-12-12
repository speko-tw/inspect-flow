// 支援頁「開源授權」區（SUP-AC37）：預設收合、展開才載入、搜尋、
// 全文收合、失敗重新載入與純文字渲染。

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { LicenseList } from './data'
import LicensesSection from './LicensesSection'

const LIST: LicenseList = {
  packages: [
    {
      ecosystem: 'npm',
      name: 'react',
      version: '19.0.0',
      license: 'MIT',
      url: 'https://react.dev/',
      texts: ['MIT License\n\nCopyright (c) React'],
    },
    {
      ecosystem: 'python',
      name: 'psycopg',
      version: '3.3.6',
      license: 'LGPL-3.0-only',
      url: null,
      texts: ['<script>alert(1)</script> GNU LESSER GENERAL PUBLIC LICENSE'],
    },
  ],
}

async function open(load = vi.fn(async () => LIST)) {
  render(<LicensesSection load={load} />)
  fireEvent.click(screen.getByRole('button', { name: '查看開源授權清單' }))
  await screen.findByText('react')
  return load
}

describe('開源授權區', () => {
  it('預設收合且不載入清單；展開時才載入一次', async () => {
    const load = vi.fn(async () => LIST)
    render(<LicensesSection load={load} />)
    const toggle = screen.getByRole('button', { name: '查看開源授權清單' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(load).not.toHaveBeenCalled()
    fireEvent.click(toggle)
    expect(await screen.findByText('react')).toBeVisible()
    expect(load).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: '收合開源授權清單' }))
    fireEvent.click(screen.getByRole('button', { name: '查看開源授權清單' }))
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('載入中顯示狀態，成功後列出數量與授權類型統計', async () => {
    let resolve: (value: LicenseList) => void = () => {}
    const load = vi.fn(
      () =>
        new Promise<LicenseList>((done) => {
          resolve = done
        }),
    )
    render(<LicensesSection load={load} />)
    fireEvent.click(screen.getByRole('button', { name: '查看開源授權清單' }))
    expect(screen.getByRole('status')).toHaveTextContent('載入中')
    resolve(LIST)
    expect(
      await screen.findByText(/共 2 個套件（前端 1、後端 1）/),
    ).toHaveTextContent('LGPL-3.0-only 1、MIT 1')
  })

  it('授權全文預設收合，展開後以純文字顯示', async () => {
    await open()
    expect(screen.queryByText(/Copyright \(c\) React/)).toBeNull()
    fireEvent.click(screen.getByText('psycopg'))
    const text = screen.getByLabelText('psycopg 的授權全文')
    expect(text.tagName).toBe('PRE')
    expect(text).toHaveAttribute('role', 'region')
    expect(text).toHaveAttribute('tabindex', '0')
    expect(text.textContent).toContain('<script>alert(1)</script>')
    expect(text.querySelector('script')).toBeNull()
    fireEvent.click(screen.getByText('psycopg'))
    expect(screen.queryByLabelText('psycopg 的授權全文')).toBeNull()
  })

  it('只有 https 的專案網址會變成連結', async () => {
    await open()
    fireEvent.click(screen.getByText('react'))
    const link = screen.getByRole('link', { name: /專案網站/ })
    expect(link).toHaveAttribute('href', 'https://react.dev/')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noreferrer noopener')
    fireEvent.click(screen.getByText('psycopg'))
    expect(screen.getAllByRole('link')).toHaveLength(1)
  })

  it('可依來源與關鍵字篩選，找不到時顯示提示', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: /後端/ }))
    expect(screen.queryByText('react')).toBeNull()
    expect(screen.getByText('psycopg')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /全部/ }))
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'lgpl' },
    })
    expect(screen.queryByText('react')).toBeNull()
    expect(screen.getByText('找到 1 個套件')).toBeInTheDocument()
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'nothing-here' },
    })
    expect(screen.getByText('找不到符合的授權')).toBeInTheDocument()
    expect(screen.getByText('搜尋字：「nothing-here」')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '清除搜尋' }))
    expect(screen.getByRole('searchbox')).toHaveValue('')
    expect(screen.getByRole('searchbox')).toHaveFocus()
    expect(screen.getByText('react')).toBeInTheDocument()
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'nothing-here' },
    })
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' })
    expect(screen.getByText('react')).toBeInTheDocument()
  })

  it('載入失敗顯示錯誤與重新載入，成功後顯示清單', async () => {
    const load = vi
      .fn<() => Promise<LicenseList>>()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(LIST)
    render(<LicensesSection load={load} />)
    fireEvent.click(screen.getByRole('button', { name: '查看開源授權清單' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '無法載入開源授權清單',
    )
    fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
    await waitFor(() => expect(screen.getByText('react')).toBeInTheDocument())
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('清單是空的時顯示空狀態', async () => {
    render(<LicensesSection load={async () => ({ packages: [] })} />)
    fireEvent.click(screen.getByRole('button', { name: '查看開源授權清單' }))
    expect(await screen.findByText('還沒有開源授權資料')).toBeInTheDocument()
  })
})
