import type {
  APIEnvelope,
  AnnualAlmanacSummary,
  Attachment,
  AuthSessionResponse,
  BatchSignItem,
  CategoryOption,
  CategoryRule,
  CategoryScope,
  ConfirmPairingResponse,
  CreateEntryPayload,
  CreateTransactionPayload,
  CreateWishPayload,
  CreditChannel,
  CuratorProfile,
  EntriesListResponse,
  ExchangeRatesResponse,
  GlobalSearchResponse,
  GlobalStats,
  InstallmentItem,
  InstallmentPlanDetail,
  InstallmentPlanSummary,
  LifeEntry,
  PresignUploadResponse,
  ResolveWishPayload,
  SiteConfig,
  SystemStatus,
  Transaction,
  TransactionSummary,
  TrustedDevice,
  UnifiedUploadResponse,
  UpdateEntryPayload,
  Wish,
  WishesListResponse,
} from '../types/api'
import { DEFAULT_HUB_URL } from './credentials'

export class ApiError extends Error {
  readonly code: number
  readonly status: number
  readonly isUnauthorized: boolean

  constructor(message: string, status = 0, code = 0) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.isUnauthorized = status === 401 || code === 401
  }
}

export function normalizeHubUrl(raw: string): string {
  const cleaned = raw.trim().replace(/\/+$/, '')
  return cleaned || DEFAULT_HUB_URL
}

export function isValidHubUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim())
    return (u.protocol === 'http:' || u.protocol === 'https:') && Boolean(u.hostname)
  } catch {
    return false
  }
}

export function buildOIDCLoginUrl(hubUrl: string, deviceName: string, platform = 'macos'): string | null {
  if (!isValidHubUrl(hubUrl)) return null
  const base = normalizeHubUrl(hubUrl)
  const url = new URL(`${base}/api/v1/auth/oidc/login`)
  url.searchParams.set('platform', platform)
  const cleanName = deviceName.trim()
  if (cleanName) {
    url.searchParams.set('device_name', cleanName)
  }
  return url.toString()
}

export function parsePairLink(raw: string): { hub: string; code: string } | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'looseleaf:') return null
    const host = (parsed.hostname || parsed.host || '').toLowerCase()
    const pathname = parsed.pathname.toLowerCase()
    const isOAuthCallback = host === 'auth' || pathname.startsWith('//auth') || pathname.startsWith('/auth')
    const isLegacyPair = host === 'pair' || pathname.startsWith('//pair') || pathname.startsWith('/pair')
    if (!isOAuthCallback && !isLegacyPair) return null
    const code = (parsed.searchParams.get('code') ?? parsed.searchParams.get('ticket') ?? '').trim()
    if (!code) return null
    const hub = (parsed.searchParams.get('hub') ?? '').trim()
    return { hub, code }
  } catch {
    return null
  }
}

export function resolveMediaUrl(rawUrl: string | null | undefined, hubUrl: string): string {
  const trimmed = (rawUrl ?? '').trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed
  }
  const base = normalizeHubUrl(hubUrl)
  const path = trimmed.startsWith('/') ? trimmed : `/${trimmed}`
  return `${base}${path}`
}

function buildApiUrl(base: string, path: string, query?: Record<string, string | number | boolean | undefined | null>): string {
  const normalizedBase = normalizeHubUrl(base)
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  if (!query) return `${normalizedBase}${normalizedPath}`
  const pairs: string[] = []
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === '') continue
    pairs.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
  }
  return pairs.length > 0 ? `${normalizedBase}${normalizedPath}?${pairs.join('&')}` : `${normalizedBase}${normalizedPath}`
}

const REQUEST_TIMEOUT_MS = 25_000
const UPLOAD_TIMEOUT_MS = 120_000

function linkAbortSignals(signals: AbortSignal[]): { signal: AbortSignal; cleanup: () => void } {
  const anyFn = (AbortSignal as unknown as { any?: (s: AbortSignal[]) => AbortSignal }).any
  if (typeof anyFn === 'function') {
    return { signal: anyFn.call(AbortSignal, signals), cleanup: () => {} }
  }
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  const attached: AbortSignal[] = []
  for (const s of signals) {
    if (s.aborted) {
      controller.abort()
      break
    }
    s.addEventListener('abort', onAbort, { once: true })
    attached.push(s)
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      for (const s of attached) {
        s.removeEventListener('abort', onAbort)
      }
    },
  }
}

export function deriveSyncCursor(
  headerCursor: string | null | undefined,
  items: { updated_at?: string | null; deleted_at?: string | null }[],
): string | null {
  if (headerCursor && headerCursor.trim()) {
    return headerCursor.trim()
  }
  let maxMs = 0
  for (const item of items) {
    for (const raw of [item.updated_at, item.deleted_at]) {
      if (!raw) continue
      const ms = Date.parse(raw)
      if (Number.isFinite(ms) && ms > maxMs) {
        maxMs = ms
      }
    }
  }
  return maxMs > 0 ? new Date(maxMs).toISOString() : null
}

export class ApiClient {
  private hubUrl = DEFAULT_HUB_URL
  private token = ''
  private onUnauthorized: (() => void) | null = null

  setConfig(hubUrl: string, token: string, onUnauthorized?: (() => void) | null) {
    this.hubUrl = normalizeHubUrl(hubUrl)
    this.token = token
    if (onUnauthorized !== undefined) {
      this.onUnauthorized = onUnauthorized
    }
  }

  getHubUrl(): string {
    return this.hubUrl
  }

  private async requestWithHeaders<T>(
    path: string,
    options: {
      method?: string
      query?: Record<string, string | number | boolean | undefined | null>
      body?: unknown
      skipAuthHeader?: boolean
      signal?: AbortSignal
      timeoutMs?: number
    } = {},
  ): Promise<{ data: T; headers: Headers }> {
    const url = buildApiUrl(this.hubUrl, path, options.query)
    const headers: Record<string, string> = {}
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json'
    }
    if (!options.skipAuthHeader && this.token) {
      headers['Authorization'] = `Bearer ${this.token}`
      headers['X-Device-Token'] = this.token
    }

    const timeoutController = new AbortController()
    const timer = setTimeout(() => timeoutController.abort(), options.timeoutMs ?? REQUEST_TIMEOUT_MS)
    const linked = options.signal
      ? linkAbortSignals([options.signal, timeoutController.signal])
      : { signal: timeoutController.signal, cleanup: () => {} }

    let response: Response
    try {
      response = await fetch(url, {
        method: options.method ?? 'GET',
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: linked.signal,
      })

      if (response.status === 401) {
        let msg = '设备凭据未授权或已失效，请重新登录'
        try {
          const env = (await response.json()) as APIEnvelope<unknown>
          if (env?.message) msg = env.message
        } catch {
          // ignore parse failure
        }
        if (!options.skipAuthHeader) {
          this.onUnauthorized?.()
        }
        throw new ApiError(msg, 401, 401)
      }

      let envelope: APIEnvelope<T>
      try {
        envelope = (await response.json()) as APIEnvelope<T>
      } catch {
        if (!response.ok) {
          throw new ApiError(`请求失败 (HTTP ${response.status})`, response.status, response.status)
        }
        throw new ApiError('响应数据解析失败', response.status, 0)
      }

      if (!response.ok || envelope.code >= 400 || envelope.data === null || envelope.data === undefined) {
        throw new ApiError(
          envelope.message || `请求失败 (HTTP ${response.status})`,
          response.status,
          envelope.code ?? response.status,
        )
      }

      return { data: envelope.data, headers: response.headers }
    } catch (err) {
      if (err instanceof ApiError) throw err
      if ((err as { name?: string })?.name === 'AbortError') {
        if (options.signal?.aborted) {
          throw new ApiError('请求已取消')
        }
        throw new ApiError('请求超时，请检查网络连接')
      }
      throw new ApiError(err instanceof Error ? err.message : '网络连接异常')
    } finally {
      clearTimeout(timer)
      linked.cleanup()
    }
  }

  private async request<T>(
    path: string,
    options: {
      method?: string
      query?: Record<string, string | number | boolean | undefined | null>
      body?: unknown
      skipAuthHeader?: boolean
      signal?: AbortSignal
      timeoutMs?: number
    } = {},
  ): Promise<T> {
    const res = await this.requestWithHeaders<T>(path, options)
    return res.data
  }

  fetchSystemStatus(): Promise<SystemStatus> {
    return this.request<SystemStatus>('/api/v1/system/status', { skipAuthHeader: true })
  }

  async exchangeOIDCCode(code: string, deviceName: string): Promise<ConfirmPairingResponse> {
    const payload = {
      code,
      ticket: code,
      device_name: deviceName,
      platform: 'macos',
      device_model: 'Mac',
    }
    try {
      return await this.request<ConfirmPairingResponse>('/api/v1/auth/oidc/exchange', {
        method: 'POST',
        body: payload,
        skipAuthHeader: true,
      })
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        return await this.request<ConfirmPairingResponse>('/api/v1/auth/pair/confirm', {
          method: 'POST',
          body: payload,
          skipAuthHeader: true,
        })
      }
      throw err
    }
  }

  fetchSession(): Promise<AuthSessionResponse> {
    return this.request('/api/v1/auth/session')
  }

  async logout(): Promise<void> {
    await this.request('/api/v1/auth/logout', { method: 'POST', body: {} })
  }

  fetchTrustedDevices(): Promise<TrustedDevice[]> {
    return this.request('/api/v1/auth/devices')
  }

  async updateDeviceName(id: string, name: string): Promise<TrustedDevice> {
    return this.request(`/api/v1/auth/devices/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: { name },
    })
  }

  async revokeDevice(id: string): Promise<void> {
    await this.request(`/api/v1/auth/devices/${encodeURIComponent(id)}`, { method: 'DELETE' })
  }

  fetchSiteConfig(): Promise<SiteConfig> {
    return this.request('/api/v1/config')
  }

  fetchCuratorProfile(): Promise<CuratorProfile> {
    return this.request('/api/v1/profile')
  }

  updateCuratorProfile(payload: Partial<CuratorProfile>): Promise<CuratorProfile> {
    return this.request('/api/v1/profile', { method: 'PUT', body: payload })
  }

  fetchGlobalStats(): Promise<GlobalStats> {
    return this.request('/api/v1/stats')
  }

  fetchAnnualAlmanac(year?: number): Promise<AnnualAlmanacSummary> {
    return this.request('/api/v1/almanac/summary', {
      query: year ? { year } : undefined,
    })
  }

  async fetchCategories(scope?: string): Promise<CategoryOption[]> {
    const raw = await this.request<{ items?: CategoryOption[] } | CategoryOption[]>('/api/v1/categories', {
      query: scope ? { scope } : undefined,
    })
    return Array.isArray(raw) ? raw : (raw.items ?? [])
  }

  async fetchCategoryDictionaries(): Promise<{
    items: CategoryOption[]
    byScope: { expense: string[]; income: string[]; payment: string[] }
  }> {
    const raw = await this.request<
      | {
          items?: CategoryOption[]
          by_scope?: { expense?: string[]; income?: string[]; payment?: string[] }
        }
      | CategoryOption[]
    >('/api/v1/categories')
    if (Array.isArray(raw)) {
      return {
        items: raw,
        byScope: {
          expense: raw.filter((c) => c.scope === 'expense').map((c) => c.name),
          income: raw.filter((c) => c.scope === 'income').map((c) => c.name),
          payment: raw.filter((c) => c.scope === 'payment').map((c) => c.name),
        },
      }
    }
    const items = raw.items ?? []
    const byScope = {
      expense: raw.by_scope?.expense?.length
        ? raw.by_scope.expense
        : items.filter((c) => c.scope === 'expense').map((c) => c.name),
      income: raw.by_scope?.income?.length
        ? raw.by_scope.income
        : items.filter((c) => c.scope === 'income').map((c) => c.name),
      payment: raw.by_scope?.payment?.length
        ? raw.by_scope.payment
        : items.filter((c) => c.scope === 'payment').map((c) => c.name),
    }
    return { items, byScope }
  }

  createCategoryOption(data: {
    scope: CategoryScope
    name: string
    group_name?: string
    keywords?: string
    sort_order?: number
  }): Promise<CategoryOption> {
    return this.request('/api/v1/categories', { method: 'POST', body: data })
  }

  updateCategoryOption(
    id: number,
    data: {
      name?: string
      group_name?: string
      keywords?: string
      sort_order?: number
      rename_records?: boolean
    },
  ): Promise<CategoryOption> {
    return this.request(`/api/v1/categories/${id}`, { method: 'PUT', body: data })
  }

  async deleteCategoryOption(id: number, migrateTo?: string): Promise<void> {
    await this.request(`/api/v1/categories/${id}`, {
      method: 'DELETE',
      query: migrateTo ? { migrate_to: migrateTo } : undefined,
    })
  }

  fetchCategoryRules(): Promise<CategoryRule[]> {
    return this.request('/api/v1/category-rules')
  }

  upsertCategoryRule(data: {
    tx_type: 'expense' | 'income'
    match_key?: string
    display_name: string
    category: string
    source?: 'learned' | 'manual'
  }): Promise<CategoryRule> {
    return this.request('/api/v1/category-rules', { method: 'PUT', body: data })
  }

  async deleteCategoryRule(id: number): Promise<void> {
    await this.request(`/api/v1/category-rules/${id}`, { method: 'DELETE' })
  }

  async signFilesBatch(keys: string[]): Promise<BatchSignItem[]> {
    if (!keys.length) return []
    const res = await this.request<{ items?: BatchSignItem[] }>('/api/v1/files/sign-batch', {
      method: 'POST',
      body: { keys },
    })
    return res.items ?? []
  }

  fetchOnThisDayEntries(): Promise<{ month: number; day: number; entries: LifeEntry[] }> {
    return this.request('/api/v1/entries/on-this-day')
  }

  searchGlobalArchive(query: string, limit = 25, signal?: AbortSignal): Promise<GlobalSearchResponse> {
    return this.request('/api/v1/search', { query: { q: query, limit }, signal })
  }

  fetchEntriesPage(page = 1, pageSize = 50): Promise<EntriesListResponse> {
    return this.request('/api/v1/entries', { query: { page, page_size: pageSize } })
  }

  async fetchEntriesSync(since?: string): Promise<{ items: LifeEntry[]; cursor: string | null }> {
    const collected: LifeEntry[] = []
    let page = 1
    const pageSize = 50
    let headerCursor: string | null = null
    while (page <= 40) {
      const { data: resp, headers } = await this.requestWithHeaders<EntriesListResponse>('/api/v1/entries', {
        query: {
          page,
          page_size: pageSize,
          since: since || undefined,
          include_deleted: since ? 'true' : undefined,
        },
      })
      if (page === 1) {
        headerCursor = headers.get('X-Sync-Cursor')
      }
      const list = resp.entries ?? []
      collected.push(...list)
      if (collected.length >= resp.total || list.length < pageSize) break
      page++
    }
    return {
      items: collected,
      cursor: deriveSyncCursor(headerCursor, collected),
    }
  }

  async fetchAllEntries(): Promise<LifeEntry[]> {
    const res = await this.fetchEntriesSync()
    return res.items
  }

  fetchEntry(id: number): Promise<LifeEntry> {
    return this.request(`/api/v1/entries/${id}`)
  }

  createEntry(payload: CreateEntryPayload): Promise<LifeEntry> {
    return this.request('/api/v1/entries', { method: 'POST', body: payload })
  }

  updateEntry(id: number, payload: UpdateEntryPayload): Promise<LifeEntry> {
    return this.request(`/api/v1/entries/${id}`, { method: 'PUT', body: payload })
  }

  async deleteEntry(id: number): Promise<void> {
    await this.request(`/api/v1/entries/${id}`, { method: 'DELETE' })
  }

  async fetchTransactionsSync(since?: string): Promise<{ items: Transaction[]; cursor: string | null }> {
    const collected: Transaction[] = []
    let offset = 0
    const limit = 200
    let headerCursor: string | null = null
    while (offset <= 10_000) {
      const { data: batch, headers } = await this.requestWithHeaders<Transaction[]>('/api/v1/transactions', {
        query: {
          limit,
          offset,
          since: since || undefined,
          include_deleted: since ? 'true' : undefined,
        },
      })
      if (offset === 0) {
        headerCursor = headers.get('X-Sync-Cursor')
      }
      collected.push(...batch)
      if (batch.length < limit) break
      offset += limit
    }
    return {
      items: collected,
      cursor: deriveSyncCursor(headerCursor, collected),
    }
  }

  async fetchAllTransactions(): Promise<Transaction[]> {
    const res = await this.fetchTransactionsSync()
    return res.items
  }

  fetchTransactionSummary(year: number, month: number, signal?: AbortSignal): Promise<TransactionSummary> {
    return this.request('/api/v1/transactions/summary', { query: { year, month }, signal })
  }

  fetchExchangeRates(refresh = false): Promise<ExchangeRatesResponse> {
    return this.request('/api/v1/exchange-rates', {
      query: refresh ? { refresh: 'true' } : undefined,
    })
  }

  createTransaction(payload: CreateTransactionPayload): Promise<Transaction> {
    return this.request('/api/v1/transactions', { method: 'POST', body: payload })
  }

  updateTransaction(id: number, payload: CreateTransactionPayload): Promise<Transaction> {
    return this.request(`/api/v1/transactions/${id}`, { method: 'PUT', body: payload })
  }

  async deleteTransaction(id: number): Promise<void> {
    await this.request(`/api/v1/transactions/${id}`, { method: 'DELETE' })
  }

  fetchCreditChannels(): Promise<CreditChannel[]> {
    return this.request('/api/v1/credit-channels')
  }

  createCreditChannel(data: {
    name: string
    repayment_day: number
    code?: string
    color?: string
  }): Promise<CreditChannel> {
    return this.request('/api/v1/credit-channels', { method: 'POST', body: data })
  }

  updateCreditChannel(id: number, data: Partial<CreditChannel>): Promise<CreditChannel> {
    return this.request(`/api/v1/credit-channels/${id}`, { method: 'PUT', body: data })
  }

  async deleteCreditChannel(id: number): Promise<void> {
    await this.request(`/api/v1/credit-channels/${id}`, { method: 'DELETE' })
  }

  fetchInstallmentPlans(status?: string): Promise<InstallmentPlanSummary[]> {
    return this.request('/api/v1/installment-plans', {
      query: status ? { status } : undefined,
    })
  }

  fetchInstallmentPlanDetail(id: number): Promise<InstallmentPlanDetail> {
    return this.request(`/api/v1/installment-plans/${id}`)
  }

  createInstallmentPlan(payload: {
    channel_code?: string
    title: string
    kind: 'expense'
    principal: number
    periods: number
    fee_mode: string
    fee_value: number
    first_due_date?: string
    repay_day?: number
    category_name?: string
    note?: string
  }): Promise<{ plan: InstallmentPlanSummary; items: InstallmentItem[] }> {
    return this.request('/api/v1/installment-plans', { method: 'POST', body: payload })
  }

  payInstallmentItem(
    itemId: number,
    payload: { paid_amount?: number; pay_account?: string; paid_at?: string } = {},
  ): Promise<{ item: InstallmentItem; plan_status: string }> {
    return this.request(`/api/v1/installment-items/${itemId}/pay`, { method: 'POST', body: payload })
  }

  unpayInstallmentItem(itemId: number): Promise<{ item: InstallmentItem; plan_status: string }> {
    return this.request(`/api/v1/installment-items/${itemId}/unpay`, { method: 'POST', body: {} })
  }

  async settleInstallmentPlan(
    planId: number,
    payload: { paid_amount: number; pay_account?: string; paid_at?: string },
  ): Promise<void> {
    await this.request(`/api/v1/installment-plans/${planId}/settle`, {
      method: 'POST',
      body: payload,
    })
  }

  async deleteInstallmentPlan(planId: number): Promise<void> {
    await this.request(`/api/v1/installment-plans/${planId}`, { method: 'DELETE' })
  }

  async fetchWishesSync(since?: string): Promise<{ items: Wish[]; cursor: string | null }> {
    const collected: Wish[] = []
    let page = 1
    const pageSize = 100
    let headerCursor: string | null = null
    while (page <= 20) {
      const { data: resp, headers } = await this.requestWithHeaders<WishesListResponse>('/api/v1/wishes', {
        query: {
          page,
          page_size: pageSize,
          since: since || undefined,
          include_deleted: since ? 'true' : undefined,
        },
      })
      if (page === 1) {
        headerCursor = headers.get('X-Sync-Cursor')
      }
      const list = resp.wishes ?? []
      collected.push(...list)
      if (collected.length >= resp.total || list.length < pageSize) break
      page++
    }
    return {
      items: collected,
      cursor: deriveSyncCursor(headerCursor, collected),
    }
  }

  async fetchAllWishes(): Promise<Wish[]> {
    const res = await this.fetchWishesSync()
    return res.items
  }

  createWish(payload: CreateWishPayload): Promise<Wish> {
    return this.request('/api/v1/wishes', { method: 'POST', body: payload })
  }

  updateWish(id: number, payload: CreateWishPayload): Promise<Wish> {
    return this.request(`/api/v1/wishes/${id}`, { method: 'PUT', body: payload })
  }

  resolveWish(id: number, payload: ResolveWishPayload): Promise<Wish> {
    return this.request(`/api/v1/wishes/${id}/resolve`, { method: 'POST', body: payload })
  }

  async deleteWish(id: number): Promise<void> {
    await this.request(`/api/v1/wishes/${id}`, { method: 'DELETE' })
  }

  async cleanupUploads(objectKeys: string[]): Promise<void> {
    const clean = objectKeys.filter((k) => Boolean(k && k.trim()))
    if (!clean.length) return
    try {
      await this.request('/api/v1/uploads/cleanup', {
        method: 'POST',
        body: { object_keys: clean },
      })
    } catch {
      // ignore cleanup failure
    }
  }

  /**
   * 统一图片上传：优先走 R2 预签名直传（presign -> PUT -> complete），未开启 R2 时自动回退 multipart /files/upload
   */
  async uploadImageFile(file: File): Promise<Attachment> {
    const dims = await readImageDimensions(file)
    try {
      const presigned = await this.request<PresignUploadResponse>('/api/v1/uploads/presign', {
        method: 'POST',
        body: {
          filename: file.name || 'image.png',
          content_type: file.type || 'image/jpeg',
          size: file.size,
        },
      })

      const putTimeout = new AbortController()
      const putTimer = setTimeout(() => putTimeout.abort(), UPLOAD_TIMEOUT_MS)
      let putResp: Response
      try {
        putResp = await fetch(presigned.upload_url, {
          method: 'PUT',
          headers: { 'Content-Type': file.type || 'application/octet-stream' },
          body: file,
          signal: putTimeout.signal,
        })
      } finally {
        clearTimeout(putTimer)
      }
      if (!putResp.ok) {
        throw new ApiError(`对象存储直传失败 (${putResp.status})`, putResp.status)
      }

      return await this.request<Attachment>('/api/v1/uploads/complete', {
        method: 'POST',
        timeoutMs: UPLOAD_TIMEOUT_MS,
        body: {
          upload_id: presigned.upload_id,
          object_key: presigned.object_key,
          original_filename: file.name || 'image.png',
          mime_type: file.type || 'image/jpeg',
          size: file.size,
          width: dims.width,
          height: dims.height,
        },
      })
    } catch (err) {
      if (err instanceof ApiError && err.isUnauthorized) {
        throw err
      }
      const form = new FormData()
      form.append('folder', 'entries')
      form.append('file', file, file.name || 'image.png')

      const headers: Record<string, string> = {}
      if (this.token) {
        headers['Authorization'] = `Bearer ${this.token}`
        headers['X-Device-Token'] = this.token
      }

      const uploadTimeout = new AbortController()
      const uploadTimer = setTimeout(() => uploadTimeout.abort(), UPLOAD_TIMEOUT_MS)
      let resp: Response
      try {
        resp = await fetch(buildApiUrl(this.hubUrl, '/api/v1/files/upload'), {
          method: 'POST',
          headers,
          body: form,
          signal: uploadTimeout.signal,
        })
      } catch (netErr) {
        throw new ApiError(netErr instanceof Error ? netErr.message : '网络连接异常')
      } finally {
        clearTimeout(uploadTimer)
      }

      if (resp.status === 401) {
        let msg = '设备凭据未授权或已失效，请重新登录'
        try {
          const env = (await resp.json()) as APIEnvelope<unknown>
          if (env?.message) msg = env.message
        } catch {
          // ignore parse failure
        }
        this.onUnauthorized?.()
        throw new ApiError(msg, 401, 401)
      }

      let env: APIEnvelope<UnifiedUploadResponse>
      try {
        env = (await resp.json()) as APIEnvelope<UnifiedUploadResponse>
      } catch {
        throw new ApiError(`上传失败 (HTTP ${resp.status})`, resp.status, resp.status)
      }

      if (!resp.ok || env.code >= 400 || !env.data) {
        throw new ApiError(env?.message || `上传失败 (${resp.status})`, resp.status, env?.code ?? resp.status)
      }
      return {
        id: env.data.attachment_id,
        object_key: env.data.object_key,
        url: env.data.url,
        thumbnail_url: env.data.thumbnail_url,
        original_filename: env.data.filename,
        mime_type: env.data.mime_type,
        size: env.data.size,
        width: env.data.width ?? dims.width,
        height: env.data.height ?? dims.height,
      }
    }
  }
}

function readImageDimensions(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined' || typeof URL === 'undefined' || !file.type.startsWith('image/')) {
      resolve({ width: 0, height: 0 })
      return
    }
    const objUrl = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(objUrl)
      resolve({ width: img.naturalWidth || 0, height: img.naturalHeight || 0 })
    }
    img.onerror = () => {
      URL.revokeObjectURL(objUrl)
      resolve({ width: 0, height: 0 })
    }
    img.src = objUrl
  })
}

export const api = new ApiClient()
