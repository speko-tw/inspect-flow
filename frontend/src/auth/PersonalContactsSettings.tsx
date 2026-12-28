import { HttpTimeoutError } from '../http'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button } from '../components/Button'
import { FormField, FormGroup, Input } from '../components'
import { Notice } from '../ui/Notice'
import {
  ApiError,
  fetchCurrentUser,
  updateMyContacts,
  type PersonalContactInput,
} from './api'
import { useCurrentUser } from './useCurrentUser'

const fields: Array<[keyof PersonalContactInput, string]> = [
  ['mobile', '手機'],
  ['line_id', 'LINE ID'],
  ['wechat_id', 'WeChat ID'],
  ['extension_1', '分機一'],
  ['extension_2', '分機二'],
  ['responsibilities', '職務說明'],
]
const fieldMaxLengths: Record<keyof PersonalContactInput, number> = {
  mobile: 64,
  line_id: 64,
  wechat_id: 64,
  extension_1: 64,
  extension_2: 64,
  responsibilities: 2000,
}

function contactValues(
  source: Partial<PersonalContactInput>,
): PersonalContactInput {
  return Object.fromEntries(
    fields.map(([key]) => [key, source[key] ?? '']),
  ) as PersonalContactInput
}

function contactSaveError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return '登入狀態已失效，請重新登入後再儲存聯絡方式。'
    }
    if (error.status === 403) {
      return '目前帳號沒有修改本人聯絡資料的權限。'
    }
    if (error.status === 422) {
      return '聯絡方式格式不正確，請檢查標示欄位。'
    }
  }
  return '聯絡方式儲存失敗，請稍後再試。'
}

/** 本人聯絡方式設定，只寫入 auth/me 的允許欄位。 */
export function PersonalContactsSettings({
  onDirtyChange,
}: {
  onDirtyChange: (dirty: boolean) => void
}) {
  const { user, clear, expire } = useCurrentUser()
  // `/auth/me` 回 401 是登入逾時，不是主動登出：不得清掉待上傳的照片。
  const clearRef = useRef(expire ?? clear)
  const [values, setValues] = useState<PersonalContactInput>(() =>
    contactValues(user),
  )
  const [baseline, setBaseline] = useState<PersonalContactInput>(() =>
    contactValues(user),
  )
  const [loadError, setLoadError] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const dirty = fields.some(([key]) => values[key] !== baseline[key])
  useEffect(() => {
    onDirtyChange(dirty)
  }, [dirty, onDirtyChange])
  useEffect(() => {
    clearRef.current = expire ?? clear
  }, [clear, expire])

  useEffect(() => {
    let active = true
    fetchCurrentUser()
      .then((current) => {
        if (!active) return
        if (current === null) {
          clearRef.current()
          return
        }
        const latest = contactValues(current)
        setValues(latest)
        setBaseline(latest)
        setLoaded(true)
        setUncertain(false)
        setError('')
      })
      .catch(() => {
        if (active) setLoadError(true)
      })
    return () => {
      active = false
    }
  }, [reloadKey])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || uncertain) return
    setBusy(true)
    setError('')
    setFieldErrors({})
    setSaved(false)
    try {
      const savedValues = contactValues(await updateMyContacts(values))
      onDirtyChange(false)
      setValues(savedValues)
      setBaseline(savedValues)
      setSaved(true)
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 422) {
        const pointers = caught.fields?.length ? caught.fields : caught.details
        if (Array.isArray(pointers)) {
          const mapped: Record<string, string> = {}
          for (const detail of pointers) {
            if (detail && typeof detail === 'object' && 'path' in detail) {
              const key = String(detail.path).split('/').at(-1)
              const field = fields.find(([name]) => name === key)?.[0]
              if (field) mapped[field] = '格式不正確，請修正此欄位。'
            }
          }
          setFieldErrors(mapped)
        }
      }
      if (caught instanceof HttpTimeoutError) {
        setUncertain(true)
        setError(
          '還不確定聯絡方式是否已儲存。請先重新載入核對，確認後再修改。',
        )
      } else setError(contactSaveError(caught))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="personal-contacts-settings">
      {(loadError || uncertain) && (
        <>
          {loadError && (
            <Notice variant="error">聯絡方式載入失敗，請重新載入。</Notice>
          )}
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setLoadError(false)
              setLoaded(false)
              setReloadKey((key) => key + 1)
            }}
          >
            重新載入
          </Button>
        </>
      )}
      <form onSubmit={submit}>
        <fieldset
          className="personal-contacts-fields"
          disabled={!loaded || busy || uncertain}
        >
          <FormGroup
            title="聯絡方式"
            description="只有本人與具有人員管理權的管理者可以查看。"
          >
            {fields.map(([key, label]) => (
              <FormField
                key={key}
                id={`personal-${key}`}
                label={label}
                error={fieldErrors[key]}
              >
                {(control) => (
                  <Input
                    {...control}
                    value={values[key] ?? ''}
                    maxLength={fieldMaxLengths[key]}
                    onChange={(event) =>
                      setValues((current) => ({
                        ...current,
                        [key]: event.target.value,
                      }))
                    }
                  />
                )}
              </FormField>
            ))}
            {error && (
              <Notice variant={uncertain ? 'warning' : 'error'}>
                {error}
              </Notice>
            )}
            {saved && <Notice variant="success">聯絡方式已儲存。</Notice>}
            <Button
              type="submit"
              variant="primary"
              disabled={!dirty || uncertain}
            >
              {busy ? '正在儲存…' : '儲存聯絡方式'}
            </Button>
          </FormGroup>
        </fieldset>
      </form>
    </section>
  )
}
