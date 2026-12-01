<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CreditCard,
  Edit3,
  LayoutList,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Table as TableIcon,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-vue-next'
import { useAnimatedNumber } from '../composables/useAnimatedNumber'
import { api } from '../services/api'
import {
  activeInstallmentsCount,
  appStore,
  refreshAll,
  refreshMonthlySummary,
  showToast,
} from '../stores/appStore'
import type { Transaction } from '../types/api'
import {
  COMMON_CURRENCIES,
  formatCurrencyAmount,
  formatRate,
  isForeignCurrency,
  parseQuickMultiCurrencyInput,
} from '../utils/currency'
import {
  buildDailySeries,
  buildForeignBreakdown,
  buildMonthlyTrend,
  buildPaymentBreakdown,
  computeMoMDelta,
  computeSavingsRate,
} from '../utils/dashboardMetrics'
import {
  beijingDateParts,
  categoryColorVar,
  compactListDate,
  formatBeijingISO,
  formatYuan,
  groupTransactionsByDay,
  inferQuickLedgerCategory,
  parseOccurredDate,
} from '../utils/format'
import CashflowTrendChart from './dashboard/CashflowTrendChart.vue'
import DonutSpectrumChart from './dashboard/DonutSpectrumChart.vue'
import InstallmentsWorkspace from './InstallmentsWorkspace.vue'

type SortField = 'occurred_at' | 'category' | 'title' | 'amount'
type SortDir = 'ascending' | 'descending'

const COCKPIT_PREF_KEY = 'looseleaf_desktop_ledger_cockpit_v1'
const showCockpit = ref(
  typeof localStorage === 'undefined' ? true : localStorage.getItem(COCKPIT_PREF_KEY) !== '0',
)

function toggleCockpit() {
  showCockpit.value = !showCockpit.value
  try {
    localStorage.setItem(COCKPIT_PREF_KEY, showCockpit.value ? '1' : '0')
  } catch {
    // ignore
  }
}

const quickInput = ref('')
const quickCurrency = ref('CNY')
const isSubmittingQuick = ref(false)
const scopeFilter = ref<'month' | 'all'>('month')
const selectedCategory = ref<string>('all')
const kindFilter = ref<'all' | 'expense' | 'income' | 'foreign'>('all')
const selectedDateKey = ref<string>('')
const sortField = ref<SortField>('occurred_at')
const paymentPalette = [
  'var(--accent-warm)',
  'var(--accent-moss)',
  'var(--spectrum-transit)',
  'var(--spectrum-subscription)',
  'var(--spectrum-travel)',
  'var(--spectrum-other)',
]

function paymentColor(idx: number): string {
  return paymentPalette[idx % paymentPalette.length]
}

const sortDir = ref<SortDir>('descending')
const filterInputRef = ref<HTMLInputElement | null>(null)
const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

// ── 大盘多维指标 ──
const monthlyTrend = computed(() =>
  buildMonthlyTrend(appStore.transactions, appStore.selectedLedgerYear, appStore.selectedLedgerMonth, 6),
)
const dailySeries = computed(() =>
  buildDailySeries(appStore.transactions, appStore.selectedLedgerYear, appStore.selectedLedgerMonth),
)
const paymentBreakdown = computed(() =>
  buildPaymentBreakdown(appStore.transactions, appStore.selectedLedgerYear, appStore.selectedLedgerMonth),
)
const foreignBreakdown = computed(() =>
  buildForeignBreakdown(appStore.transactions, appStore.selectedLedgerYear, appStore.selectedLedgerMonth),
)

const prevMonthPoint = computed(() => monthlyTrend.value[monthlyTrend.value.length - 2])
const momExpenseDelta = computed(() =>
  computeMoMDelta(appStore.transactionSummary.total_expense, prevMonthPoint.value?.expense ?? 0),
)
const savingsRate = computed(() =>
  computeSavingsRate(appStore.transactionSummary.total_income, appStore.transactionSummary.total_expense),
)

const animatedExpense = useAnimatedNumber(() => appStore.transactionSummary.total_expense)
const animatedIncome = useAnimatedNumber(() => appStore.transactionSummary.total_income)
const animatedBalance = useAnimatedNumber(() => appStore.transactionSummary.balance)

const spectrumBreakdown = computed(() => {
  const total = appStore.transactionSummary.total_expense
  const map = appStore.transactionSummary.category_breakdown ?? {}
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

const allCategoriesFilter = computed(() => {
  const set = new Set<string>([
    ...appStore.expenseCategories,
    ...appStore.incomeCategories,
    ...appStore.transactions.map((t) => t.category).filter(Boolean),
  ])
  return ['all', ...Array.from(set)]
})

const filteredTransactions = computed(() => {
  const q = appStore.searchQuery.trim().toLowerCase()
  const y = String(appStore.selectedLedgerYear)
  const m = String(appStore.selectedLedgerMonth).padStart(2, '0')

  return appStore.transactions.filter((tx) => {
    const p = parseOccurredDate(tx.occurred_at)
    if (scopeFilter.value === 'month') {
      if (!p.valid || p.year !== y || p.month !== m) return false
    }
    if (selectedDateKey.value && p.dateKey !== selectedDateKey.value) {
      return false
    }
    if (kindFilter.value === 'expense' && tx.type !== 'expense') return false
    if (kindFilter.value === 'income' && tx.type !== 'income') return false
    if (kindFilter.value === 'foreign' && !isForeignCurrency(tx.currency)) return false
    if (selectedCategory.value !== 'all' && tx.category !== selectedCategory.value) {
      return false
    }
    if (q) {
      const hay = `${tx.title} ${tx.category} ${tx.currency ?? ''} ${tx.note ?? ''} ${tx.payment_method ?? ''}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })
})

const dayGroups = computed(() => groupTransactionsByDay(filteredTransactions.value))

const sortedTransactions = computed(() => {
  const factor = sortDir.value === 'ascending' ? 1 : -1
  return [...filteredTransactions.value].sort((a, b) => {
    if (sortField.value === 'occurred_at') {
      return factor * (parseOccurredDate(a.occurred_at).timestamp - parseOccurredDate(b.occurred_at).timestamp)
    }
    if (sortField.value === 'amount') {
      const sa = a.type === 'income' ? a.amount : -a.amount
      const sb = b.type === 'income' ? b.amount : -b.amount
      return factor * (sa - sb)
    }
    if (sortField.value === 'category') {
      return factor * collator.compare(a.category, b.category)
    }
    return factor * collator.compare(a.title || a.category, b.title || b.category)
  })
})

function toggleSort(field: SortField) {
  if (sortField.value === field) {
    sortDir.value = sortDir.value === 'ascending' ? 'descending' : 'ascending'
  } else {
    sortField.value = field
    sortDir.value = field === 'occurred_at' || field === 'amount' ? 'descending' : 'ascending'
  }
}

async function shiftMonth(delta: number) {
  let y = appStore.selectedLedgerYear
  let m = appStore.selectedLedgerMonth + delta
  if (m < 1) {
    m = 12
    y -= 1
  } else if (m > 12) {
    m = 1
    y += 1
  }
  selectedDateKey.value = ''
  await refreshMonthlySummary(y, m)
}

async function jumpToMonth(year: number, month: number) {
  selectedDateKey.value = ''
  scopeFilter.value = 'month'
  await refreshMonthlySummary(year, month)
}

const parsedQuick = computed(() =>
  parseQuickMultiCurrencyInput(quickInput.value, appStore.exchangeRates, quickCurrency.value),
)
const inferredQuickCategory = computed(() => {
  const { title, type } = parsedQuick.value
  const known = type === 'income' ? appStore.incomeCategories : appStore.expenseCategories
  return inferQuickLedgerCategory(title, type, known, appStore.categoryItems)
})

async function submitQuick() {
  if (isSubmittingQuick.value) return
  const parsed = parsedQuick.value
  if (!parsed.amountCents || parsed.amountCents <= 0) {
    showToast('请先输入有效金额（例如：42.5 咖啡 或 $19.99 Claude）', true)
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
    const now = beijingDateParts()
    await refreshMonthlySummary(now.year, now.month)
    void refreshAll(true)
  } catch (err) {
    showToast(err instanceof Error ? err.message : '记账失败', true)
  } finally {
    isSubmittingQuick.value = false
  }
}

function askDeleteTx(tx: Transaction) {
  appStore.confirmRequest = {
    title: '删除这笔流水？',
    message: `将移除「${tx.title || tx.category}」（${formatYuan(tx.amount)}）。`,
    confirmText: '确认删除',
    danger: true,
    onConfirm: async () => {
      await api.deleteTransaction(tx.id)
      appStore.transactions = appStore.transactions.filter((x) => x.id !== tx.id)
      showToast('已删除流水记录')
      await refreshMonthlySummary(appStore.selectedLedgerYear, appStore.selectedLedgerMonth)
      void refreshAll(true)
    },
  }
}

function handleFocusEvent() {
  filterInputRef.value?.focus()
  filterInputRef.value?.select()
}

onMounted(() => window.addEventListener('looseleaf-focus-filter', handleFocusEvent))
onBeforeUnmount(() => window.removeEventListener('looseleaf-focus-filter', handleFocusEvent))
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col bg-[var(--paper)]">
    <!-- 一体化顶部头部 -->
    <header
      data-tauri-drag-region
      class="tauri-drag shrink-0 px-8 pt-5 pb-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-4"
      :class="appStore.sidebarCollapsed ? 'pl-[112px]' : ''"
    >
      <div class="flex items-center gap-5">
        <h1 class="font-serif-editorial text-[24px] font-semibold tracking-tight text-[var(--ink-primary)]">
          账本
        </h1>

        <div class="inline-flex items-center p-1 rounded-xl bg-[var(--paper-subtle)] border border-[var(--border-subtle)]">
          <button
            type="button"
            class="px-3 py-1 rounded-lg text-[12.5px] transition-colors cursor-pointer"
            :class="
              appStore.ledgerTab === 'transactions'
                ? 'bg-[var(--paper-elevated)] text-[var(--ink-primary)] font-semibold shadow-xs'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            "
            @click="appStore.ledgerTab = 'transactions'"
          >
            收支流水
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-[12.5px] transition-colors cursor-pointer"
            :class="
              appStore.ledgerTab === 'installments'
                ? 'bg-[var(--paper-elevated)] text-[var(--ink-primary)] font-semibold shadow-xs'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            "
            @click="appStore.ledgerTab = 'installments'"
          >
            <span>分期计划</span>
            <span
              v-if="activeInstallmentsCount > 0"
              class="font-mono-tabular text-[10.5px] px-1.5 py-0.5 rounded-full bg-[var(--accent-warm-soft)] text-[var(--accent-warm)]"
            >
              {{ activeInstallmentsCount }}
            </span>
          </button>
        </div>
      </div>

      <div class="flex items-center gap-2">
        <button
          v-if="appStore.ledgerTab === 'transactions'"
          type="button"
          class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[var(--paper-subtle)] hover:bg-[var(--paper-elevated)] border border-[var(--border-subtle)] text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
          @click="toggleCockpit"
        >
          <BarChart3 class="w-3.5 h-3.5 text-[var(--accent-warm)]" />
          <span>数据驾驶舱</span>
          <ChevronUp v-if="showCockpit" class="w-3.5 h-3.5" />
          <ChevronDown v-else class="w-3.5 h-3.5" />
        </button>

        <div class="relative flex items-center w-48">
          <Search class="w-3.5 h-3.5 text-[var(--ink-muted)] absolute left-2.5 pointer-events-none" />
          <input
            ref="filterInputRef"
            v-model="appStore.searchQuery"
            type="search"
            placeholder="筛选账目/币种… (⌘F)"
            aria-label="筛选账目"
            class="w-full pl-8 pr-7 py-1.5 rounded-xl bg-[var(--paper-subtle)] border border-transparent focus:border-[var(--border-divider)] focus:bg-[var(--paper-elevated)] text-[12px]"
          />
          <button
            v-if="appStore.searchQuery"
            type="button"
            class="absolute right-2 text-[var(--ink-muted)] cursor-pointer"
            aria-label="清空"
            @click="appStore.searchQuery = ''"
          >
            <X class="w-3 h-3" />
          </button>
        </div>

        <button
          type="button"
          class="p-2 rounded-xl text-[var(--ink-secondary)] hover:bg-[var(--paper-subtle)] cursor-pointer"
          title="同步 (⌘R)"
          aria-label="同步"
          @click="refreshAll(false)"
        >
          <RefreshCw class="w-4 h-4" :class="{ 'animate-spin text-[var(--accent-warm)]': appStore.isLoading }" />
        </button>

        <button
          v-if="appStore.ledgerTab === 'transactions'"
          type="button"
          class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[var(--accent-warm)] text-white text-[12.5px] font-medium hover:opacity-92 cursor-pointer"
          @click="appStore.transactionModal = { open: true, editing: null }"
        >
          <Plus class="w-3.5 h-3.5" />
          <span>记一笔</span>
        </button>
      </div>
    </header>

    <Transition name="pane-glide" mode="out-in">
      <InstallmentsWorkspace v-if="appStore.ledgerTab === 'installments'" key="installments" />

      <div v-else key="transactions" class="flex-1 min-h-0 overflow-y-auto paper-scroll px-8 py-6">
      <div class="bento-container max-w-[1120px] mx-auto flex flex-col gap-5 pb-10">
        <!-- 月份切换与三联 KPI Bento 大盘 -->
        <section class="flex flex-col gap-4">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[var(--paper-subtle)] border border-[var(--border-subtle)] text-[12.5px]">
              <button
                type="button"
                class="p-1 rounded-md hover:bg-[var(--paper-elevated)] cursor-pointer"
                aria-label="上一个月"
                @click="shiftMonth(-1)"
              >
                <ChevronLeft class="w-3.5 h-3.5" />
              </button>
              <span class="font-mono-tabular font-semibold text-[var(--ink-primary)] px-1.5">
                {{ appStore.selectedLedgerYear }}年{{ appStore.selectedLedgerMonth }}月
              </span>
              <button
                type="button"
                class="p-1 rounded-md hover:bg-[var(--paper-elevated)] cursor-pointer"
                aria-label="下一个月"
                @click="shiftMonth(1)"
              >
                <ChevronRight class="w-3.5 h-3.5" />
              </button>
            </div>

            <!-- 外币支出聚合胶囊（仅当本月有外币时显现） -->
            <div v-if="foreignBreakdown.length > 0" class="flex flex-wrap items-center gap-1.5">
              <span class="text-[11px] text-[var(--ink-muted)]">本月外币原币：</span>
              <button
                v-for="fb in foreignBreakdown"
                :key="fb.code"
                type="button"
                class="px-2 py-0.5 rounded-full bg-[var(--accent-warm-soft)] text-[var(--accent-warm)] font-mono-tabular text-[11px] font-medium hover:opacity-85 cursor-pointer"
                :title="`共 ${fb.count} 笔，折合 ${formatYuan(fb.cnyTotal)}`"
                @click="kindFilter = kindFilter === 'foreign' ? 'all' : 'foreign'"
              >
                {{ formatCurrencyAmount(fb.originalTotal, fb.code) }}
              </button>
            </div>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-3 gap-3.5 stagger-grid">
            <!-- 支出卡片 -->
            <article class="bento-card p-4.5 flex flex-col justify-between gap-2">
              <div class="flex items-center justify-between gap-2">
                <span class="text-[11.5px] text-[var(--ink-muted)]">本月支出 (CNY)</span>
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
                  <span>环比 {{ momExpenseDelta.percent > 0 ? `+${momExpenseDelta.percent}` : momExpenseDelta.percent }}%</span>
                </span>
              </div>
              <div class="font-mono-tabular text-[28px] font-semibold tracking-tight text-[var(--ink-primary)]">
                {{ formatYuan(animatedExpense) }}
              </div>
              <div class="font-mono-tabular text-[11px] text-[var(--ink-muted)] flex items-center justify-between">
                <span>日均消费 {{ formatYuan(dailySeries.avgDailyExpense) }}</span>
                <span>{{ dailySeries.activeDays }} 天有支出</span>
              </div>
            </article>

            <!-- 收入卡片 -->
            <article class="bento-card p-4.5 flex flex-col justify-between gap-2">
              <div class="flex items-center justify-between gap-2">
                <span class="text-[11.5px] text-[var(--ink-muted)]">本月收入 (CNY)</span>
                <span class="font-mono-tabular text-[10.5px] text-[var(--ink-muted)]">
                  {{ appStore.transactionSummary.count }} 笔流水
                </span>
              </div>
              <div class="font-mono-tabular text-[28px] font-semibold tracking-tight text-[var(--accent-moss)]">
                {{ formatYuan(animatedIncome) }}
              </div>
              <div class="flex items-center gap-1.5 overflow-hidden">
                <span
                  v-for="pm in paymentBreakdown.slice(0, 3)"
                  :key="pm.method"
                  class="px-1.5 py-0.5 rounded bg-[var(--paper-subtle)] text-[10.5px] text-[var(--ink-secondary)] font-mono-tabular truncate"
                >
                  {{ pm.method }} {{ pm.percent }}%
                </span>
                <span v-if="!paymentBreakdown.length" class="text-[11px] text-[var(--ink-muted)]">暂无渠道分布</span>
              </div>
            </article>

            <!-- 结余与储蓄率卡片 -->
            <article class="bento-card p-4.5 flex items-center justify-between gap-3">
              <div class="flex flex-col justify-between gap-2 min-w-0">
                <span class="text-[11.5px] text-[var(--ink-muted)]">本月结余</span>
                <div
                  class="font-mono-tabular text-[28px] font-semibold tracking-tight truncate"
                  :class="appStore.transactionSummary.balance >= 0 ? 'text-[var(--ink-primary)]' : 'text-[var(--accent-warm)]'"
                >
                  {{ formatYuan(animatedBalance) }}
                </div>
                <div class="text-[11px] text-[var(--ink-muted)] font-mono-tabular">
                  储蓄率 {{ savingsRate !== null ? `${savingsRate}%` : '暂无收入基准' }}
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
          </div>

          <!-- 平滑折叠可视化双图大盘 + 支付渠道光谱条 -->
          <div class="collapse-grid" :data-open="showCockpit">
            <div class="collapse-grid-inner flex flex-col gap-3.5">
              <div class="bento-split-grid">
                <div class="bento-col-7">
                  <CashflowTrendChart
                    :monthly-trend="monthlyTrend"
                    :daily-series="dailySeries"
                    :selected-year="appStore.selectedLedgerYear"
                    :selected-month="appStore.selectedLedgerMonth"
                    initial-mode="daily"
                    :active-date-key="selectedDateKey"
                    @select-month="jumpToMonth"
                    @select-day="(dk) => (selectedDateKey = dk)"
                  />
                </div>
                <div class="bento-col-5">
                  <DonutSpectrumChart
                    :items="spectrumBreakdown"
                    :total-expense="appStore.transactionSummary.total_expense"
                    :selected-category="selectedCategory"
                    compact
                    @select="(cat) => (selectedCategory = cat)"
                  />
                </div>
              </div>

              <article
                v-if="paymentBreakdown.length > 0"
                class="bento-card px-5 py-3.5 flex flex-col gap-2.5"
              >
                <div class="flex items-center justify-between text-[11.5px]">
                  <span class="font-medium text-[var(--ink-secondary)]">支付渠道分布 ({{ appStore.selectedLedgerMonth }}月)</span>
                  <span class="font-mono-tabular text-[var(--ink-muted)]">{{ paymentBreakdown.length }} 个渠道</span>
                </div>
                <div class="h-2 w-full rounded-full bg-[var(--paper-subtle)] overflow-hidden flex gap-0.5">
                  <span
                    v-for="(pm, idx) in paymentBreakdown"
                    :key="pm.method"
                    class="h-full transition-[width] duration-300"
                    :style="{
                      width: `${Math.max(3, Math.round(pm.ratio * 100))}%`,
                      backgroundColor: paymentColor(idx),
                    }"
                    :title="`${pm.method}: ${formatYuan(pm.cents)} (${pm.percent}%)`"
                  />
                </div>
                <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
                  <span
                    v-for="(pm, idx) in paymentBreakdown.slice(0, 6)"
                    :key="pm.method"
                    class="inline-flex items-center gap-1.5 text-[var(--ink-secondary)]"
                  >
                    <span class="w-2 h-2 rounded-full" :style="{ backgroundColor: paymentColor(idx) }" />
                    <span>{{ pm.method }}</span>
                    <span class="font-mono-tabular text-[var(--ink-muted)]">{{ formatYuan(pm.cents, false) }} ({{ pm.percent }}%)</span>
                  </span>
                </div>
              </article>
            </div>
          </div>
        </section>

        <!-- 浮动多币种快捷记账条 -->
        <form
          class="p-2 pl-3 rounded-2xl bg-[var(--paper-subtle)]/80 border border-[var(--border-subtle)] flex flex-wrap items-center gap-2.5"
          @submit.prevent="submitQuick"
        >
          <Sparkles class="w-4 h-4 text-[var(--accent-warm)] shrink-0" />
          <select
            v-model="quickCurrency"
            aria-label="记账币种"
            class="px-2 py-1 rounded-lg bg-[var(--paper-elevated)] border border-[var(--border-subtle)] font-mono-tabular text-[12px] text-[var(--ink-primary)] cursor-pointer"
          >
            <option v-for="c in COMMON_CURRENCIES" :key="c.code" :value="c.code">
              {{ c.symbol }} {{ c.code }}
            </option>
          </select>
          <input
            v-model="quickInput"
            type="text"
            placeholder="快速记账：「42.5 咖啡」「$19.99 Claude」「1500日元 拉面」回车直记…"
            aria-label="快速记账输入"
            class="flex-1 min-w-[220px] bg-transparent text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)]"
          />
          <span
            v-if="parsedQuick.amountCents"
            class="text-[11.5px] font-mono-tabular px-2.5 py-0.5 rounded-lg bg-[var(--paper-elevated)] text-[var(--ink-secondary)]"
          >
            {{ parsedQuick.type === 'income' ? '收入' : '支出' }} · {{ inferredQuickCategory }} ·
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
            class="px-3.5 py-1.5 rounded-xl bg-[var(--ink-primary)] text-[var(--paper)] text-[12px] font-medium disabled:opacity-35 cursor-pointer"
          >
            {{ isSubmittingQuick ? '记入中…' : '记入' }}
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[var(--paper-elevated)] border border-[var(--border-subtle)] text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer"
            @click="appStore.transactionModal = { open: true, editing: null }"
          >
            <Plus class="w-3.5 h-3.5" />
            <span>完整表单</span>
          </button>
        </form>

        <!-- 筛选与视图切换（分组流水 vs 排序表格） -->
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-1.5 overflow-x-auto pb-1">
            <button
              type="button"
              class="chip-btn shrink-0"
              :class="scopeFilter === 'month' ? 'chip-active' : 'chip-idle'"
              @click="scopeFilter = 'month'"
            >
              {{ appStore.selectedLedgerMonth }}月
            </button>
            <button
              type="button"
              class="chip-btn shrink-0"
              :class="scopeFilter === 'all' ? 'chip-active' : 'chip-idle'"
              @click="scopeFilter = 'all'; selectedDateKey = ''"
            >
              全部历史
            </button>

            <span class="w-px h-3.5 bg-[var(--border-subtle)] mx-1 shrink-0" />

            <button
              v-for="kf in ([
                { id: 'all', label: '全收支' },
                { id: 'expense', label: '支出' },
                { id: 'income', label: '收入' },
                { id: 'foreign', label: '外币' },
              ] as const)"
              :key="kf.id"
              type="button"
              class="chip-btn shrink-0"
              :class="kindFilter === kf.id ? 'chip-active' : 'chip-idle'"
              @click="kindFilter = kf.id"
            >
              {{ kf.label }}
            </button>

            <button
              v-if="selectedDateKey"
              type="button"
              class="chip-btn chip-active shrink-0 inline-flex items-center gap-1"
              @click="selectedDateKey = ''"
            >
              <span>{{ selectedDateKey }}</span>
              <X class="w-3 h-3" />
            </button>

            <span class="w-px h-3.5 bg-[var(--border-subtle)] mx-1 shrink-0" />

            <button
              v-for="cat in allCategoriesFilter"
              :key="cat"
              type="button"
              class="chip-btn shrink-0"
              :class="selectedCategory === cat ? 'chip-active' : 'chip-idle'"
              @click="selectedCategory = cat"
            >
              {{ cat === 'all' ? '全部类目' : cat }}
            </button>
          </div>

          <div class="inline-flex items-center p-0.5 rounded-lg bg-[var(--paper-subtle)] border border-[var(--border-subtle)] shrink-0">
            <button
              type="button"
              class="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11.5px] cursor-pointer"
              :class="appStore.ledgerDisplayMode === 'grouped' ? 'bg-[var(--paper-elevated)] font-medium shadow-xs' : 'text-[var(--ink-muted)]'"
              @click="appStore.ledgerDisplayMode = 'grouped'"
            >
              <LayoutList class="w-3.5 h-3.5" />
              <span>日结</span>
            </button>
            <button
              type="button"
              class="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11.5px] cursor-pointer"
              :class="appStore.ledgerDisplayMode === 'table' ? 'bg-[var(--paper-elevated)] font-medium shadow-xs' : 'text-[var(--ink-muted)]'"
              @click="appStore.ledgerDisplayMode = 'table'"
            >
              <TableIcon class="w-3.5 h-3.5" />
              <span>明细表</span>
            </button>
          </div>
        </div>

        <Transition name="pane-glide" mode="out-in">
          <div
            v-if="filteredTransactions.length === 0"
            key="empty"
            class="py-16 flex flex-col items-center justify-center gap-2 text-[var(--ink-muted)]"
          >
            <CreditCard class="w-8 h-8 opacity-45" />
            <div class="font-serif-editorial text-[16px] text-[var(--ink-primary)]">暂无匹配账目</div>
            <p class="text-[12px]">可在上方快速记账，或切换月份/币种/类目查看历史流水。</p>
          </div>

          <!-- 视图 1：按日分组编辑流 -->
          <div v-else-if="appStore.ledgerDisplayMode === 'grouped'" key="grouped" class="flex flex-col gap-5">
          <section v-for="group in dayGroups" :key="group.id" class="flex flex-col gap-1">
            <div class="flex items-center justify-between px-2 py-1.5 text-[11.5px] text-[var(--ink-muted)]">
              <span class="font-medium">{{ group.title }}</span>
              <span class="font-mono-tabular flex items-center gap-3">
                <span v-if="group.incomeTotal > 0" class="text-[var(--accent-moss)]">
                  +{{ formatYuan(group.incomeTotal, false) }}
                </span>
                <span v-if="group.expenseTotal > 0">
                  -{{ formatYuan(group.expenseTotal, false) }}
                </span>
              </span>
            </div>

            <div class="rounded-2xl bg-[var(--paper-elevated)] border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)] overflow-hidden">
              <div
                v-for="tx in group.transactions"
                :key="tx.id"
                class="group px-4 py-3 flex items-center justify-between gap-4 hover:bg-[var(--paper-subtle)]/45 transition-colors"
              >
                <div class="flex items-center gap-3 min-w-0">
                  <span
                    class="w-2.5 h-2.5 rounded-full shrink-0"
                    :style="{ backgroundColor: categoryColorVar(tx.category) }"
                  />
                  <div class="min-w-0">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="text-[13.5px] font-medium text-[var(--ink-primary)]">
                        {{ tx.title || tx.category }}
                      </span>
                      <span class="text-[11.5px] text-[var(--ink-muted)]">{{ tx.category }}</span>
                      <span v-if="tx.payment_method" class="text-[11px] text-[var(--ink-muted)]">
                        · {{ tx.payment_method }}
                      </span>
                      <span
                        v-if="isForeignCurrency(tx.currency)"
                        class="px-1.5 py-0.5 rounded bg-[var(--paper-subtle)] font-mono-tabular text-[10px] text-[var(--ink-secondary)]"
                        :title="`锁定汇率 1 ${tx.currency} = ${formatRate(tx.exchange_rate ?? 1)} CNY`"
                      >
                        {{ tx.currency }}
                      </span>
                      <span
                        v-if="tx.is_installment && tx.installment_months"
                        class="px-1.5 py-0.5 rounded bg-[var(--accent-warm-soft)] text-[var(--accent-warm)] font-mono-tabular text-[10px]"
                      >
                        {{ tx.installment_remain_months ?? tx.installment_months }}/{{ tx.installment_months }} 期
                      </span>
                      <span
                        v-if="tx.source === 'installment_repay'"
                        class="px-1.5 py-0.5 rounded bg-[var(--paper-subtle)] text-[var(--ink-secondary)] text-[10px]"
                      >
                        分期还款<template v-if="tx.fee_amount && tx.fee_amount > 0"> · 含息费 {{ formatYuan(tx.fee_amount, false) }}</template>
                      </span>
                    </div>
                    <p v-if="tx.note" class="text-[11.5px] text-[var(--ink-muted)] truncate max-w-[440px] mt-0.5">
                      {{ tx.note }}
                    </p>
                  </div>
                </div>

                <div class="flex items-center gap-3 shrink-0">
                  <div class="opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-1">
                    <button
                      type="button"
                      class="p-1.5 rounded-lg hover:bg-[var(--paper-subtle)] text-[var(--ink-secondary)] cursor-pointer"
                      aria-label="编辑账目"
                      @click="appStore.transactionModal = { open: true, editing: tx }"
                    >
                      <Edit3 class="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      class="p-1.5 rounded-lg hover:bg-[var(--accent-warm-soft)] text-[var(--accent-warm)] cursor-pointer"
                      aria-label="删除账目"
                      @click="askDeleteTx(tx)"
                    >
                      <Trash2 class="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div class="flex flex-col items-end min-w-[96px]">
                    <span
                      class="font-mono-tabular text-[14.5px] font-semibold text-right"
                      :class="tx.type === 'income' ? 'text-[var(--accent-moss)]' : 'text-[var(--ink-primary)]'"
                    >
                      {{ tx.type === 'income' ? '+' : '-' }}{{ formatYuan(tx.amount) }}
                    </span>
                    <span
                      v-if="isForeignCurrency(tx.currency) && (tx.original_amount ?? 0) > 0"
                      class="font-mono-tabular text-[10.5px] text-[var(--ink-muted)] text-right"
                    >
                      {{ formatCurrencyAmount(tx.original_amount ?? 0, tx.currency) }}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>

        <!-- 视图 2：可排序明细表 -->
        <div
          v-else
          class="rounded-2xl border border-[var(--border-subtle)] bg-[var(--paper-elevated)] overflow-x-auto"
          role="region"
          aria-label="收支明细表"
          tabindex="0"
        >
          <table class="w-full border-collapse text-left">
            <caption class="sr-only">收支流水明细表</caption>
            <thead>
              <tr class="border-b border-[var(--border-subtle)] bg-[var(--paper-subtle)]/55 text-[12px] text-[var(--ink-secondary)]">
                <th scope="col" class="w-[130px]" :aria-sort="sortField === 'occurred_at' ? sortDir : undefined">
                  <button type="button" class="sort-th-btn" @click="toggleSort('occurred_at')">
                    <span>日期</span>
                    <ArrowUp v-if="sortField === 'occurred_at' && sortDir === 'ascending'" class="w-3 h-3" aria-hidden="true" />
                    <ArrowDown v-else-if="sortField === 'occurred_at' && sortDir === 'descending'" class="w-3 h-3" aria-hidden="true" />
                    <ArrowUpDown v-else class="w-3 h-3 opacity-35" aria-hidden="true" />
                  </button>
                </th>
                <th scope="col" class="w-[130px]" :aria-sort="sortField === 'category' ? sortDir : undefined">
                  <button type="button" class="sort-th-btn" @click="toggleSort('category')">
                    <span>分类</span>
                    <ArrowUp v-if="sortField === 'category' && sortDir === 'ascending'" class="w-3 h-3" aria-hidden="true" />
                    <ArrowDown v-else-if="sortField === 'category' && sortDir === 'descending'" class="w-3 h-3" aria-hidden="true" />
                    <ArrowUpDown v-else class="w-3 h-3 opacity-35" aria-hidden="true" />
                  </button>
                </th>
                <th scope="col" :aria-sort="sortField === 'title' ? sortDir : undefined">
                  <button type="button" class="sort-th-btn" @click="toggleSort('title')">
                    <span>摘要</span>
                    <ArrowUp v-if="sortField === 'title' && sortDir === 'ascending'" class="w-3 h-3" aria-hidden="true" />
                    <ArrowDown v-else-if="sortField === 'title' && sortDir === 'descending'" class="w-3 h-3" aria-hidden="true" />
                    <ArrowUpDown v-else class="w-3 h-3 opacity-35" aria-hidden="true" />
                  </button>
                </th>
                <th scope="col" class="w-[170px]" :aria-sort="sortField === 'amount' ? sortDir : undefined">
                  <button type="button" class="sort-th-btn justify-end" @click="toggleSort('amount')">
                    <span>金额</span>
                    <ArrowUp v-if="sortField === 'amount' && sortDir === 'ascending'" class="w-3 h-3" aria-hidden="true" />
                    <ArrowDown v-else-if="sortField === 'amount' && sortDir === 'descending'" class="w-3 h-3" aria-hidden="true" />
                    <ArrowUpDown v-else class="w-3 h-3 opacity-35" aria-hidden="true" />
                  </button>
                </th>
                <th scope="col" class="w-[84px] px-3 py-2.5 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-[var(--border-subtle)] text-[13px]">
              <tr v-for="tx in sortedTransactions" :key="tx.id" class="group hover:bg-[var(--paper-subtle)]/45">
                <td class="px-4 py-2.5 font-mono-tabular text-[12px] text-[var(--ink-secondary)] whitespace-nowrap">
                  {{ compactListDate(tx.occurred_at) }}
                </td>
                <td class="px-4 py-2.5 whitespace-nowrap">
                  <span class="inline-flex items-center gap-1.5 text-[12.5px]">
                    <span class="w-2 h-2 rounded-full" :style="{ backgroundColor: categoryColorVar(tx.category) }" />
                    <span>{{ tx.category }}</span>
                  </span>
                </td>
                <td class="px-4 py-2.5">
                  <span class="font-medium">{{ tx.title || tx.category }}</span>
                  <span v-if="tx.payment_method" class="text-[11.5px] text-[var(--ink-muted)] ml-2">
                    {{ tx.payment_method }}
                  </span>
                  <span
                    v-if="isForeignCurrency(tx.currency)"
                    class="ml-1.5 px-1.5 py-0.5 rounded bg-[var(--paper-subtle)] font-mono-tabular text-[10px] text-[var(--ink-secondary)]"
                  >
                    {{ tx.currency }}
                  </span>
                </td>
                <td
                  class="px-4 py-2.5 text-right font-mono-tabular whitespace-nowrap"
                  :class="tx.type === 'income' ? 'text-[var(--accent-moss)]' : 'text-[var(--ink-primary)]'"
                >
                  <div class="font-semibold">{{ tx.type === 'income' ? '+' : '-' }}{{ formatYuan(tx.amount) }}</div>
                  <div
                    v-if="isForeignCurrency(tx.currency) && (tx.original_amount ?? 0) > 0"
                    class="text-[10.5px] text-[var(--ink-muted)] font-normal"
                  >
                    {{ formatCurrencyAmount(tx.original_amount ?? 0, tx.currency) }}
                  </div>
                </td>
                <td class="px-3 py-2.5 text-right whitespace-nowrap">
                  <div class="inline-flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                    <button
                      type="button"
                      class="p-1 rounded hover:bg-[var(--paper)] text-[var(--ink-secondary)] cursor-pointer"
                      aria-label="编辑账目"
                      @click="appStore.transactionModal = { open: true, editing: tx }"
                    >
                      <Edit3 class="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      class="p-1 rounded hover:bg-[var(--accent-warm-soft)] text-[var(--accent-warm)] cursor-pointer"
                      aria-label="删除账目"
                      @click="askDeleteTx(tx)"
                    >
                      <Trash2 class="w-3.5 h-3.5" />
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        </Transition>
      </div>
    </div>
    </Transition>
  </div>
</template>

<style scoped>
@reference "../styles/main.css";

.chip-btn {
  @apply px-2.5 py-1 rounded-full text-[12px] border transition-colors cursor-pointer;
}
.chip-idle {
  @apply bg-[var(--paper-subtle)] border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)];
}
.chip-active {
  @apply bg-[var(--accent-warm-soft)] border-[var(--accent-warm)]/40 text-[var(--accent-warm)] font-medium;
}
.sort-th-btn {
  @apply w-full px-4 py-2.5 flex items-center gap-1.5 font-medium text-left hover:text-[var(--ink-primary)] cursor-pointer;
}
</style>
