import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useParams, useSearchParams } from 'react-router'

import AccessDeniedPage from '../../../components/layout/AccessDeniedPage'
import { useCurrentUser } from '../../../auth/useCurrentUser'
import { HttpError, isForbidden, isNotFound } from '../../../http'
import { BackLink } from '../../../layout/BackLink'
import { Notice } from '../../../ui/Notice'
import RouteNotFound from '../../../RouteNotFound'
import {
  getSuggestion,
  listRevisions,
  saveRevision,
  SUGGESTIONS_CHANGED,
  type SuggestionDetail,
} from './api'
import {
  clearSuggestionWriteLock,
  getSuggestionWriteLock,
  setSuggestionWriteLock,
  SuggestionReadTimeoutError,
  SuggestionWriteTimeoutError,
  type SuggestionWriteLockKind,
  withSuggestionReadDeadline,
} from './deadline'
import { type SuggestionContent } from './content'
import { suggestionErrorMessage } from './messages'
import {
  suggestionPath,
  type SuggestionMode,
  type SuggestionNavState,
} from './paths'
import {
  SuggestionContentEditor,
  type SaveOutcome,
} from './SuggestionContentEditor'
import './Suggestions.css'

/**
 * 修改建議內容：審核者改待審件，或提議人改自己的退回件（TPL-R31、
 * TPL-R32）。保存一律另存新修訂，內容相同則沿用原版；不開放其他
 * 狀態，也不讓提議人修改待審中的件。
 */
export default function SuggestionEditPage({
  mode,
}: {
  mode: SuggestionMode
}) {
  const { suggestionId = '' } = useParams()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const { user } = useCurrentUser()
  const navState = (location.state as SuggestionNavState | null) ?? {}
  const [suggestion, setSuggestion] = useState<SuggestionDetail | null>(null)
  const [returnedNo, setReturnedNo] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [denied, setDenied] = useState(false)
  const [notFound, setNotFound] = useState(false)
  const [writeState, setWriteState] = useState(() => ({
    suggestionId,
    writeLock: getSuggestionWriteLock(suggestionId),
    verificationMessage: '',
    verificationError: '',
  }))
  const writeLock =
    writeState.suggestionId === suggestionId
      ? writeState.writeLock
      : getSuggestionWriteLock(suggestionId)
  const verificationMessage =
    writeState.suggestionId === suggestionId
      ? writeState.verificationMessage
      : ''
  const verificationError =
    writeState.suggestionId === suggestionId
      ? writeState.verificationError
      : ''
  const currentSuggestionId = useRef(suggestionId)
  useLayoutEffect(() => {
    currentSuggestionId.current = suggestionId
  }, [suggestionId])
  const writeLockRef = useRef<{
    suggestionId: string
    kind: SuggestionWriteLockKind
  } | null>(null)
  const [verificationBusy, setVerificationBusy] = useState(false)
  const verificationBusyRef = useRef(false)

  useEffect(() => {
    let active = true
    const history = listRevisions(suggestionId)
    Promise.all([getSuggestion(suggestionId, history), history])
      .then(([detail, revisions]) => {
        if (!active) return
        setSuggestion(detail)
        setReturnedNo(
          revisions.reduce(
            (max, revision) =>
              revision.events.some((event) => event.status === 'RETURNED')
                ? Math.max(max, revision.revision_no)
                : max,
            0,
          ),
        )
      })
      .catch((caught: unknown) => {
        if (!active) return
        if (isForbidden(caught)) setDenied(true)
        else if (isNotFound(caught)) setNotFound(true)
        else setError(suggestionErrorMessage(caught, 'read'))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [suggestionId])

  function lockWrite(kind: SuggestionWriteLockKind): void {
    setSuggestionWriteLock(suggestionId, kind)
    writeLockRef.current = { suggestionId, kind }
    setWriteState({
      suggestionId,
      writeLock: kind,
      verificationMessage: '',
      verificationError: '',
    })
  }

  function unlockWrite(): void {
    clearSuggestionWriteLock(suggestionId)
    if (writeLockRef.current?.suggestionId === suggestionId) {
      writeLockRef.current = null
    }
    setWriteState({
      suggestionId,
      writeLock: null,
      verificationMessage: '',
      verificationError: '',
    })
  }

  async function verifyWrite(): Promise<boolean> {
    const activeLock =
      writeLockRef.current?.suggestionId === suggestionId
        ? writeLockRef.current.kind
        : getSuggestionWriteLock(suggestionId)
    if (!activeLock || verificationBusyRef.current) return false
    verificationBusyRef.current = true
    setVerificationBusy(true)
    setWriteState({
      suggestionId,
      writeLock: activeLock,
      verificationMessage: '',
      verificationError: '',
    })
    try {
      const history = listRevisions(suggestionId)
      const verifiedId = suggestionId
      const [fresh, revisions] = await withSuggestionReadDeadline(
        Promise.all([getSuggestion(verifiedId, history), history]),
      )
      if (currentSuggestionId.current !== verifiedId) return false
      setSuggestion(fresh)
      setReturnedNo(
        revisions.reduce(
          (max, revision) =>
            revision.events.some((event) => event.status === 'RETURNED')
              ? Math.max(max, revision.revision_no)
              : max,
          0,
        ),
      )
      unlockWrite()
      setWriteState({
        suggestionId,
        writeLock: null,
        verificationMessage: '已重新讀取最新建議資料，請核對後再操作。',
        verificationError: '',
      })
      window.dispatchEvent(new Event(SUGGESTIONS_CHANGED))
      return true
    } catch (caught) {
      setWriteState({
        suggestionId,
        writeLock: getSuggestionWriteLock(suggestionId),
        verificationMessage: '',
        verificationError:
          caught instanceof SuggestionReadTimeoutError
            ? '重新讀取逾時，尚未核對；寫入鎖仍保留。'
            : '重新讀取失敗，尚未核對；寫入鎖仍保留。',
      })
      return false
    } finally {
      verificationBusyRef.current = false
      setVerificationBusy(false)
    }
  }

  const content = suggestion?.current_revision.content
  // 編輯器只在第一次載入時取草稿；保存後重新導向，不原地換內容。
  const stableContent = useMemo<SuggestionContent | null>(
    () => content ?? null,
    [content],
  )

  if (denied) return <AccessDeniedPage />
  if (notFound) {
    return (
      <RouteNotFound
        message="網址可能輸入錯誤，或這件建議已不存在。"
        title="找不到這件建議"
      />
    )
  }
  if (loading) return <p>載入中…</p>
  if (!suggestion || !stableContent) {
    return (
      <p role="alert" tabIndex={-1}>
        {error || '無法載入這件建議。'}
      </p>
    )
  }

  const current = suggestion.current_revision
  const detailTo = suggestionPath(mode, suggestion.id)
  const detailState: SuggestionNavState = {
    origin: navState.origin,
    listSearch: navState.listSearch,
    target: navState.target,
  }
  const strict = mode === 'review'
  const editable = strict
    ? suggestion.status === 'PENDING'
    : suggestion.proposer_id === user.id && suggestion.status === 'RETURNED'
  const revisedAfterReturn = current.revision_no > returnedNo

  async function save(
    next: SuggestionContent,
    submitAfter: boolean,
  ): Promise<SaveOutcome> {
    const activeLock =
      writeLockRef.current?.suggestionId === suggestionId
        ? writeLockRef.current.kind
        : getSuggestionWriteLock(suggestionId)
    if (activeLock) {
      return {
        ok: false,
        message: '儲存結果尚未核對，請先重新讀取最新建議資料。',
        writeLocked: true,
      }
    }
    setWriteState((currentState) =>
      currentState.suggestionId === suggestionId
        ? { ...currentState, verificationMessage: '', verificationError: '' }
        : {
            suggestionId,
            writeLock: getSuggestionWriteLock(suggestionId),
            verificationMessage: '',
            verificationError: '',
          },
    )
    try {
      const saved = await saveRevision(suggestion!.id, next, {
        expected_revision_id: current.id,
        expected_status: suggestion!.status,
      })
      // TPL-R32：必須由伺服器正規化及覆核權限，不能跳過無變更的請求。
      const changed = saved.current_revision_id !== current.id
      const revision = { revision_no: saved.revision_no }
      const head = changed
        ? mode === 'review'
          ? `已存第 ${revision.revision_no} 版，`
          : `已保存第 ${revision.revision_no} 版，`
        : '內容沒有變更，沿用原版本；'
      const tail =
        mode === 'review'
          ? navState.target?.system_id
            ? '目的地已保留，可再按核准。'
            : '請選擇目的地後再按核准。'
          : '尚未送審。'
      return {
        ok: true,
        to: detailTo,
        state: {
          ...detailState,
          notice: `${head}${tail}`,
          confirmResubmit: submitAfter,
        } satisfies SuggestionNavState,
      }
    } catch (caught) {
      if (caught instanceof SuggestionWriteTimeoutError) {
        lockWrite('unknown')
        return {
          ok: false,
          message: '儲存結果還不確定，保留目前草稿；請重新讀取後核對。',
          writeLocked: true,
        }
      }
      const action = mode === 'review' ? 'review' : 'revise'
      if (caught instanceof HttpError && caught.fields?.length) {
        return { ok: false, fields: caught.fields }
      }
      return { ok: false, message: suggestionErrorMessage(caught, action) }
    }
  }

  const rename = searchParams.get('rename') === '1'
  return (
    <section aria-labelledby="suggestion-edit-heading" className="suggestions">
      <BackLink state={detailState} to={detailTo}>
        返回建議詳情
      </BackLink>
      <h1 id="suggestion-edit-heading">
        {!editable
          ? '目前不能修改這件建議'
          : strict
            ? '修改待審內容'
            : '修改退回件'}
      </h1>
      {!editable && (
        <Notice variant="info">
          {suggestion.status === 'APPROVED' ||
          suggestion.status === 'WITHDRAWN'
            ? '這件建議已由其他人處理；未儲存草稿保留在下方供查看與複製，目前不能再儲存。'
            : suggestion.status === 'PENDING'
              ? '待審期間只能撤回；未儲存草稿保留在下方供查看與複製，目前不能再儲存。'
              : strict
                ? '這件建議已不在待審狀態；未儲存草稿保留在下方供查看與複製，目前不能再儲存。'
                : '目前不能修改這件建議；未儲存草稿保留在下方供查看與複製，目前不能再儲存。'}
        </Notice>
      )}
      <SuggestionContentEditor
        canResubmit={!strict}
        cancelHref={detailTo}
        cancelState={detailState}
        content={stableContent}
        contextLabel={`範本建議 / ${suggestion.source_project_name}`}
        focusKey={searchParams.get('focus')}
        nameOnly={rename}
        onSave={save}
        readOnly={!editable}
        writeLocked={Boolean(writeLock)}
        verificationBusy={verificationBusy}
        verificationMessage={verificationMessage}
        verificationError={verificationError}
        onVerifyWrite={verifyWrite}
        resubmitHint={
          revisedAfterReturn ? null : '請先修改退回內容，才能重新送審。'
        }
        revisionNo={current.revision_no}
        strict={strict}
      />
    </section>
  )
}
