import { Badge } from '../components'
import { Button } from '../components'
import { Card } from '../components'
import { Notice } from '../ui/Notice'
// 支援頁區塊 ①：先找你們公司的窗口（SUP-R07、R08）。
//
// 資料來自公開的 profile 端點，只靠它自己；② ③ 不依賴這支 API。
// 設定檔內容一律純文字渲染，電話與 Email 的連結只由通過驗證的值
// 組成（SUP-R12）。

import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'

import type { DeploymentContact } from '../deployment/api'
import type { DeploymentProfileState } from '../deployment/useDeploymentProfile'
import { ROUTES } from '../routes'
import { copyText, selectElementText } from './clipboard'
import { mailtoHref, telHref } from './contactLinks'

const ADMIN_MANUAL_SLUG = 'admin-support-contacts'

function ContactCard({
  contact,
  copyState,
  onCopy,
  requestKey,
}: {
  requestKey: unknown
  contact: DeploymentContact
  copyState: 'idle' | 'copied' | 'failed'
  onCopy: (email: string, emailElement: HTMLElement | null) => void
}) {
  const dial = telHref(contact.tel)
  const mail = mailtoHref(contact.email)
  const phoneLabel = contact.phone ?? contact.tel
  return (
    <Card>
      <article className="support-contact">
        <h3 className="card-name">{contact.title}</h3>
        {contact.name ? (
          <p className="support-contact__name card-name">{contact.name}</p>
        ) : null}
        {contact.scope ? (
          <p className="support-contact__scope">
            <Badge className="support-tag">可以問</Badge> {contact.scope}
          </p>
        ) : null}
        <dl className="support-contact__list">
          {phoneLabel ? (
            <>
              <dt className="text-note">電話</dt>
              <dd className="meta-data">
                {dial ? (
                  <a className="btn" href={dial}>
                    {phoneLabel}
                  </a>
                ) : (
                  phoneLabel
                )}
              </dd>
            </>
          ) : null}
          {contact.email ? (
            <>
              <dt className="text-note">Email</dt>
              <dd className="meta-data">
                <span className="support-contact__email">
                  {mail ? (
                    <a className="support-contact__mail" href={mail}>
                      {contact.email}
                    </a>
                  ) : (
                    <span className="support-contact__text">
                      {contact.email}
                    </span>
                  )}
                  <Button
                    className="btn"
                    onClick={(event) => {
                      const row = event.currentTarget.parentElement
                      onCopy(
                        contact.email ?? '',
                        row?.querySelector<HTMLElement>(
                          '.support-contact__mail, .support-contact__text',
                        ) ?? null,
                      )
                    }}
                    type="button"
                  >
                    複製
                  </Button>
                </span>
                <Notice
                  className={`support-feedback ${
                    copyState === 'copied'
                      ? 'notice-success'
                      : copyState === 'failed'
                        ? 'notice-error'
                        : ''
                  }`}
                  autoReveal={copyState !== 'idle'}
                  variant={copyState === 'failed' ? 'error' : 'success'}
                  requestKey={requestKey}
                >
                  {copyState === 'copied'
                    ? '已複製'
                    : copyState === 'failed'
                      ? '無法自動複製，請長按信箱文字手動選取'
                      : ''}
                </Notice>
              </dd>
            </>
          ) : null}
          {contact.hours ? (
            <>
              <dt className="text-note">服務時間</dt>
              <dd className="meta-data">{contact.hours}</dd>
            </>
          ) : null}
          {contact.note ? (
            <>
              <dt className="text-note">備註</dt>
              <dd className="meta-data">{contact.note}</dd>
            </>
          ) : null}
        </dl>
      </article>
    </Card>
  )
}

/**
 * 區塊 ①：先找使用單位的窗口（SUP-R06～R08）。
 *
 * 依 profile 狀態顯示載入中、失敗重試、空狀態或窗口卡；資料全部
 * 以純文字與白名單連結渲染（SUP-R12）。
 */
export default function ContactSection({
  state,
  onRetry,
  isAdmin,
  hasAdminManual,
  onReport,
}: {
  state: DeploymentProfileState
  onRetry: () => void
  isAdmin: boolean
  /** 〈維護支援窗口資料〉手冊頁是否已上線（SUP-R07、R08）。 */
  hasAdminManual: boolean
  /** 空狀態的「回報系統問題」：跳到區塊 ③。 */
  onReport: () => void
}) {
  const location = useLocation()
  const [manualRetry, setManualRetry] = useState(0)
  const manualPending = useRef('')
  const [manualReveal, setManualReveal] = useState(false)
  const [retryRoute, setRetryRoute] = useState(location.key)
  if (retryRoute !== location.key) {
    setRetryRoute(location.key)
    setManualReveal(false)
  }
  useEffect(() => {
    // 外部 loading 若不是本次重試，就清除前次請求的揭露資格。
    if (state.status === 'loading' || manualPending.current === location.key) {
      setManualReveal(manualPending.current === location.key)
      manualPending.current = ''
    } else if (state.status === 'ready') setManualReveal(false)
  }, [state, location.key])
  useEffect(() => {
    manualPending.current = ''
  }, [location.key])
  const fallbackSelection = useRef<HTMLElement | null>(null)
  const [copied, setCopied] = useState<{
    index: number
    ok: boolean
  } | null>(null)

  useEffect(() => {
    // UDS-R18 的錯誤聚焦後仍保留 SUP-R10 的手動複製反白。
    if (copied && !copied.ok) selectElementText(fallbackSelection.current)
  }, [copied])

  const adminLink =
    isAdmin && hasAdminManual ? (
      <Link
        state={location.state}
        to={`${ROUTES.supportManual.path}/${ADMIN_MANUAL_SLUG}`}
      >
        維護支援窗口資料
      </Link>
    ) : null

  let body
  if (state.status === 'loading') {
    body = <p className="support-muted text-note">載入窗口資料中…</p>
  } else if (state.status === 'error') {
    body = (
      <Notice
        variant="error"
        className="support-empty"
        autoReveal={manualReveal}
        requestKey={manualRetry}
      >
        <p>暫時無法載入聯絡窗口資料。</p>
        <Button
          className="btn"
          onClick={() => {
            manualPending.current = location.key
            setManualRetry((value) => value + 1)
            onRetry()
          }}
          type="button"
        >
          重新載入
        </Button>
      </Notice>
    )
  } else if (state.profile.support.contacts.length === 0) {
    body = (
      <div className="support-empty">
        <Card>
          <p>
            <strong>你們公司尚未提供支援窗口資料。</strong>
          </p>
          <p>
            <span className="support-sentence">
              請先問你的主管或系統管理員。
            </span>
            <span className="support-sentence">
              如果是系統本身的錯誤，可以直接回報給開發商。
            </span>
          </p>
          <div className="support-empty__actions">
            <Button className="btn" onClick={onReport} type="button">
              回報系統問題
            </Button>
            {adminLink ? (
              <span>系統管理員：窗口資料怎麼新增，請看〈{adminLink}〉。</span>
            ) : null}
          </div>
        </Card>
      </div>
    )
  } else {
    const contacts = state.profile.support.contacts
    body = (
      <>
        <div className="support-grid">
          {contacts.map((contact, index) => (
            <ContactCard
              contact={contact}
              requestKey={copied}
              copyState={
                copied?.index === index
                  ? copied.ok
                    ? 'copied'
                    : 'failed'
                  : 'idle'
              }
              // 窗口沒有穩定的識別碼，順序就是設定檔的順序。
              key={index}
              onCopy={async (email, element) => {
                const ok = await copyText(email)
                fallbackSelection.current = element
                setCopied({ index, ok })
              }}
            />
          ))}
        </div>
        <p className="support-muted text-note">
          聯絡資料如果有誤或已不通，請用下方 ③ 通知開發商更新。
        </p>
        {adminLink ? (
          <p className="support-muted text-note">
            你是系統管理員？窗口資料要更新時，請看〈{adminLink}〉。
          </p>
        ) : null}
      </>
    )
  }

  return (
    <Card className="support-surface">
      <section
        aria-labelledby="support-contact-heading"
        className="support-block"
        id="contact"
        tabIndex={-1}
      >
        <h2 id="support-contact-heading">
          <span aria-hidden="true" className="support-num">
            <Badge>1</Badge>
          </span>
          先找你們公司的窗口
        </h2>
        <p className="support-lead text-note">
          <span className="support-sentence">
            帳號、密碼、權限、「我該怎麼做」這類問題，貴公司的窗口最快，
          </span>
          <span className="support-sentence">也最清楚你們的狀況。</span>
        </p>
        {body}
      </section>
    </Card>
  )
}
