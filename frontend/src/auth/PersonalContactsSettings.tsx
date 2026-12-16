import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button } from '../components/Button'
import { FormField } from '../components'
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

function contactValues(
  source: Partial<PersonalContactInput>,
): PersonalContactInput {
  return Object.fromEntries(
    fields.map(([key]) => [key, source[key] ?? '']),
  ) as PersonalContactInput
}

/** 本人聯絡方式設定，只寫入 auth/me 的允許欄位。 */
export function PersonalContactsSettings({
  onDirtyChange,
}: {
  onDirtyChange: (dirty: boolean) => void
}) {
  const { user, clear } = useCurrentUser()
  const clearRef = useRef(clear)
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
  const dirty = fields.some(([key]) => values[key] !== baseline[key])
  useEffect(() => {
    onDirtyChange(dirty)
  }, [dirty, onDirtyChange])
  useEffect(() => {
    clearRef.current = clear
  }, [clear])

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
      setError(
        caught instanceof ApiError && caught.status === 422
          ? '聯絡方式格式不正確，請檢查標示欄位。'
          : '聯絡方式儲存失敗，請稍後再試。',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="personal-contacts-settings">
      <h2>聯絡方式</h2>
      <p>只有本人與具有人員管理權的管理者可以查看。</p>
      {loadError && (
        <>
          <Notice variant="error">聯絡方式載入失敗，請重試。</Notice>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setLoadError(false)
              setReloadKey((key) => key + 1)
            }}
          >
            重試載入
          </Button>
        </>
      )}
      <form onSubmit={submit}>
        <fieldset disabled={!loaded || busy}>
          {fields.map(([key, label]) => (
            <FormField
              key={key}
              id={`personal-${key}`}
              label={label}
              error={fieldErrors[key]}
            >
              {(control) => (
                <input
                  {...control}
                  value={values[key] ?? ''}
                  maxLength={128}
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
          {error && <Notice variant="error">{error}</Notice>}
          {saved && <Notice variant="success">聯絡方式已儲存。</Notice>}
          <Button type="submit" variant="primary" disabled={!dirty}>
            {busy ? '正在儲存…' : '儲存聯絡方式'}
          </Button>
        </fieldset>
      </form>
    </section>
  )
}
