import type { InstallmentPlanSummary, LifeEntry, Transaction, Wish } from '../types/api'
import { isForeignCurrency, normalizeCurrency } from './currency'
import { beijingDateParts, isSpaceExhibitionCategory, parseOccurredDate } from './format'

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

export interface SavingsInsight {
  rate: number | null
  ringPct: number
  ringLabel: string
  deficitCents: number
  tone: 'moss' | 'warm' | 'muted'
}

export function buildSavingsInsight(income: number, expense: number): SavingsInsight {
  const safeIncome = Math.max(0, income)
  const safeExpense = Math.max(0, expense)
  if (safeIncome <= 0) {
    return {
      rate: null,
      ringPct: 0,
      ringLabel: '—',
      deficitCents: safeExpense,
      tone: 'muted',
    }
  }
  if (safeExpense > safeIncome) {
    return {
      rate: computeSavingsRate(safeIncome, safeExpense),
      ringPct: 100,
      ringLabel: '超支',
      deficitCents: safeExpense - safeIncome,
      tone: 'warm',
    }
  }
  const rate = Math.max(0, Math.min(100, Math.round(((safeIncome - safeExpense) / safeIncome) * 100)))
  return {
    rate,
    ringPct: rate,
    ringLabel: `${rate}%`,
    deficitCents: 0,
    tone: 'moss',
  }
}

export interface TargetDaysDelta {
  days: number
  label: string
  isOverdue: boolean
}

export function computeTargetDaysDelta(
  targetDate?: string | null,
  now: Date = new Date(),
): TargetDaysDelta | null {
  const parsed = parseOccurredDate(targetDate)
  if (!parsed.valid) return null
  const targetUtc = Date.UTC(Number(parsed.year), Number(parsed.month) - 1, Number(parsed.day))
  const nowBj = beijingDateParts(now)
  const nowUtc = Date.UTC(nowBj.year, nowBj.month - 1, nowBj.day)
  const days = Math.round((targetUtc - nowUtc) / 86_400_000)
  if (days === 0) {
    return { days: 0, label: '就在今日', isOverdue: false }
  }
  if (days > 0) {
    return { days, label: `距目标 ${days} 天`, isOverdue: false }
  }
  return { days, label: `已逾 ${Math.abs(days)} 天`, isOverdue: true }
}

export interface WishlistKindBucket {
  kind: 'item' | 'travel' | 'milestone'
  label: string
  colorVar: string
  count: number
  wantingCount: number
  budgetCents: number
  share: number
}

export interface WishlistInsights {
  total: number
  wantingCount: number
  fulfilledCount: number
  relinquishedCount: number
  fulfillmentRate: number
  pendingBudgetCents: number
  fulfilledBudgetCents: number
  fulfilledActualCents: number
  savingsDeltaCents: number
  kindBuckets: WishlistKindBucket[]
  nearestTarget: { wish: Wish; delta: TargetDaysDelta } | null
}

const WISH_KIND_META: {
  kind: 'item' | 'travel' | 'milestone'
  label: string
  colorVar: string
}[] = [
  { kind: 'item', label: '好物', colorVar: 'var(--accent-warm)' },
  { kind: 'travel', label: '旅程', colorVar: 'var(--accent-moss)' },
  { kind: 'milestone', label: '里程碑', colorVar: 'var(--spectrum-subscription)' },
]

export function buildWishlistInsights(
  wishes: Wish[],
  now: Date = new Date(),
): WishlistInsights {
  let wantingCount = 0
  let fulfilledCount = 0
  let relinquishedCount = 0
  let pendingBudgetCents = 0
  let fulfilledBudgetCents = 0
  let fulfilledActualCents = 0
  let totalBudgetCents = 0

  const bucketMap = new Map<
    'item' | 'travel' | 'milestone',
    { count: number; wantingCount: number; budgetCents: number }
  >([
    ['item', { count: 0, wantingCount: 0, budgetCents: 0 }],
    ['travel', { count: 0, wantingCount: 0, budgetCents: 0 }],
    ['milestone', { count: 0, wantingCount: 0, budgetCents: 0 }],
  ])

  let nearestTarget: { wish: Wish; delta: TargetDaysDelta } | null = null

  for (const w of wishes) {
    const status = (w.status || 'wanting').toLowerCase()
    const isWanting = !status || status === 'wanting' || status === 'pending' || status === 'shelved'
    const budget = Math.max(0, w.budget ?? 0)
    const actual = Math.max(0, w.actual_cost ?? 0)
    totalBudgetCents += budget

    const k = (w.kind === 'travel' || w.kind === 'milestone' ? w.kind : 'item') as
      | 'item'
      | 'travel'
      | 'milestone'
    const b = bucketMap.get(k)!
    b.count += 1
    b.budgetCents += budget

    if (isWanting) {
      wantingCount += 1
      b.wantingCount += 1
      pendingBudgetCents += budget
      const delta = computeTargetDaysDelta(w.target_date, now)
      if (delta) {
        if (!nearestTarget || delta.days < nearestTarget.delta.days) {
          nearestTarget = { wish: w, delta }
        }
      }
    } else if (status === 'fulfilled') {
      fulfilledCount += 1
      fulfilledBudgetCents += budget
      fulfilledActualCents += actual
    } else if (status === 'relinquished') {
      relinquishedCount += 1
    }
  }

  const total = wishes.length
  const resolvedBase = total - relinquishedCount
  const fulfillmentRate =
    resolvedBase > 0 ? Math.round((fulfilledCount / resolvedBase) * 100) : 0

  const kindBuckets: WishlistKindBucket[] = WISH_KIND_META.map((meta) => {
    const data = bucketMap.get(meta.kind)!
    const share =
      totalBudgetCents > 0
        ? data.budgetCents / totalBudgetCents
        : total > 0
          ? data.count / total
          : 0
    return {
      kind: meta.kind,
      label: meta.label,
      colorVar: meta.colorVar,
      count: data.count,
      wantingCount: data.wantingCount,
      budgetCents: data.budgetCents,
      share,
    }
  })

  return {
    total,
    wantingCount,
    fulfilledCount,
    relinquishedCount,
    fulfillmentRate,
    pendingBudgetCents,
    fulfilledBudgetCents,
    fulfilledActualCents,
    savingsDeltaCents: fulfilledBudgetCents - fulfilledActualCents,
    kindBuckets,
    nearestTarget,
  }
}

export interface InstallmentInsights {
  activeCount: number
  settledCount: number
  overdueCount: number
  totalPrincipal: number
  paidPrincipal: number
  remainingPrincipal: number
  totalFee: number
  paidFee: number
  remainingFee: number
  overallProgressPct: number
  nextDuePlan: InstallmentPlanSummary | null
}

export function buildInstallmentInsights(
  plans: InstallmentPlanSummary[],
): InstallmentInsights {
  let activeCount = 0
  let settledCount = 0
  let overdueCount = 0
  let totalPrincipal = 0
  let paidPrincipal = 0
  let remainingPrincipal = 0
  let totalFee = 0
  let paidFee = 0
  let remainingFee = 0
  let nextDuePlan: InstallmentPlanSummary | null = null

  for (const p of plans) {
    totalPrincipal += Math.max(0, p.principal ?? 0)
    paidPrincipal += Math.max(0, p.paid_principal ?? 0)
    remainingPrincipal += Math.max(0, p.remaining_principal ?? 0)
    totalFee += Math.max(0, p.total_fee ?? 0)
    paidFee += Math.max(0, p.paid_fee ?? 0)
    remainingFee += Math.max(0, p.remaining_fee ?? 0)

    if (p.status === 'settled') {
      settledCount += 1
      continue
    }

    activeCount += 1
    if (p.is_overdue) overdueCount += 1

    if (p.next_due_date) {
      if (!nextDuePlan || !nextDuePlan.next_due_date) {
        nextDuePlan = p
      } else {
        const curTs = parseOccurredDate(p.next_due_date).timestamp
        const bestTs = parseOccurredDate(nextDuePlan.next_due_date).timestamp
        if (curTs > 0 && (bestTs <= 0 || curTs < bestTs)) {
          nextDuePlan = p
        }
      }
    }
  }

  const totalDue = totalPrincipal + totalFee
  const totalPaid = paidPrincipal + paidFee
  const overallProgressPct =
    totalDue > 0 ? Math.min(100, Math.round((totalPaid / totalDue) * 100)) : 0

  return {
    activeCount,
    settledCount,
    overdueCount,
    totalPrincipal,
    paidPrincipal,
    remainingPrincipal,
    totalFee,
    paidFee,
    remainingFee,
    overallProgressPct,
    nextDuePlan,
  }
}

export function estimateReadingStats(
  entry: Pick<LifeEntry, 'title' | 'content'>,
): { charCount: number; readingMinutes: number } {
  const combined = `${entry.title ?? ''} ${entry.content ?? ''}`.replace(/\s+/g, '')
  const charCount = combined.length
  const readingMinutes = charCount === 0 ? 0 : Math.max(1, Math.ceil(charCount / 320))
  return { charCount, readingMinutes }
}

export interface EditorialStats {
  yearEntriesCount: number
  totalWords: number
  photoEntriesCount: number
  spaceSyncedCount: number
  activeRecordingDays: number
  recentStories: LifeEntry[]
}

export function buildEditorialStats(
  entries: LifeEntry[],
  year: number,
): EditorialStats {
  const yStr = String(year)
  let yearEntriesCount = 0
  let totalWords = 0
  let photoEntriesCount = 0
  let spaceSyncedCount = 0
  const yearDays = new Set<string>()

  for (const e of entries) {
    const p = parseOccurredDate(e.occurred_at)
    const { charCount } = estimateReadingStats(e)
    totalWords += charCount
    if ((e.attachments?.length ?? 0) > 0) photoEntriesCount += 1
    if ((e.attachments?.length ?? 0) > 0 || isSpaceExhibitionCategory(e.category)) {
      spaceSyncedCount += 1
    }
    if (p.valid && p.year === yStr) {
      yearEntriesCount += 1
      yearDays.add(p.dateKey)
    }
  }

  const recentStories = [...entries]
    .sort((a, b) => parseOccurredDate(b.occurred_at).timestamp - parseOccurredDate(a.occurred_at).timestamp)
    .slice(0, 4)

  return {
    yearEntriesCount,
    totalWords,
    photoEntriesCount,
    spaceSyncedCount,
    activeRecordingDays: yearDays.size,
    recentStories,
  }
}
