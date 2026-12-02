import { describe, expect, it } from 'vitest'
import type { InstallmentPlanSummary, LifeEntry, Transaction, Wish } from '../../types/api'
import {
  buildActivityHeatmap,
  buildDailySeries,
  buildEditorialStats,
  buildForeignBreakdown,
  buildInstallmentInsights,
  buildMonthlyTrend,
  buildPaymentBreakdown,
  buildSavingsInsight,
  buildWishlistInsights,
  computeMoMDelta,
  computeSavingsRate,
  computeTargetDaysDelta,
  effectiveExpenseCents,
  estimateReadingStats,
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
    expect(buildSavingsInsight(800000, 20000)).toEqual({
      rate: 98,
      ringPct: 98,
      ringLabel: '98%',
      deficitCents: 0,
      tone: 'moss',
    })
    expect(buildSavingsInsight(5000, 5000)).toEqual({
      rate: 0,
      ringPct: 0,
      ringLabel: '0%',
      deficitCents: 0,
      tone: 'moss',
    })
    expect(buildSavingsInsight(650, 7550)).toEqual({
      rate: -1062,
      ringPct: 100,
      ringLabel: '超支',
      deficitCents: 6900,
      tone: 'warm',
    })
    expect(buildSavingsInsight(0, 7550)).toEqual({
      rate: null,
      ringPct: 0,
      ringLabel: '—',
      deficitCents: 7550,
      tone: 'muted',
    })
    expect(buildSavingsInsight(0, 0)).toEqual({
      rate: null,
      ringPct: 0,
      ringLabel: '—',
      deficitCents: 0,
      tone: 'muted',
    })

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

  it('computes wishlist insights, target countdowns, installment progress, and editorial stats', () => {
    const now = new Date('2026-11-20T12:00:00+08:00')
    expect(computeTargetDaysDelta('2026-11-25T00:00:00+08:00', now)).toEqual({
      days: 5,
      label: '距目标 5 天',
      isOverdue: false,
    })
    expect(computeTargetDaysDelta('2026-11-20T00:00:00+08:00', now)).toEqual({
      days: 0,
      label: '就在今日',
      isOverdue: false,
    })
    expect(computeTargetDaysDelta('2026-11-17T00:00:00+08:00', now)).toEqual({
      days: -3,
      label: '已逾 3 天',
      isOverdue: true,
    })

    const wishes: Wish[] = [
      {
        id: 1,
        title: '富士 X100VI',
        kind: 'item',
        budget: 1200000,
        actual_cost: 0,
        status: 'wanting',
        target_date: '2026-11-30T00:00:00+08:00',
        attachments: [],
      },
      {
        id: 2,
        title: '川西秋色之旅',
        kind: 'travel',
        budget: 500000,
        actual_cost: 420000,
        status: 'fulfilled',
        attachments: [],
      },
      {
        id: 3,
        title: '冲动消费',
        kind: 'item',
        budget: 100000,
        actual_cost: 0,
        status: 'relinquished',
        attachments: [],
      },
    ]

    const wi = buildWishlistInsights(wishes, now)
    expect(wi.total).toBe(3)
    expect(wi.wantingCount).toBe(1)
    expect(wi.fulfilledCount).toBe(1)
    expect(wi.relinquishedCount).toBe(1)
    expect(wi.fulfillmentRate).toBe(50)
    expect(wi.pendingBudgetCents).toBe(1200000)
    expect(wi.savingsDeltaCents).toBe(80000)
    expect(wi.nearestTarget?.wish.id).toBe(1)
    expect(wi.nearestTarget?.delta.days).toBe(10)

    const plans: InstallmentPlanSummary[] = [
      {
        id: 10,
        channel_id: 1,
        channel_code: 'huabei',
        title: 'MacBook Pro',
        kind: 'expense',
        principal: 1000000,
        periods: 10,
        fee_mode: 'none',
        fee_value: 0,
        total_fee: 10000,
        first_due_date: '2026-09-10',
        repay_day: 10,
        status: 'active',
        remaining_principal: 700000,
        remaining_fee: 7000,
        remaining_total: 707000,
        paid_principal: 300000,
        paid_fee: 3000,
        paid_total: 303000,
        paid_periods: 3,
        next_due_date: '2026-12-10',
        next_principal: 100000,
        next_fee: 1000,
        next_total: 101000,
        is_overdue: false,
        overdue_days: 0,
      },
    ]
    const ii = buildInstallmentInsights(plans)
    expect(ii.activeCount).toBe(1)
    expect(ii.overallProgressPct).toBe(30)
    expect(ii.nextDuePlan?.id).toBe(10)

    const entries: LifeEntry[] = [
      {
        id: 1,
        type: 'life',
        category: 'Photography',
        title: '冬日晴朗',
        content: '阳光穿过百叶窗落在书桌上。',
        occurred_at: '2026-11-15T10:00:00+08:00',
        is_private: false,
        attachments: [],
      },
    ]
    expect(estimateReadingStats(entries[0])).toEqual({ charCount: 17, readingMinutes: 1 })
    const ed = buildEditorialStats(entries, 2026)
    expect(ed.yearEntriesCount).toBe(1)
    expect(ed.spaceSyncedCount).toBe(1)
    expect(ed.totalWords).toBe(17)
    expect(ed.activeRecordingDays).toBe(1)
  })
})
