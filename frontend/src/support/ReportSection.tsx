import { Notice } from '../ui/Notice'
// 支援頁區塊 ③：回報問題給開發商（SUP-R10、R11）。
//
// 方法一用真的 `mailto:` 連結開郵件 App；方法二永遠可見，讓沒有郵件
// App 的人複製信箱、主旨與系統資訊貼進網頁信箱。信件的系統資訊只有
// 版本、頁面（路由樣板）、網站與 UTC 時間（SUP-R03），時間在使用者
// 按下按鈕、聚焦或指標按下的當下才寫入，不在繪製畫面時固定。

import {
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react'

import {
  buildReportMailto,
  buildReportTemplate,
  buildSystemInfoText,
  MAIL_DIVIDER,
  reportSiteHost,
  routePatternFor,
  systemInfoLines,
  type ReportMailInfo,
} from '../reportProblem'
import {
  SUPPORT_BODY_PROMPT_LINES,
  SUPPORT_EMAIL,
  SUPPORT_SUBJECT,
} from '../support'
import { copyText, selectElementText } from './clipboard'

/** 按下方法一後，頁面仍在前景多久就升級提示（SUP-R10）。 */
export const MAIL_ESCALATE_MS = 1200

/** 預覽的時間每秒更新一次（SUP-R10）。 */
const PREVIEW_TICK_MS = 1000

type MailStatus = 'idle' | 'trying' | 'maybe-failed'
type CopyKey = 'email' | 'subject' | 'sys' | 'full'

const COPY_FAILED = '無法自動複製，請長按上方文字手動選取'

/** 信件資訊：頁面欄是來源頁的路由樣板，直接開啟時寫 `/support`。 */
function mailInfo(from: string | null, now: Date): ReportMailInfo {
  return {
    version: __INSPECTFLOW_VERSION__,
    commit: __INSPECTFLOW_COMMIT__,
    routePattern: from === null ? '/support' : routePatternFor(from),
    host: reportSiteHost(),
    now,
  }
}

/**
 * 區塊 ③：回報問題給開發商（SUP-R06、R10、R11）。
 *
 * 最前面是分流句（SUP-R06），接著是方法一（郵件 App）、信件預覽與
 * 方法二（手動寄信的複製鈕）。`from` 是來源頁 pathname，只用來換成
 * 路由樣板寫進信件，不含實際 ID、query 或 hash。
 */
export default function ReportSection({ from }: { from: string | null }) {
  const [now, setNow] = useState(() => new Date())
  const [mailStatus, setMailStatus] = useState<MailStatus>('idle')
  const [copied, setCopied] = useState<{ key: CopyKey; ok: boolean } | null>(
    null,
  )
  const fallbackSelection = useRef<HTMLElement | null>(null)
  useEffect(() => {
    // 錯誤訊息先聚焦，再保留手動複製需要的反白範圍。
    if (copied && !copied.ok) selectElementText(fallbackSelection.current)
  }, [copied])
  const manualBox = useRef<HTMLDivElement>(null)
  const previewBody = useRef<HTMLDivElement>(null)
  const systemInfo = useRef<HTMLDivElement>(null)
  const emailText = useRef<HTMLElement>(null)
  const subjectText = useRef<HTMLElement>(null)
  const escalateTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), PREVIEW_TICK_MS)
    return () => clearInterval(timer)
  }, [])
  useEffect(
    () => () => {
      if (escalateTimer.current) clearTimeout(escalateTimer.current)
    },
    [],
  )
  useEffect(() => {
    // 郵件 App 開啟時頁面會進入背景；使用者寄完回來時，「信件尚未
    // 寄出」已經過時，回到前景就清掉，不要一直掛著。
    let wasHidden = false
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        wasHidden = true
        if (escalateTimer.current) clearTimeout(escalateTimer.current)
        return
      }
      if (wasHidden) {
        wasHidden = false
        setMailStatus('idle')
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  const preview = mailInfo(from, now)
  const href = buildReportMailto(preview)

  /** 在使用者動作當下重組連結，時間才是「按下那一刻」。 */
  function refreshHref(
    event:
      | PointerEvent<HTMLAnchorElement>
      | FocusEvent<HTMLAnchorElement>
      | MouseEvent<HTMLAnchorElement>,
  ) {
    const fresh = new Date()
    event.currentTarget.href = buildReportMailto(mailInfo(from, fresh))
    setNow(fresh)
  }

  function openMail(event: MouseEvent<HTMLAnchorElement>) {
    // 不 preventDefault：要讓瀏覽器照常開啟 mailto。
    refreshHref(event)
    setMailStatus('trying')
    if (escalateTimer.current) clearTimeout(escalateTimer.current)
    escalateTimer.current = setTimeout(() => {
      // 郵件 App 開啟時頁面通常會失去焦點或進入背景；仍在前景才
      // 提示。偵測不可靠，所以文案不說「失敗了」。已失去焦點或在背景
      // 代表郵件 App 多半開了，把「信件尚未寄出」收回，不要一直掛著
      // （視窗式郵件 App 只搶焦點、頁面不一定進入背景）。
      if (document.visibilityState !== 'hidden' && document.hasFocus()) {
        setMailStatus('maybe-failed')
      } else {
        setMailStatus('idle')
      }
    }, MAIL_ESCALATE_MS)
  }

  function jumpToManual() {
    const box = manualBox.current
    if (!box) return
    box.scrollIntoView?.({ block: 'start' })
    box.focus({ preventScroll: true })
  }

  async function copy(
    key: CopyKey,
    text: string,
    selectTarget: HTMLElement | null,
  ) {
    const ok = await copyText(text)
    fallbackSelection.current = selectTarget
    setCopied({ key, ok })
  }

  function feedback(key: CopyKey) {
    if (copied?.key !== key) return ''
    return copied.ok ? '已複製' : COPY_FAILED
  }

  return (
    <section
      aria-labelledby="support-report-heading"
      className="support-block"
      id="report"
      tabIndex={-1}
    >
      <h2 id="support-report-heading">
        <span aria-hidden="true" className="support-num">
          3
        </span>
        回報問題給開發商（SPEKO）
      </h2>
      <p className="support-triage">
        <strong>帳號、密碼、權限、不知道怎麼操作</strong>
        ，請先找上面 ① 的窗口；<strong>畫面錯誤、系統壞了</strong>
        ，才回報給開發商。
      </p>
      <p className="support-lead">
        系統本身的問題請寫信給 SPEKO 支援（<strong>{SUPPORT_EMAIL}</strong>
        ）。主旨與系統資訊已經幫你準備好，你只要寫下發生了什麼事。
      </p>
      <div className="support-report-grid">
        <div className="support-report-open">
          <h3>方法一：用郵件 App 寫信</h3>
          <a
            className="btn btn-primary"
            href={href}
            onClick={openMail}
            onFocus={refreshHref}
            onPointerDown={refreshHref}
          >
            用郵件 App 寫信
          </a>
          <p className="support-skip">
            <a
              href="#support-manual-send"
              onClick={(event) => {
                event.preventDefault()
                jumpToManual()
              }}
            >
              沒有郵件 App？直接跳到手動寄信
            </a>
          </p>
          <Notice
            className={
              mailStatus === 'maybe-failed'
                ? 'support-mail-status support-mail-status--warn'
                : 'support-mail-status'
            }
            variant="info"
            autoReveal={mailStatus !== 'idle'}
          >
            {mailStatus === 'trying' ? (
              <>
                正在嘗試開啟郵件 App，<strong>信件尚未寄出</strong>。
              </>
            ) : null}
            {mailStatus === 'maybe-failed' ? (
              <>
                沒有跳出郵件 App 嗎？這台裝置可能沒有設定郵件。
                <a
                  href="#support-manual-send"
                  onClick={(event) => {
                    event.preventDefault()
                    jumpToManual()
                  }}
                >
                  改用方法二：手動寄信
                </a>
              </>
            ) : null}
          </Notice>
        </div>
        <div className="support-report-preview">
          <h3>
            信件預覽 <small>按下按鈕後，郵件 App 會開出這封信</small>
          </h3>
          <div className="support-mail">
            <div className="support-mail__head">
              <span>新郵件</span>
              <span>寄出前你可以修改</span>
            </div>
            <div className="support-mail__row">
              <span>收件者</span>
              <span>{SUPPORT_EMAIL}</span>
            </div>
            <div className="support-mail__row">
              <span>主旨</span>
              <span>{SUPPORT_SUBJECT}</span>
            </div>
            <div className="support-mail__body" ref={previewBody}>
              <p>
                <strong>{SUPPORT_BODY_PROMPT_LINES[0]}</strong>
                <br />
                <span className="support-muted">
                  {SUPPORT_BODY_PROMPT_LINES[1]}
                </span>
              </p>
              <p className="support-mail__divider">{MAIL_DIVIDER}</p>
              <div className="support-mail__sys" ref={systemInfo}>
                {systemInfoLines(preview).map((line, index) => (
                  <p key={index}>{line}</p>
                ))}
              </div>
            </div>
          </div>
          <p className="support-muted">
            {'「時間」會在你按下按鈕的那一刻才寫入。系統資訊只有版本、' +
              '頁面、網站、時間，不含帳號、姓名、專案、公司名稱、照片。'}
          </p>
        </div>
        <div
          className="support-report-manual"
          id="support-manual-send"
          ref={manualBox}
          tabIndex={-1}
        >
          <h3>方法二：沒有郵件 App，或按了沒反應？手動寄信</h3>
          <p>用你慣用的信箱（例如 Gmail 網頁版）自己寫信：</p>
          <div className="support-copy-row">
            <span className="support-copy-row__label">① 收件信箱</span>
            <code ref={emailText}>{SUPPORT_EMAIL}</code>
            <button
              className="btn"
              onClick={() => copy('email', SUPPORT_EMAIL, emailText.current)}
              type="button"
            >
              複製信箱
            </button>
            <Notice
              className={`support-feedback ${
                copied?.key === 'email'
                  ? copied.ok
                    ? 'notice-success'
                    : 'notice-error'
                  : ''
              }`}
              autoReveal={copied?.key === 'email'}
              requestKey={copied}
              variant={copied && !copied.ok ? 'error' : 'success'}
            >
              {feedback('email')}
            </Notice>
          </div>
          <div className="support-copy-row">
            <span className="support-copy-row__label">
              ② 主旨（開頭 <code>[InspectFlow]</code> 請保留）
            </span>
            <code ref={subjectText}>{SUPPORT_SUBJECT}</code>
            <button
              className="btn"
              onClick={() =>
                copy('subject', SUPPORT_SUBJECT, subjectText.current)
              }
              type="button"
            >
              複製主旨
            </button>
            <Notice
              className={`support-feedback ${
                copied?.key === 'subject'
                  ? copied.ok
                    ? 'notice-success'
                    : 'notice-error'
                  : ''
              }`}
              autoReveal={copied?.key === 'subject'}
              requestKey={copied}
              variant={copied && !copied.ok ? 'error' : 'success'}
            >
              {feedback('subject')}
            </Notice>
          </div>
          <div className="support-copy-row">
            <span className="support-copy-row__label">
              ③ 系統資訊（內容同上方預覽，貼在信件最後）
            </span>
            <button
              className="btn"
              onClick={() =>
                copy(
                  'sys',
                  buildSystemInfoText(mailInfo(from, new Date())),
                  systemInfo.current,
                )
              }
              type="button"
            >
              複製系統資訊
            </button>
            <Notice
              className={`support-feedback ${
                copied?.key === 'sys'
                  ? copied.ok
                    ? 'notice-success'
                    : 'notice-error'
                  : ''
              }`}
              autoReveal={copied?.key === 'sys'}
              requestKey={copied}
              variant={copied && !copied.ok ? 'error' : 'success'}
            >
              {feedback('sys')}
            </Notice>
          </div>
          <p className="support-remind">
            <strong>寄出前請記得：</strong>
            把主旨裡的括號提示改成一句話，並寫下「你在做什麼、預期如何、實際發生什麼」。
          </p>
          <div className="support-copy-row">
            <span className="support-copy-row__label">
              或：一次複製整封範本（主旨＋問題描述提示＋系統資訊）
            </span>
            <button
              className="btn"
              onClick={() =>
                copy(
                  'full',
                  buildReportTemplate(mailInfo(from, new Date())),
                  previewBody.current,
                )
              }
              type="button"
            >
              複製整封範本
            </button>
            <Notice
              className={`support-feedback ${
                copied?.key === 'full'
                  ? copied.ok
                    ? 'notice-success'
                    : 'notice-error'
                  : ''
              }`}
              autoReveal={copied?.key === 'full'}
              requestKey={copied}
              variant={copied && !copied.ok ? 'error' : 'success'}
            >
              {feedback('full')}
            </Notice>
          </div>
        </div>
      </div>
    </section>
  )
}
