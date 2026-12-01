<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  ArrowDownRight,
  ArrowUpRight,
  BookOpen,
  Calendar,
  CreditCard,
  ExternalLink,
  Feather,
  History,
  Layers,
  Plus,
  RefreshCw,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-vue-next'
import { useAnimatedNumber } from '../composables/useAnimatedNumber'
import { api } from '../services/api'
import { openExternalUrl } from '../services/credentials'
import {
  activeInstallmentsCount,
  appStore,
  mediaUrl,
  openLedgerMonth,
  refreshAll,
  refreshMonthlySummary,
  selectEntry,
  selectSpace,
  showToast,
  wantingWishesCount,
} from '../stores/appStore'
import {
  formatCurrencyAmount,
  formatRate,
  isForeignCurrency,
  parseQuickMultiCurrencyInput,
} from '../utils/currency'
import {
  buildDailySeries,
  buildEditorialStats,
  buildForeignBreakdown,
  buildMonthlyTrend,
  computeMoMDelta,
  computeSavingsRate,
  estimateReadingStats,
  type HeatmapCell,
} from '../utils/dashboardMetrics'
import {
  beijingDateParts,
  categoryColorVar,
  compactListDate,
  deriveDisplayTitle,
  deriveExcerpt,
  formatBeijingISO,
  formatYuan,
  inferQuickLedgerCategory,
  parseOccurredDate,
  VESPER_SPACE_URL,
} from '../utils/format'
import ActivityHeatmapCard from './dashboard/ActivityHeatmapCard.vue'
import CashflowTrendChart from './dashboard/CashflowTrendChart.vue'
import DonutSpectrumChart from './dashboard/DonutSpectrumChart.vue'
import ExchangeRateStrip from './dashboard/ExchangeRateStrip.vue'

const nowParts = computed(() => beijingDateParts())

const greeting = computed(() => {
  const h = nowParts.value.hour
  const name = appStore.profile.name || appStore.accountName || '主理人'
  if (h < 6) return `夜深了，${name}`
  if (h < 11) return `早安，${name}`
  if (h < 14) return `午安，${name}`
  if (h < 18) return `下午好，${name}`
  return `晚上好，${name}`
})

const dateSubtitle = computed(() => {
  const p = nowParts.value
  return `${p.year}年${Number(p.month)}月${Number(p.day)}日 · ${p.weekday} · 北京时间`
})

// ── KPI 指标计算 ──
const monthlyTrend = computed(() =>
  buildMonthlyTrend(appStore.transactions, nowParts.value.year, nowParts.value.month, 6),
)

const currentMonthPoint = computed(() => monthlyTrend.value[monthlyTrend.value.length - 1])
const prevMonthPoint = computed(() => monthlyTrend.value[monthlyTrend.value.length - 2])

const monthExpenseCents = computed(() =>
  appStore.selectedLedgerYear === nowParts.value.year && appStore.selectedLedgerMonth === nowParts.value.month
    ? appStore.transactionSummary.total_expense
    : (currentMonthPoint.value?.expense ?? 0),
)
const monthIncomeCents = computed(() =>
  appStore.selectedLedgerYear === nowParts.value.year && appStore.selectedLedgerMonth === nowParts.value.month
    ? appStore.transactionSummary.total_income
    : (currentMonthPoint.value?.income ?? 0),
)
const monthBalanceCents = computed(() => monthIncomeCents.value - monthExpenseCents.value)

const animatedExpense = useAnimatedNumber(() => monthExpenseCents.value)
const animatedBalance = useAnimatedNumber(() => monthBalanceCents.value)
const animatedEntriesCount = useAnimatedNumber(() => appStore.entries.length)
const animatedRemainingInstallment = useAnimatedNumber(() =>
  appStore.installmentPlans
    .filter((p) => p.status === 'active')
    .reduce((sum, p) => sum + (p.remaining_principal ?? 0), 0),
)

const momExpenseDelta = computed(() =>
  computeMoMDelta(monthExpenseCents.value, prevMonthPoint.value?.expense ?? 0),
)

const savingsRate = computed(() => computeSavingsRate(monthIncomeCents.value, monthExpenseCents.value))

const currentDailySeries = computed(() =>
  buildDailySeries(appStore.transactions, nowParts.value.year, nowParts.value.month),
)

// 本月支出 Sparkline 路径（近 14 个有效日或当月前段）
const expenseSparklinePath = computed(() => {
  const days = currentDailySeries.value.days.slice(-16)
  if (days.length < 2) return ''
  const maxVal = Math.max(100, ...days.map((d) => d.expense))
  return days
    .map((d, i) => {
      const x = (i / (days.length - 1)) * 112
      const y = 26 - (d.expense / maxVal) * 22
      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`
    })
    .join(' ')
})

const entriesSparkBars = computed(() => {
  const buckets = [0, 0, 0, 0, 0, 0, 0, 0]
  const nowMs = Date.now()
  for (const e of appStore.entries) {
    const p = parseOccurredDate(e.occurred_at)
    if (!p.valid) continue
    const weeksAgo = Math.floor((nowMs - p.timestamp) / (7 * 86_400_000))
    if (weeksAgo >= 0 && weeksAgo < 8) {
      buckets[7 - weeksAgo] += 1
    }
  }
  const maxVal = Math.max(1, ...buckets)
  return buckets.map((cnt, i) => ({
    idx: i,
    count: cnt,
    heightPct: Math.max(18, Math.round((cnt / maxVal) * 100)),
  }))
})

const thisMonthEntriesCount = computed(() => {
  const y = nowParts.value.yearStr
  const m = nowParts.value.monthStr
  return appStore.entries.filter((e) => {
    const p = parseOccurredDate(e.occurred_at)
    return p.valid && p.year === y && p.month === m
  }).length
})

const foreignMonthBreakdown = computed(() =>
  buildForeignBreakdown(appStore.transactions, nowParts.value.year, nowParts.value.month),
)

const donutItems = computed(() => {
  const map = appStore.transactionSummary.category_breakdown ?? {}
  const total = monthExpenseCents.value
  if (total <= 0) return []
  return Object.entries(map)
    .sort((a, b) => b[1] - a[1])
    .map(([category, cents]) => ({
      category,
      cents,
      ratio: Math.max(0.02, cents / total),
      percent: Math.round((cents / total) * 100),
    }))
})

// 岁时与手记写作纵览
const editorialStats = computed(() =>
  buildEditorialStats(appStore.entries, nowParts.value.year),
)
const yearTotalWords = computed(
  () => appStore.almanac?.prologue.total_words || editorialStats.value.totalWords,
)
const yearActiveDays = computed(
  () => appStore.almanac?.prologue.active_days || editorialStats.value.activeRecordingDays,
)
const hoveredSparkIdx = ref<number | null>(null)

function handleHeatmapDaySelect(cell: HeatmapCell) {
  const matchedEntry = appStore.entries.find((e) => {
    const p = parseOccurredDate(e.occurred_at)
    return p.valid && p.dateKey === cell.dateKey
  })
  if (matchedEntry) {
    void selectEntry(matchedEntry.id, true)
    return
  }
  const [y, m] = cell.dateKey.split('-').map(Number)
  if (y && m) {
    void openLedgerMonth(y, m)
  } else {
    selectSpace('ledger')
  }
}

// 心愿统计
const fulfilledWishesCount = computed(
  () => appStore.wishes.filter((w) => w.status === 'fulfilled').length,
)
const wishProgressPercent = computed(() => {
  const total = appStore.wishes.length
  return total > 0 ? Math.round((fulfilledWishesCount.value / total) * 100) : 0
})

const recentTransactions = computed(() => appStore.transactions.slice(0, 5))

// ── 快捷多币种记账台 ──
const quickInput = ref('')
const quickCurrency = ref('CNY')
const isSubmittingQuick = ref(false)

const parsedQuick = computed(() =>
  parseQuickMultiCurrencyInput(quickInput.value, appStore.exchangeRates, quickCurrency.value),
)
const inferredQuickCategory = computed(() => {
  const { title, type } = parsedQuick.value
  const known = type === 'income' ? appStore.incomeCategories : appStore.expenseCategories
  return inferQuickLedgerCategory(title, type, known, appStore.categoryItems)
})

async function submitQuickFromDashboard() {
  if (isSubmittingQuick.value) return
  const parsed = parsedQuick.value
  if (!parsed.amountCents || parsed.amountCents <= 0) {
    showToast('请输入金额与摘要（如：42.5 咖啡 或 $19.99 Claude）', true)
    return
  }
  isSubmittingQuick.value = true
  try {
    const resolvedCategory = inferredQuickCategory.value
    const created = await api.createTransaction({
      amount: parsed.amountCents,
      currency: parsed.currency,
      original_amount: parsed.originalAmount ?? parsed.amountCents,
      exchange_rate: parsed.exchangeRate,
      type: parsed.type,
      category: resolvedCategory,
      title: parsed.title || resolvedCategory,
      payment_method: appStore.paymentMethods[0] || '微信支付',
      occurred_at: formatBeijingISO(),
      client_request_id: crypto.randomUUID(),
    })
    appStore.transactions = [created, ...appStore.transactions]
    quickInput.value = ''
    const displayToast = isForeignCurrency(parsed.currency)
      ? `${formatCurrencyAmount(parsed.originalAmount ?? 0, parsed.currency)} (≈ ${formatYuan(parsed.amountCents)})`
      : formatYuan(parsed.amountCents)
    showToast(`已记入账本：${displayToast}`)
    await refreshMonthlySummary(nowParts.value.year, nowParts.value.month)
    void refreshAll(true)
  } catch (err) {
    showToast(err instanceof Error ? err.message : '快速记账失败', true)
  } finally {
    isSubmittingQuick.value = false
  }
}

function handleTrendMonthSelect(year: number, month: number) {
  void openLedgerMonth(year, month)
}

function handleDonutSelect() {
  selectSpace('ledger', { ledgerTab: 'transactions' })
}
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col bg-[var(--paper)]">
    <!-- 顶部中控头部 -->
    <header
      data-tauri-drag-region
      class="tauri-drag shrink-0 px-8 pt-5 pb-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-4"
      :class="appStore.sidebarCollapsed ? 'pl-[112px]' : ''"
    >
      <div class="min-w-0">
        <h1 class="font-serif-editorial text-[24px] font-semibold tracking-tight text-[var(--ink-primary)] truncate">
          {{ greeting }}
        </h1>
        <div class="flex items-center gap-2 font-mono-tabular text-[11.5px] text-[var(--ink-muted)] mt-0.5">
          <Calendar class="w-3.5 h-3.5 text-[var(--accent-warm)]" />
          <span>{{ dateSubtitle }}</span>
        </div>
      </div>

      <div class="flex items-center gap-2">
        <button
          type="button"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--paper-subtle)] hover:bg-[var(--paper-elevated)] border border-[var(--border-subtle)] text-[12px] text-[var(--ink-primary)] transition-colors cursor-pointer"
          @click="appStore.showNewEntryModal = true"
        >
          <BookOpen class="w-3.5 h-3.5 text-[var(--accent-moss)]" />
          <span>写散页</span>
        </button>

        <button
          type="button"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--paper-subtle)] hover:bg-[var(--paper-elevated)] border border-[var(--border-subtle)] text-[12px] text-[var(--ink-primary)] transition-colors cursor-pointer"
          @click="appStore.wishModal = { open: true, editing: null }"
        >
          <Sparkles class="w-3.5 h-3.5 text-[var(--tag-motion)]" />
          <span>许心愿</span>
        </button>

        <button
          type="button"
          class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[var(--accent-warm)] text-white text-[12.5px] font-medium hover:opacity-92 transition-opacity cursor-pointer"
          @click="appStore.transactionModal = { open: true, editing: null }"
        >
          <Plus class="w-3.5 h-3.5" />
          <span>记一笔</span>
        </button>

        <button
          type="button"
          class="p-2 rounded-xl text-[var(--ink-secondary)] hover:bg-[var(--paper-subtle)] transition-colors cursor-pointer"
          title="全库同步 (⌘R)"
          aria-label="全库同步"
          @click="refreshAll(false)"
        >
          <RefreshCw class="w-4 h-4" :class="{ 'animate-spin text-[var(--accent-warm)]': appStore.isLoading }" />
        </button>
      </div>
    </header>

    <!-- Bento 数据大盘滚动区 -->
    <div class="flex-1 min-h-0 overflow-y-auto paper-scroll px-8 py-6">
      <div class="bento-container max-w-[1160px] mx-auto flex flex-col gap-5 pb-10">
        <!-- Row 1：4 张高密度 KPI Bento 卡片（支持弹性跳变 + Sparkline + 储蓄环） -->
        <section class="bento-kpi-grid stagger-grid" aria-label="核心资产与生活指标">
          <!-- KPI 1: 本月支出 -->
          <article
            class="bento-card bento-card-interactive p-4.5 flex flex-col justify-between gap-3 cursor-pointer"
            @click="selectSpace('ledger')"
          >
            <div class="flex items-start justify-between gap-2">
              <div>
                <div class="text-[11.5px] text-[var(--ink-muted)] font-medium">本月支出 (CNY)</div>
                <div class="font-mono-tabular text-[24px] font-semibold tracking-tight text-[var(--ink-primary)] mt-1">
                  {{ formatYuan(animatedExpense) }}
                </div>
              </div>
              <span
                v-if="momExpenseDelta.percent !== null"
                class="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full font-mono-tabular text-[10.5px] font-medium"
                :class="
                  momExpenseDelta.direction === 'up'
                    ? 'bg-[var(--accent-warm-soft)] text-[var(--accent-warm)]'
                    : 'bg-[var(--accent-moss-soft)] text-[var(--accent-moss)]'
                "
              >
                <TrendingUp v-if="momExpenseDelta.direction === 'up'" class="w-3 h-3" />
                <TrendingDown v-else class="w-3 h-3" />
                <span>{{ momExpenseDelta.percent > 0 ? `+${momExpenseDelta.percent}` : momExpenseDelta.percent }}%</span>
              </span>
            </div>

            <div class="flex items-end justify-between gap-2">
              <div class="flex flex-wrap gap-1">
                <span
                  v-for="fb in foreignMonthBreakdown.slice(0, 2)"
                  :key="fb.code"
                  class="px-1.5 py-0.5 rounded bg-[var(--paper-subtle)] font-mono-tabular text-[10px] text-[var(--ink-secondary)]"
                >
                  含 {{ formatCurrencyAmount(fb.originalTotal, fb.code) }}
                </span>
                <span v-if="!foreignMonthBreakdown.length" class="text-[11px] text-[var(--ink-muted)]">
                  日均 {{ formatYuan(currentDailySeries.avgDailyExpense, false) }}
                </span>
              </div>

              <svg v-if="expenseSparklinePath" viewBox="0 0 112 28" class="w-24 h-7 shrink-0 overflow-visible" aria-hidden="true">
                <path
                  :d="expenseSparklinePath"
                  fill="none"
                  stroke="var(--accent-warm)"
                  stroke-width="1.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  class="chart-line-anim"
                />
              </svg>
            </div>
          </article>

          <!-- KPI 2: 本月结余 & 储蓄环 -->
          <article
            class="bento-card bento-card-interactive p-4.5 flex items-center justify-between gap-3 cursor-pointer"
            @click="selectSpace('ledger')"
          >
            <div class="min-w-0 flex flex-col justify-between h-full gap-2">
              <div>
                <div class="text-[11.5px] text-[var(--ink-muted)] font-medium">本月结余</div>
                <div
                  class="font-mono-tabular text-[24px] font-semibold tracking-tight mt-1 truncate"
                  :class="monthBalanceCents >= 0 ? 'text-[var(--accent-moss)]' : 'text-[var(--accent-warm)]'"
                >
                  {{ formatYuan(animatedBalance) }}
                </div>
              </div>
              <div class="font-mono-tabular text-[11px] text-[var(--ink-muted)]">
                收入 {{ formatYuan(monthIncomeCents) }}
              </div>
            </div>

            <div class="relative w-14 h-14 shrink-0 flex items-center justify-center">
              <svg viewBox="0 0 56 56" class="w-full h-full -rotate-90" aria-hidden="true">
                <circle cx="28" cy="28" r="22" fill="none" stroke="var(--paper-subtle)" stroke-width="5" />
                <circle
                  cx="28"
                  cy="28"
                  r="22"
                  fill="none"
                  :stroke="(savingsRate ?? 0) >= 0 ? 'var(--accent-moss)' : 'var(--accent-warm)'"
                  stroke-width="5"
                  stroke-linecap="round"
                  :stroke-dasharray="`${Math.max(0, Math.min(100, savingsRate ?? 0)) * 1.382} 138.2`"
                  class="transition-[stroke-dasharray] duration-500"
                />
              </svg>
              <span class="absolute font-mono-tabular text-[10.5px] font-semibold text-[var(--ink-primary)]">
                {{ savingsRate !== null ? `${savingsRate}%` : '—' }}
              </span>
            </div>
          </article>

          <!-- KPI 3: 生活档案 & 8 周写作脉冲 -->
          <article
            class="bento-card bento-card-interactive p-4.5 flex flex-col justify-between gap-3 cursor-pointer"
            @click="selectSpace('journal')"
          >
            <div class="flex items-start justify-between gap-2">
              <div>
                <div class="text-[11.5px] text-[var(--ink-muted)] font-medium">散页档案</div>
                <div class="font-mono-tabular text-[24px] font-semibold tracking-tight text-[var(--ink-primary)] mt-1">
                  {{ animatedEntriesCount }}
                  <span class="text-[12px] font-normal text-[var(--ink-muted)]">篇</span>
                </div>
              </div>
              <span class="px-2 py-0.5 rounded-full bg-[var(--accent-moss-soft)] text-[var(--accent-moss)] font-mono-tabular text-[10.5px]">
                本月 +{{ thisMonthEntriesCount }}
              </span>
            </div>

            <div class="flex items-end justify-between gap-2">
              <span class="text-[11px] text-[var(--ink-muted)] font-mono-tabular">
                <template v-if="hoveredSparkIdx !== null">
                  近第 {{ 8 - hoveredSparkIdx }} 周 · {{ entriesSparkBars[hoveredSparkIdx]?.count ?? 0 }} 篇
                </template>
                <template v-else>
                  累计写作 {{ yearTotalWords.toLocaleString('zh-CN') }} 字
                </template>
              </span>
              <div class="flex items-end gap-1 h-7">
                <span
                  v-for="b in entriesSparkBars"
                  :key="b.idx"
                  class="w-1.5 rounded-full bg-[var(--accent-moss)]/75 hover:bg-[var(--accent-moss)] chart-bar-anim transition-colors cursor-pointer"
                  :style="{ height: `${b.heightPct}%`, animationDelay: `${b.idx * 40}ms` }"
                  @mouseenter="hoveredSparkIdx = b.idx"
                  @mouseleave="hoveredSparkIdx = null"
                />
              </div>
            </div>
          </article>

          <!-- KPI 4: 分期与心愿双轨 -->
          <article
            class="bento-card bento-card-interactive p-4.5 flex flex-col justify-between gap-3 cursor-pointer"
            @click="selectSpace(activeInstallmentsCount > 0 ? 'ledger' : 'wishlist', activeInstallmentsCount > 0 ? { ledgerTab: 'installments' } : undefined)"
          >
            <div class="flex items-start justify-between gap-2">
              <div>
                <div class="text-[11.5px] text-[var(--ink-muted)] font-medium">
                  {{ activeInstallmentsCount > 0 ? '在供分期本金' : '心愿图鉴进度' }}
                </div>
                <div class="font-mono-tabular text-[24px] font-semibold tracking-tight text-[var(--ink-primary)] mt-1">
                  <template v-if="activeInstallmentsCount > 0">
                    {{ formatYuan(animatedRemainingInstallment) }}
                  </template>
                  <template v-else>
                    {{ wantingWishesCount }}
                    <span class="text-[12px] font-normal text-[var(--ink-muted)]">待实现</span>
                  </template>
                </div>
              </div>
              <Layers class="w-4 h-4 text-[var(--accent-warm)] shrink-0 mt-1" />
            </div>

            <div class="flex flex-col gap-1.5">
              <div class="flex items-center justify-between text-[11px] text-[var(--ink-muted)] font-mono-tabular">
                <span>活跃分期 {{ activeInstallmentsCount }} 项</span>
                <span>心愿达成 {{ wishProgressPercent }}%</span>
              </div>
              <div class="h-1.5 w-full rounded-full bg-[var(--paper-subtle)] overflow-hidden">
                <div
                  class="h-full rounded-full bg-[var(--accent-warm)] transition-[width] duration-500"
                  :style="{ width: `${wishProgressPercent}%` }"
                />
              </div>
            </div>
          </article>
        </section>

        <!-- Row 2：12 栏双图分析层（6个月趋势 / 本月逐日 + 支出构成光谱） -->
        <section class="bento-split-grid stagger-grid">
          <div class="bento-col-7">
            <CashflowTrendChart
              :monthly-trend="monthlyTrend"
              :daily-series="currentDailySeries"
              :selected-year="nowParts.year"
              :selected-month="nowParts.month"
              initial-mode="monthly"
              @select-month="handleTrendMonthSelect"
              @select-day="() => selectSpace('ledger')"
            />
          </div>
          <div class="bento-col-5">
            <DonutSpectrumChart
              :items="donutItems"
              :total-expense="monthExpenseCents"
              @select="handleDonutSelect"
            />
          </div>
        </section>

        <!-- Row 3：26 周轨迹热力图 + 岁时手记 · 笔耕与往年今日 -->
        <section class="bento-split-grid stagger-grid">
          <div class="bento-col-7">
            <ActivityHeatmapCard
              :entries="appStore.entries"
              :transactions="appStore.transactions"
              @select-day="handleHeatmapDaySelect"
            />
          </div>

          <article class="bento-col-5 bento-card p-5 flex flex-col gap-3 justify-between">
            <header class="flex items-start justify-between gap-2">
              <div>
                <h3 class="font-serif-editorial text-[15.5px] font-semibold text-[var(--ink-primary)] flex items-center gap-2">
                  <Feather class="w-4 h-4 text-[var(--accent-moss)]" />
                  <span>岁时笔耕与往年今日</span>
                </h3>
                <p class="font-mono-tabular text-[11px] text-[var(--ink-muted)] mt-0.5">
                  {{ nowParts.year }} 年已记录 {{ yearActiveDays }} 天 · 共 {{ yearTotalWords.toLocaleString('zh-CN') }} 字
                </p>
              </div>
              <button
                type="button"
                class="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[var(--paper-subtle)] border border-[var(--border-subtle)] hover:border-[var(--accent-warm)]/40 text-[11px] text-[var(--ink-secondary)] hover:text-[var(--accent-warm)] transition-colors cursor-pointer shrink-0"
                title="访问 Vesper Space 独立影像展馆"
                @click="openExternalUrl(VESPER_SPACE_URL)"
              >
                <span>影像展馆</span>
                <ExternalLink class="w-3 h-3" />
              </button>
            </header>

            <!-- 那年今日亮点条 -->
            <button
              v-if="appStore.onThisDayEntries.length > 0"
              type="button"
              class="p-2.5 rounded-xl bg-[var(--accent-warm-soft)]/70 border border-[var(--accent-warm)]/25 hover:border-[var(--accent-warm)]/55 text-left transition-all cursor-pointer flex items-center gap-2.5 group"
              @click="selectEntry(appStore.onThisDayEntries[0].id, true)"
            >
              <span class="w-7 h-7 rounded-lg bg-[var(--paper-elevated)] text-[var(--accent-warm)] flex items-center justify-center shrink-0">
                <History class="w-3.5 h-3.5" />
              </span>
              <div class="min-w-0 flex-1">
                <div class="text-[11px] font-medium text-[var(--accent-warm)] flex items-center justify-between gap-2">
                  <span>往年今日 · {{ compactListDate(appStore.onThisDayEntries[0].occurred_at) }}</span>
                  <span class="opacity-75 font-mono-tabular">共 {{ appStore.onThisDayEntries.length }} 篇</span>
                </div>
                <div class="text-[12.5px] font-medium text-[var(--ink-primary)] truncate group-hover:text-[var(--accent-warm)] transition-colors">
                  {{ deriveDisplayTitle(appStore.onThisDayEntries[0]) }}
                </div>
              </div>
            </button>

            <!-- 最近手记卡片流 -->
            <div v-if="editorialStats.recentStories.length === 0" class="flex-1 flex flex-col items-center justify-center gap-1.5 py-5 text-[var(--ink-muted)] text-[12px]">
              <BookOpen class="w-6 h-6 opacity-35" />
              <span>写下第一篇散页手记，留住此刻脉络</span>
            </div>

            <div v-else class="flex flex-col divide-y divide-[var(--border-subtle)]">
              <button
                v-for="story in editorialStats.recentStories.slice(0, 3)"
                :key="story.id"
                type="button"
                class="py-2 first:pt-0.5 last:pb-0 flex items-center gap-3 text-left hover:bg-[var(--paper-subtle)]/45 rounded-lg px-2 -mx-2 transition-colors cursor-pointer group"
                @click="selectEntry(story.id, true)"
              >
                <img
                  v-if="story.attachments.length > 0"
                  :src="mediaUrl(story.attachments[0].thumbnail_url || story.attachments[0].url)"
                  :alt="deriveDisplayTitle(story)"
                  loading="lazy"
                  class="w-10 h-10 rounded-lg object-cover border border-[var(--border-subtle)] shrink-0 group-hover:scale-105 transition-transform duration-200"
                />
                <div class="min-w-0 flex-1">
                  <div class="text-[12.5px] font-medium text-[var(--ink-primary)] truncate group-hover:text-[var(--accent-warm)] transition-colors">
                    {{ deriveDisplayTitle(story) }}
                  </div>
                  <div class="text-[11px] text-[var(--ink-muted)] truncate mt-0.5">
                    {{ deriveExcerpt(story) || (story.attachments.length > 0 ? `含 ${story.attachments.length} 张影像 · 已投影展馆` : '纯净散页记录') }}
                  </div>
                </div>
                <div class="text-right shrink-0 font-mono-tabular">
                  <div class="text-[10.5px] text-[var(--ink-secondary)]">
                    {{ compactListDate(story.occurred_at) }}
                  </div>
                  <div class="text-[10px] text-[var(--ink-muted)]">
                    {{ estimateReadingStats(story).charCount }} 字
                  </div>
                </div>
              </button>
            </div>
          </article>
        </section>

        <!-- Row 4：极速多币种记账台 + 实时牌价板 -->
        <section class="bento-split-grid stagger-grid">
          <article class="bento-col-7 bento-card p-5 flex flex-col gap-3.5">
            <header class="flex items-center justify-between gap-2">
              <div>
                <h3 class="font-serif-editorial text-[15.5px] font-semibold text-[var(--ink-primary)] flex items-center gap-2">
                  <CreditCard class="w-4 h-4 text-[var(--accent-warm)]" />
                  <span>极速多币种记账</span>
                </h3>
                <p class="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
                  支持「42.5 咖啡」或「$19.99 Claude」「1500日元 拉面」自动按汇率折算
                </p>
              </div>
              <button
                type="button"
                class="text-[11.5px] text-[var(--accent-warm)] hover:underline cursor-pointer"
                @click="selectSpace('ledger')"
              >
                账本明细 →
              </button>
            </header>

            <form
              class="p-2 pl-3 rounded-xl bg-[var(--paper-subtle)]/85 border border-[var(--border-subtle)] flex flex-wrap items-center gap-2"
              @submit.prevent="submitQuickFromDashboard"
            >
              <select
                v-model="quickCurrency"
                aria-label="默认输入币种"
                class="px-2 py-1 rounded-lg bg-[var(--paper-elevated)] border border-[var(--border-subtle)] font-mono-tabular text-[11.5px] text-[var(--ink-primary)] cursor-pointer"
              >
                <option value="CNY">¥ CNY</option>
                <option value="USD">$ USD</option>
                <option value="HKD">HK$ HKD</option>
                <option value="JPY">JP¥ JPY</option>
                <option value="EUR">€ EUR</option>
                <option value="GBP">£ GBP</option>
              </select>
              <input
                v-model="quickInput"
                type="text"
                placeholder="输入金额与摘要，回车记账…"
                aria-label="极速多币种记账输入框"
                class="flex-1 min-w-[160px] bg-transparent text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)]"
              />
              <span
                v-if="parsedQuick.amountCents"
                class="px-2 py-0.5 rounded-md bg-[var(--paper-elevated)] font-mono-tabular text-[11px] text-[var(--ink-secondary)]"
              >
                {{ inferredQuickCategory }} ·
                <template v-if="isForeignCurrency(parsedQuick.currency)">
                  {{ formatCurrencyAmount(parsedQuick.originalAmount ?? 0, parsedQuick.currency) }} ≈ {{ formatYuan(parsedQuick.amountCents) }}
                </template>
                <template v-else>
                  {{ formatYuan(parsedQuick.amountCents) }}
                </template>
              </span>
              <button
                type="submit"
                :disabled="!parsedQuick.amountCents || isSubmittingQuick"
                class="px-3 py-1 rounded-lg bg-[var(--ink-primary)] text-[var(--paper)] text-[11.5px] font-medium disabled:opacity-35 cursor-pointer"
              >
                {{ isSubmittingQuick ? '记入中…' : '记入' }}
              </button>
            </form>

            <!-- 最近 5 笔账目 -->
            <div v-if="recentTransactions.length > 0" class="flex flex-col divide-y divide-[var(--border-subtle)]">
              <button
                v-for="tx in recentTransactions"
                :key="tx.id"
                type="button"
                class="py-2 flex items-center justify-between gap-3 text-left hover:bg-[var(--paper-subtle)]/40 rounded-lg px-2 -mx-2 transition-colors cursor-pointer"
                @click="appStore.transactionModal = { open: true, editing: tx }"
              >
                <div class="flex items-center gap-2.5 min-w-0">
                  <span class="w-2 h-2 rounded-full shrink-0" :style="{ backgroundColor: categoryColorVar(tx.category) }" />
                  <span class="text-[12.5px] font-medium text-[var(--ink-primary)] truncate">
                    {{ tx.title || tx.category }}
                  </span>
                  <span class="text-[11px] text-[var(--ink-muted)] shrink-0">
                    {{ compactListDate(tx.occurred_at) }} · {{ tx.category }}
                  </span>
                </div>
                <div class="flex flex-col items-end shrink-0">
                  <span
                    class="font-mono-tabular text-[12.5px] font-semibold flex items-center gap-0.5"
                    :class="tx.type === 'income' ? 'text-[var(--accent-moss)]' : 'text-[var(--ink-primary)]'"
                  >
                    <ArrowUpRight v-if="tx.type === 'income'" class="w-3 h-3" />
                    <ArrowDownRight v-else class="w-3 h-3 text-[var(--ink-muted)]" />
                    <span>{{ tx.type === 'income' ? '+' : '-' }}{{ formatYuan(tx.amount) }}</span>
                  </span>
                  <span
                    v-if="isForeignCurrency(tx.currency) && (tx.original_amount ?? 0) > 0"
                    class="font-mono-tabular text-[10px] text-[var(--ink-muted)]"
                    :title="`汇率 1 ${tx.currency} = ${formatRate(tx.exchange_rate ?? 1)} CNY`"
                  >
                    {{ formatCurrencyAmount(tx.original_amount ?? 0, tx.currency) }}
                  </span>
                </div>
              </button>
            </div>
          </article>

          <div class="bento-col-5">
            <ExchangeRateStrip />
          </div>
        </section>
      </div>
    </div>
  </div>
</template>
