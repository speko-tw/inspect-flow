import { useEffect, useRef, useState } from 'react'

import { useCurrentUser } from './useCurrentUser'
import { Button } from '../components'
import { SettingsFields } from './SettingsSection'
import { HttpTimeoutError, httpErrorMessage, request } from '../http'
import { SETTINGS_WRITE_TIMEOUT_MS } from './settingsWrite'
import { Notice } from '../ui/Notice'

type Switch = { overdue_email_enabled: boolean }

/** 一個勾選項：勾選即儲存，結果顯示在該選項下方（訊息靠近操作）。 */
function SwitchRow({
  label,
  hint,
  path,
}: {
  label: string
  hint: string
  path: string
}) {
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [reload, setReload] = useState(0)
  const inFlight = useRef(false)

  useEffect(() => {
    let live = true
    request<Switch>(path)
      .then((value) => {
        if (live) {
          setEnabled(value.overdue_email_enabled)
          setUncertain(false)
        }
      })
      .catch(() => {
        if (!live) return
        // 載入失敗不是使用者操作：用固定文字、不搶焦點，也不重複全站維護提示。
        setLoadFailed(true)
        setMessage('目前無法讀取這項通知設定，請稍後重新整理頁面。')
      })
    return () => {
      live = false
    }
  }, [path, reload])

  async function change(next: boolean) {
    if (inFlight.current || uncertain) return
    inFlight.current = true
    setBusy(true)
    setMessage('')
    setFailed(false)
    setLoadFailed(false)
    try {
      const saved = await request<Switch>(
        path,
        {
          method: 'PUT',
          body: JSON.stringify({ overdue_email_enabled: next }),
        },
        undefined,
        { timeoutMs: SETTINGS_WRITE_TIMEOUT_MS },
      )
      setEnabled(saved.overdue_email_enabled)
      setMessage(saved.overdue_email_enabled ? '已開啟。' : '已關閉。')
    } catch (error) {
      if (error instanceof HttpTimeoutError) {
        setUncertain(true)
        setMessage('還不確定通知設定是否已儲存，請先重新讀取核對。')
        return
      }
      setFailed(true)
      setMessage(
        httpErrorMessage(error, {
          fallback: '設定未儲存，請稍後再試。',
        }),
      )
    } finally {
      setBusy(false)
      inFlight.current = false
    }
  }

  return (
    <div className="tpl-option-buttons">
      <label className="settings-show-password tpl-radio-option">
        <input
          type="checkbox"
          checked={enabled ?? false}
          disabled={enabled === null || busy || uncertain}
          onChange={(event) => void change(event.target.checked)}
        />
        {label}
      </label>
      <p className="field-hint">{hint}</p>
      {(uncertain || loadFailed) && (
        <Button
          type="button"
          disabled={busy}
          onClick={() => {
            setEnabled(null)
            setLoadFailed(false)
            setFailed(false)
            setMessage('')
            setReload((value) => value + 1)
          }}
        >
          重新讀取
        </Button>
      )}
      {message && (
        <Notice
          variant={
            uncertain ? 'warning' : failed || loadFailed ? 'error' : 'info'
          }
          autoReveal={!loadFailed}
        >
          {message}
        </Notice>
      )}
    </div>
  )
}

/**
 * ADM-R87：個人與全站的逾期查驗單彙整信開關。
 * 只管逾期信；帳號邀請、驗證與密碼相關通知不受影響。
 */
export default function OverdueMailSettings() {
  const { user } = useCurrentUser()
  return (
    <SettingsFields
      title="通知設定"
      description="系統依排定時間寄一封彙整信，列出你負責專案裡已逾期的查驗單；一天最多一封，沒有逾期就不寄。"
    >
      <SwitchRow
        label="寄給我逾期查驗單彙整信"
        hint="關閉後只停止這類彙整信，帳號與密碼相關通知不受影響。"
        path="/me/mail-preferences"
      />
      {user.is_admin && (
        <SwitchRow
          label="全站啟用逾期查驗單彙整信"
          hint="僅系統管理員可改。關閉後所有人都不會收到逾期彙整信。"
          path="/admin/mail/notification-settings"
        />
      )}
    </SettingsFields>
  )
}
