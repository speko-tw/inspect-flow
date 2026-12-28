import { newIdempotencyKey } from '../../../field/uploadQueue/idempotencyKey'
import { useRef, useState } from 'react'
import {
  clearPendingOpen,
  pendingKind,
  readPendingOpen,
  savePendingOpen,
  type PendingKind,
} from '../../../shared/pendingOpenStorage'
import { sheetsApi, type OpenBatchResponse } from '../../../sheets'
import { classifyOpenFailure, type OpenFailure } from './openErrors'

/** 開單請求本文（單張與一次多張共用同一個契約）。 */
export type OpenBody = Parameters<typeof sheetsApi.createBatch>[1]

/**
 * 開單送出的共用流程：單張與一次多張頁共用同一份，不各寫各的。
 *
 * - 同內容沿用同一把冪等鍵；內容變了（只會發生在上一次被明確拒絕之後）
 *   才換鍵。
 * - 結果未知（逾時、斷線、5xx、401、408、429、成功回應讀不出來）：保留原內容
 *   與原鍵並暫存到本分頁，表單鎖住，只能「再確認一次」（原鍵重送，伺服器
 *   回放同一批，不會重複開單）；重新整理後從暫存接續。
 * - 明確被拒絕（有結論的 4xx）：解鎖，錯誤依列與欄位回報。
 */
export function useOpenSubmission<Form>({
  projectId,
  userId,
  kind,
}: {
  projectId: string
  userId: string
  /** 這一頁是單張還是一次多張；暫存是另一種時不當成自己的。 */
  kind: PendingKind
}) {
  const [found] = useState(() => {
    const entry = readPendingOpen<OpenBody, Form>(projectId, userId)
    if (!entry) return { saved: null, foreign: null as PendingKind | null }
    const actual = pendingKind(entry.form)
    if (actual === null) {
      // 形狀不對（舊版或壞掉）：清掉，不當掉。
      clearPendingOpen(projectId)
      return { saved: null, foreign: null as PendingKind | null }
    }
    return actual === kind
      ? { saved: entry, foreign: null as PendingKind | null }
      : { saved: null, foreign: actual }
  })
  const saved = found.saved
  const foreign = found.foreign
  const [unknown, setUnknown] = useState(Boolean(saved))
  const [discarding, setDiscarding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<OpenBatchResponse | null>(null)
  const [failure, setFailure] = useState<OpenFailure | null>(null)
  const [message, setMessage] = useState('')
  const [focusRequest, setFocusRequest] = useState(0)
  const unknownRequest = useRef<{ body: OpenBody; key: string } | null>(
    saved ? { body: saved.body, key: saved.key } : null,
  )
  const request = useRef(
    saved
      ? { fingerprint: JSON.stringify(saved.body), key: saved.key }
      : { fingerprint: '', key: '' },
  )
  const pending = useRef(false)

  async function send(body: OpenBody, key: string, form: Form | null) {
    pending.current = true
    setBusy(true)
    // 送出前先存：網路卡住時重新整理，也能用原內容、原鍵核對。
    if (form !== null)
      savePendingOpen({
        projectId,
        userId,
        mode: body.mode,
        body,
        form,
        key,
        savedAt: Date.now(),
      })
    try {
      const response = await sheetsApi.createBatch(projectId, body, key)
      clearPendingOpen(projectId)
      unknownRequest.current = null
      setUnknown(false)
      setFailure(null)
      setResult(response.data)
    } catch (caught) {
      const next = classifyOpenFailure(caught)
      if (next.uncertain) {
        unknownRequest.current = { body, key }
        setUnknown(true)
        setFailure(null)
        setMessage('')
        return
      }
      clearPendingOpen(projectId)
      unknownRequest.current = null
      setUnknown(false)
      setFailure(next)
      // 舊的冪等鍵被別的內容或已復原的那批佔用：換新鍵再送，不會重複建立。
      if (next.newKey) request.current = { fingerprint: '', key: '' }
      setFocusRequest((value) => value + 1)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return {
    /** 重新整理前未確認的送出（含當時的表單內容）；沒有就是 null。 */
    saved,
    /** 暫存是另一種表單的：要導回那個流程用原鍵核對，不在這頁處理。 */
    foreign,
    unknown,
    busy,
    result,
    setResult,
    failure,
    setFailure,
    message,
    setMessage,
    focusRequest,
    requestFocus: () => setFocusRequest((value) => value + 1),
    discarding,
    setDiscarding,
    /** 第一次送出：依內容指紋決定用哪把鍵。 */
    async submit(body: OpenBody, form: Form) {
      if (pending.current) return
      setFailure(null)
      setMessage('')
      const fingerprint = JSON.stringify(body)
      if (request.current.fingerprint !== fingerprint) {
        request.current = { fingerprint, key: newIdempotencyKey() }
      }
      await send(body, request.current.key, form)
    },
    /** 結果未知時，用原內容、原鍵再問一次；不得換內容或換模式。 */
    async recheck() {
      const sent = unknownRequest.current
      if (pending.current || !sent) return
      await send(sent.body, sent.key, null)
    },
    /** 使用者確認不要這批：清掉暫存、鎖定與鍵。 */
    discard() {
      clearPendingOpen(projectId)
      unknownRequest.current = null
      request.current = { fingerprint: '', key: '' }
      setUnknown(false)
      setDiscarding(false)
    },
    /** 復原後重新開始：換一把全新的鍵。 */
    resetKey() {
      request.current = { fingerprint: '', key: '' }
    },
  }
}
