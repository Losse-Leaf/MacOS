import type { LifeEntry, Transaction } from '../types/api'
import { isForeignCurrency, normalizeCurrency } from './currency'
import { beijingDateParts, parseOccurredDate } from './format'

export interface MonthlyTrendPoint {
  key: string
  label: string
  shortLabel: string
  year: number
  month: number
  expense: number
  income: number
  balance: number
  count: number
  foreignCount: number
}

export interface DailySeriesPoint {
  day: number
  dateKey: string
  expense: number
  income: number
  count: number
}

export interface DailySeriesResult {
  days: DailySeriesPoint[]
  maxExpense: number
  avgDailyExpense: number
  activeDays: number
  peakDay: DailySeriesPoint | null
}

export interface PaymentBreakdownItem {
  method: string
  cents: number
  count: number
  ratio: number
  percent: number
}

export interface ForeignBreakdownItem {
  code: string
  originalTotal: number
  cnyTotal: number
  count: number
}

export interface HeatmapCell {
  dateKey: string
  label: string
  monthLabel: string
  entryCount: number
  photoCount: number
  txCount: number
  expenseCents: number
  allLevel: 0 | 1 | 2 | 3 | 4
  entryLevel: 0 | 1 | 2 | 3 | 4
  expenseLevel: 0 | 1 | 2 | 3 | 4
}

export interface ActivityHeatmapResult {
  weeksGrid: HeatmapCell[][]
  totalActiveDays: number
  currentStreak: number
  maxExpenseCents: number
  maxCount: number
}

export function effectiveExpenseCents(tx: Transaction): number {
  if (tx.type !== 'expense') return 0
  if (tx.source === 'installment_repay') {
    return Math.max(0, tx.fee_amount ?? 0)
  }
  return Math.max(0, tx.amount ?? 0)
}

export function buildMonthlyTrend(
  transactions: Transaction[],
  anchorYear: number,
  anchorMonth: number,
  months = 6,
): MonthlyTrendPoint[] {
  const buckets = new Map<string, MonthlyTrendPoint>()
  const ordered: MonthlyTrendPoint[] = []

  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(anchorYear, anchorMonth - 1 - i, 15))
    const y = d.getUTCFullYear()
    const m = d.getUTCMonth() + 1
    const key = `${y}-${String(m).padStart(2, '0')}`
    const point: MonthlyTrendPoint = {
      key,
      label: `${y}年${m}月`,
      shortLabel: `${m}月`,
      year: y,
      month: m,
      expense: 0,
      income: 0,
      balance: 0,
      count: 0,
      foreignCount: 0,
    }
    buckets.set(key, point)
    ordered.push(point)
  }

  for (const tx of transactions) {
    const parsed = parseOccurredDate(tx.occurred_at)
    if (!parsed.valid) continue
    const key = `${parsed.year}-${parsed.month}`
    const bucket = buckets.get(key)
    if (!bucket) continue

    bucket.count += 1
    if (isForeignCurrency(tx.currency)) {
      bucket.foreignCount += 1
    }
    if (tx.type === 'income') {
      bucket.income += Math.max(0, tx.amount ?? 0)
    } else {
      bucket.expense += effectiveExpenseCents(tx)
    }
  }

  for (const pt of ordered) {
    pt.balance = pt.income - pt.expense
  }
  return ordered
}

export function buildDailySeries(
  transactions: Transaction[],
  year: number,
  month: number,
): DailySeriesResult {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const yStr = String(year)
  const mStr = String(month).padStart(2, '0')
  const days: DailySeriesPoint[] = []

  for (let day = 1; day <= daysInMonth; day++) {
    days.push({
      day,
      dateKey: `${yStr}-${mStr}-${String(day).padStart(2, '0')}`,
      expense: 0,
      income: 0,
      count: 0,
    })
  }

  for (const tx of transactions) {
    const parsed = parseOccurredDate(tx.occurred_at)
    if (!parsed.valid || parsed.year !== yStr || parsed.month !== mStr) continue
    const dayIdx = Number(parsed.day) - 1
    const slot = days[dayIdx]
    if (!slot) continue
    slot.count += 1
    if (tx.type === 'income') {
      slot.income += Math.max(0, tx.amount ?? 0)
    } else {
      slot.expense += effectiveExpenseCents(tx)
    }
  }

  let maxExpense = 0
  let totalExpense = 0
  let activeDays = 0
  let peakDay: DailySeriesPoint | null = null

  for (const d of days) {
    if (d.expense > 0) {
      activeDays += 1
      totalExpense += d.expense
    }
    if (d.expense > maxExpense) {
      maxExpense = d.expense
      peakDay = d
    }
  }

  return {
    days,
    maxExpense,
    avgDailyExpense: activeDays > 0 ? Math.round(totalExpense / activeDays) : 0,
    activeDays,
    peakDay,
  }
}

export function buildPaymentBreakdown(
  transactions: Transaction[],
  year: number,
  month: number,
): PaymentBreakdownItem[] {
  const yStr = String(year)
  const mStr = String(month).padStart(2, '0')
  const map = new Map<string, { cents: number; count: number }>()
  let total = 0

  for (const tx of transactions) {
    const parsed = parseOccurredDate(tx.occurred_at)
    if (!parsed.valid || parsed.year !== yStr || parsed.month !== mStr) continue
    const exp = effectiveExpenseCents(tx)
    if (exp <= 0) continue
    const method = (tx.payment_method ?? '').trim() || '其他'
    const cur = map.get(method) ?? { cents: 0, count: 0 }
    cur.cents += exp
    cur.count += 1
    map.set(method, cur)
    total += exp
  }

  if (total <= 0) return []
  return Array.from(map.entries())
    .sort((a, b) => b[1].cents - a[1].cents)
    .map(([method, info]) => ({
      method,
      cents: info.cents,
      count: info.count,
      ratio: info.cents / total,
      percent: Math.round((info.cents / total) * 100),
    }))
}

export function buildForeignBreakdown(
  transactions: Transaction[],
  year: number,
  month: number,
): ForeignBreakdownItem[] {
  const yStr = String(year)
  const mStr = String(month).padStart(2, '0')
  const map = new Map<string, ForeignBreakdownItem>()

  for (const tx of transactions) {
    if (tx.type !== 'expense' || tx.source === 'installment_repay') continue
    const parsed = parseOccurredDate(tx.occurred_at)
    if (!parsed.valid || parsed.year !== yStr || parsed.month !== mStr) continue
    const code = normalizeCurrency(tx.currency)
    if (code === 'CNY') continue
    const orig = Math.max(0, tx.original_amount ?? 0)
    if (orig <= 0) continue

    const cur = map.get(code) ?? { code, originalTotal: 0, cnyTotal: 0, count: 0 }
    cur.originalTotal += orig
    cur.cnyTotal += Math.max(0, tx.amount ?? 0)
    cur.count += 1
    map.set(code, cur)
  }

  return Array.from(map.values()).sort((a, b) => b.cnyTotal - a.cnyTotal)
}

function quantizeLevel(value: number, maxVal: number): 0 | 1 | 2 | 3 | 4 {
  if (value <= 0 || maxVal <= 0) return 0
  const r = value / maxVal
  if (r <= 0.25) return 1
  if (r <= 0.5) return 2
  if (r <= 0.75) return 3
  return 4
}

export function buildActivityHeatmap(
  entries: LifeEntry[],
  transactions: Transaction[],
  weeks = 26,
  now: Date = new Date(),
): ActivityHeatmapResult {
  const entryCounts = new Map<string, { entries: number; photos: number }>()
  for (const e of entries) {
    const p = parseOccurredDate(e.occurred_at)
    if (!p.valid || !p.dateKey) continue
    const cur = entryCounts.get(p.dateKey) ?? { entries: 0, photos: 0 }
    cur.entries += 1
    cur.photos += e.attachments?.length ?? 0
    entryCounts.set(p.dateKey, cur)
  }

  const txCounts = new Map<string, { count: number; expenseCents: number }>()
  for (const tx of transactions) {
    const p = parseOccurredDate(tx.occurred_at)
    if (!p.valid || !p.dateKey) continue
    const cur = txCounts.get(p.dateKey) ?? { count: 0, expenseCents: 0 }
    cur.count += 1
    cur.expenseCents += effectiveExpenseCents(tx)
    txCounts.set(p.dateKey, cur)
  }

  const todayBj = beijingDateParts(now)
  const todayUtc = new Date(Date.UTC(todayBj.year, todayBj.month - 1, todayBj.day))
  // 周一作为每周第一天 (0=Mon .. 6=Sun)
  const dowMon0 = (todayUtc.getUTCDay() + 6) % 7
  const endSunday = new Date(todayUtc.getTime() + (6 - dowMon0) * 86_400_000)
  const totalDays = weeks * 7
  const startDate = new Date(endSunday.getTime() - (totalDays - 1) * 86_400_000)

  let maxExpenseCents = 0
  let maxEntryCount = 0
  let maxTotalCount = 0

  const rawCells: Array<{
    dateKey: string
    label: string
    monthLabel: string
    entryCount: number
    photoCount: number
    txCount: number
    expenseCents: number
    isFuture: boolean
  }> = []

  for (let i = 0; i < totalDays; i++) {
    const cur = new Date(startDate.getTime() + i * 86_400_000)
    const y = cur.getUTCFullYear()
    const m = cur.getUTCMonth() + 1
    const d = cur.getUTCDate()
    const dateKey = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    const isFuture = cur.getTime() > todayUtc.getTime()

    const eStat = entryCounts.get(dateKey) ?? { entries: 0, photos: 0 }
    const tStat = txCounts.get(dateKey) ?? { count: 0, expenseCents: 0 }
    const totalCount = eStat.entries + tStat.count

    if (!isFuture) {
      if (tStat.expenseCents > maxExpenseCents) maxExpenseCents = tStat.expenseCents
      if (eStat.entries > maxEntryCount) maxEntryCount = eStat.entries
      if (totalCount > maxTotalCount) maxTotalCount = totalCount
    }

    rawCells.push({
      dateKey,
      label: `${y}年${m}月${d}日`,
      monthLabel: d <= 7 ? `${m}月` : '',
      entryCount: isFuture ? 0 : eStat.entries,
      photoCount: isFuture ? 0 : eStat.photos,
      txCount: isFuture ? 0 : tStat.count,
      expenseCents: isFuture ? 0 : tStat.expenseCents,
      isFuture,
    })
  }

  const weeksGrid: HeatmapCell[][] = []
  let totalActiveDays = 0

  for (let w = 0; w < weeks; w++) {
    const col: HeatmapCell[] = []
    for (let r = 0; r < 7; r++) {
      const item = rawCells[w * 7 + r]
      const totalCount = item.entryCount + item.txCount
      if (!item.isFuture && totalCount > 0) totalActiveDays += 1
      col.push({
        dateKey: item.dateKey,
        label: item.label,
        monthLabel: item.monthLabel,
        entryCount: item.entryCount,
        photoCount: item.photoCount,
        txCount: item.txCount,
        expenseCents: item.expenseCents,
        allLevel: quantizeLevel(totalCount, maxTotalCount),
        entryLevel: quantizeLevel(item.entryCount, maxEntryCount),
        expenseLevel: quantizeLevel(item.expenseCents, maxExpenseCents),
      })
    }
    weeksGrid.push(col)
  }

  // 计算截止今日（若今日尚无记录可容错从昨日起算）的连续活跃天数
  const todayKey = `${todayBj.yearStr}-${todayBj.monthStr}-${todayBj.dayStr}`
  let cursorUtc = todayUtc.getTime()
  const todayTotal = (entryCounts.get(todayKey)?.entries ?? 0) + (txCounts.get(todayKey)?.count ?? 0)
  if (todayTotal === 0) {
    cursorUtc -= 86_400_000
  }
  let currentStreak = 0
  for (let i = 0; i < totalDays; i++) {
    const dt = new Date(cursorUtc - i * 86_400_000)
    const key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
    const total = (entryCounts.get(key)?.entries ?? 0) + (txCounts.get(key)?.count ?? 0)
    if (total > 0) {
      currentStreak += 1
    } else {
      break
    }
  }

  return {
    weeksGrid,
    totalActiveDays,
    currentStreak,
    maxExpenseCents,
    maxCount: maxTotalCount,
  }
}

export function computeMoMDelta(
  current: number,
  previous: number,
): { percent: number | null; direction: 'up' | 'down' | 'flat' } {
  if (previous <= 0) {
    return { percent: null, direction: current > 0 ? 'up' : 'flat' }
  }
  const pct = Math.round(((current - previous) / previous) * 100)
  return {
    percent: pct,
    direction: pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat',
  }
}

export function computeSavingsRate(income: number, expense: number): number | null {
  if (income <= 0) return null
  return Math.round(((income - expense) / income) * 100)
}
