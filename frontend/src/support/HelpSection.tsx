import { Notice } from '../ui/Notice'
import { Badge } from '../components'
import { Card } from '../components'
// 支援頁區塊 ②：自己找答案（SUP-R09）。
//
// 搜尋框與兩張入口卡（操作手冊、常見問題 Q&A）。搜尋框與結果由
// `manual/SupportSearch.tsx` 提供（手冊首頁與 Q&A 清單共用），這裡
// 只依賴 `manualIndex.ts` 的介面。

import { Link, useLocation } from 'react-router'

import { ROUTES } from '../routes'
import { manualPageForRoute } from './manualIndex'
import { stripSearch } from './manual/linkState'
import SupportSearch from './manual/SupportSearch'

/**
 * 區塊 ②：自己找答案（SUP-R09）。搜尋框、「看這一頁的說明」提示與
 * 手冊／Q&A 入口卡；內容與索引來自 `manualIndex`。
 * 站內連結沿用目前的 `location.state`（保留來源頁，SUP-R05），但
 * 先拿掉搜尋紀錄，避免後面的文章誤顯示過期的「回到搜尋結果」。
 */
export default function HelpSection({
  routePattern,
  fromTitle,
  fromLogin,
}: {
  /** 來源頁的路由樣板；直接開啟時是 `null`。 */
  routePattern: string | null
  /** 來源頁的白話名稱，用在「你剛才在…」。 */
  fromTitle: string | null
  /** 來源是登入頁（未登入的人）：提示改成指名的文章。 */
  fromLogin: boolean
}) {
  const location = useLocation()
  const here = routePattern ? manualPageForRoute(routePattern) : null
  const base = stripSearch(location.state)

  return (
    <Card className="support-surface">
      <section
        aria-labelledby="support-help-heading"
        className="support-block"
        id="help"
        tabIndex={-1}
      >
        <h2 id="support-help-heading">
          <span aria-hidden="true" className="support-num">
            <Badge>2</Badge>
          </span>
          自己找答案：操作手冊與 Q&amp;A
        </h2>
        <p className="support-lead text-note">
          不用登入就能看。手冊從基本操作講到每個頁面，Q&amp;A
          用你會講的話找答案。
        </p>
        {here ? (
          <div className="support-banner">
            <Notice variant="info" autoReveal={false}>
              <span>
                {fromLogin ? '你剛才在登入頁' : `你剛才在「${fromTitle}」頁`}
              </span>
              <Link className="btn" state={base} to={here.path}>
                {fromLogin ? `看「${here.title}」` : '看這一頁的說明'}
              </Link>
            </Notice>
          </div>
        ) : null}
        <SupportSearch />
        <div className="support-grid">
          <Link
            className="support-entry"
            state={base}
            to={ROUTES.supportManual.path}
          >
            <Card className="support-entry-body">
              <Badge className="support-tag">手冊</Badge>
              <strong className="card-name">操作手冊</strong>
              <small className="text-note">
                開始使用、各角色入門、每個頁面怎麼用
              </small>
            </Card>
          </Link>
          <Link
            className="support-entry"
            state={base}
            to={ROUTES.supportFaq.path}
          >
            <Card className="support-entry-body">
              <Badge className="support-tag">Q&amp;A</Badge>
              <strong className="card-name">常見問題 Q&amp;A</strong>
              <small className="text-note">
                登入與密碼、看不到功能、現場查驗、手機與回報
              </small>
            </Card>
          </Link>
        </div>
      </section>
    </Card>
  )
}
