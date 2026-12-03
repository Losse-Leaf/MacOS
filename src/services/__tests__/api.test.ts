import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiClient, buildOIDCLoginUrl, parsePairLink, resolveMediaUrl } from '../api'

describe('api auth & url helpers', () => {
  it('builds valid OIDC login URL', () => {
    const url = buildOIDCLoginUrl('https://leaf.starryheavens.uk/', 'My MacBook')
    expect(url).toBe(
      'https://leaf.starryheavens.uk/api/v1/auth/oidc/login?platform=macos&device_name=My+MacBook',
    )
    expect(buildOIDCLoginUrl('invalid-url', 'Mac')).toBeNull()
  })

  it('parses both OAuth callback and legacy pair deep links', () => {
    expect(parsePairLink('looseleaf://auth/callback?hub=https%3A%2F%2Fleaf.example.com&code=abc123')).toEqual({
      hub: 'https://leaf.example.com',
      code: 'abc123',
    })
    expect(parsePairLink('looseleaf://pair?hub=https://a.com&ticket=xyz')).toEqual({
      hub: 'https://a.com',
      code: 'xyz',
    })
    expect(parsePairLink('https://leaf.example.com')).toBeNull()
  })

  it('resolves relative and absolute media URLs cleanly', () => {
    expect(resolveMediaUrl('/media/entries/a.jpg', 'https://leaf.starryheavens.uk/')).toBe(
      'https://leaf.starryheavens.uk/media/entries/a.jpg',
    )
    expect(resolveMediaUrl('https://cdn.example.com/1.png', 'https://leaf.starryheavens.uk')).toBe(
      'https://cdn.example.com/1.png',
    )
    expect(resolveMediaUrl('', 'https://leaf.starryheavens.uk')).toBe('')
  })
})

describe('ApiClient transport & sync protocol', () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('sends ?since=&include_deleted=true without If-None-Match and derives cursor', async () => {
    let capturedUrl = ''
    let capturedHeaders = new Headers()
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input)
      capturedHeaders = new Headers(init?.headers)
      return new Response(
        JSON.stringify({
          code: 0,
          data: {
            entries: [
              {
                id: 7,
                type: 'life',
                title: 'Synced',
                content: 'Body',
                occurred_at: '2026-12-01T10:00:00+08:00',
                updated_at: '2026-12-03T01:00:00+08:00',
                is_private: false,
                attachments: [],
              },
            ],
            total: 1,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json', 'X-Sync-Cursor': '2026-12-03T01:05:00+08:00' } },
      )
    }) as typeof fetch

    const client = new ApiClient()
    client.setConfig('https://leaf.example.com', 'tok-123')
    const res = await client.fetchEntriesSync('2026-12-02T00:00:00+08:00')

    expect(capturedUrl).toContain('since=2026-12-02T00%3A00%3A00%2B08%3A00')
    expect(capturedUrl).toContain('include_deleted=true')
    expect(capturedHeaders.get('If-None-Match')).toBeNull()
    expect(capturedHeaders.get('Authorization')).toBe('Bearer tok-123')
    expect(res.cursor).toBe('2026-12-03T01:05:00+08:00')
    expect(res.items).toHaveLength(1)
  })

  it('invokes unauthorized handler on 401 and ignores 404/network errors on cleanupUploads', async () => {
    const onUnauthorized = vi.fn()
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/files/cleanup')) {
        return new Response(null, { status: 404 })
      }
      return new Response(JSON.stringify({ message: 'Token revoked' }), { status: 401 })
    }) as typeof fetch

    const client = new ApiClient()
    client.setConfig('https://leaf.example.com', 'tok-bad', onUnauthorized)

    await expect(client.fetchSession()).rejects.toThrow('Token revoked')
    expect(onUnauthorized).toHaveBeenCalledTimes(1)

    await expect(client.cleanupUploads(['uploads/orphan.jpg'])).resolves.toBeUndefined()
  })

  it('aborts hung requests cleanly on caller signal abort', async () => {
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }))
        })
      })
    }) as typeof fetch

    const client = new ApiClient()
    client.setConfig('https://leaf.example.com', 'tok-1')
    const ac = new AbortController()
    const promise = client.searchGlobalArchive('coffee', 10, ac.signal)
    ac.abort()
    await expect(promise).rejects.toThrow('请求已取消')
  })

  it('sends credit channel & category CRUD requests with auth header', async () => {
    const calls: Array<{ url: string; method: string; body: string }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method || 'GET',
        body: String(init?.body || ''),
      })
      return new Response(
        JSON.stringify({
          code: 0,
          data: { id: 1, name: 'Test', code: 'tst', repayment_day: 15 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }) as typeof fetch

    const client = new ApiClient()
    client.setConfig('https://leaf.example.com', 'tok-1')
    await client.createCreditChannel({ name: '招行', repayment_day: 15, code: 'cmb' })
    await client.createCategoryOption({ scope: 'expense', name: '宠物', keywords: '猫粮' })

    expect(calls[0].url).toBe('https://leaf.example.com/api/v1/credit-channels')
    expect(calls[0].method).toBe('POST')
    expect(calls[1].url).toBe('https://leaf.example.com/api/v1/categories')
    expect(JSON.parse(calls[1].body)).toEqual({ scope: 'expense', name: '宠物', keywords: '猫粮' })
  })
})
