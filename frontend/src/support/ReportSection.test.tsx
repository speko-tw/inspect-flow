import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { Link, useLocation } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DataMemoryRouter } from '../testing/DataMemoryRouter'
import ReportSection from './ReportSection'
import { ReportFailure, sendReport, shrinkScreenshot } from './reportApi'
import { copyText } from './clipboard'

vi.mock('./reportApi', async (original) => ({
  ...(await original<typeof import('./reportApi')>()),
  sendReport: vi.fn(),
  shrinkScreenshot: vi.fn(),
}))
vi.mock('./clipboard', () => ({ copyText: vi.fn(async () => true) }))

beforeEach(() => {
  vi.mocked(sendReport).mockResolvedValue({
    number: 'R1226-DEMO',
    status: 'queued',
    retry: 'DEMO-retry-token',
  })
  vi.stubGlobal(
    'URL',
    Object.assign(URL, {
      createObjectURL: vi.fn(() => 'blob:demo'),
      revokeObjectURL: vi.fn(),
    }),
  )
})
afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

/** 離頁保護需要 Data Router；頁內放一個站內連結與目前位置。 */
function Where() {
  return <output aria-label="目前頁面">{useLocation().pathname}</output>
}

function renderReport(ui: React.ReactElement) {
  return render(
    <DataMemoryRouter initialEntries={['/support']}>
      {ui}
      <Link to="/elsewhere">離開支援頁</Link>
      <Where />
    </DataMemoryRouter>,
  )
}

function fill() {
  fireEvent.click(screen.getByRole('radio', { name: '照片或檔案傳不上去' }))
  fireEvent.change(screen.getByLabelText(/發生了什麼事/), {
    target: { value: 'DEMO 問題描述' },
  })
  fireEvent.change(screen.getByLabelText(/開發商要回信到哪裡/), {
    target: { value: 'demo@example.test' },
  })
}

function submit() {
  fireEvent.click(screen.getByRole('button', { name: '送出回報' }))
}

it('三題必填就地提示並聚焦第一個欄位，沒有回報 mailto 或信件預覽', async () => {
  const { container } = renderReport(<ReportSection from={null} />)
  submit()
  expect(screen.getAllByRole('radio')[0]).toHaveFocus()
  await screen.findByText('請選擇一種問題。')
  expect(sendReport).not.toHaveBeenCalled()
  expect(container.querySelector('a[href^="mailto:"]')).toBeNull()
  expect(screen.queryByText('信件預覽')).toBeNull()
  expect(screen.getByText(/^有圖通常查得比較快/)).toBeVisible()
  expect(screen.getByText(/^系統會一起附上：/)).toBeVisible()
  expect(screen.getByText(/^系統會一起附上：/)).toHaveTextContent(
    '裝置與瀏覽器、使用單位代號',
  )
  expect(screen.getByText(/^請填你平常收得到信的信箱/)).toBeVisible()
})

it('預填只有信箱，成功收據移焦、複製編號，改信箱沿用憑證', async () => {
  renderReport(
    <ReportSection from="/projects/DEMO" initialEmail="demo@example.test" />,
  )
  expect(screen.getByLabelText(/開發商要回信到哪裡/)).toHaveValue(
    'demo@example.test',
  )
  fill()
  submit()
  await screen.findByText('已收到你的回報')
  await waitFor(() =>
    expect(
      screen.getByText('已收到你的回報').closest('[role="status"]'),
    ).toHaveFocus(),
  )
  fireEvent.click(screen.getByRole('button', { name: '複製編號' }))
  await waitFor(() => expect(copyText).toHaveBeenCalledWith('R1226-DEMO'))
  fireEvent.click(
    screen.getByRole('button', { name: '信箱填錯了，改信箱再送一次' }),
  )
  fireEvent.change(screen.getByLabelText(/開發商要回信到哪裡/), {
    target: { value: 'second@example.test' },
  })
  submit()
  await waitFor(() => expect(sendReport).toHaveBeenCalledTimes(2))
  const sent = vi.mocked(sendReport).mock.calls[1]![0]
  expect(sent.get('retry')).toBe('DEMO-retry-token')
  expect(sent.get('page')).toBe('/projects/:projectId')
  expect(sent.get('email')).toBe('second@example.test')
})

it.each([503, 429, 500, 422, 0])(
  '失敗 %s 保留文字，提供複製備援',
  async (status) => {
    vi.mocked(sendReport).mockRejectedValue(new ReportFailure(status, 50))
    renderReport(<ReportSection from="/sheets" />)
    fill()
    submit()
    await screen.findByText(/你寫的內容與圖片都還在/)
    expect(screen.getByLabelText(/發生了什麼事/)).toHaveValue('DEMO 問題描述')
    expect(screen.queryByText('已收到你的回報')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '複製整份回報' }))
    await waitFor(() =>
      expect(copyText).toHaveBeenCalledWith(
        expect.stringContaining('DEMO 問題描述'),
      ),
    )
  },
)

it('dry-run 保留表單，不顯示收據', async () => {
  vi.mocked(sendReport).mockResolvedValue({
    number: '',
    status: 'simulated',
    retry: '',
  })
  renderReport(<ReportSection from={null} />)
  fill()
  submit()
  await screen.findByText('目前只模擬寄信，回報尚未送出。')
  expect(screen.getByLabelText(/發生了什麼事/)).toHaveValue('DEMO 問題描述')
})

it('窗口代收必填姓名；無窗口不阻擋回報且提供替代說明', async () => {
  renderReport(
    <ReportSection
      from={null}
      contacts={[
        {
          title: 'DEMO 窗口',
          name: null,
          scope: null,
          phone: null,
          tel: null,
          email: 'contact@example.test',
          hours: null,
          note: null,
        },
      ]}
    />,
  )
  fill()
  fireEvent.click(screen.getByRole('button', { name: '沒有自己的信箱？' }))
  fireEvent.click(screen.getByRole('button', { name: /DEMO 窗口/ }))
  submit()
  await screen.findByText('請填姓名，窗口才知道要轉給誰。')
  expect(sendReport).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText(/你的姓名/), {
    target: { value: 'DEMO' },
  })
  submit()
  await waitFor(() => expect(sendReport).toHaveBeenCalledTimes(1))
  expect(vi.mocked(sendReport).mock.calls[0]![0].get('name')).toBe('DEMO')
})

it('常見網域拼錯只建議，不強制修改', () => {
  renderReport(<ReportSection from={null} initialEmail="demo@gmial.com" />)
  expect(screen.getByLabelText(/開發商要回信到哪裡/)).toHaveValue(
    'demo@gmial.com',
  )
  fireEvent.click(screen.getByRole('button', { name: '改成這個' }))
  expect(screen.getByLabelText(/開發商要回信到哪裡/)).toHaveValue(
    'demo@gmail.com',
  )
})

it('處理圖片期間不送出；圖片保留於失敗表單，可逐張移除', async () => {
  let resolve!: (blob: Blob) => void
  vi.mocked(shrinkScreenshot).mockReturnValue(
    new Promise((done) => {
      resolve = done
    }),
  )
  vi.mocked(sendReport).mockRejectedValue(new ReportFailure(503))
  const { container } = renderReport(<ReportSection from={null} />)
  fill()
  fireEvent.change(container.querySelector('input[type="file"]')!, {
    target: { files: [new File(['DEMO'], 'demo.png', { type: 'image/png' })] },
  })
  expect(screen.getByRole('button', { name: '送出回報' })).toBeDisabled()
  await waitFor(() => expect(shrinkScreenshot).toHaveBeenCalled())
  await act(async () => {
    resolve(new Blob(['DEMO'], { type: 'image/jpeg' }))
  })
  await screen.findByAltText('附圖 1')
  submit()
  await screen.findByText(/你寫的內容與圖片都還在/)
  expect(screen.getByAltText('附圖 1')).toBeInTheDocument()
  expect(
    vi.mocked(sendReport).mock.calls[0]![0].getAll('images'),
  ).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: '移除圖片 1' }))
  expect(screen.queryByAltText('附圖 1')).toBeNull()
})

it('送出中阻擋第二次送出，IME Enter 不觸發', async () => {
  let finish!: (receipt: Awaited<ReturnType<typeof sendReport>>) => void
  vi.mocked(sendReport).mockReturnValue(
    new Promise((done) => {
      finish = done
    }),
  )
  renderReport(<ReportSection from={null} />)
  fill()
  fireEvent.keyDown(screen.getByLabelText(/發生了什麼事/), {
    key: 'Enter',
    isComposing: true,
    keyCode: 229,
  })
  expect(sendReport).not.toHaveBeenCalled()
  submit()
  const pending = screen.getByRole('button', { name: '送出中…' })
  expect(pending).toBeDisabled()
  fireEvent.submit(pending.closest('form')!)
  await waitFor(() => expect(sendReport).toHaveBeenCalledTimes(1))
  await act(async () =>
    finish({ number: 'R-DEMO', status: 'queued', retry: '' }),
  )
})

it('尚未附圖不顯示用量，限流時可直接找公司窗口與支援信箱', async () => {
  vi.mocked(sendReport).mockRejectedValue(new ReportFailure(429, 50))
  renderReport(<ReportSection from={null} />)
  expect(screen.queryByText(/已用 0.00/)).toBeNull()
  fill()
  submit()
  await screen.findByText(/你寫的內容與圖片都還在/)
  expect(screen.getByRole('button', { name: '找公司窗口' })).toBeVisible()
  expect(screen.getByText('也可直接寄信到：support@speko.tw')).toBeVisible()
})

it('合法組合表情與輸入法文字會清除描述欄的既有錯誤', async () => {
  vi.mocked(sendReport).mockRejectedValue(
    new ReportFailure(422, undefined, ['/description']),
  )
  renderReport(<ReportSection from={null} />)
  fill()
  submit()
  const error = '請刪除不支援的控制字元，描述最多 2000 字。'
  await screen.findByText(error)
  const description = screen.getByLabelText(/發生了什麼事/)
  expect(description).toHaveAttribute('aria-invalid', 'true')
  fireEvent.change(description, {
    target: { value: 'DEMO 👩🏽‍💻 中文\u200b輸入\u200c法' },
  })
  expect(description).toHaveAttribute('aria-invalid', 'false')
  expect(screen.queryByText(error)).toBeNull()
})

it('填寫過內容後，站內連結先確認；繼續編輯會保留內容', async () => {
  renderReport(<ReportSection from={null} />)
  fill()
  fireEvent.click(screen.getByRole('link', { name: '離開支援頁' }))
  await screen.findByRole('heading', { name: '有尚未儲存的變更' })
  expect(screen.getByLabelText('目前頁面')).toHaveTextContent('/support')
  fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
  expect(screen.getByLabelText(/發生了什麼事/)).toHaveValue('DEMO 問題描述')
  fireEvent.click(screen.getByRole('link', { name: '離開支援頁' }))
  fireEvent.click(await screen.findByRole('button', { name: '捨棄變更' }))
  await waitFor(() =>
    expect(screen.getByLabelText('目前頁面')).toHaveTextContent('/elsewhere'),
  )
})

it('只有預填信箱、或尚未填寫時離開不攔截', async () => {
  renderReport(<ReportSection from={null} initialEmail="demo@example.test" />)
  fireEvent.click(screen.getByRole('link', { name: '離開支援頁' }))
  await waitFor(() =>
    expect(screen.getByLabelText('目前頁面')).toHaveTextContent('/elsewhere'),
  )
  expect(
    screen.queryByRole('heading', { name: '有尚未儲存的變更' }),
  ).toBeNull()
})

it('送出成功後離開不再攔截', async () => {
  renderReport(<ReportSection from={null} />)
  fill()
  submit()
  await screen.findByText('已收到你的回報')
  fireEvent.click(screen.getByRole('link', { name: '離開支援頁' }))
  await waitFor(() =>
    expect(screen.getByLabelText('目前頁面')).toHaveTextContent('/elsewhere'),
  )
  expect(
    screen.queryByRole('heading', { name: '有尚未儲存的變更' }),
  ).toBeNull()
})

it('送出失敗仍保護尚未送出的內容', async () => {
  vi.mocked(sendReport).mockRejectedValue(new ReportFailure(503, 50))
  renderReport(<ReportSection from={null} />)
  fill()
  submit()
  await screen.findByText(/你寫的內容與圖片都還在/)
  fireEvent.click(screen.getByRole('link', { name: '離開支援頁' }))
  await screen.findByRole('heading', { name: '有尚未儲存的變更' })
})

it.each([
  [45, '約 1 分鐘'],
  [600, '約 10 分鐘'],
  [3540, '約 59 分鐘'],
  [3599, '約 1 小時'],
  [3600, '約 1 小時'],
  [5400, '約 2 小時'],
  [86400, '約 24 小時'],
])('限流等待 %s 秒以「%s」告知', async (seconds, phrase) => {
  vi.mocked(sendReport).mockRejectedValue(new ReportFailure(429, seconds))
  renderReport(<ReportSection from={null} />)
  fill()
  submit()
  await screen.findByText(`送出次數較多，請等${phrase}再試。`)
})
