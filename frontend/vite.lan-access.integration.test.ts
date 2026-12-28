// @vitest-environment node

import http from 'node:http'
import net from 'node:net'

import { createServer, type Plugin } from 'vite'
import { describe, expect, it } from 'vitest'

import { createLanAccessPlugin } from './vite.config'

function httpStatus(
  address: string,
  port: number,
  hostHeader: string,
): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = http.get(
      {
        hostname: address,
        port,
        path: '/',
        headers: { host: hostHeader },
      },
      (response) => {
        response.resume()
        resolve(response.statusCode || 0)
      },
    )
    request.on('error', reject)
  })
}

function websocketStatus(
  address: string,
  port: number,
  hostHeader: string,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: address, port })
    let response = ''
    const timeout = setTimeout(() => {
      socket.destroy()
      reject(new Error('WebSocket handshake timed out'))
    }, 5000)

    socket.once('connect', () => {
      socket.write(
        `GET / HTTP/1.1\r\n` +
          `Host: ${hostHeader}\r\n` +
          'Connection: Upgrade\r\n' +
          'Upgrade: websocket\r\n' +
          'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n' +
          'Sec-WebSocket-Version: 13\r\n' +
          'Sec-WebSocket-Protocol: vite-hmr\r\n\r\n',
      )
    })
    socket.on('data', (chunk) => {
      response += chunk.toString('utf8')
      if (response.includes('\r\n\r\n')) {
        clearTimeout(timeout)
        const status = response.split('\r\n', 1)[0]
        socket.destroy()
        resolve(status)
      }
    })
    socket.on('error', (error) => {
      clearTimeout(timeout)
      reject(error)
    })
  })
}

type ListenResult =
  { ok: true; port: number } | { ok: false; code?: string; message: string }

function listenAt(
  server: http.Server,
  host: string,
  port: number,
): Promise<ListenResult> {
  return new Promise((resolve) => {
    const cleanup = () => {
      server.off('listening', onListening)
      server.off('error', onError)
    }
    const onListening = () => {
      cleanup()
      const address = server.address()
      if (!address || typeof address === 'string') {
        resolve({ ok: false, message: 'Server did not expose a TCP address' })
        return
      }
      resolve({ ok: true, port: address.port })
    }
    const onError = (error: NodeJS.ErrnoException) => {
      cleanup()
      resolve({ code: error.code, message: error.message, ok: false })
    }

    server.once('listening', onListening)
    server.once('error', onError)
    try {
      server.listen(port, host)
    } catch (error) {
      onError(error as NodeJS.ErrnoException)
    }
  })
}

function httpResponse(
  address: string,
  port: number,
  path: string,
  hostHeader: string,
): Promise<{
  status: number
  headers: http.IncomingHttpHeaders
  body: string
}> {
  return new Promise((resolve, reject) => {
    const request = http.get(
      {
        hostname: address,
        port,
        path,
        headers: { host: hostHeader },
      },
      (response) => {
        const chunks: Buffer[] = []
        response.on('data', (chunk: Buffer | string) => {
          chunks.push(Buffer.from(chunk))
        })
        response.on('end', () => {
          resolve({
            status: response.statusCode || 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          })
        })
      },
    )
    request.on('error', reject)
  })
}

function createLanServer(host: string, extraPlugins: Plugin[] = []) {
  return createServer({
    configFile: false,
    root: process.cwd(),
    logLevel: 'silent',
    plugins: [
      createLanAccessPlugin('127.0.0.1/32', '127.0.0.1'),
      ...extraPlugins,
    ],
    optimizeDeps: { noDiscovery: true, include: [] },
    server: {
      host,
      port: 0,
      strictPort: true,
      allowedHosts: ['127.0.0.1'],
    },
  })
}

async function listenViteAt(
  server: Awaited<ReturnType<typeof createServer>>,
  host: string,
): Promise<number> {
  const httpServer = server.httpServer
  if (!httpServer) {
    throw new Error('Vite did not create an HTTP server')
  }
  const result = await listenAt(httpServer, host, 0)
  if (!result.ok) {
    throw new Error(`Could not listen on ${host}: ${result.message}`)
  }
  return result.port
}

describe('Vite LAN HTTP and WebSocket access integration', () => {
  it('routes IPv4 requests to the listener bound to IPv4', async () => {
    const foreignServer = http.createServer((_request, response) => {
      response.statusCode = 400
      response.setHeader('x-test-owner', 'foreign-ipv4')
      response.end('foreign-ipv4-listener')
    })

    let viteRequestCount = 0
    let server: Awaited<ReturnType<typeof createServer>> | undefined
    try {
      server = await createLanServer('127.0.0.1', [
        {
          name: 'test-vite-listener-owner',
          configureServer(testServer) {
            testServer.middlewares.use((_request, response, next) => {
              viteRequestCount += 1
              response.setHeader('x-test-owner', 'vite-fixture')
              next()
            })
          },
        },
      ])
      const httpServer = server.httpServer
      if (!httpServer) {
        throw new Error('Vite did not create an HTTP server')
      }

      const port = await listenViteAt(server, '127.0.0.1')
      const foreignResult = await listenAt(foreignServer, '127.0.0.1', port)
      if (!foreignResult.ok) {
        // EADDRINUSE 表示專用端點已被佔用，
        // 仍確認受測 Vite listener 可回應，不視為跳過。
        expect(foreignResult.code).toBe('EADDRINUSE')
      }

      const response = await httpResponse(
        '127.0.0.1',
        port,
        '/',
        `127.0.0.1:${port}`,
      )
      const diagnostic = [
        `GET / Host 127.0.0.1:${port}`,
        `status=${response.status}`,
        `owner=${response.headers['x-test-owner']}`,
        `body=${response.body}`,
        `viteRequests=${viteRequestCount}`,
        `foreignBind=${foreignResult.ok ? 'success' : foreignResult.code}`,
      ].join('; ')
      expect(response.status, diagnostic).toBe(200)
      expect(viteRequestCount).toBe(1)
      expect(response.headers['x-test-owner']).toBe('vite-fixture')
    } finally {
      try {
        await server?.close()
      } finally {
        await new Promise<void>((resolve) => {
          if (!foreignServer.listening) {
            resolve()
            return
          }
          foreignServer.close(() => resolve())
        })
      }
    }
  })

  it('allows the configured peer and rejects other peers', async () => {
    const servers: Awaited<ReturnType<typeof createServer>>[] = []
    try {
      const ipv4Server = await createLanServer('127.0.0.1')
      servers.push(ipv4Server)
      const ipv4Port = await listenViteAt(ipv4Server, '127.0.0.1')

      const ipv6Server = await createLanServer('::1')
      servers.push(ipv6Server)
      const ipv6Port = await listenViteAt(ipv6Server, '::1')

      const allowedIpv4Host = `127.0.0.1:${ipv4Port}`
      const allowedIpv6Host = `127.0.0.1:${ipv6Port}`
      const deniedIpv4Host = `127.0.0.2:${ipv4Port}`

      expect(await httpStatus('127.0.0.1', ipv4Port, allowedIpv4Host)).toBe(
        200,
      )
      expect(await httpStatus('::1', ipv6Port, allowedIpv6Host)).toBe(403)
      expect(await httpStatus('127.0.0.1', ipv4Port, deniedIpv4Host)).toBe(403)

      expect(
        await websocketStatus('127.0.0.1', ipv4Port, allowedIpv4Host),
      ).toMatch(/^HTTP\/1\.1 101 /)
      expect(await websocketStatus('::1', ipv6Port, allowedIpv6Host)).toMatch(
        /^HTTP\/1\.1 403 /,
      )
      expect(
        await websocketStatus('127.0.0.1', ipv4Port, deniedIpv4Host),
      ).toMatch(/^HTTP\/1\.1 403 /)
    } finally {
      await Promise.all(servers.map((server) => server.close()))
    }
  }, 20000)
})
