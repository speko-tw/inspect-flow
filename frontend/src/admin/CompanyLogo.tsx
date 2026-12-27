import { useCallback, useEffect, useRef, useState } from 'react'

import { withBasePath } from '../basePath'
import { Button } from '../components/Button'
import { EmptyState } from '../components/EmptyState'
import { HttpError } from '../http'
import { ConfirmBox } from '../ui/ConfirmBox'
import { Notice } from '../ui/Notice'
import { managementErrorMessage, writeRequest } from './api'
import { getReportProfile } from './companyVendorApi'

/** DOM-R81：Logo 上傳、更換與移除；沿用公司詳情的未儲存導覽保護。 */
export function CompanyLogo({
  companyId,
  onDirty,
  embedded = false,
}: {
  companyId: string
  onDirty: (dirty: boolean) => void
  embedded?: boolean
}) {
  const path = `/companies/${encodeURIComponent(companyId)}`
  const [hasLogo, setHasLogo] = useState<boolean | null>(null)
  const [loadError, setLoadError] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [revision, setRevision] = useState(0)
  const [focusError, setFocusError] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const sequence = useRef(0)
  const input = useRef<HTMLInputElement>(null)

  const load = useCallback(() => {
    const current = ++sequence.current
    return getReportProfile(companyId)
      .then((profile) => {
        if (current === sequence.current) setHasLogo(profile.has_logo)
      })
      .catch((caught: unknown) => {
        if (current === sequence.current)
          setLoadError(managementErrorMessage(caught))
      })
  }, [companyId])

  useEffect(() => {
    void load()
    return () => {
      sequence.current += 1
    }
  }, [load])

  // 上傳中選檔欄位是停用的；等處理結束、錯誤已進入畫面，才能聚焦。
  useEffect(() => {
    if (focusError === 0 || busy) return
    input.current?.scrollIntoView?.({ block: 'nearest' })
    input.current?.focus({ preventScroll: true })
  }, [focusError, busy])

  useEffect(() => {
    onDirty(file !== null)
  }, [file, onDirty])

  async function run(action: 'upload' | 'remove') {
    if (busy || (action === 'upload' && !file)) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const form = new FormData()
      if (action === 'upload' && file) form.append('file', file)
      const result = await writeRequest<{ has_logo: boolean }>(
        `${path}/logo`,
        {
          method: action === 'remove' ? 'DELETE' : 'PUT',
          ...(action === 'upload' ? { body: form } : {}),
        },
      )
      setHasLogo(result.has_logo)
      setRevision((value) => value + 1)
      setFile(null)
      setRemoving(false)
      if (input.current) input.current.value = ''
      setNotice(action === 'upload' ? 'Logo 已儲存。' : 'Logo 已移除。')
    } catch (caught) {
      const field =
        caught instanceof HttpError ? caught.fields?.[0] : undefined
      if (field?.path === '/logo') setFocusError((value) => value + 1)
      setError(
        field?.path === '/logo'
          ? field.code === 'field.processed_too_large'
            ? '處理後檔案仍超過 2 MB，請縮小尺寸。'
            : 'Logo 須為 PNG、JPEG 或 WebP，單張 2 MB 以下、400 萬像素以下。'
          : managementErrorMessage(caught),
      )
    } finally {
      setBusy(false)
    }
  }

  const Wrapper = embedded ? 'div' : 'section'
  return (
    <Wrapper
      className={
        embedded ? 'company-logo-embedded' : 'company-section company-logo'
      }
      aria-labelledby="company-logo-heading"
    >
      <header className="company-section-header">
        {embedded ? (
          <h3 id="company-logo-heading">公司 Logo</h3>
        ) : (
          <h2 id="company-logo-heading">公司 Logo</h2>
        )}
        {embedded && hasLogo !== null && !expanded && (
          <Button variant="secondary" onClick={() => setExpanded(true)}>
            修改 Logo
          </Button>
        )}
      </header>
      {loadError && (
        <EmptyState
          kind="error"
          subject="Logo"
          headingLevel={3}
          description={loadError}
          action={{
            label: '重新載入',
            onClick: () => {
              setLoadError('')
              void load()
            },
          }}
        />
      )}
      {embedded && hasLogo !== null && !expanded && (
        <div className="company-logo-summary">
          {hasLogo ? (
            <img
              alt="公司 Logo"
              src={withBasePath(`/api/v1${path}/logo?v=${revision}`)}
            />
          ) : (
            <p className="field-hint">尚未上傳 Logo。</p>
          )}
        </div>
      )}
      {hasLogo !== null && (!embedded || expanded) && (
        <>
          {hasLogo ? (
            <img
              alt="公司 Logo"
              src={withBasePath(`/api/v1${path}/logo?v=${revision}`)}
            />
          ) : (
            <p className="field-hint">尚未上傳 Logo。</p>
          )}
          <label className="company-logo-file">
            選擇 Logo（PNG／JPEG／WebP，最多 2 MB／400 萬像素）
            <input
              ref={input}
              type="file"
              name="logo"
              disabled={busy}
              accept="image/png,image/jpeg,image/webp"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'company-logo-error' : undefined}
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null)
                setError('')
              }}
            />
          </label>
          {error && (
            <p id="company-logo-error" className="field-error" role="alert">
              {error}
            </p>
          )}
          <div className="company-actions">
            {embedded && !file && !busy && (
              <Button variant="secondary" onClick={() => setExpanded(false)}>
                收合 Logo 編輯
              </Button>
            )}
            <Button
              variant="secondary"
              disabled={!file}
              loading={busy}
              loadingText="正在處理 Logo…"
              onClick={() => void run('upload')}
            >
              {hasLogo ? '更換 Logo' : '上傳 Logo'}
            </Button>
            {file && (
              <Button
                variant="text"
                disabled={busy}
                onClick={() => {
                  setFile(null)
                  if (input.current) input.current.value = ''
                }}
              >
                取消選檔
              </Button>
            )}
            {hasLogo && (
              <Button
                variant="danger"
                disabled={busy}
                onClick={() => setRemoving(true)}
              >
                移除 Logo
              </Button>
            )}
          </div>
          {notice && <Notice autoReveal={false}>{notice}</Notice>}
          {removing && (
            <ConfirmBox
              title="移除此公司的 Logo？"
              confirmLabel="確認移除 Logo"
              busy={busy}
              variant="danger"
              headingLevel={3}
              onCancel={() => setRemoving(false)}
              onConfirm={() => run('remove')}
            >
              <p>此公司的 Logo 將移除；其他公司資料保持不變。</p>
            </ConfirmBox>
          )}
        </>
      )}
    </Wrapper>
  )
}
