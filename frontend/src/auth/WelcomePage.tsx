import { PAGE_TITLES } from '../terms'

/** 尚未取得專案或管理權限時顯示的歡迎卡。 */
export default function WelcomePage() {
  return (
    <section aria-labelledby="welcome-heading" className="welcome-card">
      <h1 id="welcome-heading">{PAGE_TITLES.welcome}</h1>
      <p>目前沒有可使用的頁面。請聯絡系統管理員，取得專案或管理權限。</p>
    </section>
  )
}
