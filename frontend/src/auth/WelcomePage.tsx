// 無任何可用頁面時的歡迎頁（#1155、SUP-R46～R48）。
//
// 帳號已建立、但還沒加入專案也沒有管理權時會落在這裡。頁面要回答三件
// 事：我現在該做什麼、要找誰、哪裡有說明。使用單位識別與聯絡窗口讀
// 公開 profile，和登入頁、支援頁是同一份資料（#965），不另建設定，
// 也不讀專案公司資料。本頁只讀不寫；窗口資料由部署設定檔維護。

import type { ReactNode } from 'react'
import { useRef } from 'react'
import { Link, useLocation } from 'react-router'

import {
  DeploymentIdentity,
  readyProfile,
} from '../deployment/DeploymentIdentity'
import type { DeploymentContact } from '../deployment/api'
import {
  useDeploymentProfile,
  type DeploymentProfileState,
} from '../deployment/useDeploymentProfile'
import { ROUTES } from '../routes'
import { mailtoHref, telHref } from '../support/contactLinks'
import './WelcomePage.css'

/** 窗口標題與姓名合成一列：「資訊管理窗口 · 示範窗口」。 */
function contactHeading(contact: DeploymentContact): string {
  return [contact.title, contact.name].filter(Boolean).join(' · ')
}

/** 通過驗證才變連結，沒通過就退回純文字（SUP-R12）。 */
function maybeLink(label: string, href: string | null): ReactNode {
  return href ? <a href={href}>{label}</a> : label
}

/**
 * 單一窗口的欄位清單。
 *
 * 設定檔內容一律當純文字；電話與信箱只有通過驗證才變連結（SUP-R12）。
 */
function ContactFields({ contact }: { contact: DeploymentContact }) {
  const phoneLabel = contact.phone ?? contact.tel
  const rows: { label: string; value: ReactNode }[] = [
    { label: '窗口', value: contactHeading(contact) },
    { label: '可以詢問', value: contact.scope },
    { label: '服務時間', value: contact.hours },
    {
      label: '電話',
      value: phoneLabel ? maybeLink(phoneLabel, telHref(contact.tel)) : null,
    },
    {
      label: '共用信箱',
      value: contact.email
        ? maybeLink(contact.email, mailtoHref(contact.email))
        : null,
    },
    { label: '備註', value: contact.note },
  ]
  return (
    <dl className="welcome-contact__fields">
      {rows.map((row) =>
        row.value ? (
          <div key={row.label}>
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </div>
        ) : null,
      )}
    </dl>
  )
}

/** 沒有窗口時的說明：只指路，不虛構任何功能。 */
function NoContactGuidance() {
  return (
    <div className="welcome-contact__empty">
      <p>目前沒有設定聯絡窗口。</p>
      <p>請詢問提供你帳號的人，或聯絡系統管理員，請他協助確認專案權限。</p>
    </div>
  )
}

/** 窗口卡的內容，依 profile 的載入、失敗、有無窗口分四種。 */
function ContactBody({
  state,
  contacts,
  onRetry,
}: {
  state: DeploymentProfileState
  contacts: DeploymentContact[]
  onRetry: () => void
}) {
  if (state.status === 'loading') {
    return (
      <p className="welcome-contact__muted" role="status">
        載入窗口資料中…
      </p>
    )
  }
  if (state.status === 'error') {
    return (
      <>
        <div className="welcome-contact__error" role="status">
          <p>暫時無法載入聯絡窗口資料。</p>
          <button onClick={onRetry} type="button">
            重新載入
          </button>
        </div>
        <NoContactGuidance />
      </>
    )
  }
  if (contacts.length === 0) return <NoContactGuidance />
  return (
    <>
      {contacts.map((contact, index) => (
        // 窗口沒有穩定的識別碼，順序就是設定檔的順序。
        <ContactFields contact={contact} key={index} />
      ))}
    </>
  )
}

/** 窗口卡標題下的一句話；沒設定與讀取失敗時都改指向提供帳號的人。 */
function contactIntro(
  state: DeploymentProfileState,
  contacts: DeploymentContact[],
): string | null {
  if (state.status === 'loading') return null
  if (state.status === 'ready' && contacts.length > 0) {
    return '需要開通專案或功能時，可以聯絡負責窗口。'
  }
  return '公司尚未提供聯絡窗口，請詢問提供你帳號的人。'
}

/**
 * 尚未取得專案或管理權限時顯示的歡迎頁。
 *
 * profile 載入中、失敗或沒有資料都不阻擋頁面：識別區退回只有產品名，
 * 窗口卡改說明向提供帳號的人詢問（SUP-R17、R32 的精神）。
 */
export default function WelcomePage() {
  const location = useLocation()
  const { state, retry } = useDeploymentProfile()
  const contactRef = useRef<HTMLElement>(null)
  const profile = readyProfile(state)
  const contacts = profile?.support.contacts ?? []
  const intro = contactIntro(state, contacts)
  // 支援頁靠 `state.from` 顯示「返回」；只存 pathname（SUP-R05）。
  const linkState = { from: location.pathname }

  // 手機上窗口卡在內容下方；按鈕把視線與焦點帶過去。
  const goToContact = () => {
    const target = contactRef.current
    target?.scrollIntoView?.({ block: 'start' })
    target?.focus({ preventScroll: true })
  }

  return (
    <section aria-labelledby="welcome-heading" className="welcome-page">
      <header className="welcome-brand">
        <DeploymentIdentity
          className="welcome-brand__identity"
          profile={profile}
        />
        <span className="welcome-brand__product">
          InspectFlow 工程查核系統
        </span>
      </header>

      <div className="welcome-layout">
        <div className="welcome-main">
          <p className="welcome-eyebrow">歡迎使用 InspectFlow</p>
          <h1 id="welcome-heading">先確認你的帳號可以使用哪些功能</h1>
          <p className="welcome-lead">
            {'你的帳號已建立，但目前還沒有可開啟的專案或功能。' +
              '你可以先看操作指引，再依照下方聯絡資訊詢問公司窗口。'}
          </p>
          <div className="welcome-status">
            <span aria-hidden="true" className="welcome-status__mark">
              i
            </span>
            <div>
              <strong>帳號已建立，尚未加入專案</strong>
              <p>管理員開通後，就能從首頁進入你的專案或功能。</p>
            </div>
          </div>

          <h2>你現在可以做什麼</h2>
          <ol className="welcome-steps">
            <li>先閱讀操作手冊，了解系統的基本使用方式。</li>
            <li>如果你需要使用專案，請聯絡負責開通權限的公司窗口。</li>
            <li>窗口尚未設定時，請詢問提供你帳號的人或系統管理員。</li>
          </ol>

          {state.status === 'loading' ? null : (
            <div className="welcome-actions">
              <button
                className="btn btn-primary"
                onClick={goToContact}
                type="button"
              >
                {contacts.length > 0 ? '聯絡公司窗口' : '找提供帳號的人'}
              </button>
            </div>
          )}

          <nav aria-label="操作資源" className="welcome-links">
            <Link state={linkState} to={ROUTES.supportManual.path}>
              閱讀操作手冊
            </Link>
            <Link state={linkState} to={ROUTES.supportFaq.path}>
              查看常見問題
            </Link>
            <Link state={linkState} to={ROUTES.support.path}>
              開啟支援資訊
            </Link>
          </nav>
        </div>

        <aside
          aria-labelledby="welcome-contact-heading"
          className="welcome-contact"
          ref={contactRef}
          tabIndex={-1}
        >
          <h2 id="welcome-contact-heading">聯絡窗口</h2>
          {intro ? <p className="welcome-contact__intro">{intro}</p> : null}
          <ContactBody contacts={contacts} onRetry={retry} state={state} />
        </aside>
      </div>
    </section>
  )
}
