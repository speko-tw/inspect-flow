import { useEffect, useRef, useState } from 'react'

import { useCurrentUser } from './useCurrentUser'
import { FormGroup } from '../components'
import { httpErrorMessage, request } from '../http'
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
  const inFlight = useRef(false)

  useEffect(() => {
    let live = true
    request<Switch>(path)
      .then((value) => {
        if (live) setEnabled(value.overdue_email_enabled)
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
  }, [path])

  async function change(next: boolean) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setMessage('')
    setFailed(false)
    setLoadFailed(false)
    try {
      const saved = await request<Switch>(path, {
        method: 'PUT',
        body: JSON.stringify({ overdue_email_enabled: next }),
      })
      setEnabled(saved.overdue_email_enabled)
      setMessage(saved.overdue_email_enabled ? '已開啟。' : '已關閉。')
    } catch (error) {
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
    <div>
      <label className="settings-show-password">
        <input
          type="checkbox"
          checked={enabled ?? false}
          disabled={enabled === null || busy}
          onChange={(event) => void change(event.target.checked)}
        />
        {label}
      </label>
      <p className="field-hint">{hint}</p>
      {message && (
        <Notice
          variant={failed || loadFailed ? 'error' : 'info'}
          autoReveal={!loadFailed}
        >
          {message}
        </Notice>
      )}
    </div>
  )
}

/**
 * ADM-R87：個人與全站的查核計畫逾期彙整信開關。
 * 只管逾期信；帳號邀請、驗證與密碼相關通知不受影響。
 */
export default function OverdueMailSettings() {
  const { user } = useCurrentUser()
  return (
    <FormGroup
      title="逾期通知信"
      description="系統每個工作日早上寄一封彙整信，列出你負責專案裡已逾期的查核計畫；一天最多一封，沒有逾期就不寄。"
    >
      <SwitchRow
        label="寄給我查核計畫逾期彙整信"
        hint="關閉後只停止這類彙整信，帳號與密碼相關通知不受影響。"
        path="/me/mail-preferences"
      />
      {user.is_admin && (
        <SwitchRow
          label="全站啟用查核計畫逾期彙整信"
          hint="僅系統管理員可改。關閉後所有人都不會收到逾期彙整信。"
          path="/admin/mail/notification-settings"
        />
      )}
    </FormGroup>
  )
}
