import { describe, expect, it } from 'vitest'
import type { LifeEntry, Transaction } from '../../types/api'
import {
  buildActivityHeatmap,
  buildDailySeries,
  buildForeignBreakdown,
  buildMonthlyTrend,
  buildPaymentBreakdown,
  computeMoMDelta,
  computeSavingsRate,
  effectiveExpenseCents,
} from '../dashboardMetrics'

const sampleTxs: Transaction[] = [
  {
    id: 1,
    amount: 5000,
    currency: 'CNY',
    original_amount: 5000,
    exchange_rate: 1,
    type: 'expense',
    category: '餐饮',
    title: '午餐',
    payment_method: '微信支付',
    occurred_at: '2026-11-10T12:00:00+08:00',
  },
  {
    id: 2,
    amount: 14500,
    currency: 'USD',
    original_amount: 2000,
    exchange_rate: 7.25,
    type: 'expense',
    category: '订阅',
    title: 'Claude',
    payment_method: '信用卡',
    occurred_at: '2026-11-12T10:00:00+08:00',
  },
  {
    id: 3,
    amount: 100000,
    type: 'expense',
    category: '利息手续费',
    title: '分期第1期',
    source: 'installment_repay',
    fee_amount: 500,
    principal_amount: 99500,
    payment_method: '银行卡',
    occurred_at: '2026-11-12T15:00:00+08:00',
  },
  {
    id: 4,
    amount: 800000,
    type: 'income',
    category: '工资',
    title: '发薪',
    payment_method: '银行卡',
    occurred_at: '2026-11-05T09:00:00+08:00',
  },
  {
    id: 5,
    amount: 10000,
    type: 'expense',
    category: '餐饮',
    title: '十月聚餐',
    payment_method: '支付宝',
    occurred_at: '2026-10-18T19:00:00+08:00',
  },
]

describe('dashboardMetrics', () => {
  it('counts only fee_amount for installment_repay transactions', () => {
    expect(effectiveExpenseCents(sampleTxs[0])).toBe(5000)
    expect(effectiveExpenseCents(sampleTxs[2])).toBe(500)
    expect(effectiveExpenseCents(sampleTxs[3])).toBe(0)
  })

  it('builds 6-month trend, daily series, payment and foreign breakdowns cleanly', () => {
    const trend = buildMonthlyTrend(sampleTxs, 2026, 11, 6)
    expect(trend).toHaveLength(6)
    const oct = trend[4]
    const nov = trend[5]
    expect(oct.expense).toBe(10000)
    expect(nov.expense).toBe(20000) // 5000 + 14500 + 500 fee
    expect(nov.income).toBe(800000)
    expect(nov.balance).toBe(780000)
    expect(nov.foreignCount).toBe(1)

    const daily = buildDailySeries(sampleTxs, 2026, 11)
    expect(daily.activeDays).toBe(2)
    expect(daily.peakDay?.day).toBe(12)
    expect(daily.peakDay?.expense).toBe(15000)

    const payments = buildPaymentBreakdown(sampleTxs, 2026, 11)
    expect(payments[0]).toMatchObject({ method: '信用卡', cents: 14500 })

    const foreign = buildForeignBreakdown(sampleTxs, 2026, 11)
    expect(foreign).toEqual([{ code: 'USD', originalTotal: 2000, cnyTotal: 14500, count: 1 }])
  })

  it('computes MoM delta, savings rate, and 26-week activity heatmap', () => {
    expect(computeMoMDelta(20000, 10000)).toEqual({ percent: 100, direction: 'up' })
    expect(computeMoMDelta(5000, 10000)).toEqual({ percent: -50, direction: 'down' })
    expect(computeSavingsRate(800000, 20000)).toBe(98)
    expect(computeSavingsRate(0, 20000)).toBeNull()

    const entries: LifeEntry[] = [
      {
        id: 1,
        type: 'life',
        title: '今日散页',
        content: '记录',
        occurred_at: '2026-11-29T10:00:00+08:00',
        is_private: false,
        attachments: [],
      },
      {
        id: 2,
        type: 'life',
        title: '昨日散页',
        content: '记录',
        occurred_at: '2026-11-28T10:00:00+08:00',
        is_private: false,
        attachments: [],
      },
    ]

    const hm = buildActivityHeatmap(entries, sampleTxs, 26, new Date('2026-11-29T12:00:00+08:00'))
    expect(hm.weeksGrid).toHaveLength(26)
    expect(hm.currentStreak).toBe(2)
    expect(hm.totalActiveDays).toBeGreaterThanOrEqual(4)
  })
})
