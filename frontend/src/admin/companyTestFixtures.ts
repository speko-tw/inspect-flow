import { vi } from 'vitest'

/**
 * 公司詳情頁各區塊讀取用的最小成功回應（空資料）。多個測試的假後端共用，
 * 讓只想測改名、停用等流程的測試不必各自重寫每個子資源。
 */
export function companySubResourceResponse(
  pathname: string,
  method: string,
): Response | null {
  if (method !== 'GET') return null
  const path = pathname.replace(/^\/api\/v1/, '')
  if (path.endsWith('/report-profile')) {
    return Response.json({
      report_name: null,
      report_name_en: null,
      tax_id: null,
      address: null,
      phone: null,
      fax: null,
      email: null,
      website: null,
      has_logo: false,
    })
  }
  if (path.endsWith('/vendor-profile')) {
    return Response.json({
      vendor_code: null,
      erp_vendor_code: null,
      remarks: null,
    })
  }
  if (path.endsWith('/contacts')) return Response.json({ items: [] })
  if (path.endsWith('/checks')) {
    return Response.json({ missing_for_vendor: [], tax_id_duplicates: [] })
  }
  if (path === '/work-categories') {
    return Response.json({ items: [], next_cursor: null })
  }
  if (/^\/companies\/[^/]+\/work-categories$/.test(path)) {
    return Response.json({ items: [] })
  }
  return null
}

type Handler =
  | Response
  | ((init: RequestInit | undefined, url: URL) => Response | Promise<Response>)

/**
 * 以「方法 路徑」對應回應的假後端，路徑不含 `/api/v1` 前綴與查詢字串；
 * 沒有對應的請求回 404，讓測試漏接的呼叫一眼看得出來。
 */
export function stubRoutes(routes: Record<string, Handler>) {
  const fetcher = vi.fn(
    async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> => {
      const url = new URL(String(input), 'http://testserver')
      const key = `${init?.method ?? 'GET'} ${url.pathname.replace(/^\/api\/v1/, '')}`
      const handler = routes[key]
      if (!handler)
        return Response.json({ error: { code: 'x' } }, { status: 404 })
      return typeof handler === 'function'
        ? handler(init, url)
        : handler.clone()
    },
  )
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}

/** 取出某個請求的 JSON 本文，方便斷言送出的內容。 */
export function sentBodies(
  fetcher: ReturnType<typeof stubRoutes>,
  method: string,
  pathEnd: string,
): unknown[] {
  return fetcher.mock.calls
    .filter(
      ([input, init]) =>
        (init?.method ?? 'GET') === method && String(input).endsWith(pathEnd),
    )
    .map(([, init]) => JSON.parse(String(init?.body)))
}
