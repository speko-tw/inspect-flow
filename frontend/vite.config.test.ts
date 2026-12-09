import { describe, expect, it } from 'vitest'

import {
  createLanAccessPlugin,
  getRequestHost,
  isDraftManualSource,
  isIpv4InCidr,
  manualDraftPlugin,
  resolveDevHttps,
} from './vite.config'

type Request = {
  socket: { remoteAddress?: string }
  headers?: Record<string, string>
}
type Response = { statusCode: number; end: (body: string) => void }
type Middleware = (
  request: Request,
  response: Response,
  next: () => void,
) => void

function getLanMiddleware(cidr: string): Middleware {
  const plugin = createLanAccessPlugin(cidr, '192.168.1.20')
  let middleware: Middleware | undefined
  plugin.configureServer?.({
    middlewares: {
      use(handler: Middleware) {
        middleware = handler
        return this
      },
    },
  } as never)
  if (!middleware) {
    throw new Error('LAN access middleware was not registered')
  }
  return middleware
}

describe('LAN development server access', () => {
  it('allows requests from the configured IPv4 subnet', () => {
    const middleware = getLanMiddleware('192.168.1.0/24')
    const response: Response = {
      statusCode: 200,
      end: () => undefined,
    }
    let nextCalled = false

    middleware(
      {
        socket: { remoteAddress: '192.168.1.42' },
        headers: { host: '192.168.1.20:5173' },
      },
      response,
      () => {
        nextCalled = true
      },
    )

    expect(nextCalled).toBe(true)
    expect(response.statusCode).toBe(200)
  })

  it('returns 403 for requests outside the configured subnet', () => {
    const middleware = getLanMiddleware('192.168.1.0/24')
    let body = ''
    const response: Response = {
      statusCode: 200,
      end: (value) => {
        body = value
      },
    }
    let nextCalled = false

    middleware(
      {
        socket: { remoteAddress: '192.168.2.42' },
        headers: { host: '192.168.1.20:5173' },
      },
      response,
      () => {
        nextCalled = true
      },
    )

    expect(response.statusCode).toBe(403)
    expect(body).toBe('LAN source or Host is not allowed')
    expect(nextCalled).toBe(false)
  })

  it('uses the socket address and ignores a spoofed forwarding header', () => {
    const middleware = getLanMiddleware('192.168.1.0/24')
    const response: Response = {
      statusCode: 200,
      end: () => undefined,
    }

    middleware(
      {
        socket: { remoteAddress: '192.168.2.42' },
        headers: {
          host: '192.168.1.20:5173',
          'x-forwarded-for': '192.168.1.42',
        },
      },
      response,
      () => undefined,
    )

    expect(response.statusCode).toBe(403)
  })

  it.each([
    ['HTTP/1.1 (host only)', { host: '192.168.1.20:5173' }, 200],
    ['HTTP/2 (:authority only)', { ':authority': '192.168.1.20:5173' }, 200],
    ['neither host nor :authority', {}, 403],
    [
      'HTTP/2 with a disallowed :authority and an allowed host',
      { ':authority': 'evil.example:5173', host: '192.168.1.20:5173' },
      403,
    ],
    [
      'HTTP/2 with an empty :authority and an allowed host',
      { ':authority': '', host: '192.168.1.20:5173' },
      403,
    ],
    [
      'HTTP/2 with a disallowed :authority',
      { ':authority': 'evil:5173' },
      403,
    ],
  ])('handles %s', (_name, headers, status) => {
    const middleware = getLanMiddleware('192.168.1.0/24')
    const response: Response = { statusCode: 200, end: () => undefined }
    let nextCalled = false

    middleware(
      { socket: { remoteAddress: '192.168.1.42' }, headers },
      response,
      () => {
        nextCalled = true
      },
    )

    expect(response.statusCode).toBe(status)
    expect(nextCalled).toBe(status === 200)
  })

  it('still requires the subnet for an allowed HTTP/2 :authority', () => {
    const middleware = getLanMiddleware('192.168.1.0/24')
    const response: Response = { statusCode: 200, end: () => undefined }

    middleware(
      {
        socket: { remoteAddress: '192.168.2.42' },
        headers: { ':authority': '192.168.1.20:5173' },
      },
      response,
      () => undefined,
    )

    expect(response.statusCode).toBe(403)
  })

  it('rejects a network that would allow every IPv4 source', () => {
    expect(() => createLanAccessPlugin('0.0.0.0/0', '192.168.1.20')).toThrow(
      '/0',
    )
    expect(isIpv4InCidr('192.168.1.42', '192.168.1.0/24')).toBe(true)
    expect(isIpv4InCidr('192.168.2.42', '192.168.1.0/24')).toBe(false)
    expect(isIpv4InCidr('::ffff:192.168.1.42', '192.168.1.0/24')).toBe(true)
    expect(isIpv4InCidr('::ffff:c0a8:012a', '192.168.1.0/24')).toBe(true)
    expect(isIpv4InCidr('2001:db8::1', '192.168.1.0/24')).toBe(false)
  })

  it('checks CIDR boundaries and IPv4-mapped peers', () => {
    const cidr = '192.168.1.0/24'
    expect(isIpv4InCidr('192.168.1.0', cidr)).toBe(true)
    expect(isIpv4InCidr('192.168.1.255', cidr)).toBe(true)
    expect(isIpv4InCidr('192.168.2.0', cidr)).toBe(false)
    expect(isIpv4InCidr('192.168.0.255', cidr)).toBe(false)
    expect(isIpv4InCidr('::ffff:c0a8:0205', cidr)).toBe(false)

    expect(isIpv4InCidr('192.168.1.42', '192.168.1.42/32')).toBe(true)
    expect(isIpv4InCidr('192.168.1.43', '192.168.1.42/32')).toBe(false)
  })

  it('rejects malformed IPv4 CIDR values', () => {
    for (const cidr of ['192.168.1.0/33', '192.168.1.0', '192.168.01.0/24']) {
      expect(() => isIpv4InCidr('192.168.1.20', cidr)).toThrow('IPv4 CIDR')
    }
  })

  it('defaults to loopback and requires HTTPS for LAN binding', () => {
    expect(resolveDevHttps({})).toEqual({})
    expect(() =>
      resolveDevHttps({
        INSPECTFLOW_DEV_HOST: '192.168.1.20',
        INSPECTFLOW_DEV_ALLOWED_CIDR: '192.168.1.0/24',
      }),
    ).toThrow('只能在 HTTPS 模式使用')
  })

  it('requires interface and subnet for LAN access', () => {
    expect(() =>
      resolveDevHttps({ INSPECTFLOW_DEV_HOST: '192.168.1.20' }),
    ).toThrow('INSPECTFLOW_DEV_ALLOWED_CIDR')
    expect(() =>
      resolveDevHttps({ INSPECTFLOW_DEV_ALLOWED_CIDR: '192.168.1.0/24' }),
    ).toThrow('INSPECTFLOW_DEV_HOST')
    expect(() =>
      resolveDevHttps({
        INSPECTFLOW_DEV_HOST: '0.0.0.0',
        INSPECTFLOW_DEV_ALLOWED_CIDR: '192.168.1.0/24',
      }),
    ).toThrow('網卡位址')
  })

  it('binds to and allows only the configured interface Host', () => {
    const config = resolveDevHttps({
      INSPECTFLOW_DEV_HTTPS_CERT: 'package.json',
      INSPECTFLOW_DEV_HTTPS_KEY: 'package.json',
      INSPECTFLOW_DEV_HOST: '192.168.1.20',
      INSPECTFLOW_DEV_ALLOWED_CIDR: '192.168.1.0/24',
    })

    expect(config.host).toBe('192.168.1.20')
    expect(config.allowedHosts).toEqual(['192.168.1.20'])
  })
})

describe('getRequestHost', () => {
  it('prefers :authority, falls back to host, else undefined', () => {
    expect(getRequestHost({ ':authority': 'a:1', host: 'b:2' })).toBe('a:1')
    expect(getRequestHost({ host: 'b:2' })).toBe('b:2')
    expect(getRequestHost({ ':authority': '' })).toBe('')
    expect(getRequestHost({})).toBeUndefined()
    expect(getRequestHost({ host: ['x', 'y'] })).toBeUndefined()
  })
})

// SUP-R25、SUP-AC22：正式建置排除 `draft: true` 的手冊檔，連原文都不進
// 前端套件。
describe('manualDraftPlugin', () => {
  it('只在檔頭標 draft: true 時視為草稿', () => {
    expect(isDraftManualSource('---\nslug: a\ndraft: true\n---\n內文')).toBe(
      true,
    )
    expect(isDraftManualSource('---\r\ndraft: true\r\n---\r\n內文')).toBe(true)
    expect(isDraftManualSource('---\nslug: a\ndraft: false\n---\n內文')).toBe(
      false,
    )
    expect(isDraftManualSource('---\nslug: a\n---\n內文\ndraft: true')).toBe(
      false,
    )
    expect(isDraftManualSource('內文\ndraft: true')).toBe(false)
  })

  it('只處理手冊內容目錄下的 ?raw 模組，其他一律放行', () => {
    const plugin = manualDraftPlugin()
    const load = plugin.load as (
      this: { addWatchFile: (file: string) => void },
      id: string,
    ) => unknown
    const context = { addWatchFile: () => undefined }
    expect(plugin.apply).toBe('build')
    expect(load.call(context, '/repo/frontend/src/App.tsx')).toBeNull()
    expect(
      load.call(context, '/repo/frontend/src/support/content/a.md'),
    ).toBeNull()
    expect(load.call(context, '/repo/frontend/src/other/a.md?raw')).toBeNull()
  })
})
