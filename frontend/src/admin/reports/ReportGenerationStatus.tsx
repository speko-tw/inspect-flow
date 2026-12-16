import { useEffect, useRef, useState } from 'react'

import { revealElement } from '../../ui/reveal'
import { previewDownloadUrl } from './api'
import type { ReportGeneration } from './useReportGeneration'

/** 產生中的已等待秒數；PDF 轉換可能要幾十秒，要讓人知道還在跑。 */
function Elapsed({ startedAt }: { startedAt: number }) {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(
      () => setSeconds(Math.floor((Date.now() - startedAt) / 1000)),
      1000,
    )
    return () => window.clearInterval(timer)
  }, [startedAt])
  return <>{seconds}</>
}

/**
 * 產生報告的進度、失敗原因與預覽下載連結。
 * 只反映這次操作，沒有讀取既有報告的 API，所以不顯示過期等持久狀態。
 */
export default function ReportGenerationStatus({
  generation,
}: {
  generation: ReportGeneration
}) {
  const { run, latest } = generation
  const errorRef = useRef<HTMLDivElement>(null)
  const resultRef = useRef<HTMLElement>(null)

  // UDS-R18：主動操作失敗先捲入視窗，再以 preventScroll 聚焦，
  // 讓鍵盤與讀屏使用者立刻知道結果；`run` 每次失敗都是新物件。
  const shownRun = useRef(run)
  useEffect(() => {
    if (run.phase !== 'failed' || shownRun.current === run) return
    shownRun.current = run
    revealElement(errorRef.current)
    errorRef.current?.focus({ preventScroll: true })
  }, [run])

  // 成功只捲入視窗、不搶焦點（status 由讀屏器自行播報）。
  // 換畫面重新掛載時結果已經在，不要再捲動，只在新結果出現時才捲。
  const shownResult = useRef(latest)
  useEffect(() => {
    if (!latest || shownResult.current === latest) return
    shownResult.current = latest
    revealElement(resultRef.current)
  }, [latest])

  return (
    <div className="report-generation-status">
      {run.phase === 'generating' && (
        <p className="notice notice-info" role="status">
          產生中…已等 <Elapsed startedAt={run.startedAt} /> 秒。DOCX 與 PDF
          都完成才會出現下載連結，轉成 PDF
          可能要一分鐘左右，請先不要離開這一頁。
        </p>
      )}
      {run.phase === 'failed' && (
        <div
          className="notice notice-error"
          ref={errorRef}
          role="alert"
          tabIndex={-1}
        >
          <p>{run.message}</p>
          {run.photos.length > 0 && (
            <ul>
              {run.photos.map((label, index) => (
                <li key={`${label}-${index}`}>{label}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {latest && (
        <section
          aria-labelledby="report-generated-heading"
          className="report-generation-result"
          ref={resultRef}
          role="status"
        >
          <h3 id="report-generated-heading">預覽已產生</h3>
          <p>
            這份是帶有「預覽
            PREVIEW」浮水印的預覽檔，不是正式報告，還沒有核發。
            內容是依你勾選的 {latest.itemCount} 個查核項目產生的。
          </p>
          <p className="report-generation-links">
            <a
              href={previewDownloadUrl(latest.downloads.docx)}
              rel="noopener noreferrer"
              target="_blank"
            >
              下載 DOCX 預覽
            </a>
            <a
              href={previewDownloadUrl(latest.downloads.pdf)}
              rel="noopener noreferrer"
              target="_blank"
            >
              下載 PDF 預覽
            </a>
          </p>
          <p className="report-generation-note">
            想換內容，重新勾選後再按「產生報告」，會建立另一份新的預覽。
            同一份報告的「重新產生」下一版開放。
          </p>
        </section>
      )}
    </div>
  )
}
