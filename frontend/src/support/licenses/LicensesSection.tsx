import { Badge } from '../../components'
import { Card } from '../../components'
// 支援頁底部的「開源授權」區（SUP-R44）。
//
// 不屬於三個編號區塊（SUP-R06），放在回報區之後。清單含授權全文，
// 所以預設收合、展開時才下載；每個套件的全文也預設收合。內容全部
// 當純文字渲染，連結只收 https（SUP-R12）。

import { useCallback, useMemo, useRef, useState } from 'react'

import { Button, EmptyState, SegmentedFilter, Tag } from '../../components'
import {
  filterPackages,
  licenseCounts,
  type LicenseEcosystem,
  type LicenseList,
  type LicensePackage,
} from './data'
import { loadLicenses } from './loadLicenses'

const ECOSYSTEM_LABEL: Record<LicenseEcosystem, string> = {
  npm: '前端',
  python: '後端',
}

type LoadState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; list: LicenseList }

function LicenseItem({ item }: { item: LicensePackage }) {
  const [open, setOpen] = useState(false)
  return (
    <li className="support-license">
      <Card>
        <details open={open}>
          <summary
            onClick={(event) => {
              // 由 React 控制展開狀態，全文只在展開時才渲染。
              event.preventDefault()
              setOpen((value) => !value)
            }}
          >
            <span className="support-license__name">
              <strong>{item.name}</strong>{' '}
              <span className="meta-data">{item.version}</span>
            </span>
            <span className="support-license__tags">
              <Tag>{item.license}</Tag>
              <Badge className="support-tag">
                {ECOSYSTEM_LABEL[item.ecosystem]}
              </Badge>
            </span>
          </summary>
          {open ? (
            <div className="support-license__body">
              {item.url ? (
                <p>
                  <a href={item.url} rel="noreferrer noopener" target="_blank">
                    專案網站（另開新分頁）
                  </a>
                </p>
              ) : null}
              {item.texts.map((text, index) => (
                <Card key={index}>
                  <pre
                    aria-label={`${item.name} 的授權全文`}
                    className="support-license__text text-note"
                    // 長文可捲動，鍵盤使用者要能聚焦才捲得動；可聚焦的捲動
                    // 區要有 region 角色與名稱，輔助科技才讀得出來。
                    role="region"
                    tabIndex={0}
                  >
                    {text}
                  </pre>
                </Card>
              ))}
            </div>
          ) : null}
        </details>
      </Card>
    </li>
  )
}

/**
 * 「開源授權」區：展開後載入清單，可依來源與關鍵字篩選，每個套件
 * 的授權全文再各自展開。
 */
export default function LicensesSection({
  load = loadLicenses,
}: {
  /** 載入清單的函式；測試可替換。 */
  load?: () => Promise<LicenseList>
}) {
  const [expanded, setExpanded] = useState(false)
  const [state, setState] = useState<LoadState>({ status: 'idle' })
  const [ecosystem, setEcosystem] = useState<LicenseEcosystem | 'all'>('all')
  const [query, setQuery] = useState('')
  // 連按「重試」時，只採用最後一次的結果。
  const attempt = useRef(0)
  const searchInput = useRef<HTMLInputElement>(null)

  const start = useCallback(() => {
    const current = ++attempt.current
    setState({ status: 'loading' })
    load().then(
      (list) => {
        if (attempt.current === current) setState({ status: 'ready', list })
      },
      () => {
        if (attempt.current === current) setState({ status: 'error' })
      },
    )
  }, [load])

  const packages = useMemo(
    () => (state.status === 'ready' ? state.list.packages : []),
    [state],
  )
  const shown = useMemo(
    () => filterPackages(packages, ecosystem, query),
    [packages, ecosystem, query],
  )
  const frontendCount = packages.filter((p) => p.ecosystem === 'npm').length
  const backendCount = packages.length - frontendCount

  function toggle() {
    const next = !expanded
    setExpanded(next)
    if (next && state.status === 'idle') start()
  }

  let body = null
  if (state.status === 'loading') {
    body = <EmptyState kind="loading" subject="開源授權清單" />
  } else if (state.status === 'error') {
    body = (
      <EmptyState
        action={{ label: '重新載入', onClick: start }}
        description="清單沒有載入成功，請稍後重新載入。"
        kind="error"
        subject="開源授權清單"
      />
    )
  } else if (state.status === 'ready') {
    body =
      packages.length === 0 ? (
        <EmptyState kind="empty" subject="開源授權資料" />
      ) : (
        <>
          <p className="support-muted text-note">
            共 {packages.length} 個套件（前端 {frontendCount}、後端{' '}
            {backendCount}）。授權類型：
            {licenseCounts(packages)
              .map(({ license, count }) => `${license} ${count}`)
              .join('、')}
            。
          </p>
          <SegmentedFilter
            label="套件來源"
            onChange={setEcosystem}
            options={[
              { label: '全部', value: 'all', count: packages.length },
              { label: '前端', value: 'npm', count: frontendCount },
              { label: '後端', value: 'python', count: backendCount },
            ]}
            value={ecosystem}
          />
          <div className="support-search" role="search">
            <label
              className="support-sr-only"
              htmlFor="support-licenses-search"
            >
              搜尋套件或授權
            </label>
            <input
              autoComplete="off"
              id="support-licenses-search"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setQuery('')
              }}
              placeholder="搜尋套件或授權，例如：react、MIT"
              ref={searchInput}
              type="search"
              value={query}
            />
          </div>
          <p aria-live="polite" className="support-muted text-note">
            {shown.length === packages.length
              ? `顯示全部 ${packages.length} 個套件`
              : `找到 ${shown.length} 個套件`}
          </p>
          {shown.length === 0 ? (
            <EmptyState
              action={{
                label: '清除搜尋',
                onClick: () => {
                  setQuery('')
                  setEcosystem('all')
                  searchInput.current?.focus()
                },
              }}
              description={[
                query.trim() ? `搜尋字：「${query.trim()}」` : '',
                ecosystem === 'all'
                  ? ''
                  : `範圍：${ECOSYSTEM_LABEL[ecosystem]}`,
              ]
                .filter(Boolean)
                .join('，')}
              kind="filtered"
              subject="授權"
              title="找不到符合的授權"
            />
          ) : (
            <ul className="support-license-list">
              {shown.map((item) => (
                <LicenseItem
                  item={item}
                  key={`${item.ecosystem}:${item.name}:${item.version}`}
                />
              ))}
            </ul>
          )}
        </>
      )
  }

  return (
    <Card className="support-surface">
      <section
        aria-labelledby="support-licenses-heading"
        className="support-block support-licenses"
        id="licenses"
        tabIndex={-1}
      >
        <h2 id="support-licenses-heading">開源授權</h2>
        <p className="support-lead text-note">
          InspectFlow
          使用了開源軟體。依各套件的授權條款，這裡保留它們的授權聲明；清單在建置時由套件鎖定檔自動產生。
        </p>
        <Button
          aria-controls="support-licenses-panel"
          aria-expanded={expanded}
          onClick={toggle}
          type="button"
        >
          {expanded ? '收合開源授權清單' : '查看開源授權清單'}
        </Button>
        <div hidden={!expanded} id="support-licenses-panel">
          {body}
        </div>
      </section>
    </Card>
  )
}
