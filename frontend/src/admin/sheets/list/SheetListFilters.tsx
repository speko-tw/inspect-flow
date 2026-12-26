import { Button, ChipFilter } from '../../../components'
import { Notice } from '../../../ui/Notice'
import type {
  BatchItem,
  SheetListQuery,
  SheetStats,
  SystemOption,
  ZoneItem,
} from '../../../sheets'
import { TYPE_LABELS } from '../sheetFacts'
import { VIEWS, FILTERS, listQuery } from './listFilters'
import SheetSearch from './SheetSearch'

/** 篩選的網址與畫面共用正規化值，未知列舉顯示全部。 */
export default function SheetListFilters({
  params,
  stats,
  options,
  activeFilters,
  wide,
  filter,
  clearFilters,
  rosterFailed = false,
  onRetryRoster = () => {},
}: {
  params: URLSearchParams
  stats: SheetStats | null
  options: { systems: SystemOption[]; zones: ZoneItem[]; batches: BatchItem[] }
  activeFilters: (typeof FILTERS)[number][]
  wide: boolean
  filter: (key: string, value: string) => void
  clearFilters: () => void
  /** 系統、位置、批次名冊有沒載到的：就地提示並提供重試。 */
  rosterFailed?: boolean
  onRetryRoster?: () => void
}) {
  function conditionLabel(key: string): string {
    const value = String(listQuery(params)[key as keyof SheetListQuery] ?? '')
    if (key === 'inspection_type')
      return TYPE_LABELS[value as keyof typeof TYPE_LABELS] ?? '指定類型'
    if (key === 'view' && value === 'COMPLETED')
      return '已完成（含缺失待處理）'
    if (key === 'view')
      return VIEWS.find(([id]) => id === value)?.[1] ?? '全部'
    if (key === 'in_report')
      return value === 'NONE' ? '尚未收錄' : '已收進報告'
    if (key === 'dispatched_by_me') return '已套用'
    if (key === 'assignee_id')
      return value === 'NONE'
        ? '未指派'
        : (stats?.by_assignee.find((p) => p.id === value)?.name_zh ??
            '指定負責人')
    if (key === 'batch_id')
      return options.batches.find((b) => b.id === value)?.name ?? '指定批次'
    if (key === 'zone_id')
      return options.zones.find((z) => z.id === value)?.name ?? '指定位置'
    return value
  }

  return (
    <>
      <details className="sheet-filters" open={wide || undefined}>
        <summary>篩選（{activeFilters.length}）</summary>
        {rosterFailed && (
          <Notice variant="warning" autoReveal={false}>
            系統、位置或批次的選項沒讀到。{' '}
            <Button onClick={onRetryRoster}>重新載入</Button>
          </Notice>
        )}
        <div className="sheet-filter-layout">
          <ChipFilter
            label="狀態"
            value={String(listQuery(params).view ?? 'ALL')}
            onChange={(v) => filter('view', v)}
            options={VIEWS.filter(
              ([v]) => v !== 'DRAFT' || stats?.by_view.DRAFT != null,
            ).map(([value, label]) => ({
              value,
              label,
              count:
                value === 'ALL'
                  ? stats?.total
                  : (stats?.by_view[value] ?? undefined),
            }))}
          />
          <ChipFilter
            label="類型"
            value={String(listQuery(params).inspection_type ?? '')}
            onChange={(v) => filter('inspection_type', v)}
            options={[
              { value: '', label: '全部類型' },
              ...Object.entries(TYPE_LABELS).map(([value, label]) => ({
                value,
                label,
                count: stats?.by_type[value as keyof SheetStats['by_type']],
              })),
            ]}
          />
          <div className="sheet-filter-fields">
            <label>
              系統
              <select
                value={String(listQuery(params).system_name ?? '')}
                onChange={(e) => filter('system_name', e.target.value)}
              >
                <option value="">全部系統</option>
                {options.systems.map((s) => (
                  <option key={s.name}>{s.name}</option>
                ))}
              </select>
            </label>
            <label>
              負責人
              <select
                value={String(listQuery(params).assignee_id ?? '')}
                onChange={(e) => filter('assignee_id', e.target.value)}
              >
                <option value="">全部負責人</option>
                <option value="NONE">未指派</option>
                {stats?.by_assignee
                  .filter((p) => p.id)
                  .map((p) => (
                    <option key={p.id} value={p.id ?? ''}>
                      {p.name_zh}
                    </option>
                  ))}
              </select>
            </label>
            <label className="sheet-search">
              搜尋
              <SheetSearch
                value={params.get('q') ?? ''}
                onSearch={(value) => filter('q', value)}
              />
            </label>
            <label className="sheet-check">
              <input
                type="checkbox"
                checked={params.get('dispatched_by_me') === 'true'}
                onChange={(e) =>
                  filter('dispatched_by_me', e.target.checked ? 'true' : '')
                }
              />
              只看我派的
            </label>
          </div>
          <details className="sheet-more-filters">
            <summary>
              更多篩選
              {activeFilters.some(([key]) =>
                ['batch_id', 'zone_id', 'in_report'].includes(key),
              ) &&
                `（${
                  activeFilters.filter(([key]) =>
                    ['batch_id', 'zone_id', 'in_report'].includes(key),
                  ).length
                }）`}
            </summary>
            <div className="sheet-extra-fields">
              <label>
                批次
                <select
                  value={String(listQuery(params).batch_id ?? '')}
                  onChange={(e) => filter('batch_id', e.target.value)}
                >
                  <option value="">全部批次</option>
                  {options.batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                位置
                <select
                  value={String(listQuery(params).zone_id ?? '')}
                  onChange={(e) => filter('zone_id', e.target.value)}
                >
                  <option value="">全部位置</option>
                  {options.zones.map((z) => (
                    <option key={z.id} value={z.id}>
                      {z.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                報告
                <select
                  value={String(listQuery(params).in_report ?? '')}
                  onChange={(e) => filter('in_report', e.target.value)}
                >
                  <option value="">不限</option>
                  <option value="NONE">尚未收錄</option>
                  <option value="ANY">已收進報告</option>
                </select>
              </label>
            </div>
          </details>
        </div>
      </details>
      {activeFilters.length > 0 && (
        <div className="sheet-condition-row" aria-label="已套用條件">
          {activeFilters.map(([key, label]) => (
            <Button key={key} onClick={() => filter(key, '')}>
              移除{label}：{conditionLabel(key)} ×
            </Button>
          ))}
          <Button variant="text" onClick={clearFilters}>
            清除篩選
          </Button>
        </div>
      )}
    </>
  )
}
