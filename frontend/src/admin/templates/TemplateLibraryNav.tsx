import type { TemplateCategory, TemplateItem, TemplateSystem } from './api'
import './TemplateLibraryNav.css'

type Selection = { type: 'category' | 'system' | 'item'; id: string }

/** 呈現範本庫階層與選取入口，操作授權由呼叫頁面決定。 */
export function TemplateLibraryNav({
  categories,
  systems,
  items,
  loadedSystemIds,
  loadedCategoryIds,
  selected,
  expanded,
  onSelect,
  onToggle,
  onAddCategory,
  readOnly,
  writeDisabled = false,
  mobile,
  mode,
  selectSystemOnly = false,
  showSelectedMarker = false,
  appliedItemIds = new Set(),
}: {
  categories: TemplateCategory[]
  systems: TemplateSystem[]
  items: TemplateItem[]
  loadedSystemIds: Set<string>
  loadedCategoryIds: Set<string>
  selected: Selection | null
  expanded: Set<string>
  onSelect: (selection: Selection) => void
  onToggle: (id: string) => void
  onAddCategory: () => void
  readOnly: boolean
  writeDisabled?: boolean
  mobile: boolean
  mode: 'manage' | 'select'
  selectSystemOnly?: boolean
  /** 存為範本時補上非顏色選取線索，其他用途預設隱藏。 */
  showSelectedMarker?: boolean
  appliedItemIds?: ReadonlySet<string>
}) {
  // 提示只在畫面上真的有「開啟詳情」可點的項目列時才顯示；樹還收合時
  // 提示指向不存在的按鈕（360px 範本頁的設計審查發現）。
  const hasOpenableItemRow =
    !selectSystemOnly &&
    categories.some(
      (category) =>
        expanded.has(category.id) &&
        systems.some(
          (system) =>
            system.category_id === category.id &&
            expanded.has(system.id) &&
            items.some(
              (item) =>
                item.system_id === system.id &&
                Boolean(item.id) &&
                !appliedItemIds.has(item.id as string),
            ),
        ),
    )
  return (
    <aside
      className={mode === 'manage' ? 'tpl-nav tpl-nav-manage' : 'tpl-nav'}
      aria-label="範本庫導覽"
    >
      <div className="tpl-nav-heading">
        <h2>範本庫</h2>
        {!readOnly && mode === 'manage' && (
          <button
            disabled={writeDisabled}
            onClick={onAddCategory}
            type="button"
          >
            新增工程類別
          </button>
        )}
      </div>
      {categories.length === 0 ? (
        <div className="tpl-empty">
          <p>還沒有工程類別。</p>
        </div>
      ) : (
        <ul className="tpl-tree">
          {categories.map((category) => {
            const categoryOpen = expanded.has(category.id)
            // 已載入就以實際資料為準；還沒載入用列表回應帶的數量。
            // 兩者都沒有就不顯示。
            const systemCount = loadedCategoryIds.has(category.id)
              ? systems.filter((row) => row.category_id === category.id).length
              : category.system_count
            return (
              <li key={category.id}>
                <button
                  aria-label={category.name}
                  aria-current={
                    selected?.type === 'category' &&
                    selected.id === category.id
                      ? 'true'
                      : undefined
                  }
                  aria-expanded={categoryOpen}
                  className={
                    mode === 'manage'
                      ? 'tpl-tree-row tpl-category-row'
                      : 'tpl-tree-row'
                  }
                  onClick={() => {
                    onToggle(category.id)
                    onSelect({ type: 'category', id: category.id })
                  }}
                  type="button"
                >
                  <span aria-hidden="true">{categoryOpen ? '▾' : '▸'}</span>
                  <span>{category.name}</span>
                  {mode === 'manage' &&
                    selected?.type === 'category' &&
                    selected.id === category.id && (
                      <span className="tpl-selected-marker">✓ 已選取</span>
                    )}
                  {systemCount !== undefined && (
                    <span
                      aria-hidden="true"
                      className={
                        mode === 'manage'
                          ? 'tpl-tree-count'
                          : 'tpl-tree-count muted-text'
                      }
                    >
                      {systemCount} 個系統
                    </span>
                  )}
                </button>
                {categoryOpen && (
                  <ul>
                    {systems.map((system) => {
                      if (system.category_id !== category.id) return null
                      const systemOpen = expanded.has(system.id)
                      const itemCount = loadedSystemIds.has(system.id)
                        ? items.filter((item) => item.system_id === system.id)
                            .length
                        : system.item_count
                      return (
                        <li key={system.id}>
                          <button
                            aria-label={[system.code, system.name]
                              .filter(Boolean)
                              .join(' ')}
                            aria-current={
                              selected?.type === 'system' &&
                              selected.id === system.id
                                ? 'true'
                                : undefined
                            }
                            aria-expanded={
                              selectSystemOnly ? undefined : systemOpen
                            }
                            className={
                              mode === 'manage' || system.code
                                ? 'tpl-tree-row tpl-system-row'
                                : 'tpl-tree-row'
                            }
                            onClick={() => {
                              if (!selectSystemOnly) onToggle(system.id)
                              onSelect({ type: 'system', id: system.id })
                            }}
                            type="button"
                          >
                            <span aria-hidden="true">
                              {selectSystemOnly ? '•' : systemOpen ? '▾' : '▸'}
                            </span>
                            <span>
                              {system.code && (
                                <>
                                  <span className="tpl-system-code">
                                    {system.code}
                                  </span>{' '}
                                </>
                              )}
                              {system.name}
                            </span>
                            {((mode === 'manage' &&
                              selected?.type === 'system' &&
                              selected.id === system.id) ||
                              (showSelectedMarker &&
                                mode === 'select' &&
                                selected?.type === 'system' &&
                                selected.id === system.id)) && (
                              <span className="tpl-selected-marker">
                                ✓ 已選取
                              </span>
                            )}
                            {itemCount !== undefined && (
                              <span
                                aria-hidden="true"
                                className={
                                  mode === 'manage'
                                    ? 'tpl-tree-count'
                                    : 'tpl-tree-count muted-text'
                                }
                              >
                                {itemCount} 個檢查表
                              </span>
                            )}
                          </button>
                          {!selectSystemOnly && systemOpen && (
                            <ul>
                              {items
                                .filter((item) => item.system_id === system.id)
                                .map((item) => {
                                  const applied = Boolean(
                                    item.id && appliedItemIds.has(item.id),
                                  )
                                  const accessibleName = applied
                                    ? `${item.title || '未命名檢查表'}，已套用`
                                    : item.title || '未命名檢查表'
                                  return (
                                    <li key={item.id ?? item.title}>
                                      <button
                                        aria-label={accessibleName}
                                        disabled={applied}
                                        aria-current={
                                          selected?.type === 'item' &&
                                          selected.id === item.id
                                            ? 'true'
                                            : undefined
                                        }
                                        className={[
                                          'tpl-tree-row',
                                          'tpl-item-row',
                                          mode === 'select'
                                            ? 'muted-text'
                                            : '',
                                          applied ? 'tpl-item-applied' : '',
                                        ]
                                          .filter(Boolean)
                                          .join(' ')}
                                        onClick={() =>
                                          item.id &&
                                          !applied &&
                                          onSelect({
                                            type: 'item',
                                            id: item.id,
                                          })
                                        }
                                        type="button"
                                      >
                                        <span aria-hidden="true">•</span>
                                        <span>
                                          {item.title || '未命名檢查表'}
                                        </span>
                                        {mode === 'manage' &&
                                          selected?.type === 'item' &&
                                          selected.id === item.id && (
                                            <span className="tpl-selected-marker">
                                              ✓ 已選取
                                            </span>
                                          )}
                                        {applied && (
                                          <span
                                            className={
                                              'tpl-applied-status muted-text'
                                            }
                                          >
                                            已套用
                                          </span>
                                        )}
                                        {mobile && (
                                          <span
                                            aria-hidden="true"
                                            className={
                                              'tpl-item-open muted-text'
                                            }
                                          >
                                            開啟詳情
                                          </span>
                                        )}
                                      </button>
                                    </li>
                                  )
                                })}
                              {loadedSystemIds.has(system.id) &&
                                items.filter(
                                  (item) => item.system_id === system.id,
                                ).length === 0 && (
                                  <li className="tpl-tree-empty muted-text">
                                    還沒有檢查表
                                  </li>
                                )}
                              {!loadedSystemIds.has(system.id) && (
                                <li className="tpl-tree-empty muted-text">
                                  載入中…
                                </li>
                              )}
                            </ul>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {mobile && hasOpenableItemRow && (
        <p className="tpl-mobile-hint muted-text">點選「開啟詳情」查看內容</p>
      )}
    </aside>
  )
}
