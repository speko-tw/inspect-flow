import {
  NavigationDisclosure,
  RouteLink,
  RouteTabs,
} from '../../components/RouteNavigation'
import { Badge } from '../../components'
import { Card } from '../../components'
// 手冊與 Q&A 的頁面（SUP-R21～R23）：手冊首頁、手冊文章、Q&A 清單
// 與 Q&A 文章，以及它們共用的版型。
//
// 版型：頁頂三個分頁「手冊｜Q&A｜聯絡與回報」；桌機（≥60rem）左側目錄、
// 中間文章、右側「本頁目錄」；手機目錄收成文章上方的摺疊區。每篇文末
// 有「這篇沒有解決你的問題？」連到窗口與回報。公開頁，不含任何專案、
// 公司或使用者資料。

import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { Link, matchPath, useLocation } from 'react-router'

import { ROUTES } from '../../routes'
import type { DeploymentProfileState } from '../../deployment/useDeploymentProfile'
import SupportFrame from '../SupportFrame'
import { findFaq, findManualPage, getContent } from './content'
import { readSearchReturn, stripSearch } from './linkState'
import { inlineText } from './markdown'
import ManualBlocks from './ManualBlocks'
import SupportSearch from './SupportSearch'
import {
  FAQ_CATEGORIES,
  MANUAL_SECTIONS,
  ROLE_LABELS,
  type Block,
  type FaqItem,
  type ManualPage,
  type ManualRole,
} from './types'
import './manual.css'

const DESKTOP_QUERY = '(min-width: 60rem)'

/** 桌機寬度時目錄固定展開，手機收成摺疊區；沒有 matchMedia 時當桌機。 */
function useDesktopLayout(): boolean {
  const [desktop, setDesktop] = useState(
    () =>
      typeof window.matchMedia !== 'function' ||
      window.matchMedia(DESKTOP_QUERY).matches,
  )
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const list = window.matchMedia(DESKTOP_QUERY)
    const update = () => setDesktop(list.matches)
    update()
    list.addEventListener('change', update)
    return () => list.removeEventListener('change', update)
  }, [])
  return desktop
}

/** 一段內文的前幾個字，當作清單上的一句話摘要。 */
function summaryOf(blocks: Block[], limit = 60): string {
  for (const block of blocks) {
    if (block.t !== 'p') continue
    const text = inlineText(block.inline)
    return text.length > limit ? `${text.slice(0, limit)}…` : text
  }
  return ''
}

/** 頁頂三個分頁。 */
function Tabs({
  active,
  state,
}: {
  active: 'manual' | 'faq'
  state: unknown
}) {
  const base = stripSearch(state)
  return (
    <RouteTabs label="說明分頁" className="manual-tabs">
      <RouteLink
        aria-current={active === 'manual' ? 'page' : undefined}
        state={base}
        to={ROUTES.supportManual.path}
      >
        手冊
      </RouteLink>
      <RouteLink
        aria-current={active === 'faq' ? 'page' : undefined}
        state={base}
        to={ROUTES.supportFaq.path}
      >
        Q&amp;A
      </RouteLink>
      <RouteLink
        state={base}
        to={{ hash: '#contact', pathname: ROUTES.support.path }}
      >
        聯絡與回報
      </RouteLink>
    </RouteTabs>
  )
}

/** 文末求助（SUP-R23）。 */
function StillStuck({ state }: { state: unknown }) {
  const base = stripSearch(state)
  return (
    <Card className="manual-help-surface">
      <section aria-labelledby="manual-help-heading" className="manual-help">
        <h2 id="manual-help-heading">這篇沒有解決你的問題？</h2>
        <p className="support-links">
          <Link
            className="btn"
            state={base}
            to={{ hash: '#contact', pathname: ROUTES.support.path }}
          >
            找你們公司的窗口
          </Link>
          <Link
            className="btn"
            state={base}
            to={{ hash: '#report', pathname: ROUTES.support.path }}
          >
            回報給開發商
          </Link>
        </p>
      </section>
    </Card>
  )
}

/**
 * 手冊內容載入失敗（內容為空）時的提示：窗口與回報仍可用，所以給出口，
 * 不讓人面對空白頁（SUP-R14、R32）。
 */
function ContentUnavailable({ state }: { state: unknown }) {
  const base = stripSearch(state)
  return (
    <div className="support-empty">
      <Card>
        <p>手冊暫時無法顯示，請先找聯絡窗口或回報問題。</p>
        <p className="support-empty__actions">
          <Link
            className="btn"
            state={base}
            to={{ hash: '#contact', pathname: ROUTES.support.path }}
          >
            找你們公司的窗口
          </Link>
          <Link
            className="btn"
            state={base}
            to={{ hash: '#report', pathname: ROUTES.support.path }}
          >
            回報給開發商
          </Link>
        </p>
      </Card>
    </div>
  )
}

/** 左側目錄：手機是摺疊區，桌機固定展開。 */
function Toc({ summary, children }: { summary: string; children: ReactNode }) {
  const desktop = useDesktopLayout()
  const [expanded, setExpanded] = useState(desktop)
  const [previousDesktop, setPreviousDesktop] = useState(desktop)
  if (previousDesktop !== desktop) {
    // 斷點切換在提交前同步，不重建目錄節點或延後覆寫使用者操作。
    setPreviousDesktop(desktop)
    setExpanded(desktop)
  }
  const open = desktop || expanded
  return (
    <NavigationDisclosure
      className="manual-toc"
      summary={summary}
      hint={open ? '點選收合' : '點選展開'}
      onToggle={(event) => {
        // 原生開合也同步狀態，避免換篇後提示與實際目錄不一致。
        if (desktop && !event.currentTarget.open) {
          event.currentTarget.open = true
          return
        }
        setExpanded(event.currentTarget.open)
      }}
      open={open}
    >
      {children}
    </NavigationDisclosure>
  )
}

function ManualToc({
  current,
  state,
}: {
  current: string | null
  state: unknown
}) {
  const { manual } = getContent()
  const base = stripSearch(state)
  return (
    <Toc summary="章節目錄">
      <nav aria-label="手冊章節">
        {MANUAL_SECTIONS.map((section) => {
          const pages = manual.filter((page) => page.section === section.key)
          if (pages.length === 0) return null
          return (
            <div className="manual-toc__group" key={section.key}>
              <p className="manual-toc__title text-note">{section.label}</p>
              <ul>
                {pages.map((page) => (
                  <li key={page.slug}>
                    <RouteLink
                      aria-current={page.slug === current ? 'page' : undefined}
                      state={base}
                      to={`${ROUTES.supportManual.path}/${page.slug}`}
                    >
                      {page.title}
                    </RouteLink>
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
      </nav>
    </Toc>
  )
}

function FaqToc({
  current,
  state,
}: {
  current: string | null
  state: unknown
}) {
  const { faq } = getContent()
  const base = stripSearch(state)
  return (
    <Toc summary="問題目錄">
      <nav aria-label="Q&A 分類">
        {FAQ_CATEGORIES.map((category) => {
          const items = faq.filter((item) => item.category === category)
          if (items.length === 0) return null
          return (
            <div className="manual-toc__group" key={category}>
              <p className="manual-toc__title text-note">{category}</p>
              <ul>
                {items.map((item) => (
                  <li key={item.id}>
                    <RouteLink
                      aria-current={item.id === current ? 'page' : undefined}
                      state={base}
                      to={`${ROUTES.supportFaq.path}/${item.id}`}
                    >
                      {item.title}
                    </RouteLink>
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
      </nav>
    </Toc>
  )
}

/** 程式捲動後，隔多久沒有新的 scroll 事件才算捲動結束。 */
const PROGRAMMATIC_SCROLL_SETTLE_MS = 150
/** 目的標題的短暫提示持續時間。 */
const ANCHOR_HIT_MS = 1800
const ANCHOR_HIT_CLASS = 'manual-anchor-hit'
/** 會捲動頁面的按鍵；Enter 是啟動連結，不在其中。 */
const SCROLL_KEYS = new Set([
  'ArrowDown',
  'ArrowUp',
  'PageDown',
  'PageUp',
  'Home',
  'End',
  ' ',
])

/** 點目錄或直開網址後鎖定的項目；使用者自己再捲動才解除。 */
type AnchorPin = {
  id: string
  /** 程式造成的捲動還沒結束，期間的 scroll 事件不算使用者捲動。 */
  programmatic: boolean
  timer: number | undefined
}

/**
 * 右側本頁目錄與目前段落標示（SUP-R45）。
 *
 * 頁面已在底部時，點倒數第二節無法再捲，到底規則會一直標最後一節，
 * 看起來像沒反應；所以點擊（或網址帶錨點）後標示鎖在該項，直到使用者
 * 自己再捲動。程式造成的捲動（scrollIntoView）不算使用者捲動。
 */
function PageToc({ blocks, state }: { blocks: Block[]; state: unknown }) {
  const location = useLocation()
  const headings = blocks.filter(
    (block): block is Extract<Block, { t: 'h2' | 'h3' }> => block.t === 'h2',
  )
  const [current, setCurrent] = useState<string | null>(null)
  const anchorOf = (hash: string) =>
    headings.find((heading) => heading.id === hash.slice(1))?.id ?? null
  // 鎖定項的顯示狀態：每次導覽（含重複點同一項、上一頁、下一頁）在
  // render 時重新判定，沒有錨點或錨點不是本頁標題時回到閱讀線規則。
  const [pinnedId, setPinnedId] = useState(() => anchorOf(location.hash))
  const [seenKey, setSeenKey] = useState(location.key)
  // 點擊當下就先鎖定（導覽落地前就可能有使用者操作）；落地前已被使用者
  // 操作解除的，導覽落地後不得再被補鎖。
  const [clicked, setClicked] = useState<{
    id: string
    released: boolean
  } | null>(null)
  if (seenKey !== location.key) {
    setSeenKey(location.key)
    const anchored = anchorOf(location.hash)
    setPinnedId(clicked?.id === anchored && clicked.released ? null : anchored)
    setClicked(null)
  }
  const pin = useRef<AnchorPin | null>(null)
  /** 重新依閱讀線判定目前項；沒有 observer 時為 null。 */
  const refresh = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (typeof IntersectionObserver !== 'function') return
    const targets = blocks
      .filter(
        (block): block is Extract<Block, { t: 'h2' | 'h3' }> =>
          block.t === 'h2',
      )
      .map((block) => document.getElementById(block.id))
      .filter((target): target is HTMLElement => target !== null)
    if (targets.length < 2) return
    // 以錨點的頂端留白作為閱讀線；多留 1px 容納捲動座標取整。
    // 保留已經過的最後標題，長段落中途也有標示；每批重讀位置，
    // 不依賴通知順序，向上捲動與跳到錨點都能更新。
    let observer: IntersectionObserver
    let readingEdge = 1
    let scrollTimer: number | undefined
    const updateCurrent = () => {
      // 點擊鎖定中不被閱讀線或到底規則改寫。
      if (pin.current) return
      const positioned = targets.map((target) => ({
        target,
        rect: target.getBoundingClientRect(),
      }))
      // SUP-R45：短文末可能永遠到不了閱讀線；到底時改取最後可見標題。
      const atBottom =
        window.scrollY + window.innerHeight >=
        document.documentElement.scrollHeight - 2
      const lastVisible = atBottom
        ? positioned
            .filter(
              ({ rect }) => rect.top < window.innerHeight && rect.bottom > 0,
            )
            .at(-1)
        : undefined
      const passed = positioned.filter(({ rect }) => rect.top <= readingEdge)
      setCurrent((lastVisible ?? passed.at(-1) ?? positioned[0]).target.id)
    }
    // PageDown 或大幅跳捲可能在兩幀之間略過整條閱讀線，沒有交會通知；
    // 捲動停止後再校正一次，不在每個 scroll 事件重讀全部標題位置。
    const settleScroll = () => {
      window.clearTimeout(scrollTimer)
      scrollTimer = window.setTimeout(updateCurrent, 100)
    }
    const observe = () => {
      observer?.disconnect()
      readingEdge =
        (parseFloat(getComputedStyle(targets[0]).scrollMarginTop) || 0) + 1
      observer = new IntersectionObserver(updateCurrent, {
        rootMargin: `0px 0px -${Math.max(
          0,
          window.innerHeight - readingEdge,
        )}px 0px`,
      })
      targets.forEach((target) => observer.observe(target))
    }
    observe()
    refresh.current = updateCurrent
    window.addEventListener('resize', observe)
    window.addEventListener('scroll', settleScroll, { passive: true })
    return () => {
      refresh.current = null
      window.clearTimeout(scrollTimer)
      window.removeEventListener('scroll', settleScroll)
      window.removeEventListener('resize', observe)
      observer.disconnect()
    }
  }, [blocks])
  // 鎖定的副作用：程式捲動窗口與標題提示；顯示狀態見上方 pinnedId。
  const hashId = location.hash.slice(1)
  useEffect(() => {
    const hadPin = pin.current !== null
    if (pin.current) window.clearTimeout(pin.current.timer)
    pin.current = null
    const target = hashId ? document.getElementById(hashId) : null
    if (
      !target ||
      !headings.some((heading) => heading.id === hashId) ||
      pinnedId !== hashId
    ) {
      // 從鎖定項導覽到沒有錨點的位置：解除後立刻依閱讀線重算。
      if (hadPin) refresh.current?.()
      return
    }
    const settle = () => {
      if (pin.current) pin.current.programmatic = false
    }
    pin.current = {
      id: hashId,
      programmatic: true,
      timer: window.setTimeout(settle, PROGRAMMATIC_SCROLL_SETTLE_MS),
    }
    // 短暫提示：重複點同一項時先移除再強制重排，動畫才會重播。
    target.classList.remove(ANCHOR_HIT_CLASS)
    void target.offsetWidth
    target.classList.add(ANCHOR_HIT_CLASS)
    const hitTimer = window.setTimeout(
      () => target.classList.remove(ANCHOR_HIT_CLASS),
      ANCHOR_HIT_MS,
    )
    return () => {
      window.clearTimeout(hitTimer)
      target.classList.remove(ANCHOR_HIT_CLASS)
      if (pin.current) window.clearTimeout(pin.current.timer)
    }
    // headings 由 blocks 決定；換篇時 location.key 也會變。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hashId, location.key, blocks])
  useEffect(() => {
    // 解除鎖定：回到一般規則，先停在原項等閱讀線重算，避免跳回舊位置。
    const release = () => {
      const active = pin.current
      if (!active) return
      window.clearTimeout(active.timer)
      pin.current = null
      setCurrent(active.id)
      setPinnedId(null)
      setClicked((prev) =>
        prev?.id === active.id ? { ...prev, released: true } : prev,
      )
    }
    // 程式捲動期間每個 scroll 事件都延後「結束」判定；結束後的第一個
    // scroll 事件才是使用者捲動。
    const onScroll = () => {
      const active = pin.current
      if (!active) return
      if (active.programmatic) {
        window.clearTimeout(active.timer)
        active.timer = window.setTimeout(() => {
          if (pin.current === active) active.programmatic = false
        }, PROGRAMMATIC_SCROLL_SETTLE_MS)
        return
      }
      release()
    }
    // 使用者操作一發生就解除，包含中斷尚未停止的程式捲動；不必等 150ms。
    // 目錄連結本身的按下與 Enter 不是捲動操作，只算捲動鍵與捲軸拖曳。
    const onKey = (event: KeyboardEvent) => {
      if (SCROLL_KEYS.has(event.key)) release()
    }
    const onPointerDown = (event: PointerEvent) => {
      // 按在文件根節點上＝拖曳瀏覽器捲軸。
      if (event.target === document.documentElement) release()
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('wheel', release, { passive: true })
    window.addEventListener('touchmove', release, { passive: true })
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onPointerDown)
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('wheel', release)
      window.removeEventListener('touchmove', release)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onPointerDown)
    }
  }, [])
  /** 點擊目錄連結當下就鎖定，不等導覽提交；開新分頁等修飾鍵點擊不鎖。 */
  const armClick = (event: MouseEvent<HTMLAnchorElement>, id: string) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return
    if (pin.current) window.clearTimeout(pin.current.timer)
    const armed: AnchorPin = {
      id,
      programmatic: true,
      timer: window.setTimeout(() => {
        if (pin.current === armed) armed.programmatic = false
      }, PROGRAMMATIC_SCROLL_SETTLE_MS),
    }
    pin.current = armed
    setPinnedId(id)
    setClicked({ id, released: false })
  }
  const shown = pinnedId ?? current
  const active = headings.some((heading) => heading.id === shown)
    ? shown
    : headings[0]?.id
  if (headings.length < 2) return null
  return (
    <nav aria-label="本頁目錄" className="manual-pagetoc">
      <p className="manual-toc__title text-note">本頁目錄</p>
      <ul>
        {headings.map((heading) => (
          <li key={heading.id}>
            <RouteLink
              aria-current={heading.id === active ? 'location' : undefined}
              onClick={(event) => armClick(event, heading.id)}
              state={state}
              to={{ hash: `#${heading.id}`, pathname: location.pathname }}
            >
              {heading.text}
            </RouteLink>
          </li>
        ))}
      </ul>
    </nav>
  )
}

/** 文章上方「← 回到搜尋結果『關鍵字』」（SUP-R23）。 */
function BackToSearch({ state }: { state: unknown }) {
  const searchReturn = readSearchReturn(state)
  if (!searchReturn) return null
  const [pathname, hash] = searchReturn.to.split('#')
  return (
    <p className="manual-return">
      <Link state={state} to={{ hash: hash ? `#${hash}` : '', pathname }}>
        <span aria-hidden="true">← </span>回到搜尋結果「{searchReturn.query}」
      </Link>
    </p>
  )
}

function RoleChips({ roles }: { roles: ManualRole[] }) {
  return (
    <p className="manual-meta text-note">
      適用：
      {roles.map((role) => (
        <Badge className="support-tag" key={role}>
          {ROLE_LABELS[role]}
        </Badge>
      ))}
    </p>
  )
}

/** 文章頁共用：進頁後把焦點移到標題、處理 `#section-N` 錨點。 */
function useArticleFocus(key: string) {
  const title = useRef<HTMLHeadingElement>(null)
  const location = useLocation()
  useEffect(() => {
    if (location.hash) return
    title.current?.focus({ preventScroll: true })
  }, [key, location.hash])
  useEffect(() => {
    const id = location.hash.slice(1)
    const target = id ? document.getElementById(id) : null
    target?.scrollIntoView?.({ block: 'start' })
    target?.focus({ preventScroll: true })
  }, [location.hash, location.key])
  return title
}

type FrameProps = {
  deployment: DeploymentProfileState
  from: string | null
}

/** 手冊首頁：搜尋、依身分開始、章節目錄。 */
function ManualHome({ deployment, from }: FrameProps) {
  const location = useLocation()
  const { manual } = getContent()
  const base = stripSearch(location.state)
  const startPage = manual.find((page) => page.section === 'A')
  const roleEntries = (['field', 'office', 'manager', 'admin'] as const)
    .map((role) => ({
      role,
      page: manual.find(
        (page) => page.section === 'B' && page.roles.includes(role),
      ),
    }))
    .filter((entry) => entry.page)

  return (
    <SupportFrame
      deployment={deployment}
      from={from}
      lead="操作手冊不需要登入。從基本操作到每個頁面怎麼用，都用現場的情境講。"
      title="操作手冊"
    >
      <Tabs active="manual" state={location.state} />
      <SupportSearch />
      {manual.length === 0 ? (
        <ContentUnavailable state={location.state} />
      ) : (
        <>
          <Card className="support-surface">
            <section
              aria-labelledby="manual-start-heading"
              className="support-block"
            >
              <h2 id="manual-start-heading">依身分開始</h2>
              <div className="support-grid">
                {startPage ? (
                  <Link
                    className="support-entry"
                    state={base}
                    to={`${ROUTES.supportManual.path}/${startPage.slug}`}
                  >
                    <Card className="support-entry-body">
                      <Badge className="support-tag">第一次來</Badge>
                      <strong className="card-name">{startPage.title}</strong>
                      <small className="text-note">
                        {summaryOf(startPage.blocks)}
                      </small>
                    </Card>
                  </Link>
                ) : null}
                {roleEntries.map(({ role, page }) => (
                  <Link
                    className="support-entry"
                    key={role}
                    state={base}
                    to={`${ROUTES.supportManual.path}/${page!.slug}`}
                  >
                    <Card className="support-entry-body">
                      <Badge className="support-tag">
                        我是{ROLE_LABELS[role]}
                      </Badge>
                      <strong className="card-name">{page!.title}</strong>
                      <small className="text-note">
                        {summaryOf(page!.blocks)}
                      </small>
                    </Card>
                  </Link>
                ))}
              </div>
              <p className="support-muted text-note">
                其他身分的入門篇會陸續補上。有問題也可以先看
                <Link state={base} to={ROUTES.supportFaq.path}>
                  常見問題 Q&amp;A
                </Link>
                。
              </p>
            </section>
          </Card>
          <Card className="support-surface">
            <section
              aria-labelledby="manual-toc-heading"
              className="support-block"
            >
              <h2 id="manual-toc-heading">章節目錄</h2>
              {MANUAL_SECTIONS.map((section) => {
                const pages = manual.filter(
                  (page) => page.section === section.key,
                )
                if (pages.length === 0) return null
                return (
                  <div className="manual-chapter" key={section.key}>
                    <h3>{section.label}</h3>
                    <ul className="manual-chapter__list">
                      {pages.map((page) => (
                        <li key={page.slug}>
                          <Link
                            state={base}
                            to={`${ROUTES.supportManual.path}/${page.slug}`}
                          >
                            {page.title}
                          </Link>
                          <small className="text-note">
                            {summaryOf(page.blocks)}
                          </small>
                        </li>
                      ))}
                    </ul>
                  </div>
                )
              })}
            </section>
          </Card>
        </>
      )}
    </SupportFrame>
  )
}

/** 找不到文章（網址打錯或內容尚未上線）。 */
function NotFound({
  deployment,
  from,
  kind,
}: FrameProps & { kind: 'manual' | 'faq' }) {
  const location = useLocation()
  const base = stripSearch(location.state)
  return (
    <SupportFrame
      deployment={deployment}
      from={from}
      lead="這個網址沒有對應的說明。"
      title="找不到這篇說明"
    >
      <Tabs active={kind} state={location.state} />
      <Card className="support-surface">
        <section className="support-block">
          <p>可能是網址打錯了，或這篇說明還沒有上線。可以回到目錄找找看：</p>
          <p className="support-links">
            <Link
              className="btn"
              state={base}
              to={
                kind === 'faq'
                  ? ROUTES.supportFaq.path
                  : ROUTES.supportManual.path
              }
            >
              {kind === 'faq' ? '看全部 Q&A' : '看手冊目錄'}
            </Link>
            <Link
              className="btn"
              state={base}
              to={{ hash: '#contact', pathname: ROUTES.support.path }}
            >
              找你們公司的窗口
            </Link>
          </p>
        </section>
      </Card>
    </SupportFrame>
  )
}

function ManualArticle({
  page,
  deployment,
  from,
}: FrameProps & { page: ManualPage }) {
  const location = useLocation()
  const title = useArticleFocus(page.slug)
  const section = MANUAL_SECTIONS.find((item) => item.key === page.section)
  return (
    <SupportFrame
      deployment={deployment}
      from={from}
      lead={`操作手冊・${section?.label ?? ''}`}
      title={page.title}
      titleRef={title}
    >
      <Tabs active="manual" state={location.state} />
      <BackToSearch state={location.state} />
      <div className="manual-layout">
        <ManualToc current={page.slug} state={location.state} />
        <Card>
          <article className="manual-article">
            <RoleChips roles={page.roles} />
            <ManualBlocks blocks={page.blocks} state={location.state} />
            <p className="support-muted text-note">
              本頁依 v{page.updatedFor} 的畫面整理。
            </p>
            <StillStuck state={location.state} />
          </article>
        </Card>
        <PageToc blocks={page.blocks} state={location.state} />
      </div>
    </SupportFrame>
  )
}

/** Q&A 清單：搜尋與依分類列出的問題。 */
function FaqList({ deployment, from }: FrameProps) {
  const location = useLocation()
  const { faq } = getContent()
  const base = stripSearch(location.state)
  return (
    <SupportFrame
      deployment={deployment}
      from={from}
      lead="用你會講的話找答案。每則先給一句短答，再說原因與步驟。"
      title="常見問題 Q&A"
    >
      <Tabs active="faq" state={location.state} />
      <SupportSearch />
      {faq.length === 0 ? <ContentUnavailable state={location.state} /> : null}
      {FAQ_CATEGORIES.map((category) => {
        const items = faq.filter((item) => item.category === category)
        if (items.length === 0) return null
        return (
          <Card className="support-surface" key={category}>
            <section
              aria-labelledby={`faq-cat-${category}`}
              className="support-block"
            >
              <h2 id={`faq-cat-${category}`}>{category}</h2>
              <ul className="manual-chapter__list">
                {items.map((item) => (
                  <li key={item.id}>
                    <Link
                      state={base}
                      to={`${ROUTES.supportFaq.path}/${item.id}`}
                    >
                      {item.title}
                    </Link>
                    <small className="text-note">
                      {summaryOf(item.blocks)}
                    </small>
                  </li>
                ))}
              </ul>
            </section>
          </Card>
        )
      })}
    </SupportFrame>
  )
}

function FaqArticle({
  item,
  deployment,
  from,
}: FrameProps & { item: FaqItem }) {
  const location = useLocation()
  const title = useArticleFocus(item.id)
  return (
    <SupportFrame
      deployment={deployment}
      from={from}
      lead={`常見問題 Q&A・${item.category}`}
      title={item.title}
      titleRef={title}
    >
      <Tabs active="faq" state={location.state} />
      <BackToSearch state={location.state} />
      <div className="manual-layout">
        <FaqToc current={item.id} state={location.state} />
        <Card>
          <article className="manual-article">
            <RoleChips roles={item.roles} />
            <ManualBlocks blocks={item.blocks} state={location.state} />
            <StillStuck state={location.state} />
          </article>
        </Card>
        <PageToc blocks={item.blocks} state={location.state} />
      </div>
    </SupportFrame>
  )
}

/**
 * `/support/manual`、`/support/manual/:slug`、`/support/faq`、
 * `/support/faq/:id` 的頁面（SUP-R01）。
 */
export default function SupportContent({ deployment, from }: FrameProps) {
  const location = useLocation()
  const manualMatch = matchPath(
    { end: true, path: ROUTES.supportManualPage.path },
    location.pathname,
  )
  const faqMatch = matchPath(
    { end: true, path: ROUTES.supportFaqItem.path },
    location.pathname,
  )
  if (manualMatch) {
    const page = findManualPage(manualMatch.params.slug ?? '')
    return page ? (
      <ManualArticle deployment={deployment} from={from} page={page} />
    ) : (
      <NotFound deployment={deployment} from={from} kind="manual" />
    )
  }
  if (faqMatch) {
    const item = findFaq(faqMatch.params.id ?? '')
    return item ? (
      <FaqArticle deployment={deployment} from={from} item={item} />
    ) : (
      <NotFound deployment={deployment} from={from} kind="faq" />
    )
  }
  return location.pathname.startsWith(ROUTES.supportFaq.path) ? (
    <FaqList deployment={deployment} from={from} />
  ) : (
    <ManualHome deployment={deployment} from={from} />
  )
}
