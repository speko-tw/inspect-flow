import { Notice } from '../../../ui/Notice'
import { useRef, useState } from 'react'
import { Link } from 'react-router'

import { ConfirmBox } from '../../../ui/ConfirmBox'
import { revealElement } from '../../../ui/reveal'
import {
  createSuggestion,
  listMySuggestions,
  type SuggestionSummary,
} from './api'
import {
  SuggestionWriteTimeoutError,
  withSuggestionReadDeadline,
} from './deadline'
import { PENDING_WARNING } from './format'
import { suggestionErrorMessage } from './messages'
import { projectSuggestionsPath, type SuggestionNavState } from './paths'

async function readCompleteList(
  projectId: string,
): Promise<SuggestionSummary[]> {
  return withSuggestionReadDeadline(
    (async () => {
      const allItems: SuggestionSummary[] = []
      const seenCursors = new Set<string>()
      let cursor: string | undefined
      while (true) {
        const page = await listMySuggestions({
          source_project_id: projectId,
          limit: 100,
          cursor,
        })
        allItems.push(...page.items)
        if (!page.next_cursor) return allItems
        if (seenCursors.has(page.next_cursor)) {
          throw new Error('本人建議清單的分頁游標重複。')
        }
        seenCursors.add(page.next_cursor)
        cursor = page.next_cursor
      }
    })(),
  )
}

function readAttemptStartedAt(key: string): number | null {
  try {
    const value = Number(window.sessionStorage.getItem(key))
    return Number.isFinite(value) && value > 0 ? value : null
  } catch {
    return null
  }
}

/**
 * 專案檢查表列上的「建議加入範本庫」（TPL-R29、TPL-R36）。
 *
 * 只由有編輯權的人看到（呼叫端判斷）。確認框先說明對象、複製什麼、
 * 不改什麼，以及送出即待審（PR-18／PR-19）；同一來源已有待審或退回件時
 * 提醒但不阻擋。成功後在列內留言並提供直達本案清單的連結。
 */
export function ProposeSuggestion({
  projectId,
  itemId,
  itemTitle,
  onProposed,
}: {
  projectId: string
  itemId: string
  itemTitle: string
  /** 成功後通知上層重讀「本案共 N 件」。 */
  onProposed: () => void
}) {
  const [open, setOpen] = useState(false)
  const [duplicate, setDuplicate] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [writeBusy, setWriteBusy] = useState(false)
  const [verificationBusy, setVerificationBusy] = useState(false)
  const [verificationError, setVerificationError] = useState('')
  const lockKey = `template-suggestion-create:${projectId}:${itemId}`
  const reviewedKey = `${lockKey}:reviewed`
  const attemptKey = `${lockKey}:attempt-started-at`
  const attemptStartedAtRef = useRef(readAttemptStartedAt(attemptKey))
  const [manualRetryAuthorized, setManualRetryAuthorized] = useState(false)
  const [reviewedList, setReviewedList] = useState(() => {
    try {
      return window.sessionStorage.getItem(reviewedKey) === 'yes'
    } catch {
      return false
    }
  })
  const [writeUncertain, setWriteUncertain] = useState(() => {
    try {
      return window.sessionStorage.getItem(lockKey) === 'uncertain'
    } catch {
      return false
    }
  })
  const writeUncertainRef = useRef(writeUncertain)
  const trigger = useRef<HTMLButtonElement>(null)
  const noticeRef = useRef<HTMLParagraphElement>(null)

  async function start() {
    setError('')
    setNotice('')
    setDuplicate(false)
    setOpen(true)
    try {
      // 提醒讀不到不擋提出；只是少一則提示。
      const page = await listMySuggestions({
        source_project_id: projectId,
        limit: 100,
      })
      setDuplicate(
        page.items.some(
          (item) =>
            item.source_item_id === itemId &&
            (item.status === 'PENDING' || item.status === 'RETURNED'),
        ),
      )
    } catch {
      setDuplicate(false)
    }
  }

  async function verifyMyList() {
    if (verificationBusy || !writeUncertainRef.current) return
    setVerificationBusy(true)
    setVerificationError('')
    try {
      const items = await readCompleteList(projectId)
      const attemptStartedAt = attemptStartedAtRef.current
      const match =
        attemptStartedAt === null
          ? undefined
          : items.find((item) => {
              const submittedAt = Date.parse(item.last_submitted_at)
              return (
                item.source_project_id === projectId &&
                item.source_item_id === itemId &&
                Number.isFinite(submittedAt) &&
                submittedAt >= attemptStartedAt
              )
            })
      if (match) {
        writeUncertainRef.current = false
        setWriteUncertain(false)
        setManualRetryAuthorized(false)
        setReviewedList(false)
        attemptStartedAtRef.current = null
        try {
          window.sessionStorage.removeItem(lockKey)
          window.sessionStorage.removeItem(reviewedKey)
          window.sessionStorage.removeItem(attemptKey)
        } catch {
          // 儲存空間不可用時仍以目前畫面的狀態處理。
        }
        setDuplicate(true)
        setOpen(false)
        setNotice('已在完整清單找到同一來源項目的建議，請核對最新狀態。')
        onProposed()
        return
      }
      if (attemptStartedAt === null) {
        setVerificationError('無法確認送出時間基準；請查看清單後再決定。')
        return
      }
      setReviewedList(true)
      try {
        window.sessionStorage.setItem(reviewedKey, 'yes')
      } catch {
        // 本次掛載仍可使用明確的人工確認按鈕。
      }
      setNotice('完整讀取清單後未找到同一來源項目；仍要提出時需再次確認。')
    } catch {
      setVerificationError('重新讀取失敗，結果仍不確定。')
    } finally {
      setVerificationBusy(false)
    }
  }
  function continueAfterReview() {
    if (!writeUncertainRef.current || !reviewedList || verificationBusy) return
    setManualRetryAuthorized(true)
    setVerificationError('')
    setNotice('')
    setOpen(true)
  }

  async function confirm() {
    if ((writeUncertainRef.current && !manualRetryAuthorized) || writeBusy)
      return
    setManualRetryAuthorized(false)
    setError('')
    setWriteBusy(true)
    // 以送出前時間排除 timeout 後清單中早已存在的舊建議。
    const attemptStartedAt = Date.now()
    attemptStartedAtRef.current = attemptStartedAt
    try {
      window.sessionStorage.setItem(attemptKey, String(attemptStartedAt))
    } catch {
      // 記錄失敗時仍保留本次掛載的送出基準。
    }
    try {
      await createSuggestion(projectId, itemId)
    } catch (caught) {
      if (caught instanceof SuggestionWriteTimeoutError) {
        writeUncertainRef.current = true
        setWriteUncertain(true)
        setReviewedList(false)
        try {
          window.sessionStorage.setItem(lockKey, 'uncertain')
          window.sessionStorage.removeItem(reviewedKey)
        } catch {
          // 儲存空間不可用時仍保留這個已掛載確認框的寫入鎖。
        }
        setError(
          '提出結果還不確定；請重新讀取本人清單，或先查看清單後再確認。',
        )
      } else {
        setError(suggestionErrorMessage(caught, 'propose'))
      }
      return
    } finally {
      setWriteBusy(false)
    }
    writeUncertainRef.current = false
    setWriteUncertain(false)
    setReviewedList(false)
    attemptStartedAtRef.current = null
    try {
      window.sessionStorage.removeItem(lockKey)
      window.sessionStorage.removeItem(reviewedKey)
      window.sessionStorage.removeItem(attemptKey)
    } catch {
      // 成功回應已確認寫入，記憶體狀態仍解除舊鎖。
    }
    setOpen(false)
    setNotice(`「${itemTitle}」已送審。可由「我的範本建議」查看結果。`)
    onProposed()
    window.setTimeout(() => {
      revealElement(noticeRef.current)
    }, 0)
  }

  return (
    <>
      <button
        aria-label={`建議「${itemTitle}」加入範本庫`}
        className="btn btn-sm"
        disabled={writeUncertain || writeBusy}
        onClick={() => void start()}
        ref={trigger}
        type="button"
      >
        建議加入範本庫
      </button>
      {notice && (
        <p
          className="notice-success"
          ref={noticeRef}
          role="status"
          tabIndex={-1}
        >
          {notice}{' '}
          <Link
            state={{ origin: 'project' } satisfies SuggestionNavState}
            to={projectSuggestionsPath(projectId)}
          >
            查看我的範本建議
          </Link>
        </p>
      )}
      {writeUncertain && !open && (
        <Notice variant="info" className="suggestion-write-uncertain">
          提出結果還不確定；讀取失敗或清單未完整時，不能判定這次寫入結果。
          <Link
            onClick={() => {
              setReviewedList(true)
              try {
                window.sessionStorage.setItem(reviewedKey, 'yes')
              } catch {
                // 本次掛載仍可使用明確的人工確認按鈕。
              }
            }}
            state={{ origin: 'project' } satisfies SuggestionNavState}
            to={projectSuggestionsPath(projectId)}
          >
            查看我的範本建議
          </Link>
          <button
            disabled={verificationBusy}
            onClick={() => void verifyMyList()}
            type="button"
          >
            {verificationBusy ? '重新讀取中…' : '重新讀取我的建議清單'}
          </button>
          {verificationError && (
            <Notice variant="error">{verificationError}</Notice>
          )}
          {reviewedList && (
            <button
              disabled={verificationBusy}
              onClick={continueAfterReview}
              type="button"
            >
              我已查看清單，仍要提出
            </button>
          )}
        </Notice>
      )}
      {open && (
        <ConfirmBox
          busy={writeBusy}
          confirmDisabled={writeUncertain && !manualRetryAuthorized}
          confirmDisabledReason={
            writeUncertain && !manualRetryAuthorized
              ? '提出結果還不確定，請先查看清單。'
              : undefined
          }
          confirmLabel="確認提出"
          headingLevel={3}
          onCancel={() => {
            setOpen(false)
            setManualRetryAuthorized(false)
            setError('')
            trigger.current?.focus()
          }}
          onConfirm={confirm}
          title="確認提出建議"
        >
          <p>對象：「{itemTitle}」</p>
          <p>
            將目前的項目、標準、實測欄位定義及照片需求複製成一件待審建議；
            不改來源、不複製查核結果或照片，送出即進入待審。
            {PENDING_WARNING}
          </p>
          {writeUncertain && manualRetryAuthorized && (
            <p>剛才那次可能已經送出，再送會多一件待審。</p>
          )}
          {duplicate && (
            <p className="notice-info">
              提醒：同一來源項目已有待審或退回件；仍可繼續提出另一件建議。
            </p>
          )}
          {error && (
            <Notice variant="error" className="field-error">
              {error}
            </Notice>
          )}
        </ConfirmBox>
      )}
    </>
  )
}
