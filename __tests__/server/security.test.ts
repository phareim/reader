/** @jest-environment node */
/** Security regression tests covering Package A fixes. */
import { fakeD1, makeEvent, callHandler, mockFetch, SESSION_COOKIE } from '~/__tests__/mocks/nitro'
import img, { sniffRasterMime } from '~/server/api/img.get'
import csrf from '~/server/middleware/csrf'
import mcpConfig from '~/server/api/user/mcp-config.get'
import restFaded from '~/server/api/internal/rest-faded.post'
import { safeRedirectTarget, authLoginUrl } from '~/utils/authLogin'
import { isHttpUrl, isPrivateHostname } from '~/server/utils/safeUrl'

const signedInSession = () =>
  fakeD1((call) => (/FROM "session" WHERE token = \? AND expires_at > \?/.test(call.sql) ? { 1: 1 } : undefined))

describe('GET /api/img security', () => {
  let net: ReturnType<typeof mockFetch>
  let cached: Response | undefined
  beforeEach(() => {
    cached = undefined
    ;(globalThis as any).caches = {
      default: {
        match: async () => cached?.clone(),
        put: async (_req: Request, res: Response) => { cached = res.clone() },
      },
    }
  })
  afterEach(() => {
    net?.restore()
    delete (globalThis as any).caches
  })

  it('rejects image/svg+xml with 415 on direct/non-image requests, and redirects safely for <img> subresources without caching', async () => {
    net = mockFetch(() => new Response('<svg><script>alert(1)</script></svg>', {
      status: 200,
      headers: { 'content-type': 'image/svg+xml' },
    }))
    const direct = await callHandler(img, makeEvent({
      url: '/api/img?w=1080&u=https%3A%2F%2Fevil.example%2Fxss.svg',
      headers: SESSION_COOKIE,
      db: signedInSession(),
    }))
    expect(direct.body.status).toBe(415)
    expect(direct.body.headers.get('content-security-policy')).toContain('sandbox')
    expect(direct.body.headers.get('x-content-type-options')).toBe('nosniff')
    expect(cached).toBeUndefined()

    const sub = await callHandler(img, makeEvent({
      url: '/api/img?w=1080&u=https%3A%2F%2Fexample.com%2Fdiagram.svg',
      headers: { ...SESSION_COOKIE, 'sec-fetch-dest': 'image' },
      db: signedInSession(),
    }))
    expect(sub.body.status).toBe(302)
    expect(sub.body.headers.get('location')).toBe('https://example.com/diagram.svg')
    expect(cached).toBeUndefined()
  })

  it('omits sandbox CSP on raster image responses (Safari/WebKit compat) and strips it from cached hits', async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
    // Simulate a legacy edge-cached raster response carrying sandbox CSP
    cached = new Response(pngBytes, {
      status: 200,
      headers: {
        'content-type': 'image/png',
        'content-security-policy': "default-src 'none'; sandbox",
        'cache-control': 'public, max-age=31536000',
      },
    })
    net = mockFetch(() => undefined)
    const { body } = await callHandler(img, makeEvent({
      url: '/api/img?w=480&u=https%3A%2F%2Fexample.com%2Fcached.png',
      headers: SESSION_COOKIE,
      db: signedInSession(),
    }))
    expect(body.status).toBe(200)
    expect(body.headers.get('content-security-policy')).toBeNull()
    expect(body.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('sniffs raster magic bytes when upstream omits Content-Type (e.g. SMBC .webp)', async () => {
    const webpBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0])
    expect(sniffRasterMime(webpBytes)).toBe('image/webp')
    net = mockFetch(() => new Response(webpBytes, { status: 200 }))
    const { body } = await callHandler(img, makeEvent({
      url: '/api/img?w=1080&u=https%3A%2F%2Fsmbc-comics.com%2Fcomic.webp',
      headers: { ...SESSION_COOKIE, 'sec-fetch-dest': 'image' },
      db: signedInSession(),
    }))
    expect(body.status).toBe(200)
    expect(body.headers.get('content-type')).toBe('image/webp')
    expect(body.headers.get('content-security-policy')).toBeNull()
  })

  it('requires a valid session even when the edge cache already holds the image', async () => {
    cached = new Response(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=31536000' },
    })
    net = mockFetch(() => undefined)
    const { status } = await callHandler(img, makeEvent({
      url: '/api/img?w=480&u=https%3A%2F%2Fexample.com%2Fprivate.png',
      db: fakeD1(),
    }))
    expect(status).toBe(401)
  })

  it('never issues a 302 open redirect on top-level document navigations', async () => {
    net = mockFetch(() => new Response('<html>phish</html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    }))
    const { body } = await callHandler(img, makeEvent({
      url: '/api/img?w=1080&u=https%3A%2F%2Fevil.example%2Fphish',
      headers: { ...SESSION_COOKIE, 'sec-fetch-dest': 'document' },
      db: signedInSession(),
    }))
    expect(body.status).toBe(502)
    expect(body.headers.get('location')).toBeNull()
  })

  it('blocks private/loopback image targets with 400', async () => {
    net = mockFetch(() => undefined)
    const { status } = await callHandler(img, makeEvent({
      url: '/api/img?w=480&u=http%3A%2F%2F127.0.0.1%3A3003%2Fsecret',
      headers: SESSION_COOKIE,
      db: signedInSession(),
    }))
    expect(status).toBe(400)
    expect(net.calls).toHaveLength(0)
  })
})

describe('CSRF middleware', () => {
  it('blocks same-site sibling *.phareim.no browser POSTs', async () => {
    const { status } = await callHandler(csrf, makeEvent({
      method: 'POST',
      url: '/api/articles/mark-all-read',
      headers: {
        host: 'reader.phareim.no',
        origin: 'https://other.phareim.no',
        'sec-fetch-site': 'same-site',
      },
    }))
    expect(status).toBe(403)
  })

  it('blocks form-encoded simple POSTs even from same-origin', async () => {
    const { status } = await callHandler(csrf, makeEvent({
      method: 'POST',
      url: '/api/articles/1/save',
      headers: {
        host: 'reader.phareim.no',
        origin: 'https://reader.phareim.no',
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/x-www-form-urlencoded',
      },
    }))
    expect(status).toBe(415)
  })

  it('allows same-origin JSON POSTs and Worker service-binding POSTs without Origin/Sec-Fetch-Site', async () => {
    const sameOrigin = await callHandler(csrf, makeEvent({
      method: 'POST',
      url: '/api/articles/1/save',
      headers: {
        host: 'reader.phareim.no',
        origin: 'https://reader.phareim.no',
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
      },
    }))
    expect(sameOrigin.status).toBe(200)

    const serviceBinding = await callHandler(csrf, makeEvent({
      method: 'POST',
      url: '/api/auth/sign-out',
      headers: {
        host: 'reader.phareim.no',
        accept: 'application/json',
        cookie: 'session_token=abc',
      },
    }))
    expect(serviceBinding.status).toBe(200)
  })

  it('exempts /api/internal/* and X-MCP-Token callers', async () => {
    const internal = await callHandler(csrf, makeEvent({
      method: 'POST',
      url: '/api/internal/sync-stale',
      headers: { host: 'reader.phareim.no', origin: 'https://somewhere.example' },
    }))
    expect(internal.status).toBe(200)

    const mcp = await callHandler(csrf, makeEvent({
      method: 'POST',
      url: '/api/ingest',
      headers: { host: 'reader.phareim.no', 'x-mcp-token': 'tok' },
    }))
    expect(mcp.status).toBe(200)
  })
})

describe('GET /api/user/mcp-config', () => {
  it('never returns the plaintext mcp_token', async () => {
    const db = fakeD1((call) => {
      if (/FROM "session"/.test(call.sql)) return { id: 'u1', email: 'a@b.no', name: 'A' }
      if (/has_token/.test(call.sql)) return { has_token: 1, mcp_token_created_at: '2026-12-01' }
      return undefined
    })
    const { status, body } = await callHandler(mcpConfig, makeEvent({
      url: '/api/user/mcp-config?repoPath=/home/petter/github/reader',
      headers: SESSION_COOKIE,
      db,
    }))
    expect(status).toBe(200)
    expect(body.hasToken).toBe(true)
    expect(body.config.mcpServers['the-librarian'].env.MCP_TOKEN).toBe('<YOUR_MCP_TOKEN>')
  })
})

describe('POST /api/internal/rest-faded', () => {
  it('requires valid Bearer cronKey and exempts GoodRead and SavedArticle', async () => {
    const unauth = await callHandler(restFaded, makeEvent({
      method: 'POST',
      url: '/api/internal/rest-faded',
      config: { cronKey: 'secret123' },
      db: fakeD1(),
    }))
    expect(unauth.status).toBe(401)

    let capturedSql = ''
    const db = fakeD1((call) => {
      capturedSql = call.sql
      return { meta: { changes: 3 } }
    })
    const ok = await callHandler(restFaded, makeEvent({
      method: 'POST',
      url: '/api/internal/rest-faded',
      headers: { authorization: 'Bearer secret123' },
      config: { cronKey: 'secret123' },
      db,
    }))
    expect(ok.status).toBe(200)
    expect(ok.body).toEqual({ rested: 3, done: true })
    expect(capturedSql).toContain('FROM "GoodRead"')
    expect(capturedSql).toContain('FROM "SavedArticle"')
    expect(capturedSql).not.toContain('is_starred')
  })
})

describe('Redirect & URL safety', () => {
  it('rejects backslash and protocol-relative open redirects', () => {
    expect(safeRedirectTarget('/\\evil.com')).toBe('/')
    expect(safeRedirectTarget('//evil.com')).toBe('/')
    expect(safeRedirectTarget('https://evil.com/x')).toBe('/')
    expect(safeRedirectTarget('/shelf')).toBe('/shelf')
    expect(safeRedirectTarget('https://do.phareim.no/tasks')).toBe('https://do.phareim.no/tasks')
    expect(authLoginUrl('/\\evil.com', 'https://reader.phareim.no'))
      .toBe('https://auth.phareim.no/?redirect=https%3A%2F%2Freader.phareim.no%2F')
  })

  it('rejects javascript: URLs and private hosts', () => {
    expect(isHttpUrl('javascript:alert(1)')).toBe(false)
    expect(isHttpUrl('data:text/html,hi')).toBe(false)
    expect(isHttpUrl('https://example.com/a')).toBe(true)
    expect(isPrivateHostname('127.0.0.1')).toBe(true)
    expect(isPrivateHostname('169.254.169.254')).toBe(true)
    expect(isPrivateHostname('example.com')).toBe(false)
  })
})
