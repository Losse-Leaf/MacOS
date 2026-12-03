import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError } from '../../services/api'
import { clearCredentials, saveCredentials } from '../../services/credentials'
import { clearOfflineStore, loadOutbox, saveOutbox, saveSnapshot } from '../../services/offlineStore'
import {
  appStore,
  bootstrapApp,
  flushOutbox,
  handleIncomingDeepLink,
  saveEntryOfflineAware,
} from '../appStore'

describe('appStore offline hydration, outbox flush & deep links', () => {
  beforeEach(async () => {
    await clearOfflineStore()
    await clearCredentials()
    appStore.isOnline = false
    appStore.isPaired = false
    appStore.isFlushingOutbox = false
    appStore.deviceToken = ''
    appStore.entries = []
    appStore.transactions = []
    appStore.wishes = []
    appStore.outboxQueue = []
    appStore.selectedEntryId = null
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('queues offline entry creation + coalesced updates and flushes them in order when online', async () => {
    const firstSave = await saveEntryOfflineAware({
      createPayload: {
        type: 'life',
        category: '',
        title: 'Offline Draft',
        content: 'Initial body',
        occurred_at: '2026-12-03T10:00:00+08:00',
        location: '',
        is_private: false,
        attachment_ids: [],
        client_request_id: 'req-1',
      },
    })
    expect(firstSave.queued).toBe(true)
    expect(firstSave.entry.id).toBeLessThan(0)
    expect(appStore.outboxQueue).toHaveLength(1)

    const updatedOffline = await saveEntryOfflineAware({
      editingId: firstSave.entry.id,
      updatePayload: {
        title: 'Offline Draft Edited',
        content: 'Updated body',
      },
    })
    expect(updatedOffline.queued).toBe(true)
    // Coalesces temp CREATE + UPDATE into a single PENDING_CREATE
    expect(appStore.outboxQueue).toHaveLength(1)
    expect(appStore.entries[0].title).toBe('Offline Draft Edited')

    appStore.isPaired = true
    appStore.isOnline = true
    const createSpy = vi.spyOn(api, 'createEntry').mockResolvedValue({
      id: 9001,
      type: 'life',
      title: 'Offline Draft Edited',
      content: 'Updated body',
      occurred_at: '2026-12-03T10:00:00+08:00',
      is_private: false,
      attachments: [],
    })

    await flushOutbox()

    expect(createSpy).toHaveBeenCalledTimes(1)
    expect(appStore.outboxQueue).toHaveLength(0)
    expect((await loadOutbox())).toHaveLength(0)
    expect(appStore.entries.some((e) => e.id === 9001)).toBe(true)
    expect(appStore.entries.some((e) => e.id < 0)).toBe(false)
  })

  it('routes entry deep links to the matching entry selection', async () => {
    const fetchSpy = vi.spyOn(api, 'fetchEntry').mockResolvedValue({
      id: 42,
      type: 'life',
      title: 'Deep Linked Note',
      content: 'Hello',
      occurred_at: '2026-12-03T11:00:00+08:00',
      is_private: false,
      attachments: [],
    })
    await handleIncomingDeepLink('looseleaf://entry/42')
    expect(fetchSpy).toHaveBeenCalledWith(42)
    expect(appStore.selectedEntryId).toBe(42)
    expect(appStore.activeSpace).toBe('journal')
  })

  it('hydrates cached snapshot on bootstrap cleanly even before network completes', async () => {
    await saveSnapshot({
      version: 1,
      entries: [
        {
          id: 55,
          type: 'life',
          title: 'Cached Snapshot Entry',
          content: 'From local store',
          occurred_at: '2026-12-02T09:00:00+08:00',
          is_private: false,
          attachments: [],
        },
      ],
      transactions: [],
      wishes: [],
      installmentPlans: [],
      creditChannels: [],
      categories: { items: [], expense: ['餐饮'], income: ['工资'], payment: ['微信支付'] },
      exchangeRates: { rates: { CNY: 1 }, updated_at: '', source: 'default' },
      profile: {
        name: 'Starry',
        title: '',
        avatar_url: '',
        bio: '',
        motto: '',
        manifesto: '',
        location: '',
        current_city: '',
      },
      siteConfig: {
        site_name: '散页',
        site_subtitle: '',
        site_desc: '',
        curator_name: 'Starry',
        default_location: '',
        initialized: true,
      },
      stats: { total_entries: 1, total_photos: 0, month_expense: 0, current_year: 2026, current_month: 12 },
      cursors: { entries: '2026-12-02T09:00:00+08:00', transactions: null, wishes: null },
      mediaUrlsRefreshedAt: Date.now(),
      savedAt: Date.now(),
    })
    await saveCredentials({
      hub_url: 'https://hub.example',
      device_token: 'tok-test',
      device_id: 'dev-1',
      device_name: 'MacTest',
    })
    await saveOutbox([])

    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))
    await bootstrapApp()
    expect(appStore.entries.some((e) => e.id === 55)).toBe(true)
  })

  it('coalesces online edits to negative-ID offline entries and preserves mutations queued mid-flush', async () => {
    const createdOffline = await saveEntryOfflineAware({
      createPayload: {
        type: 'life',
        category: '',
        title: 'Negative Draft',
        content: 'v1',
        occurred_at: '2026-12-03T10:00:00+08:00',
        location: '',
        is_private: false,
        attachment_ids: [],
        client_request_id: 'req-neg-1',
      },
    })

    appStore.isPaired = true
    appStore.isOnline = true

    // While online, editing the still-negative-ID draft must coalesce into the existing PENDING_CREATE rather than crashing
    let resolveCreate!: (entry: any) => void
    const createSpy = vi
      .spyOn(api, 'createEntry')
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveCreate = resolve
          }),
      )
      .mockResolvedValueOnce({
        id: 778,
        type: 'life',
        title: 'Concurrent Mid-Flush',
        content: 'must survive flush',
        occurred_at: '2026-12-03T10:05:00+08:00',
        is_private: false,
        attachments: [],
      })

    const res = await saveEntryOfflineAware({
      editingId: createdOffline.entry.id,
      updatePayload: {
        title: 'Negative Draft v2',
        content: 'v2',
      },
    })
    expect(res.queued).toBe(true)
    expect(appStore.outboxQueue).toHaveLength(1)
    expect(appStore.outboxQueue[0].payload.title).toBe('Negative Draft v2')

    // Enqueue a concurrent entry while createEntry is still in flight
    const prevOnline = appStore.isOnline
    appStore.isOnline = false
    const concurrentFlushTx = await saveEntryOfflineAware({
      createPayload: {
        type: 'life',
        category: '',
        title: 'Concurrent Mid-Flush',
        content: 'must survive flush',
        occurred_at: '2026-12-03T10:05:00+08:00',
        location: '',
        is_private: false,
        attachment_ids: [],
        client_request_id: 'req-mid-1',
      },
    })
    appStore.isOnline = prevOnline
    expect(concurrentFlushTx.queued).toBe(true)

    resolveCreate({
      id: 777,
      type: 'life',
      title: 'Negative Draft v2',
      content: 'v2',
      occurred_at: '2026-12-03T10:00:00+08:00',
      is_private: false,
      attachments: [],
    })

    await vi.waitFor(() => {
      expect(appStore.isFlushingOutbox).toBe(false)
      expect(appStore.outboxQueue).toHaveLength(0)
    })
    expect(createSpy).toHaveBeenCalledTimes(2)
    expect(appStore.entries.some((e) => e.id === 777)).toBe(true)
    expect(appStore.entries.some((e) => e.id === 778)).toBe(true)
  })

  it('treats 404 on PENDING_DELETE as synced and marks 400 client rejections as needsAttention', async () => {
    appStore.isPaired = true
    appStore.isOnline = true

    await saveOutbox([
      {
        id: 'ob-del-404',
        entityType: 'entry',
        op: 'PENDING_DELETE',
        localId: 10,
        serverId: 10,
        clientRequestId: 'crid-del-404',
        payload: {},
        createdAt: '2026-12-03T10:00:00Z',
        updatedAt: '2026-12-03T10:00:00Z',
        retryCount: 0,
      },
      {
        id: 'ob-bad-400',
        entityType: 'entry',
        op: 'PENDING_CREATE',
        localId: -20,
        clientRequestId: 'crid-bad-400',
        payload: {
          type: 'life',
          title: 'Invalid',
          content: '',
          occurred_at: '2026-12-03T10:00:00+08:00',
        },
        createdAt: '2026-12-03T10:01:00Z',
        updatedAt: '2026-12-03T10:01:00Z',
        retryCount: 0,
      },
    ])
    appStore.outboxQueue = await loadOutbox()

    vi.spyOn(api, 'deleteEntry').mockRejectedValue(new ApiError('Not found', 404, 404))
    vi.spyOn(api, 'createEntry').mockRejectedValue(new ApiError('Bad payload', 400, 400))

    await flushOutbox()

    expect(appStore.outboxQueue).toHaveLength(1)
    expect(appStore.outboxQueue[0].id).toBe('ob-bad-400')
    expect(appStore.outboxQueue[0].needsAttention).toBe(true)
    expect(appStore.outboxQueue[0].lastError).toBe('Bad payload')
  })
})
