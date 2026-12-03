import { describe, expect, it } from 'vitest'
import { coalesceOutboxQueue, pendingIdsByDomain, type OutboxEvent } from './offlineStore'

describe('offlineStore outbox coalescing rules (contract 3.0.0)', () => {
  it('merges UPDATE into PENDING_CREATE and preserves clientRequestId', () => {
    const createRes = coalesceOutboxQueue([], {
      entityType: 'entry',
      action: 'CREATE',
      localId: -101,
      clientRequestId: 'req-create-1',
      payload: { title: '草稿', content: '第一句' },
      now: '2026-12-03T01:00:00Z',
    })
    expect(createRes.queue).toHaveLength(1)
    expect(createRes.queue[0].op).toBe('PENDING_CREATE')

    const updateRes = coalesceOutboxQueue(createRes.queue, {
      entityType: 'entry',
      action: 'UPDATE',
      localId: -101,
      payload: { content: '第一句 + 补充', location: '上海' },
      now: '2026-12-03T01:05:00Z',
    })
    expect(updateRes.removedLocalOnly).toBe(false)
    expect(updateRes.queue).toHaveLength(1)
    expect(updateRes.queue[0].op).toBe('PENDING_CREATE')
    expect(updateRes.queue[0].clientRequestId).toBe('req-create-1')
    expect(updateRes.queue[0].payload).toEqual({
      title: '草稿',
      content: '第一句 + 补充',
      location: '上海',
    })
  })

  it('drops PENDING_CREATE on DELETE immediately as local-only removal', () => {
    const createRes = coalesceOutboxQueue([], {
      entityType: 'transaction',
      action: 'CREATE',
      localId: -202,
      clientRequestId: 'req-tx-1',
      payload: { amount: 1800, title: '咖啡' },
    })

    const deleteRes = coalesceOutboxQueue(createRes.queue, {
      entityType: 'transaction',
      action: 'DELETE',
      localId: -202,
    })
    expect(deleteRes.removedLocalOnly).toBe(true)
    expect(deleteRes.queue).toHaveLength(0)
  })

  it('merges UPDATE into PENDING_UPDATE and tracks serverId', () => {
    const firstUpdate = coalesceOutboxQueue([], {
      entityType: 'wish',
      action: 'UPDATE',
      localId: 55,
      serverId: 55,
      payload: { title: '海边民宿', budget: 120000 },
    })
    expect(firstUpdate.queue).toHaveLength(1)
    expect(firstUpdate.queue[0].op).toBe('PENDING_UPDATE')

    const secondUpdate = coalesceOutboxQueue(firstUpdate.queue, {
      entityType: 'wish',
      action: 'UPDATE',
      localId: 55,
      serverId: 55,
      payload: { note: '想看日出' },
    })
    expect(secondUpdate.queue).toHaveLength(1)
    expect(secondUpdate.queue[0].op).toBe('PENDING_UPDATE')
    expect(secondUpdate.queue[0].serverId).toBe(55)
    expect(secondUpdate.queue[0].payload).toEqual({
      title: '海边民宿',
      budget: 120000,
      note: '想看日出',
    })
  })

  it('replaces PENDING_UPDATE with PENDING_DELETE when deleting synced row', () => {
    const updRes = coalesceOutboxQueue([], {
      entityType: 'entry',
      action: 'UPDATE',
      localId: 88,
      serverId: 88,
      payload: { title: '修订标题' },
      stagedFiles: [{ name: 'a.jpg', type: 'image/jpeg', blob: new Blob(['123']) }],
    })
    const delRes = coalesceOutboxQueue(updRes.queue, {
      entityType: 'entry',
      action: 'DELETE',
      localId: 88,
      serverId: 88,
    })
    expect(delRes.removedLocalOnly).toBe(false)
    expect(delRes.queue).toHaveLength(1)
    expect(delRes.queue[0].op).toBe('PENDING_DELETE')
    expect(delRes.queue[0].serverId).toBe(88)
    expect(delRes.queue[0].stagedFiles).toBeUndefined()
  })

  it('collects pending ids by domain to protect pull merge', () => {
    const queue: OutboxEvent[] = [
      {
        id: '1',
        entityType: 'entry',
        op: 'PENDING_UPDATE',
        localId: 12,
        serverId: 12,
        clientRequestId: 'c1',
        payload: {},
        createdAt: '',
        updatedAt: '',
        retryCount: 0,
      },
      {
        id: '2',
        entityType: 'transaction',
        op: 'PENDING_CREATE',
        localId: -5,
        clientRequestId: 'c2',
        payload: {},
        createdAt: '',
        updatedAt: '',
        retryCount: 0,
      },
    ]
    const sets = pendingIdsByDomain(queue)
    expect(sets.entries.has(12)).toBe(true)
    expect(sets.transactions.has(-5)).toBe(true)
    expect(sets.wishes.size).toBe(0)
  })
})
