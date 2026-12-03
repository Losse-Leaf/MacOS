import { computed, reactive, shallowRef } from 'vue'
import { api, ApiError, normalizeHubUrl, parsePairLink, resolveMediaUrl } from '../services/api'
import {
  clearCredentials,
  DEFAULT_HUB_URL,
  getDeviceHostname,
  loadCredentials,
  saveCredentials,
  type StoredCredentials,
} from '../services/credentials'
import {
  clearOfflineStore,
  coalesceOutboxQueue,
  loadOutbox,
  loadSnapshot,
  pendingIdsByDomain,
  saveOutbox,
  saveSnapshot,
  type OfflineSnapshot,
  type OutboxEvent,
  type StagedMediaFile,
} from '../services/offlineStore'
import type {
  AnnualAlmanacSummary,
  Attachment,
  CategoryOption,
  CategoryRule,
  CategoryScope,
  CreateEntryPayload,
  CreateTransactionPayload,
  CreateWishPayload,
  CreditChannel,
  CuratorProfile,
  GlobalSearchResponse,
  GlobalStats,
  InstallmentPlanSummary,
  LifeEntry,
  SiteConfig,
  ThemeMode,
  Transaction,
  TransactionSummary,
  TrustedDevice,
  UpdateEntryPayload,
  Wish,
} from '../types/api'
import { DEFAULT_RATES_TO_CNY } from '../utils/currency'
import { beijingDateParts, normalizeCategory, parseOccurredDate } from '../utils/format'
import { runViewTransition } from '../utils/viewTransition'

export type AppSpace = 'overview' | 'journal' | 'ledger' | 'wishlist' | 'settings'
export type JournalFilter = 'all' | 'daily' | 'private' | 'on_this_day'
export type LedgerTab = 'transactions' | 'installments'
export type LedgerDisplayMode = 'grouped' | 'table'

const THEME_STORAGE_KEY = 'looseleaf_desktop_theme_v1'
const SIDEBAR_STORAGE_KEY = 'looseleaf_sidebar_collapsed'
const RATES_STORAGE_KEY = 'looseleaf_desktop_rates_v1'
const MEDIA_RESIGN_INTERVAL_MS = 45 * 60 * 1000
const DEFAULT_EXPENSE_CATS = ['餐饮', '交通', '购物', '居家', '订阅', '娱乐', '医疗', '学习', '其他']
const DEFAULT_INCOME_CATS = ['工资', '副业', '理财', '退款', '其他']
const DEFAULT_PAYMENTS = ['微信支付', '支付宝', '银行卡', '信用卡', '现金', '其他']
const HIDDEN_EXPENSE_CATS = new Set(['好物购置', '利息手续费'])

export interface ConfirmDialogRequest {
  title: string
  message: string
  confirmText: string
  cancelText?: string
  danger?: boolean
  onConfirm: () => Promise<void> | void
}

const initialYm = beijingDateParts()

export const appStore = reactive({
  booting: true,
  isPaired: false,
  isConfirmingCode: false,
  isLoading: false,
  isOnline: typeof navigator === 'undefined' ? true : navigator.onLine,
  isFlushingOutbox: false,
  outboxQueue: shallowRef<OutboxEvent[]>([]),
  hubUrl: DEFAULT_HUB_URL,
  deviceToken: '',
  deviceId: '',
  deviceName: '',
  accountSub: '',
  accountName: '',
  accountEmail: '',

  themeMode: 'system' as ThemeMode,
  activeSpace: 'overview' as AppSpace,
  sidebarCollapsed: false,
  journalFilter: 'all' as JournalFilter,
  ledgerTab: 'transactions' as LedgerTab,
  ledgerDisplayMode: 'grouped' as LedgerDisplayMode,

  selectedEntryId: null as number | null,
  hydratedRemoteEntry: null as LifeEntry | null,
  searchQuery: '',
  remoteSearchResult: null as GlobalSearchResponse | null,
  isSearchingRemote: false,
  editEntryToken: 0,

  entries: shallowRef<LifeEntry[]>([]),
  onThisDayEntries: shallowRef<LifeEntry[]>([]),
  transactions: shallowRef<Transaction[]>([]),
  selectedLedgerYear: initialYm.year,
  selectedLedgerMonth: initialYm.month,
  currentMonthSummary: {
    year: initialYm.year,
    month: initialYm.month,
    total_expense: 0,
    total_income: 0,
    balance: 0,
    category_breakdown: {},
    count: 0,
  } as TransactionSummary,
  transactionSummary: {
    year: initialYm.year,
    month: initialYm.month,
    total_expense: 0,
    total_income: 0,
    balance: 0,
    category_breakdown: {},
    count: 0,
  } as TransactionSummary,
  clockTick: 0,
  creditChannels: [] as CreditChannel[],
  installmentPlans: shallowRef<InstallmentPlanSummary[]>([]),
  wishes: shallowRef<Wish[]>([]),
  categoryItems: [] as CategoryOption[],
  categoryRules: shallowRef<CategoryRule[]>([]),
  expenseCategories: [...DEFAULT_EXPENSE_CATS],
  incomeCategories: [...DEFAULT_INCOME_CATS],
  paymentMethods: [...DEFAULT_PAYMENTS],
  exchangeRates: { ...DEFAULT_RATES_TO_CNY } as Record<string, number>,
  exchangeRatesUpdatedAt: '' as string,
  exchangeRatesSource: 'fallback' as string,
  isRefreshingRates: false,

  siteConfig: {
    site_name: '散页 · Loose-Leaf',
    site_subtitle: '',
    site_desc: '',
    curator_name: '',
    default_location: '',
    initialized: false,
  } as SiteConfig,
  profile: {
    name: '',
    title: '',
    bio: '',
    location: '',
    current_city: '',
    avatar_url: '',
    motto: '',
    manifesto: '',
  } as CuratorProfile,
  stats: {
    total_entries: 0,
    total_photos: 0,
    month_expense: 0,
    current_year: initialYm.year,
    current_month: initialYm.month,
  } as GlobalStats,
  almanac: null as AnnualAlmanacSummary | null,
  trustedDevices: shallowRef<TrustedDevice[]>([]),

  errorBanner: '' as string,
  toast: null as { message: string; isError: boolean } | null,

  showNewEntryModal: false,
  showGlobalSearch: false,
  lightboxState: null as { attachments: Attachment[]; index: number } | null,
  confirmRequest: null as ConfirmDialogRequest | null,
  transactionModal: { open: false, editing: null as Transaction | null },
  wishModal: { open: false, editing: null as Wish | null },
  resolveWishTarget: null as Wish | null,
  showOutboxModal: false,
  showCreditChannelsModal: false,
  showCategoryManagerModal: false,
})

let toastTimer: ReturnType<typeof setTimeout> | null = null
let pendingRefresh = false
let pendingRefreshSilent = true
let lastSyncedAt = 0
let mediaUrlsRefreshedAt = 0
let entriesCursor: string | null = null
let transactionsCursor: string | null = null
let wishesCursor: string | null = null
let summaryReqSeq = 0
let summaryAbortController: AbortController | null = null
let clockTimer: ReturnType<typeof setInterval> | null = null
let snapshotSaveTimer: ReturnType<typeof setTimeout> | null = null
let runtimeListenersBound = false
const redeemedCodes = new Set<string>()
const SYNC_LOOKBACK_MS = 120_000
let tempLocalIdSeq = -Math.floor(Date.now() % 1_000_000) - 100

function nextTempId(): number {
  tempLocalIdSeq -= 1
  return tempLocalIdSeq
}

function advanceCursor(prev: string | null, next: string | null): string | null {
  if (!next) return prev
  if (!prev) return next
  const prevMs = Date.parse(prev)
  const nextMs = Date.parse(next)
  if (Number.isFinite(prevMs) && Number.isFinite(nextMs)) {
    return nextMs >= prevMs ? next : prev
  }
  return next
}

function buildLookbackSince(cursor: string | null): string | undefined {
  if (!cursor) return undefined
  const ms = Date.parse(cursor)
  if (!Number.isFinite(ms)) return cursor
  return new Date(Math.max(0, ms - SYNC_LOOKBACK_MS)).toISOString()
}

function sortEntriesDesc(list: LifeEntry[]): LifeEntry[] {
  return [...list].sort((a, b) => {
    const cmp = parseOccurredDate(b.occurred_at).timestamp - parseOccurredDate(a.occurred_at).timestamp
    return cmp !== 0 ? cmp : b.id - a.id
  })
}

function sortTransactionsDesc(list: Transaction[]): Transaction[] {
  return [...list].sort((a, b) => {
    const cmp = parseOccurredDate(b.occurred_at).timestamp - parseOccurredDate(a.occurred_at).timestamp
    return cmp !== 0 ? cmp : b.id - a.id
  })
}

function sortWishesDesc(list: Wish[]): Wish[] {
  return [...list].sort((a, b) => {
    const ta = Date.parse(a.created_at || '') || 0
    const tb = Date.parse(b.created_at || '') || 0
    return tb !== ta ? tb - ta : b.id - a.id
  })
}

function mergeSyncedEntries(
  existing: LifeEntry[],
  delta: LifeEntry[],
  incremental: boolean,
  pendingIds: Set<number>,
): LifeEntry[] {
  const map = new Map<number, LifeEntry>()
  if (incremental) {
    for (const item of existing) map.set(item.id, item)
  } else {
    for (const item of existing) {
      if (item.id < 0 || pendingIds.has(item.id)) {
        map.set(item.id, item)
      }
    }
  }
  for (const item of delta) {
    if (pendingIds.has(item.id)) continue
    if (item.deleted_at) {
      map.delete(item.id)
    } else {
      map.set(item.id, item)
    }
  }
  return sortEntriesDesc(Array.from(map.values()))
}

function mergeSyncedTransactions(
  existing: Transaction[],
  delta: Transaction[],
  incremental: boolean,
  pendingIds: Set<number>,
): Transaction[] {
  const map = new Map<number, Transaction>()
  if (incremental) {
    for (const item of existing) map.set(item.id, item)
  } else {
    for (const item of existing) {
      if (item.id < 0 || pendingIds.has(item.id)) {
        map.set(item.id, item)
      }
    }
  }
  for (const item of delta) {
    if (pendingIds.has(item.id)) continue
    if (item.deleted_at) {
      map.delete(item.id)
    } else {
      map.set(item.id, item)
    }
  }
  return sortTransactionsDesc(Array.from(map.values()))
}

function mergeSyncedWishes(
  existing: Wish[],
  delta: Wish[],
  incremental: boolean,
  pendingIds: Set<number>,
): Wish[] {
  const map = new Map<number, Wish>()
  if (incremental) {
    for (const item of existing) map.set(item.id, item)
  } else {
    for (const item of existing) {
      if (item.id < 0 || pendingIds.has(item.id)) {
        map.set(item.id, item)
      }
    }
  }
  for (const item of delta) {
    if (pendingIds.has(item.id)) continue
    if (item.deleted_at) {
      map.delete(item.id)
    } else {
      map.set(item.id, item)
    }
  }
  return sortWishesDesc(Array.from(map.values()))
}

function buildSnapshotPayload(): OfflineSnapshot {
  return {
    version: 1,
    entries: appStore.entries,
    transactions: appStore.transactions,
    wishes: appStore.wishes,
    installmentPlans: appStore.installmentPlans,
    creditChannels: appStore.creditChannels,
    categories: {
      items: appStore.categoryItems,
      expense: appStore.expenseCategories,
      income: appStore.incomeCategories,
      payment: appStore.paymentMethods,
    },
    exchangeRates: {
      rates: appStore.exchangeRates,
      updated_at: appStore.exchangeRatesUpdatedAt,
      source: appStore.exchangeRatesSource,
    },
    profile: appStore.profile,
    siteConfig: appStore.siteConfig,
    stats: appStore.stats,
    cursors: {
      entries: entriesCursor,
      transactions: transactionsCursor,
      wishes: wishesCursor,
    },
    mediaUrlsRefreshedAt: mediaUrlsRefreshedAt || Date.now(),
    savedAt: Date.now(),
  }
}

function schedulePersistSnapshot(immediate = false) {
  if (snapshotSaveTimer) {
    clearTimeout(snapshotSaveTimer)
    snapshotSaveTimer = null
  }
  if (!appStore.isPaired) return
  if (immediate) {
    void saveSnapshot(buildSnapshotPayload())
    return
  }
  snapshotSaveTimer = setTimeout(() => {
    snapshotSaveTimer = null
    if (appStore.isPaired) {
      void saveSnapshot(buildSnapshotPayload())
    }
  }, 400)
}

function isLikelyOfflineError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true
  if (err instanceof ApiError) {
    if (err.isUnauthorized) return false
    // HTTP 4xx/5xx 表示服务可达，应直接将服务端校验错误呈现给用户
    if (err.status >= 400) return false
    return err.status === 0 && !err.message.includes('请求已取消')
  }
  return err instanceof TypeError
}

function reportSyncFailure(results: PromiseSettledResult<unknown>[], silent: boolean) {
  const firstFailure = results.find(
    (r): r is PromiseRejectedResult =>
      r.status === 'rejected' && !(r.reason instanceof ApiError && r.reason.isUnauthorized),
  )
  if (firstFailure) {
    const reason = firstFailure.reason
    const msg = reason instanceof Error ? reason.message : '部分数据同步失败，请检查网络连接'
    appStore.errorBanner = msg
    if (!silent) {
      showToast(msg, true)
    }
  } else {
    appStore.errorBanner = ''
    lastSyncedAt = Date.now()
  }
}

export function showToast(message: string, isError = false) {
  appStore.toast = { message, isError }
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    if (appStore.toast?.message === message) {
      appStore.toast = null
    }
  }, 3200)
}

export function setThemeMode(mode: ThemeMode) {
  appStore.themeMode = mode
  localStorage.setItem(THEME_STORAGE_KEY, mode)
  applyDocumentTheme(mode)
}

export function applyDocumentTheme(mode: ThemeMode) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (mode === 'system') {
    root.removeAttribute('data-theme')
  } else {
    root.setAttribute('data-theme', mode)
  }
}

export function toggleSidebar() {
  appStore.sidebarCollapsed = !appStore.sidebarCollapsed
  try {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, appStore.sidebarCollapsed ? '1' : '0')
  } catch {
    // ignore storage quota
  }
}

export const displayedStreamEntries = computed<LifeEntry[]>(() => {
  const filter = appStore.journalFilter
  const q = appStore.searchQuery.trim().toLowerCase()
  const base = filter === 'on_this_day' ? appStore.onThisDayEntries : appStore.entries

  return base.filter((entry) => {
    if (filter === 'daily') {
      if (entry.type !== 'life' || normalizeCategory(entry.category) !== 'daily') return false
    } else if (filter === 'private') {
      if (!entry.is_private) return false
    }

    if (!q) return true
    const haystack = `${entry.title}\n${entry.content}\n${entry.location ?? ''}`.toLowerCase()
    return haystack.includes(q)
  })
})

export const remoteOnlySearchEntries = computed<LifeEntry[]>(() => {
  const q = appStore.searchQuery.trim()
  if (!q || !appStore.remoteSearchResult?.entries?.length) return []
  const localIds = new Set(displayedStreamEntries.value.map((e) => e.id))
  return appStore.remoteSearchResult.entries.filter((e) => !localIds.has(e.id))
})

export const activeStreamEntry = computed<LifeEntry | null>(() => {
  const id = appStore.selectedEntryId
  if (!id) return null
  if (appStore.hydratedRemoteEntry?.id === id) {
    return appStore.hydratedRemoteEntry
  }
  return (
    appStore.entries.find((e) => e.id === id) ??
    appStore.onThisDayEntries.find((e) => e.id === id) ??
    appStore.remoteSearchResult?.entries.find((e) => e.id === id) ??
    null
  )
})

export const dailyEntriesCount = computed(
  () => appStore.entries.filter((e) => e.type === 'life' && normalizeCategory(e.category) === 'daily').length,
)

export const privateEntriesCount = computed(() => appStore.entries.filter((e) => e.is_private).length)

export const wantingWishesCount = computed(
  () =>
    appStore.wishes.filter((w) => {
      const s = (w.status || '').toLowerCase()
      return !s || s === 'wanting' || s === 'pending' || s === 'shelved'
    }).length,
)

export const activeInstallmentsCount = computed(
  () => appStore.installmentPlans.filter((p) => p.status === 'active').length,
)

let workspaceFocusHandler: (() => void) | null = null

export function setWorkspaceFocusHandler(fn: (() => void) | null) {
  workspaceFocusHandler = fn
}

export function mediaUrl(raw?: string | null): string {
  return resolveMediaUrl(raw, appStore.hubUrl)
}

export function selectSpace(
  space: AppSpace,
  options?: { journalFilter?: JournalFilter; ledgerTab?: LedgerTab; skipTransition?: boolean },
) {
  const spaceChanged = space !== appStore.activeSpace
  const apply = () => {
    if (spaceChanged) {
      appStore.searchQuery = ''
      appStore.remoteSearchResult = null
    }
    appStore.activeSpace = space
    if (options?.journalFilter) {
      appStore.journalFilter = options.journalFilter
    }
    if (options?.ledgerTab) {
      appStore.ledgerTab = options.ledgerTab
    }
    if (space === 'journal') {
      ensureJournalSelection()
    }
  }

  if (spaceChanged && !options?.skipTransition) {
    void runViewTransition(apply, () => {
      workspaceFocusHandler?.()
    })
  } else {
    apply()
  }
}

export function ensureJournalSelection() {
  const list = displayedStreamEntries.value
  if (!appStore.selectedEntryId || !list.some((e) => e.id === appStore.selectedEntryId)) {
    appStore.selectedEntryId = list[0]?.id ?? null
  }
}

export async function selectEntry(id: number, switchToJournal = false) {
  if (switchToJournal) {
    selectSpace('journal', { journalFilter: 'all' })
  }
  appStore.selectedEntryId = id
  appStore.hydratedRemoteEntry = null
  if (id > 0 && !appStore.entries.some((e) => e.id === id)) {
    try {
      const full = await api.fetchEntry(id)
      if (appStore.selectedEntryId === id) {
        appStore.hydratedRemoteEntry = full
      }
    } catch {
      // ignore hydration failure for remote hit
    }
  }
}

export async function setHubUrl(nextUrl: string) {
  const cleaned = normalizeHubUrl(nextUrl)
  const changed = cleaned !== appStore.hubUrl
  appStore.hubUrl = cleaned
  api.setConfig(cleaned, appStore.deviceToken, handleUnauthorized)
  await saveCredentials({
    device_token: appStore.deviceToken || undefined,
    device_id: appStore.deviceId || undefined,
    device_name: appStore.deviceName || undefined,
    account_sub: appStore.accountSub || undefined,
    account_name: appStore.accountName || undefined,
    account_email: appStore.accountEmail || undefined,
    hub_url: cleaned,
  })
  if (changed && appStore.isPaired) {
    await logoutLocalOnly('切换同步服务器已重置当前会话，请重新登录')
  }
}

function handleUnauthorized() {
  if (!appStore.isPaired) return
  void logoutLocalOnly('登录凭据已失效或在其他设备被吊销，请重新登录')
}

async function logoutLocalOnly(banner?: string) {
  appStore.deviceToken = ''
  appStore.deviceId = ''
  appStore.accountSub = ''
  appStore.accountName = ''
  appStore.accountEmail = ''
  appStore.isPaired = false
  appStore.entries = []
  appStore.onThisDayEntries = []
  appStore.transactions = []
  appStore.wishes = []
  appStore.installmentPlans = []
  appStore.trustedDevices = []
  appStore.outboxQueue = []
  appStore.selectedEntryId = null
  appStore.hydratedRemoteEntry = null
  entriesCursor = null
  transactionsCursor = null
  wishesCursor = null
  mediaUrlsRefreshedAt = 0
  if (snapshotSaveTimer) {
    clearTimeout(snapshotSaveTimer)
    snapshotSaveTimer = null
  }
  appStore.errorBanner = banner ?? ''
  api.setConfig(appStore.hubUrl, '', handleUnauthorized)
  await Promise.all([clearCredentials(), clearOfflineStore()])
}

export async function logout() {
  try {
    await api.logout()
  } catch (err) {
    if (!(err instanceof ApiError && err.status >= 400 && err.status < 500)) {
      // allow local logout
    }
  }
  await logoutLocalOnly()
  showToast('已退出登录并清除本机凭据')
}

async function hydrateOfflineState() {
  try {
    const [snap, outbox] = await Promise.all([loadSnapshot(), loadOutbox()])
    appStore.outboxQueue = outbox
    if (!snap) return
    appStore.entries = snap.entries ?? []
    appStore.transactions = snap.transactions ?? []
    appStore.wishes = snap.wishes ?? []
    appStore.installmentPlans = snap.installmentPlans ?? []
    appStore.creditChannels = snap.creditChannels ?? []
    if (snap.categories) {
      if (snap.categories.items?.length) appStore.categoryItems = snap.categories.items
      if (snap.categories.expense?.length) appStore.expenseCategories = snap.categories.expense
      if (snap.categories.income?.length) appStore.incomeCategories = snap.categories.income
      if (snap.categories.payment?.length) appStore.paymentMethods = snap.categories.payment
    }
    if (snap.exchangeRates?.rates) {
      appStore.exchangeRates = { ...DEFAULT_RATES_TO_CNY, ...snap.exchangeRates.rates, CNY: 1.0 }
      appStore.exchangeRatesUpdatedAt = snap.exchangeRates.updated_at || ''
      appStore.exchangeRatesSource = snap.exchangeRates.source || 'cache'
    }
    if (snap.profile) appStore.profile = snap.profile
    if (snap.siteConfig) appStore.siteConfig = snap.siteConfig
    if (snap.stats) appStore.stats = snap.stats
    entriesCursor = snap.cursors?.entries ?? null
    transactionsCursor = snap.cursors?.transactions ?? null
    wishesCursor = snap.cursors?.wishes ?? null
    mediaUrlsRefreshedAt = snap.mediaUrlsRefreshedAt || 0
  } catch {
    // ignore corrupted offline cache
  }
}

export async function refreshExpiredMediaUrls(force = false) {
  if (!appStore.isPaired) return
  if (!force && mediaUrlsRefreshedAt > 0 && Date.now() - mediaUrlsRefreshedAt < MEDIA_RESIGN_INTERVAL_MS) {
    return
  }
  const keySet = new Set<string>()
  for (const e of appStore.entries) {
    for (const a of e.attachments ?? []) {
      if (a.object_key) keySet.add(a.object_key)
    }
  }
  for (const w of appStore.wishes) {
    for (const a of w.attachments ?? []) {
      if (a.object_key) keySet.add(a.object_key)
    }
  }
  const keys = Array.from(keySet)
  if (!keys.length) {
    mediaUrlsRefreshedAt = Date.now()
    return
  }

  const signedMap = new Map<string, { url: string; thumbnail_url?: string }>()
  for (let i = 0; i < keys.length; i += 50) {
    const chunk = keys.slice(i, i + 50)
    try {
      const items = await api.signFilesBatch(chunk)
      for (const item of items) {
        if (item.object_key && item.url) {
          signedMap.set(item.object_key, { url: item.url, thumbnail_url: item.thumbnail_url })
        }
      }
    } catch {
      return
    }
  }

  if (signedMap.size > 0) {
    const patchAttachments = (atts: Attachment[]): Attachment[] =>
      atts.map((a) => {
        const refreshed = signedMap.get(a.object_key)
        return refreshed
          ? {
              ...a,
              url: refreshed.url,
              thumbnail_url: refreshed.thumbnail_url ?? a.thumbnail_url,
            }
          : a
      })

    appStore.entries = appStore.entries.map((e) =>
      e.attachments?.length ? { ...e, attachments: patchAttachments(e.attachments) } : e,
    )
    appStore.wishes = appStore.wishes.map((w) =>
      w.attachments?.length ? { ...w, attachments: patchAttachments(w.attachments) } : w,
    )
  }
  mediaUrlsRefreshedAt = Date.now()
  schedulePersistSnapshot()
}

export async function bootstrapApp() {
  const savedTheme = localStorage.getItem(THEME_STORAGE_KEY) as ThemeMode | null
  if (savedTheme === 'light' || savedTheme === 'dark' || savedTheme === 'system') {
    appStore.themeMode = savedTheme
  }
  applyDocumentTheme(appStore.themeMode)

  try {
    appStore.sidebarCollapsed = localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1'
  } catch {
    appStore.sidebarCollapsed = false
  }

  try {
    const cachedRatesRaw = localStorage.getItem(RATES_STORAGE_KEY)
    if (cachedRatesRaw) {
      const parsed = JSON.parse(cachedRatesRaw) as {
        rates?: Record<string, number>
        updated_at?: string
        source?: string
      }
      if (parsed?.rates && typeof parsed.rates === 'object') {
        appStore.exchangeRates = { ...DEFAULT_RATES_TO_CNY, ...parsed.rates, CNY: 1.0 }
        appStore.exchangeRatesUpdatedAt = parsed.updated_at ?? ''
        appStore.exchangeRatesSource = parsed.source ?? 'cache'
      }
    }
  } catch {
    // ignore corrupted local rate cache
  }

  const creds = await loadCredentials()
  appStore.hubUrl = normalizeHubUrl(creds.hub_url || DEFAULT_HUB_URL)
  appStore.deviceToken = creds.device_token?.trim() ?? ''
  appStore.deviceId = creds.device_id ?? ''
  appStore.deviceName = creds.device_name ?? ''
  appStore.accountSub = creds.account_sub ?? ''
  appStore.accountName = creds.account_name ?? ''
  appStore.accountEmail = creds.account_email ?? ''

  api.setConfig(appStore.hubUrl, appStore.deviceToken, handleUnauthorized)

  if (appStore.deviceToken) {
    appStore.isPaired = true
    await hydrateOfflineState()
  }

  await setupDeepLinkBridge()
  if (!runtimeListenersBound && typeof window !== 'undefined') {
    runtimeListenersBound = true
    window.addEventListener('online', () => {
      appStore.isOnline = true
      if (appStore.isPaired) {
        void flushOutbox().then(() => refreshAll(true))
      }
    })
    window.addEventListener('offline', () => {
      appStore.isOnline = false
    })
    window.addEventListener('focus', () => {
      if (
        appStore.isPaired &&
        appStore.isOnline &&
        appStore.outboxQueue.some((e) => !e.needsAttention)
      ) {
        void flushOutbox()
      }
    })
    if (clockTimer) clearInterval(clockTimer)
    clockTimer = setInterval(() => {
      appStore.clockTick += 1
    }, 60_000)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        appStore.clockTick += 1
      }
    })
  }
  appStore.booting = false

  if (appStore.isPaired) {
    if (appStore.entries.length > 0 || appStore.wishes.length > 0) {
      void refreshExpiredMediaUrls(false)
    }
    void Promise.all([
      refreshSessionSilent(),
      flushOutbox().then(() => refreshAll(true)),
    ])
  }
}

async function setupDeepLinkBridge() {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return
  try {
    const { listen } = await import('@tauri-apps/api/event')
    const { invoke } = await import('@tauri-apps/api/core')
    await listen<string[]>('deep-link-url', (event) => {
      for (const raw of event.payload ?? []) {
        void handleIncomingDeepLink(raw)
      }
    })
    const pending = await invoke<string[]>('get_pending_deep_links')
    for (const raw of pending) {
      void handleIncomingDeepLink(raw)
    }
  } catch {
    // browser preview
  }
}

export async function handleIncomingDeepLink(rawUrl: string) {
  const pair = parsePairLink(rawUrl)
  if (pair) {
    if (redeemedCodes.has(pair.code) || appStore.isConfirmingCode) return
    await redeemAuthCode(pair.code, pair.hub || undefined)
    return
  }
  try {
    const u = new URL(rawUrl)
    if (u.protocol === 'looseleaf:' && u.hostname === 'entry') {
      const id = Number(u.pathname.replace(/\//g, ''))
      if (Number.isInteger(id) && id > 0) {
        await selectEntry(id, true)
      }
    }
  } catch {
    // ignore malformed url
  }
}

export async function redeemAuthCode(rawCodeOrLink: string, hubOverride?: string) {
  const parsed = parsePairLink(rawCodeOrLink)
  const code = (parsed?.code ?? rawCodeOrLink).trim()
  const hub = parsed?.hub || hubOverride || appStore.hubUrl
  if (!code) {
    throw new Error('请输入有效的授权码或回调链接')
  }

  appStore.isConfirmingCode = true
  appStore.errorBanner = ''
  try {
    if (hub && normalizeHubUrl(hub) !== appStore.hubUrl) {
      appStore.hubUrl = normalizeHubUrl(hub)
    }
    api.setConfig(appStore.hubUrl, '', handleUnauthorized)
    const hostName = await getDeviceHostname()
    const resp = await api.exchangeOIDCCode(code, `${hostName} · macOS`)
    redeemedCodes.add(code)

    const resolvedHub = normalizeHubUrl(resp.hub_url || appStore.hubUrl)
    const token = (resp.access_token || resp.device_token || '').trim()
    const sessionId = (resp.session_id || resp.device_id || '').trim()

    appStore.hubUrl = resolvedHub
    appStore.deviceToken = token
    appStore.deviceId = sessionId
    appStore.deviceName = resp.device_name
    appStore.accountSub = resp.account?.sub ?? ''
    appStore.accountName = resp.account?.name ?? ''
    appStore.accountEmail = resp.account?.email ?? ''
    appStore.isPaired = Boolean(token)

    const payload: StoredCredentials = {
      device_token: token,
      device_id: sessionId,
      device_name: resp.device_name,
      account_sub: resp.account?.sub ?? undefined,
      account_name: resp.account?.name ?? undefined,
      account_email: resp.account?.email ?? undefined,
      hub_url: resolvedHub,
    }
    await saveCredentials(payload)
    api.setConfig(resolvedHub, token, handleUnauthorized)

    const label = appStore.accountName || appStore.accountEmail || '主理人'
    showToast(`欢迎回来，${label}`)
    await refreshAll()
  } finally {
    appStore.isConfirmingCode = false
  }
}

async function refreshSessionSilent() {
  try {
    const sess = await api.fetchSession()
    if (sess.account) {
      appStore.accountSub = sess.account.sub ?? appStore.accountSub
      appStore.accountName = sess.account.name ?? appStore.accountName
      appStore.accountEmail = sess.account.email ?? appStore.accountEmail
    }
    if (sess.session_id || sess.device_id) {
      appStore.deviceId = sess.session_id || sess.device_id || appStore.deviceId
    }
  } catch {
    // keep prior profile
  }
}

export async function refreshAll(silent = false) {
  if (!appStore.isPaired) return
  if (appStore.isLoading) {
    pendingRefresh = true
    pendingRefreshSilent = pendingRefreshSilent && silent
    return
  }
  appStore.isLoading = true
  try {
    const nowYm = beijingDateParts()
    const entriesSince = buildLookbackSince(entriesCursor)
    const txSince = buildLookbackSince(transactionsCursor)
    const wishesSince = buildLookbackSince(wishesCursor)
    const sameMonth =
      appStore.selectedLedgerYear === nowYm.year && appStore.selectedLedgerMonth === nowYm.month
    const pending = pendingIdsByDomain(appStore.outboxQueue)

    // 第 1 批：核心三域内容（散页 / 账本 / 心愿），优先落地渲染
    const [entriesRes, txRes, summaryRes, currentSummaryRes, wishesRes] = await Promise.allSettled([
      api.fetchEntriesSync(entriesSince),
      api.fetchTransactionsSync(txSince),
      api.fetchTransactionSummary(appStore.selectedLedgerYear, appStore.selectedLedgerMonth),
      sameMonth ? Promise.resolve(null) : api.fetchTransactionSummary(nowYm.year, nowYm.month),
      api.fetchWishesSync(wishesSince),
    ])

    if (entriesRes.status === 'fulfilled') {
      appStore.entries = mergeSyncedEntries(
        appStore.entries,
        entriesRes.value.items,
        Boolean(entriesSince),
        pending.entries,
      )
      entriesCursor = advanceCursor(entriesCursor, entriesRes.value.cursor)
      if (!entriesSince) {
        mediaUrlsRefreshedAt = Date.now()
      }
    }
    if (txRes.status === 'fulfilled') {
      appStore.transactions = mergeSyncedTransactions(
        appStore.transactions,
        txRes.value.items,
        Boolean(txSince),
        pending.transactions,
      )
      transactionsCursor = advanceCursor(transactionsCursor, txRes.value.cursor)
    }
    if (summaryRes.status === 'fulfilled') {
      appStore.transactionSummary = summaryRes.value
      if (sameMonth) {
        appStore.currentMonthSummary = summaryRes.value
      }
    }
    if (currentSummaryRes.status === 'fulfilled' && currentSummaryRes.value) {
      appStore.currentMonthSummary = currentSummaryRes.value
    }
    if (wishesRes.status === 'fulfilled') {
      appStore.wishes = mergeSyncedWishes(
        appStore.wishes,
        wishesRes.value.items,
        Boolean(wishesSince),
        pending.wishes,
      )
      wishesCursor = advanceCursor(wishesCursor, wishesRes.value.cursor)
    }

    if (appStore.activeSpace === 'journal') {
      ensureJournalSelection()
    }

    // 第 2 批：站点配置、档案、统计与参考字典
    const [
      cfgRes,
      profRes,
      statsRes,
      catsRes,
      otdRes,
      channelsRes,
      plansRes,
      ratesRes,
      almanacRes,
    ] = await Promise.allSettled([
      api.fetchSiteConfig(),
      api.fetchCuratorProfile(),
      api.fetchGlobalStats(),
      api.fetchCategoryDictionaries(),
      api.fetchOnThisDayEntries(),
      api.fetchCreditChannels(),
      api.fetchInstallmentPlans(),
      api.fetchExchangeRates(),
      api.fetchAnnualAlmanac(nowYm.year),
    ])

    if (cfgRes.status === 'fulfilled') appStore.siteConfig = cfgRes.value
    if (profRes.status === 'fulfilled') appStore.profile = profRes.value
    if (statsRes.status === 'fulfilled') appStore.stats = statsRes.value
    if (catsRes.status === 'fulfilled') {
      const { items, byScope } = catsRes.value
      appStore.categoryItems = items.filter(
        (it) => !(it.scope === 'expense' && HIDDEN_EXPENSE_CATS.has(it.name)),
      )
      const cleanExpense = byScope.expense.filter((name) => !HIDDEN_EXPENSE_CATS.has(name))
      if (cleanExpense.length) appStore.expenseCategories = cleanExpense
      if (byScope.income.length) appStore.incomeCategories = byScope.income
      if (byScope.payment.length) appStore.paymentMethods = byScope.payment
    }
    if (otdRes.status === 'fulfilled') {
      appStore.onThisDayEntries = otdRes.value.entries ?? []
    }
    if (channelsRes.status === 'fulfilled') {
      appStore.creditChannels = channelsRes.value
    }
    if (plansRes.status === 'fulfilled') {
      appStore.installmentPlans = plansRes.value
    }
    if (almanacRes.status === 'fulfilled') {
      appStore.almanac = almanacRes.value
    }
    if (ratesRes.status === 'fulfilled' && ratesRes.value?.rates) {
      appStore.exchangeRates = { ...DEFAULT_RATES_TO_CNY, ...ratesRes.value.rates, CNY: 1.0 }
      appStore.exchangeRatesUpdatedAt = ratesRes.value.updated_at ?? ''
      appStore.exchangeRatesSource = ratesRes.value.source ?? 'live'
      try {
        localStorage.setItem(
          RATES_STORAGE_KEY,
          JSON.stringify({
            rates: appStore.exchangeRates,
            updated_at: appStore.exchangeRatesUpdatedAt,
            source: appStore.exchangeRatesSource,
          }),
        )
      } catch {
        // ignore storage quota error
      }
    }

    schedulePersistSnapshot()

    reportSyncFailure(
      [
        cfgRes,
        profRes,
        statsRes,
        catsRes,
        entriesRes,
        otdRes,
        txRes,
        summaryRes,
        currentSummaryRes,
        channelsRes,
        plansRes,
        wishesRes,
        ratesRes,
        almanacRes,
      ],
      silent,
    )
  } catch (err) {
    const msg = err instanceof Error ? err.message : '同步失败'
    appStore.errorBanner = msg
    if (!silent) {
      showToast(msg, true)
    }
  } finally {
    appStore.isLoading = false
    if (pendingRefresh) {
      const nextSilent = pendingRefreshSilent
      pendingRefresh = false
      pendingRefreshSilent = true
      if (appStore.isPaired) {
        void refreshAll(nextSilent)
      }
    }
  }
}

export async function refreshEntriesDomain(silent = true) {
  if (!appStore.isPaired) return
  const pending = pendingIdsByDomain(appStore.outboxQueue)
  const since = buildLookbackSince(entriesCursor)
  const [entriesRes, statsRes, otdRes] = await Promise.allSettled([
    api.fetchEntriesSync(since),
    api.fetchGlobalStats(),
    api.fetchOnThisDayEntries(),
  ])
  if (entriesRes.status === 'fulfilled') {
    appStore.entries = mergeSyncedEntries(
      appStore.entries,
      entriesRes.value.items,
      Boolean(since),
      pending.entries,
    )
    entriesCursor = advanceCursor(entriesCursor, entriesRes.value.cursor)
    if (!since) {
      mediaUrlsRefreshedAt = Date.now()
    } else {
      void refreshExpiredMediaUrls(false)
    }
    schedulePersistSnapshot()
  }
  if (statsRes.status === 'fulfilled') appStore.stats = statsRes.value
  if (otdRes.status === 'fulfilled') appStore.onThisDayEntries = otdRes.value.entries ?? []
  if (appStore.activeSpace === 'journal') {
    ensureJournalSelection()
  }
  reportSyncFailure([entriesRes, statsRes, otdRes], silent)
}

export async function refreshLedgerDomain(silent = true) {
  if (!appStore.isPaired) return
  const pending = pendingIdsByDomain(appStore.outboxQueue)
  const nowYm = beijingDateParts()
  const since = buildLookbackSince(transactionsCursor)
  const sameMonth =
    appStore.selectedLedgerYear === nowYm.year && appStore.selectedLedgerMonth === nowYm.month
  const [txRes, summaryRes, currentSummaryRes, statsRes] = await Promise.allSettled([
    api.fetchTransactionsSync(since),
    api.fetchTransactionSummary(appStore.selectedLedgerYear, appStore.selectedLedgerMonth),
    sameMonth ? Promise.resolve(null) : api.fetchTransactionSummary(nowYm.year, nowYm.month),
    api.fetchGlobalStats(),
  ])
  if (txRes.status === 'fulfilled') {
    appStore.transactions = mergeSyncedTransactions(
      appStore.transactions,
      txRes.value.items,
      Boolean(since),
      pending.transactions,
    )
    transactionsCursor = advanceCursor(transactionsCursor, txRes.value.cursor)
    schedulePersistSnapshot()
  }
  if (summaryRes.status === 'fulfilled') {
    appStore.transactionSummary = summaryRes.value
    if (sameMonth) appStore.currentMonthSummary = summaryRes.value
  }
  if (currentSummaryRes.status === 'fulfilled' && currentSummaryRes.value) {
    appStore.currentMonthSummary = currentSummaryRes.value
  }
  if (statsRes.status === 'fulfilled') appStore.stats = statsRes.value
  reportSyncFailure([txRes, summaryRes, currentSummaryRes, statsRes], silent)
}

export async function refreshInstallmentsDomain(silent = true) {
  if (!appStore.isPaired) return
  const [plansRes, channelsRes] = await Promise.allSettled([
    api.fetchInstallmentPlans(),
    api.fetchCreditChannels(),
  ])
  if (plansRes.status === 'fulfilled') appStore.installmentPlans = plansRes.value
  if (channelsRes.status === 'fulfilled') appStore.creditChannels = channelsRes.value
  schedulePersistSnapshot()
  await refreshLedgerDomain(silent)
  reportSyncFailure([plansRes, channelsRes], silent)
}

export async function refreshWishesDomain(
  silent = true,
  options?: { withLedger?: boolean; withEntries?: boolean },
) {
  if (!appStore.isPaired) return
  const pending = pendingIdsByDomain(appStore.outboxQueue)
  const since = buildLookbackSince(wishesCursor)
  const [wishesRes] = await Promise.allSettled([api.fetchWishesSync(since)])
  if (wishesRes.status === 'fulfilled') {
    appStore.wishes = mergeSyncedWishes(
      appStore.wishes,
      wishesRes.value.items,
      Boolean(since),
      pending.wishes,
    )
    wishesCursor = advanceCursor(wishesCursor, wishesRes.value.cursor)
    schedulePersistSnapshot()
  }
  if (options?.withEntries) {
    await refreshEntriesDomain(silent)
  }
  if (options?.withLedger) {
    await refreshLedgerDomain(silent)
  }
  reportSyncFailure([wishesRes], silent)
}

// ── 离线优先 CUD 与 Outbox 队列合并/刷新 ─────────────────────────────

async function stageUploadFiles(files: StagedMediaFile[] | undefined): Promise<Attachment[]> {
  if (!files?.length) return []
  const uploaded: Attachment[] = []
  for (const sf of files) {
    const file = new File([sf.blob], sf.name || 'image.jpg', {
      type: sf.type || 'image/jpeg',
    })
    const att = await api.uploadImageFile(file)
    uploaded.push(att)
  }
  return uploaded
}

export async function saveEntryOfflineAware(params: {
  editingId?: number | null
  createPayload?: CreateEntryPayload
  updatePayload?: UpdateEntryPayload
  stagedFiles?: File[]
}): Promise<{ entry: LifeEntry; queued: boolean }> {
  const editingId = params.editingId ?? null
  const stagedBlobs: StagedMediaFile[] = (params.stagedFiles ?? []).map((f) => ({
    name: f.name,
    type: f.type,
    blob: f,
  }))

  const applyLocalAndQueue = async () => {
    const tempId = editingId ?? nextTempId()
    const payload = (editingId ? params.updatePayload : params.createPayload) ?? {}
    const coalesceRes = coalesceOutboxQueue(appStore.outboxQueue, {
      entityType: 'entry',
      action: editingId && editingId > 0 ? 'UPDATE' : editingId && editingId < 0 ? 'UPDATE' : 'CREATE',
      localId: tempId,
      serverId: editingId && editingId > 0 ? editingId : undefined,
      payload: payload as Record<string, unknown>,
      stagedFiles: stagedBlobs.length ? stagedBlobs : undefined,
    })
    appStore.outboxQueue = coalesceRes.queue
    await saveOutbox(coalesceRes.queue)

    let entryObj: LifeEntry
    if (editingId) {
      const prev = appStore.entries.find((e) => e.id === editingId)
      entryObj = {
        ...(prev ?? {
          id: editingId,
          type: 'life',
          title: '',
          content: '',
          occurred_at: new Date().toISOString(),
          is_private: false,
          attachments: [],
        }),
        ...(params.updatePayload ?? {}),
      } as LifeEntry
      appStore.entries = sortEntriesDesc(
        appStore.entries.some((e) => e.id === editingId)
          ? appStore.entries.map((e) => (e.id === editingId ? entryObj : e))
          : [entryObj, ...appStore.entries],
      )
    } else {
      const cp = params.createPayload!
      entryObj = {
        id: tempId,
        type: cp.type,
        category: cp.category,
        title: cp.title,
        content: cp.content,
        occurred_at: cp.occurred_at,
        location: cp.location,
        wish_id: cp.wish_id,
        is_private: Boolean(cp.is_private),
        attachments: [],
      }
      appStore.entries = sortEntriesDesc([entryObj, ...appStore.entries])
    }
    schedulePersistSnapshot(true)
    return { entry: entryObj, queued: true }
  }

  if (!appStore.isOnline) {
    return applyLocalAndQueue()
  }

  if (editingId && editingId < 0) {
    const res = await applyLocalAndQueue()
    void flushOutbox()
    return res
  }

  try {
    const uploaded = await stageUploadFiles(stagedBlobs)
    const extraIds = uploaded.map((a) => a.id)
    if (editingId && editingId > 0) {
      const basePayload = { ...(params.updatePayload ?? {}) }
      if (extraIds.length > 0) {
        basePayload.attachment_ids = [...(basePayload.attachment_ids ?? []), ...extraIds]
        basePayload.clear_attachments = false
      }
      const updated = await api.updateEntry(editingId, basePayload)
      appStore.entries = sortEntriesDesc(
        appStore.entries.some((e) => e.id === updated.id)
          ? appStore.entries.map((e) => (e.id === updated.id ? updated : e))
          : [updated, ...appStore.entries],
      )
      if (appStore.hydratedRemoteEntry?.id === updated.id) {
        appStore.hydratedRemoteEntry = updated
      }
      schedulePersistSnapshot(true)
      void refreshEntriesDomain(true)
      return { entry: updated, queued: false }
    }

    const baseCreate = {
      ...params.createPayload!,
      attachment_ids: [...(params.createPayload?.attachment_ids ?? []), ...extraIds],
      client_request_id: params.createPayload?.client_request_id || crypto.randomUUID(),
    }
    const created = await api.createEntry(baseCreate)
    appStore.entries = sortEntriesDesc([
      created,
      ...appStore.entries.filter((e) => e.id !== created.id),
    ])
    schedulePersistSnapshot(true)
    void refreshEntriesDomain(true)
    return { entry: created, queued: false }
  } catch (err) {
    if (!isLikelyOfflineError(err)) throw err
    return applyLocalAndQueue()
  }
}

export async function deleteEntryOfflineAware(entry: LifeEntry): Promise<{ queued: boolean }> {
  const applyLocalDelete = async () => {
    const res = coalesceOutboxQueue(appStore.outboxQueue, {
      entityType: 'entry',
      action: 'DELETE',
      localId: entry.id,
      serverId: entry.id > 0 ? entry.id : undefined,
    })
    appStore.outboxQueue = res.queue
    await saveOutbox(res.queue)
    appStore.entries = appStore.entries.filter((e) => e.id !== entry.id)
    if (appStore.selectedEntryId === entry.id) {
      appStore.selectedEntryId = appStore.entries[0]?.id ?? null
    }
    schedulePersistSnapshot(true)
    return { queued: !res.removedLocalOnly }
  }

  if (entry.id < 0 || !appStore.isOnline) {
    return applyLocalDelete()
  }

  try {
    await api.deleteEntry(entry.id)
    appStore.entries = appStore.entries.filter((e) => e.id !== entry.id)
    if (appStore.selectedEntryId === entry.id) {
      appStore.selectedEntryId = appStore.entries[0]?.id ?? null
    }
    schedulePersistSnapshot(true)
    void refreshEntriesDomain(true)
    return { queued: false }
  } catch (err) {
    if (!isLikelyOfflineError(err)) throw err
    return applyLocalDelete()
  }
}

export async function saveTransactionOfflineAware(params: {
  editingId?: number | null
  payload: CreateTransactionPayload
}): Promise<{ tx: Transaction; queued: boolean }> {
  const editingId = params.editingId ?? null

  const applyLocalAndQueue = async () => {
    const tempId = editingId ?? nextTempId()
    const res = coalesceOutboxQueue(appStore.outboxQueue, {
      entityType: 'transaction',
      action: editingId ? 'UPDATE' : 'CREATE',
      localId: tempId,
      serverId: editingId && editingId > 0 ? editingId : undefined,
      payload: params.payload as unknown as Record<string, unknown>,
    })
    appStore.outboxQueue = res.queue
    await saveOutbox(res.queue)

    const txObj: Transaction = {
      ...(editingId ? appStore.transactions.find((t) => t.id === editingId) : undefined),
      ...params.payload,
      id: tempId,
    }
    appStore.transactions = sortTransactionsDesc(
      appStore.transactions.some((t) => t.id === tempId)
        ? appStore.transactions.map((t) => (t.id === tempId ? txObj : t))
        : [txObj, ...appStore.transactions],
    )
    schedulePersistSnapshot(true)
    return { tx: txObj, queued: true }
  }

  if (!appStore.isOnline) {
    return applyLocalAndQueue()
  }

  if (editingId && editingId < 0) {
    const res = await applyLocalAndQueue()
    void flushOutbox()
    return res
  }

  try {
    const saved =
      editingId && editingId > 0
        ? await api.updateTransaction(editingId, params.payload)
        : await api.createTransaction({
            ...params.payload,
            client_request_id: params.payload.client_request_id || crypto.randomUUID(),
          })
    appStore.transactions = sortTransactionsDesc([
      saved,
      ...appStore.transactions.filter((t) => t.id !== saved.id),
    ])
    schedulePersistSnapshot(true)
    void refreshLedgerDomain(true)
    return { tx: saved, queued: false }
  } catch (err) {
    if (!isLikelyOfflineError(err)) throw err
    return applyLocalAndQueue()
  }
}

export async function deleteTransactionOfflineAware(tx: Transaction): Promise<{ queued: boolean }> {
  const applyLocalDelete = async () => {
    const res = coalesceOutboxQueue(appStore.outboxQueue, {
      entityType: 'transaction',
      action: 'DELETE',
      localId: tx.id,
      serverId: tx.id > 0 ? tx.id : undefined,
    })
    appStore.outboxQueue = res.queue
    await saveOutbox(res.queue)
    appStore.transactions = appStore.transactions.filter((t) => t.id !== tx.id)
    schedulePersistSnapshot(true)
    return { queued: !res.removedLocalOnly }
  }

  if (tx.id < 0 || !appStore.isOnline) {
    return applyLocalDelete()
  }

  try {
    await api.deleteTransaction(tx.id)
    appStore.transactions = appStore.transactions.filter((t) => t.id !== tx.id)
    schedulePersistSnapshot(true)
    void refreshLedgerDomain(true)
    return { queued: false }
  } catch (err) {
    if (!isLikelyOfflineError(err)) throw err
    return applyLocalDelete()
  }
}

export async function saveWishOfflineAware(params: {
  editingId?: number | null
  payload: CreateWishPayload
  stagedFiles?: File[]
}): Promise<{ wish: Wish; queued: boolean }> {
  const editingId = params.editingId ?? null
  const stagedBlobs: StagedMediaFile[] = (params.stagedFiles ?? []).map((f) => ({
    name: f.name,
    type: f.type,
    blob: f,
  }))

  const applyLocalAndQueue = async () => {
    const tempId = editingId ?? nextTempId()
    const res = coalesceOutboxQueue(appStore.outboxQueue, {
      entityType: 'wish',
      action: editingId ? 'UPDATE' : 'CREATE',
      localId: tempId,
      serverId: editingId && editingId > 0 ? editingId : undefined,
      payload: params.payload as unknown as Record<string, unknown>,
      stagedFiles: stagedBlobs.length ? stagedBlobs : undefined,
    })
    appStore.outboxQueue = res.queue
    await saveOutbox(res.queue)

    const prev = editingId ? appStore.wishes.find((w) => w.id === editingId) : undefined
    const wishObj: Wish = {
      id: tempId,
      title: params.payload.title,
      kind: params.payload.kind,
      note: params.payload.note,
      spec: params.payload.spec,
      budget: params.payload.budget,
      actual_cost: prev?.actual_cost ?? 0,
      target_date: params.payload.target_date,
      planted_at: params.payload.planted_at,
      status: prev?.status ?? 'wanting',
      is_private: Boolean(params.payload.is_private),
      attachments: prev?.attachments ?? [],
      created_at: prev?.created_at ?? new Date().toISOString(),
    }
    appStore.wishes = sortWishesDesc(
      appStore.wishes.some((w) => w.id === tempId)
        ? appStore.wishes.map((w) => (w.id === tempId ? wishObj : w))
        : [wishObj, ...appStore.wishes],
    )
    schedulePersistSnapshot(true)
    return { wish: wishObj, queued: true }
  }

  if (!appStore.isOnline) {
    return applyLocalAndQueue()
  }

  if (editingId && editingId < 0) {
    const res = await applyLocalAndQueue()
    void flushOutbox()
    return res
  }

  try {
    const uploaded = await stageUploadFiles(stagedBlobs)
    const extraIds = uploaded.map((a) => a.id)
    const payloadWithAttachments: CreateWishPayload = {
      ...params.payload,
      attachment_ids: extraIds.length
        ? [...(params.payload.attachment_ids ?? []), ...extraIds]
        : params.payload.attachment_ids,
    }
    const saved =
      editingId && editingId > 0
        ? await api.updateWish(editingId, payloadWithAttachments)
        : await api.createWish({
            ...payloadWithAttachments,
            client_request_id: params.payload.client_request_id || crypto.randomUUID(),
          })
    appStore.wishes = sortWishesDesc([
      saved,
      ...appStore.wishes.filter((w) => w.id !== saved.id),
    ])
    schedulePersistSnapshot(true)
    void refreshWishesDomain(true)
    return { wish: saved, queued: false }
  } catch (err) {
    if (!isLikelyOfflineError(err)) throw err
    return applyLocalAndQueue()
  }
}

export async function deleteWishOfflineAware(wish: Wish): Promise<{ queued: boolean }> {
  const applyLocalDelete = async () => {
    const res = coalesceOutboxQueue(appStore.outboxQueue, {
      entityType: 'wish',
      action: 'DELETE',
      localId: wish.id,
      serverId: wish.id > 0 ? wish.id : undefined,
    })
    appStore.outboxQueue = res.queue
    await saveOutbox(res.queue)
    appStore.wishes = appStore.wishes.filter((w) => w.id !== wish.id)
    schedulePersistSnapshot(true)
    return { queued: !res.removedLocalOnly }
  }

  if (wish.id < 0 || !appStore.isOnline) {
    return applyLocalDelete()
  }

  try {
    await api.deleteWish(wish.id)
    appStore.wishes = appStore.wishes.filter((w) => w.id !== wish.id)
    schedulePersistSnapshot(true)
    void refreshWishesDomain(true)
    return { queued: false }
  } catch (err) {
    if (!isLikelyOfflineError(err)) throw err
    return applyLocalDelete()
  }
}

function patchLiveOutboxEvent(
  eventId: string,
  updater: (ev: OutboxEvent) => OutboxEvent | null,
): void {
  const idx = appStore.outboxQueue.findIndex((item) => item.id === eventId)
  if (idx === -1) return
  const next = [...appStore.outboxQueue]
  const updated = updater(next[idx])
  if (updated === null) {
    next.splice(idx, 1)
  } else {
    next[idx] = updated
  }
  appStore.outboxQueue = next
}

function isPermanentClientRejection(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    err.status >= 400 &&
    err.status < 500 &&
    err.status !== 401 &&
    err.status !== 429
  )
}

export async function flushOutbox(options?: { includeNeedsAttention?: boolean }): Promise<void> {
  if (!appStore.isPaired || appStore.isFlushingOutbox || !appStore.isOnline) return
  if (appStore.outboxQueue.length === 0) return

  const includeAttention = Boolean(options?.includeNeedsAttention)
  appStore.isFlushingOutbox = true
  try {
    let syncedCount = 0
    const processedIds = new Set<string>()

    while (true) {
      const ev = appStore.outboxQueue.find(
        (item) => !processedIds.has(item.id) && (includeAttention || !item.needsAttention),
      )
      if (!ev) break
      processedIds.add(ev.id)

      try {
        if (ev.op === 'PENDING_DELETE') {
          if (ev.serverId && ev.serverId > 0) {
            try {
              if (ev.entityType === 'entry') await api.deleteEntry(ev.serverId)
              else if (ev.entityType === 'transaction') await api.deleteTransaction(ev.serverId)
              else if (ev.entityType === 'wish') await api.deleteWish(ev.serverId)
            } catch (delErr) {
              if (!(delErr instanceof ApiError && delErr.status === 404)) {
                throw delErr
              }
            }
          }
        } else {
          // media-before-entity: 先把暂存图片上传并立即把拿到的 attachment_ids 持久化回 Outbox，防止重试时重复上传 R2
          let uploadedIds: number[] = []
          if (ev.stagedFiles?.length) {
            const uploaded = await stageUploadFiles(ev.stagedFiles)
            uploadedIds = uploaded.map((a) => a.id)
            if (uploadedIds.length > 0) {
              const prevIds = Array.isArray(ev.payload.attachment_ids)
                ? (ev.payload.attachment_ids as number[])
                : []
              const mergedIds = Array.from(new Set([...prevIds, ...uploadedIds]))
              patchLiveOutboxEvent(ev.id, (cur) => ({
                ...cur,
                payload: {
                  ...cur.payload,
                  attachment_ids: mergedIds,
                  ...(cur.op === 'PENDING_UPDATE' ? { clear_attachments: false } : {}),
                },
                stagedFiles: undefined,
                updatedAt: new Date().toISOString(),
              }))
              await saveOutbox(appStore.outboxQueue)
            }
          }

          const latestEv = appStore.outboxQueue.find((item) => item.id === ev.id) ?? ev

          if (latestEv.entityType === 'entry') {
            if (latestEv.op === 'PENDING_CREATE') {
              const p = latestEv.payload as unknown as CreateEntryPayload
              const created = await api.createEntry({
                ...p,
                attachment_ids: Array.from(new Set([...(p.attachment_ids ?? []), ...uploadedIds])),
                client_request_id: latestEv.clientRequestId,
              })
              appStore.entries = sortEntriesDesc([
                created,
                ...appStore.entries.filter((e) => e.id !== latestEv.localId && e.id !== created.id),
              ])
              if (appStore.selectedEntryId === latestEv.localId) {
                appStore.selectedEntryId = created.id
              }
            } else if (latestEv.serverId) {
              const p = latestEv.payload as unknown as UpdateEntryPayload
              const mergedIds = Array.from(new Set([...(p.attachment_ids ?? []), ...uploadedIds]))
              const updated = await api.updateEntry(latestEv.serverId, {
                ...p,
                attachment_ids: mergedIds.length ? mergedIds : p.attachment_ids,
                clear_attachments: uploadedIds.length ? false : p.clear_attachments,
              })
              appStore.entries = sortEntriesDesc(
                appStore.entries.map((e) => (e.id === updated.id ? updated : e)),
              )
            }
          } else if (latestEv.entityType === 'transaction') {
            const p = latestEv.payload as unknown as CreateTransactionPayload
            if (latestEv.op === 'PENDING_CREATE') {
              const created = await api.createTransaction({
                ...p,
                client_request_id: latestEv.clientRequestId,
              })
              appStore.transactions = sortTransactionsDesc([
                created,
                ...appStore.transactions.filter(
                  (t) => t.id !== latestEv.localId && t.id !== created.id,
                ),
              ])
            } else if (latestEv.serverId) {
              const updated = await api.updateTransaction(latestEv.serverId, p)
              appStore.transactions = sortTransactionsDesc(
                appStore.transactions.map((t) => (t.id === updated.id ? updated : t)),
              )
            }
          } else if (latestEv.entityType === 'wish') {
            const p = latestEv.payload as unknown as CreateWishPayload
            if (latestEv.op === 'PENDING_CREATE') {
              const mergedIds = Array.from(new Set([...(p.attachment_ids ?? []), ...uploadedIds]))
              const created = await api.createWish({
                ...p,
                attachment_ids: mergedIds.length ? mergedIds : p.attachment_ids,
                client_request_id: latestEv.clientRequestId,
              })
              appStore.wishes = sortWishesDesc([
                created,
                ...appStore.wishes.filter((w) => w.id !== latestEv.localId && w.id !== created.id),
              ])
            } else if (latestEv.serverId) {
              const mergedIds = Array.from(new Set([...(p.attachment_ids ?? []), ...uploadedIds]))
              const updated = await api.updateWish(latestEv.serverId, {
                ...p,
                attachment_ids: mergedIds.length ? mergedIds : p.attachment_ids,
              })
              appStore.wishes = sortWishesDesc(
                appStore.wishes.map((w) => (w.id === updated.id ? updated : w)),
              )
            }
          }
        }

        patchLiveOutboxEvent(ev.id, () => null)
        syncedCount += 1
        await saveOutbox(appStore.outboxQueue)
      } catch (err) {
        const msg = err instanceof Error ? err.message : '离线变更同步失败'
        const permanent = isPermanentClientRejection(err)
        patchLiveOutboxEvent(ev.id, (cur) => ({
          ...cur,
          retryCount: cur.retryCount + 1,
          lastError: msg,
          needsAttention: permanent ? true : cur.needsAttention,
        }))
        await saveOutbox(appStore.outboxQueue)
        if (isLikelyOfflineError(err)) {
          break
        }
      }
    }

    if (syncedCount > 0) {
      schedulePersistSnapshot(true)
      showToast(`已同步 ${syncedCount} 条离线暂存记录`)
    }
  } finally {
    appStore.isFlushingOutbox = false
  }
}

export async function retryOutboxEvent(eventId: string): Promise<void> {
  patchLiveOutboxEvent(eventId, (cur) => ({
    ...cur,
    needsAttention: false,
    lastError: undefined,
  }))
  await saveOutbox(appStore.outboxQueue)
  await flushOutbox({ includeNeedsAttention: true })
}

export async function discardOutboxEvent(eventId: string): Promise<void> {
  const target = appStore.outboxQueue.find((ev) => ev.id === eventId)
  if (!target) return
  patchLiveOutboxEvent(eventId, () => null)
  await saveOutbox(appStore.outboxQueue)

  if (target.op === 'PENDING_CREATE' && target.localId < 0) {
    if (target.entityType === 'entry') {
      appStore.entries = appStore.entries.filter((e) => e.id !== target.localId)
      if (appStore.selectedEntryId === target.localId) {
        appStore.selectedEntryId = appStore.entries[0]?.id ?? null
      }
    } else if (target.entityType === 'transaction') {
      appStore.transactions = appStore.transactions.filter((t) => t.id !== target.localId)
    } else if (target.entityType === 'wish') {
      appStore.wishes = appStore.wishes.filter((w) => w.id !== target.localId)
    }
  }
  schedulePersistSnapshot(true)
  showToast('已丢弃该条待同步变更')
}

export function refreshIfStale(maxAgeMs = 20 * 60 * 1000) {
  if (!appStore.isPaired || appStore.isLoading) return
  if (Date.now() - lastSyncedAt > maxAgeMs) {
    void refreshAll(true)
  }
}

export async function refreshMonthlySummary(year: number, month: number) {
  appStore.selectedLedgerYear = year
  appStore.selectedLedgerMonth = month
  const seq = ++summaryReqSeq
  summaryAbortController?.abort()
  const controller = new AbortController()
  summaryAbortController = controller
  try {
    const summary = await api.fetchTransactionSummary(year, month, controller.signal)
    if (seq !== summaryReqSeq || controller.signal.aborted) return
    appStore.transactionSummary = summary
    const nowYm = beijingDateParts()
    if (year === nowYm.year && month === nowYm.month) {
      appStore.currentMonthSummary = summary
    }
  } catch {
    // keep prior summary
  }
}

export async function refreshExchangeRates(force = true) {
  if (appStore.isRefreshingRates) return
  appStore.isRefreshingRates = true
  try {
    const res = await api.fetchExchangeRates(force)
    if (res?.rates) {
      appStore.exchangeRates = { ...DEFAULT_RATES_TO_CNY, ...res.rates, CNY: 1.0 }
      appStore.exchangeRatesUpdatedAt = res.updated_at ?? ''
      appStore.exchangeRatesSource = res.source ?? 'live'
      localStorage.setItem(
        RATES_STORAGE_KEY,
        JSON.stringify({
          rates: appStore.exchangeRates,
          updated_at: appStore.exchangeRatesUpdatedAt,
          source: appStore.exchangeRatesSource,
        }),
      )
      showToast('已更新实时参考汇率')
    }
  } catch (err) {
    showToast(err instanceof Error ? err.message : '汇率刷新失败，继续使用缓存汇率', true)
  } finally {
    appStore.isRefreshingRates = false
  }
}

export async function openLedgerMonth(year: number, month: number) {
  selectSpace('ledger', { ledgerTab: 'transactions' })
  await refreshMonthlySummary(year, month)
}

export async function refreshTrustedDevices() {
  try {
    appStore.trustedDevices = await api.fetchTrustedDevices()
  } catch (err) {
    showToast(err instanceof Error ? err.message : '加载设备列表失败', true)
  }
}

export async function refreshCategoriesAndRules() {
  const [catsRes, rulesRes] = await Promise.allSettled([
    api.fetchCategoryDictionaries(),
    api.fetchCategoryRules(),
  ])
  if (catsRes.status === 'fulfilled') {
    const { items, byScope } = catsRes.value
    appStore.categoryItems = items.filter(
      (it) => !(it.scope === 'expense' && HIDDEN_EXPENSE_CATS.has(it.name)),
    )
    const cleanExpense = byScope.expense.filter((name) => !HIDDEN_EXPENSE_CATS.has(name))
    if (cleanExpense.length) appStore.expenseCategories = cleanExpense
    if (byScope.income.length) appStore.incomeCategories = byScope.income
    if (byScope.payment.length) appStore.paymentMethods = byScope.payment
    schedulePersistSnapshot()
  }
  if (rulesRes.status === 'fulfilled') {
    appStore.categoryRules = rulesRes.value
  }
}

export async function refreshCreditChannels() {
  appStore.creditChannels = await api.fetchCreditChannels()
  schedulePersistSnapshot()
}

export async function saveCreditChannelAction(params: {
  id?: number | null
  name: string
  repayment_day: number
  code?: string
  color?: string
}): Promise<CreditChannel> {
  const saved = params.id
    ? await api.updateCreditChannel(params.id, {
        name: params.name,
        repayment_day: params.repayment_day,
        code: params.code,
      })
    : await api.createCreditChannel({
        name: params.name,
        repayment_day: params.repayment_day,
        code: params.code,
        color: params.color,
      })
  await refreshCreditChannels()
  return saved
}

export async function deleteCreditChannelAction(id: number): Promise<void> {
  await api.deleteCreditChannel(id)
  await refreshCreditChannels()
}

export async function createCategoryOptionAction(data: {
  scope: CategoryScope
  name: string
  group_name?: string
  keywords?: string
}): Promise<CategoryOption> {
  const created = await api.createCategoryOption(data)
  await refreshCategoriesAndRules()
  return created
}

export async function updateCategoryOptionAction(
  id: number,
  data: {
    name?: string
    group_name?: string
    keywords?: string
    sort_order?: number
    rename_records?: boolean
  },
): Promise<CategoryOption> {
  const updated = await api.updateCategoryOption(id, data)
  await refreshCategoriesAndRules()
  if (data.rename_records) {
    void refreshLedgerDomain(true)
  }
  return updated
}

export async function deleteCategoryOptionAction(id: number, migrateTo?: string): Promise<void> {
  await api.deleteCategoryOption(id, migrateTo)
  await refreshCategoriesAndRules()
  void refreshLedgerDomain(true)
}

export async function upsertCategoryRuleAction(data: {
  tx_type: 'expense' | 'income'
  match_key?: string
  display_name: string
  category: string
  source?: 'learned' | 'manual'
}): Promise<CategoryRule> {
  const saved = await api.upsertCategoryRule(data)
  await refreshCategoriesAndRules()
  return saved
}

export async function deleteCategoryRuleAction(id: number): Promise<void> {
  await api.deleteCategoryRule(id)
  await refreshCategoriesAndRules()
}

export function triggerPrimaryCreate() {
  if (appStore.activeSpace === 'ledger') {
    appStore.transactionModal = { open: true, editing: null }
  } else if (appStore.activeSpace === 'wishlist') {
    appStore.wishModal = { open: true, editing: null }
  } else {
    appStore.showNewEntryModal = true
  }
}
