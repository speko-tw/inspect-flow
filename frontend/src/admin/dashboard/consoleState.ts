import type { ConsoleOptions } from './consoleApi'

/** 網址只接受公開的清單條件；未知值回預設，不信任導覽state。 */
export function consoleOptions(params: URLSearchParams): ConsoleOptions {
  const view = params.get('view')
  const lifecycle = params.get('lifecycle') ?? ''
  const anomaly = params.get('anomaly') ?? ''
  const manager = params.get('manager') ?? ''
  const parsedLifecycle = [
    'current',
    'all',
    'ACTIVE',
    'CLOSED',
    'ARCHIVED',
  ].includes(lifecycle)
    ? lifecycle
    : 'current'
  return {
    view: view === 'managers' || view === 'people' ? view : 'projects',
    lifecycle: parsedLifecycle,
    // 封存專案的異常件數固定為 0，同時帶兩者只會得到空清單，所以忽略異常。
    anomaly:
      parsedLifecycle !== 'ARCHIVED' &&
      ['overdue', 'stalled', 'undispatched', 'no_manager'].includes(anomaly)
        ? anomaly
        : '',
    sort: params.get('sort') === 'name' ? 'name' : 'anomalies',
    q: (params.get('q') ?? '').replaceAll('\0', '').slice(0, 128),
    managerId:
      manager === 'none' ||
      // SQLite 與 PostgreSQL 的 UUID 投影分別使用 32 碼與連字號格式。
      /^[\da-f]{32}$/i.test(manager) ||
      /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(manager)
        ? manager
        : undefined,
  }
}
/** 只保留已驗證的管理台參數，不能改變返回網站或路徑。 */
export function consoleReturnSearch(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('?')) return ''
  const original = new URLSearchParams(value)
  const safe = consoleParams(consoleOptions(original))
  for (const key of [...safe.keys()]) if (!original.has(key)) safe.delete(key)
  return safe.size ? '?' + safe.toString() : ''
}
/** 搜尋輸入仍保留空白，送API時再沿用既有trim。 */
export function consoleParams(options: ConsoleOptions): URLSearchParams {
  const result = new URLSearchParams()
  for (const [key, value] of Object.entries({
    view: options.view,
    lifecycle: options.lifecycle,
    anomaly: options.anomaly,
    sort: options.sort,
    q: options.q,
    manager: options.managerId,
  }))
    if (value) result.set(key, value)
  return result
}
