import { Fragment } from 'react'
import { Notice } from '../../ui/Notice'
// 手冊內容的渲染（SUP-R24）：把解析好的區塊與行內元素組成 React
// 元素。
//
// 全部走 React 元素與文字節點，不把內容當 HTML 字串塞進畫面；連結
// 在這裡再用白名單判斷一次，就算內容繞過建置檢查，非白名單的網址
// 也只會顯示成純文字，不會變成可點的 `href`。

import { Link } from 'react-router'

import { ROUTES } from '../../routes'
import { classifyHref, inlineText } from './markdown'
import { stripSearch } from './linkState'
import type { Block, Inline } from './types'

function InlineNodes({ items, state }: { items: Inline[]; state: unknown }) {
  return (
    <>
      {items.map((item, index) => {
        switch (item.t) {
          case 'text':
            // 保留原文字與空白，只避免窄欄把數字與量詞拆開。
            return (
              <Fragment key={index}>
                {item.text
                  .split(
                    /(\d+(?:\.\d+)?(?:[～–-]\d+(?:\.\d+)?)?[ \t]*(?:個|張))/u,
                  )
                  .map((part, partIndex) =>
                    partIndex % 2 ? (
                      <span className="manual-number-unit" key={partIndex}>
                        {part}
                      </span>
                    ) : (
                      part
                    ),
                  )}
              </Fragment>
            )
          case 'bold':
            return (
              <strong key={index}>
                <InlineNodes items={item.children} state={state} />
              </strong>
            )
          case 'page':
            return (
              <Link
                key={index}
                state={stripSearch(state)}
                to={`${ROUTES.supportManual.path}/${item.slug}`}
              >
                {item.label ?? item.slug}
              </Link>
            )
          case 'faq':
            return (
              <Link
                key={index}
                state={stripSearch(state)}
                to={`${ROUTES.supportFaq.path}/${item.id}`}
              >
                {item.label ?? item.id}
              </Link>
            )
          case 'link': {
            const href = classifyHref(item.href)
            if (href.kind === 'internal') {
              return (
                <Link
                  key={index}
                  state={stripSearch(state)}
                  to={{ hash: href.hash, pathname: href.pathname }}
                >
                  {item.label}
                </Link>
              )
            }
            if (href.kind === 'external') {
              return (
                <a
                  href={href.href}
                  key={index}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  {item.label}
                </a>
              )
            }
            return item.label
          }
        }
      })}
    </>
  )
}

const CALLOUT_LABELS = { tip: '小提醒', warn: '注意' } as const

function BlockNode({ block, state }: { block: Block; state: unknown }) {
  switch (block.t) {
    case 'h2':
      return (
        <h2 id={block.id} tabIndex={-1}>
          {block.text}
        </h2>
      )
    case 'h3':
      return (
        <h3 id={block.id} tabIndex={-1}>
          {block.text}
        </h3>
      )
    case 'p':
      return (
        <p>
          <InlineNodes items={block.inline} state={state} />
        </p>
      )
    case 'ul':
    case 'ol': {
      const List = block.t
      return (
        <List>
          {block.items.map((item, index) => (
            <li key={index}>
              <InlineNodes items={item} state={state} />
            </li>
          ))}
        </List>
      )
    }
    case 'table':
      return (
        <div
          aria-label="手冊表格"
          className="manual-table data-table-container"
          role="group"
          // 桌機保留鍵盤捲動，手機以欄名卡片避免窄欄逐字換行。
          tabIndex={0}
        >
          <table role="table" className="data-table">
            <thead role="rowgroup">
              <tr role="row">
                {block.head.map((cell, index) => (
                  <th key={index} role="columnheader" scope="col">
                    <InlineNodes items={cell} state={state} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody role="rowgroup">
              {block.rows.map((row, rowIndex) => (
                <tr key={rowIndex} role="row">
                  {row.map((cell, index) => (
                    <td
                      key={index}
                      role="cell"
                      data-label={inlineText(block.head[index] ?? [])}
                    >
                      <span aria-hidden="true" className="manual-table__label">
                        {inlineText(block.head[index] ?? [])}
                      </span>
                      <span className="manual-table__value">
                        <InlineNodes items={cell} state={state} />
                      </span>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    case 'callout':
      return (
        <div
          className={`manual-callout manual-callout--${block.kind}`}
          role="note"
        >
          <Notice
            variant={block.kind === 'warn' ? 'warning' : 'info'}
            autoReveal={false}
          >
            <strong className="manual-callout__label">
              {CALLOUT_LABELS[block.kind]}
            </strong>
            <ManualBlocks blocks={block.blocks} state={state} />
          </Notice>
        </div>
      )
  }
}

/** 渲染一串區塊；`state` 是站內連結要沿用的 `location.state`。 */
export default function ManualBlocks({
  blocks,
  state,
}: {
  blocks: Block[]
  state: unknown
}) {
  return (
    <>
      {blocks.map((block, index) => (
        <BlockNode block={block} key={index} state={state} />
      ))}
    </>
  )
}
