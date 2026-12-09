import { getBasePath } from './basePath'
import { routeForPath } from './routes'
import {
  SUPPORT_BODY_PROMPT_LINES,
  SUPPORT_EMAIL,
  SUPPORT_SUBJECT,
} from './support'

/** 整條 mailto 連結的長度上限；部分郵件程式超過就會截斷或拒收。 */
export const MAILTO_MAX_LENGTH = 1500

/** 找不到對應路由樣板時，信件內文寫的頁面描述。 */
export const UNMATCHED_ROUTE_LABEL = '未對應頁面'

/**
 * 把網址路徑換成路由樣板（例如 `/projects/:projectId`）。
 *
 * 只回傳樣板而不是實際路徑：實際路徑含專案或任務 ID，回報信件不得
 * 帶出（SUP-R11）。傳入的路徑不含 query 與 hash，也不含子路徑部署的
 * 前綴（React Router 的 `location.pathname` 已去掉 basename）。
 */
export function routePatternFor(pathname: string): string {
  return routeForPath(pathname)?.path ?? UNMATCHED_ROUTE_LABEL
}

/**
 * 回報信件「網站」欄的值：網域加部署子路徑（例如
 * `example.test/inspect-flow`），客服才分得出是同一網域下的哪個服務。
 * 未設子路徑時只有網域；結尾不加斜線。「頁面」欄則維持不含子路徑的
 * 路由樣板（#963）。
 */
export function reportSiteHost(): string {
  return `${window.location.host}${getBasePath().replace(/\/+$/, '')}`
}

/** 組信件內文需要的資訊；全部由呼叫端在點擊當下提供。 */
export type ReportMailInfo = {
  version: string
  commit: string
  routePattern: string
  host: string
  /** 點擊當下；省略時內文不含時間行（只用在繪製時的預設連結）。 */
  now?: Date
}

/** ISO 8601 UTC，精確到秒（`2026-12-08T03:04:05Z`），不含毫秒。 */
export function formatUtcSeconds(now: Date): string {
  return now.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

/** 內文裡問題描述區與系統資訊之間的分隔線。 */
export const MAIL_DIVIDER = '----------'

/**
 * 系統資訊區塊的各行（標題加四個欄位）。信件內文、支援頁預覽與
 * 「複製系統資訊」都用這個函式產生，內容才會逐字相同（SUP-R10）。
 */
export function systemInfoLines(
  info: ReportMailInfo,
  withCommit = true,
): string[] {
  const version =
    withCommit && info.commit
      ? `InspectFlow v${info.version}（${info.commit}）`
      : `InspectFlow v${info.version}`
  return [
    '系統資訊（自動帶入，請保留，方便我們查問題）',
    `版本：${version}`,
    `頁面：${info.routePattern}`,
    `網站：${info.host}`,
    ...(info.now ? [`時間（UTC）：${formatUtcSeconds(info.now)}`] : []),
  ]
}

function bodyLines(info: ReportMailInfo, withCommit: boolean): string[] {
  return [
    ...SUPPORT_BODY_PROMPT_LINES,
    '',
    '',
    MAIL_DIVIDER,
    ...systemInfoLines(info, withCommit),
  ]
}

/** 「複製系統資訊」的內容：與信件內文的系統資訊逐行相同。 */
export function buildSystemInfoText(info: ReportMailInfo): string {
  return systemInfoLines(info).join('\n')
}

/** 「複製整封範本」的內容：主旨加內文，供貼進網頁信箱。 */
export function buildReportTemplate(info: ReportMailInfo): string {
  return `主旨：${SUPPORT_SUBJECT}\n\n${bodyLines(info, true).join('\n')}`
}

function toMailto(lines: string[]): string {
  // 一律 encodeURIComponent：空白編成 %20 而不是 +，郵件程式才不會把
  // 加號當成字面字元；換行用 CRLF（RFC 6068）。
  const subject = encodeURIComponent(SUPPORT_SUBJECT)
  const body = encodeURIComponent(lines.join('\r\n'))
  return `mailto:${SUPPORT_EMAIL}?subject=${subject}&body=${body}`
}

/**
 * 組出回報問題的 mailto 連結（格式見 SUP-R11）。
 *
 * 內文是問題描述提示、兩行留白（給使用者描述問題）加一段系統資訊；
 * 不含 query、
 * hash、實際 ID、帳號、姓名、email、照片或 token。若超過
 * {@link MAILTO_MAX_LENGTH}，依序捨棄 commit、網域，仍超過時只留
 * 版本與時間，確保連結一定能被郵件程式開啟。
 */
export function buildReportMailto(info: ReportMailInfo): string {
  const full = toMailto(bodyLines(info, true))
  if (full.length <= MAILTO_MAX_LENGTH) return full
  const noCommit = toMailto(bodyLines(info, false))
  if (noCommit.length <= MAILTO_MAX_LENGTH) return noCommit
  return toMailto(bodyLines({ ...info, host: '', routePattern: '' }, false))
}
