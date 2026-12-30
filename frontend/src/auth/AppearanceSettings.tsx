import { useFeedbackReveal } from '../ui/useFeedbackReveal'
import { useLayoutEffect, useRef, useState } from 'react'

import { HttpTimeoutError, outageErrorMessage } from '../http'
import { SettingsSuggestionsSection } from '../admin/templates/suggestions'
import { SettingsFields } from './SettingsSection'
import { APPEARANCE_LABELS } from '../terms'
import type { Appearance } from './appearance'
import { useAppearance } from './AppearanceProvider'
import './AppearanceSettings.css'

/** UDS-AC08：選擇即預覽，失敗回復；與密碼表單分開避免誤送密碼。 */
export default function AppearanceSettings({
  includeSuggestions = true,
}: {
  includeSuggestions?: boolean
} = {}) {
  const { preference, savePreference } = useAppearance()
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const inFlight = useRef(false)
  const options = useRef<HTMLDivElement>(null)
  const selectedRadio = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const feedbackRef = useRef<HTMLParagraphElement>(null)
  useFeedbackReveal({
    ref: feedbackRef,
    variant: error ? (uncertain ? 'info' : 'error') : 'success',
    autoReveal: !busy && (!!error || saved),
  })

  useLayoutEffect(() => {
    // 保存失敗回復時，也把群組內的鍵盤焦點移回目前選項。
    if (options.current?.contains(document.activeElement)) {
      selectedRadio.current?.focus()
    }
  }, [preference])

  async function choose(value: Appearance) {
    // 保存中忽略再次選擇；不 disabled 原生控制，避免鍵盤焦點消失。
    if (inFlight.current || uncertain) {
      selectedRadio.current?.focus()
      return
    }
    if (value === preference) return
    inFlight.current = true
    setBusy(true)
    setError('')
    setSaved(false)
    try {
      await savePreference(value)
      setSaved(true)
    } catch (caught) {
      // UDS-R40：維護中沒有儲存；上游中斷時可能沒完成。兩者都已回復畫面。
      if (caught instanceof HttpTimeoutError) setUncertain(true)
      const outage = outageErrorMessage(caught)
      setError(
        caught instanceof HttpTimeoutError
          ? '還不確定外觀是否已儲存，畫面已回復。請重新整理核對後再選擇。'
          : outage
            ? `${outage}已回復原設定。`
            : '外觀儲存失敗，已回復原設定。請再試一次。',
      )
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  const feedback = busy
    ? '正在儲存外觀…'
    : error || (saved ? '外觀已儲存。' : '')

  return (
    <>
      <SettingsFields
        title="外觀選項"
        description="設定會隨帳號保存，換裝置登入也會沿用。"
      >
        <div
          aria-label="選擇外觀"
          aria-busy={busy}
          className="appearance-options tpl-option-buttons"
          ref={options}
          role="radiogroup"
        >
          {(['system', 'light', 'dark'] as const).map((value) => (
            <label key={value} className="tpl-radio-option">
              <input
                type="radio"
                aria-label={APPEARANCE_LABELS[value]}
                name="appearance"
                value={value}
                checked={preference === value}
                aria-disabled={busy || uncertain}
                ref={preference === value ? selectedRadio : undefined}
                onChange={() => void choose(value)}
              />
              <span
                aria-hidden="true"
                className="tpl-option-mark appearance-check"
              >
                {preference === value ? '✓' : ''}
              </span>
              {APPEARANCE_LABELS[value]}
            </label>
          ))}
        </div>
        <p
          ref={feedbackRef}
          role={
            error && !uncertain ? 'alert' : feedback ? 'status' : undefined
          }
          tabIndex={error && !uncertain ? -1 : undefined}
          aria-live="polite"
          aria-atomic="true"
          className={
            feedback
              ? `appearance-feedback notice-${
                  uncertain
                    ? 'warning'
                    : error
                      ? 'error'
                      : saved
                        ? 'success'
                        : 'info'
                }`
              : 'appearance-feedback'
          }
        >
          {feedback}
        </p>
      </SettingsFields>
      {/* TPL-R34：其他呼叫端仍可在外觀後顯示個人建議入口。 */}
      {includeSuggestions ? <SettingsSuggestionsSection /> : null}
    </>
  )
}
