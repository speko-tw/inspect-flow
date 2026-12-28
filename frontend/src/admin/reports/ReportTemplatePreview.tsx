import { Button } from '../../components'
import { useEffect, useState } from 'react'

import { Notice } from '../../ui/Notice'
import { loadTemplatePreview, templateError } from './ReportTemplateApi'

/** RPT-AC06：預覽失敗就在按鈕附近解釋，不把 JSON 錯誤塞進 PDF 視窗。 */
export function ReportTemplatePreview({
  templateId,
  versionId,
  version,
  onSettled,
}: {
  templateId: string
  versionId: string
  version: number
  /** 試印完成或失敗時通知，讓觸發的按鈕不再顯示進行中。 */
  onSettled: (versionId: string) => void
}) {
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    let objectUrl = ''
    // effect 重播先清理取消狀態，再決定是否啟動昂貴轉檔；
    // abort 已送出的 fetch 不會停止後端同步工作。
    Promise.resolve()
      .then(async () => {
        if (controller.signal.aborted) return
        const value = await loadTemplatePreview(
          templateId,
          versionId,
          controller.signal,
        )
        objectUrl = value
        if (controller.signal.aborted) URL.revokeObjectURL?.(value)
        else {
          setUrl(value)
          setError('')
          onSettled(versionId)
        }
      })
      .catch((caught) => {
        if (controller.signal.aborted) return
        setError(templateError(caught))
        onSettled(versionId)
      })
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL?.(objectUrl)
    }
  }, [templateId, versionId, reload, onSettled])
  return (
    <>
      {error ? (
        <Notice variant="error">
          無法產生預覽。{error}
          <Button
            type="button"
            onClick={() => {
              setError('')
              setUrl('')
              setReload((value) => value + 1)
            }}
          >
            重試預覽
          </Button>
        </Notice>
      ) : url ? (
        <>
          <iframe title={`v${version} 合成資料預覽`} src={url} />
          {/* 開同一份成品，不再向後端要一次：重印要再等一次，同一人同時
              只能印一份，撞到時新分頁只會看到錯誤代碼。 */}
          <p>
            <a
              className="btn btn-secondary"
              href={url}
              target="_blank"
              rel="noreferrer"
            >
              另開預覽 PDF
            </a>
          </p>
        </>
      ) : (
        <Notice variant="info" autoReveal={false}>
          正在用示範資料試印，通常需要幾秒…
        </Notice>
      )}
    </>
  )
}
