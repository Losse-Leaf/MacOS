import type {
  CategoryOption,
  CreditChannel,
  CuratorProfile,
  GlobalStats,
  InstallmentPlanSummary,
  LifeEntry,
  SiteConfig,
  Transaction,
  Wish,
} from '../types/api'

const DB_NAME = 'looseleaf_mac_offline_v1'
const DB_VERSION = 1
const STORE_SNAPSHOT = 'snapshot'
const STORE_OUTBOX = 'outbox'
const SNAPSHOT_KEY = 'v1'
const OUTBOX_KEY = 'queue'

export type OutboxEntityType = 'entry' | 'transaction' | 'wish'
export type OutboxOp = 'PENDING_CREATE' | 'PENDING_UPDATE' | 'PENDING_DELETE'

export interface StagedMediaFile {
  name: string
  type: string
  blob: Blob
}

export interface OutboxEvent {
  id: string
  entityType: OutboxEntityType
  op: OutboxOp
  localId: number
  serverId?: number
  clientRequestId: string
  payload: Record<string, unknown>
  stagedFiles?: StagedMediaFile[]
  createdAt: string
  updatedAt: string
  retryCount: number
  lastError?: string
  needsAttention?: boolean
}

export interface OfflineSnapshot {
  version: 1
  entries: LifeEntry[]
  transactions: Transaction[]
  wishes: Wish[]
  installmentPlans: InstallmentPlanSummary[]
  creditChannels: CreditChannel[]
  categories: {
    items: CategoryOption[]
    expense: string[]
    income: string[]
    payment: string[]
  }
  exchangeRates: {
    rates: Record<string, number>
    updated_at: string
    source: string
  }
  profile: CuratorProfile
  siteConfig: SiteConfig
  stats: GlobalStats
  cursors: {
    entries: string | null
    transactions: string | null
    wishes: string | null
  }
  mediaUrlsRefreshedAt: number
  savedAt: number
}

export interface CoalesceIncoming {
  entityType: OutboxEntityType
  action: 'CREATE' | 'UPDATE' | 'DELETE'
  localId: number
  serverId?: number
  clientRequestId?: string
  payload?: Record<string, unknown>
  stagedFiles?: StagedMediaFile[]
  now?: string
}

export interface CoalesceResult {
  queue: OutboxEvent[]
  removedLocalOnly: boolean
  event?: OutboxEvent
}

export function coalesceOutboxQueue(queue: OutboxEvent[], incoming: CoalesceIncoming): CoalesceResult {
  const now = incoming.now ?? new Date().toISOString()
  const existingIdx = queue.findIndex(
    (ev) =>
      ev.entityType === incoming.entityType &&
      (ev.localId === incoming.localId ||
        (incoming.serverId !== undefined && incoming.serverId > 0 && ev.serverId === incoming.serverId)),
  )

  if (existingIdx === -1) {
    if (incoming.action === 'DELETE') {
      const serverId = incoming.serverId ?? (incoming.localId > 0 ? incoming.localId : undefined)
      if (!serverId || serverId <= 0) {
        return { queue: [...queue], removedLocalOnly: true }
      }
      const event: OutboxEvent = {
        id: `ob-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        entityType: incoming.entityType,
        op: 'PENDING_DELETE',
        localId: incoming.localId,
        serverId,
        clientRequestId: incoming.clientRequestId || createClientRequestId(),
        payload: {},
        createdAt: now,
        updatedAt: now,
        retryCount: 0,
      }
      return { queue: [...queue, event], removedLocalOnly: false, event }
    }

    const op: OutboxOp = incoming.action === 'CREATE' ? 'PENDING_CREATE' : 'PENDING_UPDATE'
    const serverId =
      op === 'PENDING_UPDATE'
        ? incoming.serverId ?? (incoming.localId > 0 ? incoming.localId : undefined)
        : undefined
    const event: OutboxEvent = {
      id: `ob-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      entityType: incoming.entityType,
      op,
      localId: incoming.localId,
      serverId,
      clientRequestId: incoming.clientRequestId || createClientRequestId(),
      payload: { ...(incoming.payload ?? {}) },
      stagedFiles: incoming.stagedFiles?.length ? [...incoming.stagedFiles] : undefined,
      createdAt: now,
      updatedAt: now,
      retryCount: 0,
    }
    return { queue: [...queue, event], removedLocalOnly: false, event }
  }

  const existing = queue[existingIdx]

  if (existing.op === 'PENDING_CREATE') {
    if (incoming.action === 'DELETE') {
      const next = queue.filter((_, i) => i !== existingIdx)
      return { queue: next, removedLocalOnly: true }
    }
    const mergedPayload = { ...existing.payload, ...(incoming.payload ?? {}) }
    const mergedFiles =
      incoming.stagedFiles !== undefined ? [...incoming.stagedFiles] : existing.stagedFiles
    const updated: OutboxEvent = {
      ...existing,
      op: 'PENDING_CREATE',
      payload: mergedPayload,
      stagedFiles: mergedFiles?.length ? mergedFiles : undefined,
      updatedAt: now,
      lastError: undefined,
    }
    const next = [...queue]
    next[existingIdx] = updated
    return { queue: next, removedLocalOnly: false, event: updated }
  }

  if (existing.op === 'PENDING_UPDATE') {
    if (incoming.action === 'DELETE') {
      const serverId =
        existing.serverId ??
        incoming.serverId ??
        (existing.localId > 0 ? existing.localId : undefined)
      if (!serverId || serverId <= 0) {
        const next = queue.filter((_, i) => i !== existingIdx)
        return { queue: next, removedLocalOnly: true }
      }
      const deletedEvent: OutboxEvent = {
        ...existing,
        op: 'PENDING_DELETE',
        serverId,
        payload: {},
        stagedFiles: undefined,
        updatedAt: now,
        retryCount: 0,
        lastError: undefined,
      }
      const next = [...queue]
      next[existingIdx] = deletedEvent
      return { queue: next, removedLocalOnly: false, event: deletedEvent }
    }

    const mergedPayload = { ...existing.payload, ...(incoming.payload ?? {}) }
    const mergedFiles =
      incoming.stagedFiles !== undefined ? [...incoming.stagedFiles] : existing.stagedFiles
    const updated: OutboxEvent = {
      ...existing,
      op: 'PENDING_UPDATE',
      payload: mergedPayload,
      stagedFiles: mergedFiles?.length ? mergedFiles : undefined,
      updatedAt: now,
      lastError: undefined,
    }
    const next = [...queue]
    next[existingIdx] = updated
    return { queue: next, removedLocalOnly: false, event: updated }
  }

  return { queue: [...queue], removedLocalOnly: false, event: existing }
}

export function pendingIdsByDomain(queue: OutboxEvent[]): {
  entries: Set<number>
  transactions: Set<number>
  wishes: Set<number>
} {
  const entries = new Set<number>()
  const transactions = new Set<number>()
  const wishes = new Set<number>()
  for (const ev of queue) {
    const targetSet =
      ev.entityType === 'entry'
        ? entries
        : ev.entityType === 'transaction'
          ? transactions
          : wishes
    if (ev.localId) targetSet.add(ev.localId)
    if (ev.serverId) targetSet.add(ev.serverId)
  }
  return { entries, transactions, wishes }
}

function createClientRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

let memorySnapshot: OfflineSnapshot | null = null
let memoryOutbox: OutboxEvent[] = []

function getIndexedDB(): IDBFactory | null {
  try {
    if (typeof indexedDB !== 'undefined') return indexedDB
  } catch {
    // ignore
  }
  return null
}

let cachedDbPromise: Promise<IDBDatabase | null> | null = null

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (cachedDbPromise) return cachedDbPromise
  const idb = getIndexedDB()
  if (!idb) return Promise.resolve(null)

  cachedDbPromise = new Promise((resolve) => {
    try {
      const req = idb.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_SNAPSHOT)) {
          db.createObjectStore(STORE_SNAPSHOT)
        }
        if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
          db.createObjectStore(STORE_OUTBOX)
        }
      }
      req.onsuccess = () => {
        const db = req.result
        db.onversionchange = () => {
          db.close()
          cachedDbPromise = null
        }
        db.onclose = () => {
          cachedDbPromise = null
        }
        resolve(db)
      }
      req.onerror = () => {
        cachedDbPromise = null
        resolve(null)
      }
      req.onblocked = () => {
        cachedDbPromise = null
        resolve(null)
      }
    } catch {
      cachedDbPromise = null
      resolve(null)
    }
  })
  return cachedDbPromise
}

function toPlainCloneable<T>(val: T): T {
  if (val === null || typeof val !== 'object') return val
  if (typeof Blob !== 'undefined' && val instanceof Blob) return val
  if (val instanceof Date) return new Date(val.getTime()) as unknown as T
  if (Array.isArray(val)) {
    return val.map((item) => toPlainCloneable(item)) as unknown as T
  }
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    if (v !== undefined && typeof v !== 'function') {
      out[k] = toPlainCloneable(v)
    }
  }
  return out as T
}

export async function loadSnapshot(): Promise<OfflineSnapshot | null> {
  const db = await openOfflineDb()
  if (!db) return memorySnapshot

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_SNAPSHOT, 'readonly')
      const req = tx.objectStore(STORE_SNAPSHOT).get(SNAPSHOT_KEY)
      req.onsuccess = () => {
        const val = req.result as Partial<OfflineSnapshot> | undefined
        if (val && val.version === 1 && Array.isArray(val.entries)) {
          resolve(val as OfflineSnapshot)
        } else {
          resolve(null)
        }
      }
      req.onerror = () => resolve(null)
    } catch {
      cachedDbPromise = null
      resolve(null)
    }
  })
}

export async function saveSnapshot(snapshot: OfflineSnapshot): Promise<void> {
  const plain = toPlainCloneable(snapshot)
  memorySnapshot = plain
  const db = await openOfflineDb()
  if (!db) return

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_SNAPSHOT, 'readwrite')
      tx.objectStore(STORE_SNAPSHOT).put(plain, SNAPSHOT_KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
      tx.onabort = () => resolve()
    } catch {
      cachedDbPromise = null
      resolve()
    }
  })
}

export async function loadOutbox(): Promise<OutboxEvent[]> {
  const db = await openOfflineDb()
  if (!db) return [...memoryOutbox]

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_OUTBOX, 'readonly')
      const req = tx.objectStore(STORE_OUTBOX).get(OUTBOX_KEY)
      req.onsuccess = () => {
        const val = req.result
        resolve(Array.isArray(val) ? (val as OutboxEvent[]) : [])
      }
      req.onerror = () => resolve([])
    } catch {
      cachedDbPromise = null
      resolve([])
    }
  })
}

export async function saveOutbox(queue: OutboxEvent[]): Promise<void> {
  // StagedMediaFile Blobs 是 structured-clone 原生支持的，保留 blob 引用
  const cloneable: OutboxEvent[] = queue.map((ev) => ({
    ...ev,
    payload: toPlainCloneable(ev.payload),
    stagedFiles: ev.stagedFiles?.map((sf) => ({
      name: sf.name,
      type: sf.type,
      blob: sf.blob,
    })),
  }))
  memoryOutbox = cloneable
  const db = await openOfflineDb()
  if (!db) return

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_OUTBOX, 'readwrite')
      tx.objectStore(STORE_OUTBOX).put(cloneable, OUTBOX_KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
      tx.onabort = () => resolve()
    } catch {
      cachedDbPromise = null
      resolve()
    }
  })
}

export async function clearOfflineStore(): Promise<void> {
  memorySnapshot = null
  memoryOutbox = []
  const db = await openOfflineDb()
  if (!db) return

  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_SNAPSHOT, STORE_OUTBOX], 'readwrite')
      tx.objectStore(STORE_SNAPSHOT).delete(SNAPSHOT_KEY)
      tx.objectStore(STORE_OUTBOX).delete(OUTBOX_KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
      tx.onabort = () => resolve()
    } catch {
      cachedDbPromise = null
      resolve()
    }
  })
}
