import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { withBasePath } from '../basePath'
import { HttpError, httpErrorMessage, request } from '../http'
import { ConfirmBox } from '../ui/ConfirmBox'
import { Form, FormSubmitButton } from '../ui/Form'
import { Notice } from '../ui/Notice'
import { revealElement } from '../ui/reveal'
import './company-report-profile.css'

const fields = [
  ['report_name', '報告用完整名稱', 256],
  ['report_name_en', '英文名稱', 256],
  ['tax_id', '統一編號（8 位數字）', 8],
  ['address', '地址', 512],
  ['phone', '電話', 64],
  ['fax', '傳真', 64],
  ['email', 'Email', 254],
  ['website', '網站', 512],
] as const
const groups = [
  { title: '基本資料', items: fields.slice(0, 3) },
  { title: '聯絡資料', items: fields.slice(3) },
]
type FieldName = (typeof fields)[number][0]
type Profile = Record<FieldName, string | null> & { has_logo: boolean }
type ProfileProps = {
  companyId: string
  onDirty: (dirty: boolean) => void
}

/** DOM-R80～R82：獨立修改入口；沿用公司詳情的未儲存導覽保護。 */
export function CompanyReportProfile(props: ProfileProps) {
  // 每家公司各自持有草稿與請求生命週期，避免切換時沿用舊狀態。
  return <CompanyReportProfileForm key={props.companyId} {...props} />
}

/** 以公司為生命週期管理報告資料、草稿及非同步回應。 */
function CompanyReportProfileForm({ companyId, onDirty }: ProfileProps) {
  const path = `/companies/${encodeURIComponent(companyId)}`
  const [profile, setProfile] = useState<Profile | null>(null)
  const [draft, setDraft] = useState<Profile | null>(null)
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState('')
  const [fieldError, setFieldError] = useState('')
  const [notice, setNotice] = useState('')
  const [feedbackFor, setFeedbackFor] = useState<'load' | 'profile' | 'logo'>(
    'load',
  )
  const [busy, setBusy] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [remove, setRemove] = useState(false)
  const [cancel, setCancel] = useState(false)
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(true)
  const loadSequence = useRef(0)
  const root = useRef<HTMLElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const dirty =
    file !== null ||
    (editing &&
      fields.some(
        ([name]) => (draft?.[name] ?? '') !== (profile?.[name] ?? ''),
      ))

  useEffect(() => {
    onDirty(dirty)
  }, [dirty, onDirty])
  const loadProfile = useCallback(() => {
    const sequence = ++loadSequence.current
    const requestedPath = path
    return request<Profile>(`${requestedPath}/report-profile`)
      .then((value) => {
        if (sequence === loadSequence.current) {
          setProfile(value)
          setDraft(value)
        }
      })
      .catch((caught) => {
        if (sequence === loadSequence.current) {
          setError(httpErrorMessage(caught))
        }
      })
      .finally(() => {
        if (sequence === loadSequence.current) setLoading(false)
      })
  }, [path])

  useEffect(() => {
    void loadProfile()
    return () => {
      loadSequence.current += 1
    }
  }, [loadProfile])

  useLayoutEffect(() => {
    if (!error || !fieldError || busy) return
    // UDS-R18：等上傳解除 disabled 且錯誤已提交 DOM，才能真正聚焦欄位。
    const target = root.current?.querySelector<HTMLElement>(
      `[name="${fieldError}"]`,
    )
    revealElement(target ?? null)
    target?.focus({ preventScroll: true })
  }, [error, fieldError, busy])

  function failed(caught: unknown) {
    const location =
      caught instanceof HttpError
        ? caught.fields?.[0]?.path.slice(1)
        : undefined
    const target =
      location &&
      (location === 'logo' || fields.some(([name]) => name === location))
        ? location
        : ''
    setFieldError(target)
    setError(
      target === 'tax_id'
        ? '統一編號有填時須恰為 8 位數字。'
        : target === 'logo'
          ? caught instanceof HttpError &&
            caught.fields?.[0]?.code === 'field.processed_too_large'
            ? '處理後檔案仍超過 2 MB，請縮小尺寸。'
            : 'Logo 須為 PNG、JPEG 或 WebP，單張 2 MB 以下、400 萬像素以下。'
          : target
            ? '此欄位超過長度上限，請縮短後再儲存。'
            : httpErrorMessage(caught),
    )
  }

  async function save() {
    setFeedbackFor('profile')
    if (!draft) return
    setError('')
    setFieldError('')
    setNotice('')
    if (draft.tax_id && !/^[0-9]{8}$/.test(draft.tax_id.trim())) {
      setFieldError('tax_id')
      setError('統一編號有填時須恰為 8 位數字。')
      return
    }
    try {
      const values = Object.fromEntries(
        fields
          .filter(([name]) => (draft[name] ?? '') !== (profile?.[name] ?? ''))
          .map(([name]) => [name, draft[name]]),
      )
      const result = await request<Profile>(`${path}/report-profile`, {
        method: 'PATCH',
        body: JSON.stringify(values),
      })
      setProfile((old) =>
        old ? { ...result, has_logo: old.has_logo } : result,
      )
      setDraft((old) => (old ? { ...result, has_logo: old.has_logo } : result))
      setEditing(false)
      setNotice('報告用公司資料已儲存。')
    } catch (caught) {
      failed(caught)
    }
  }

  async function logo(action: 'upload' | 'remove') {
    if (busy || (action === 'upload' && !file)) return
    setBusy(true)
    setFeedbackFor('logo')
    setError('')
    setFieldError('')
    setNotice('')
    try {
      const result = await request<Profile>(`${path}/logo`, {
        method: action === 'remove' ? 'DELETE' : 'PUT',
        ...(action === 'upload' && file
          ? {
              body: (() => {
                const form = new FormData()
                form.append('file', file)
                return form
              })(),
            }
          : {}),
      })
      setProfile((old) =>
        old ? { ...old, has_logo: result.has_logo } : result,
      )
      setDraft((old) => (old ? { ...old, has_logo: result.has_logo } : result))
      setRevision((value) => value + 1)
      setFile(null)
      setRemove(false)
      if (input.current) input.current.value = ''
      setNotice(action === 'upload' ? 'Logo 已儲存。' : 'Logo 已移除。')
    } catch (caught) {
      failed(caught)
    } finally {
      setBusy(false)
    }
  }

  function discard() {
    setDraft(profile)
    setEditing(false)
    setCancel(false)
    setError('')
    setFieldError('')
  }

  // UDS-R18：各操作只在自己的按鈕旁呈現回饋；背景失敗不搶焦點。
  function feedback(area: 'load' | 'profile' | 'logo') {
    if (feedbackFor !== area) return null
    return (
      <>
        {error && !fieldError && (
          <Notice variant="error" autoReveal={area !== 'load'}>
            {error}
          </Notice>
        )}
        {notice && <Notice>{notice}</Notice>}
      </>
    )
  }

  return (
    <section
      ref={root}
      className="company-report-profile"
      aria-label="報告用公司資料"
    >
      <h2>報告用公司資料</h2>
      <p className="field-hint">
        這些資料會帶入報告，沒填的不會印出。全部選填，不會更動公司管理名稱。
        每家公司都有同一組欄位；報告會依角色帶入對應公司，細節於報告功能處理。
      </p>
      {feedback('load')}
      {error && feedbackFor === 'load' && (
        <button
          type="button"
          disabled={loading}
          onClick={() => {
            setLoading(true)
            setError('')
            void loadProfile()
          }}
        >
          重試載入公司報告資料
        </button>
      )}
      {profile && !editing && (
        <>
          {groups.map((group) => (
            <section key={group.title}>
              <h3>{group.title}</h3>
              <dl>
                {group.items.map(([name, label]) => (
                  <div key={name}>
                    <dt>{label}</dt>
                    <dd>{profile[name] || '未填寫'}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
          <button
            type="button"
            onClick={() => {
              setDraft(profile)
              setEditing(true)
              setError('')
              setNotice('')
            }}
          >
            修改報告用公司資料
          </button>
          {feedback('profile')}
        </>
      )}
      {editing && draft && (
        <Form aria-label="修改報告用公司資料" onSubmit={save}>
          {groups.map((group) => (
            <fieldset key={group.title}>
              <legend>{group.title}</legend>
              {group.items.map(([name, label, limit]) => (
                <label key={name}>
                  {label}（選填，最多 {limit} 字）
                  <input
                    inputMode={name === 'tax_id' ? 'numeric' : undefined}
                    name={name}
                    value={draft[name] ?? ''}
                    aria-invalid={fieldError === name || undefined}
                    aria-describedby={
                      fieldError === name ? 'profile-error' : undefined
                    }
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        [name]: event.target.value,
                      })
                    }
                  />
                  {name === 'tax_id' &&
                    draft[name] &&
                    !/^[0-9]{8}$/.test(draft[name] ?? '') && (
                      <p className="field-error" role="alert">
                        統一編號須為 8 位數字。
                      </p>
                    )}
                  {fieldError === name && (
                    <p id="profile-error" className="field-error">
                      {error}
                    </p>
                  )}
                </label>
              ))}
            </fieldset>
          ))}
          <div className="named-row-actions">
            <FormSubmitButton>儲存報告用公司資料</FormSubmitButton>
            <button
              type="button"
              onClick={() => (dirty ? setCancel(true) : discard())}
            >
              取消修改
            </button>
          </div>
          {feedback('profile')}
          {cancel && (
            <ConfirmBox
              title="捨棄報告資料變更？"
              confirmLabel="捨棄變更"
              onCancel={() => setCancel(false)}
              onConfirm={discard}
              variant="danger"
            >
              <p>尚未儲存的報告用公司資料會消失。</p>
            </ConfirmBox>
          )}
        </Form>
      )}
      {profile && (
        <section className="company-logo" aria-label="公司 Logo">
          <h3>公司 Logo</h3>
          {profile.has_logo ? (
            <img
              alt="公司 Logo"
              src={withBasePath(`/api/v1${path}/logo?v=${revision}`)}
            />
          ) : (
            <p>尚未上傳 Logo。</p>
          )}
          <label>
            選擇 Logo（PNG／JPEG／WebP，最多 2 MB／400 萬像素）
            <input
              ref={input}
              type="file"
              name="logo"
              disabled={busy}
              accept="image/png,image/jpeg,image/webp"
              aria-invalid={fieldError === 'logo' || undefined}
              aria-describedby={
                fieldError === 'logo' ? 'logo-error' : undefined
              }
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
          </label>
          {fieldError === 'logo' && (
            <p id="logo-error" className="field-error">
              {error}
            </p>
          )}
          <div className="named-row-actions">
            <button
              type="button"
              disabled={!file || busy}
              onClick={() => void logo('upload')}
            >
              {busy
                ? '正在處理 Logo…'
                : profile.has_logo
                  ? '更換 Logo'
                  : '上傳 Logo'}
            </button>
            {file && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setFile(null)
                  if (input.current) input.current.value = ''
                }}
              >
                取消選檔
              </button>
            )}
            {profile.has_logo && (
              <button
                className="btn-danger-outline"
                type="button"
                disabled={busy}
                onClick={() => setRemove(true)}
              >
                移除 Logo
              </button>
            )}
          </div>
          {feedback('logo')}
          {remove && (
            <ConfirmBox
              title="移除此公司的 Logo？"
              confirmLabel="確認移除 Logo"
              busy={busy}
              variant="danger"
              onCancel={() => setRemove(false)}
              onConfirm={() => logo('remove')}
            >
              <p>此公司的 Logo 將移除；報告用文字資料保持不變。</p>
            </ConfirmBox>
          )}
        </section>
      )}
    </section>
  )
}
