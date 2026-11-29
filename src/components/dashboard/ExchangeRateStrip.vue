<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowRightLeft, Globe, RefreshCw } from 'lucide-vue-next'
import { appStore, refreshExchangeRates } from '../../stores/appStore'
import {
  COMMON_CURRENCIES,
  convertToCnyCents,
  formatCurrencyAmount,
  formatRate,
  lookupRateToCny,
} from '../../utils/currency'
import { formatYuan, parseYuanToCents } from '../../utils/format'

const calcCurrency = ref('USD')
const calcInput = ref('100')

const foreignCurrencies = computed(() => COMMON_CURRENCIES.filter((c) => c.code !== 'CNY'))

const calcCnyCents = computed(() => {
  const minor = parseYuanToCents(calcInput.value)
  if (!minor || minor <= 0) return 0
  const rate = lookupRateToCny(calcCurrency.value, appStore.exchangeRates)
  return convertToCnyCents(minor, rate)
})

const updatedLabel = computed(() => {
  const raw = appStore.exchangeRatesUpdatedAt
  if (!raw) return appStore.exchangeRatesSource === 'fallback' ? '内置参考汇率' : '已缓存'
  const dt = new Date(raw)
  if (Number.isNaN(dt.getTime())) return '参考汇率'
  return `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')} 更新`
})
</script>

<template>
  <section class="bento-card p-5 flex flex-col gap-3.5 h-full">
    <header class="flex items-start justify-between gap-2">
      <div>
        <h3 class="font-serif-editorial text-[15.5px] font-semibold text-[var(--ink-primary)] flex items-center gap-2">
          <Globe class="w-4 h-4 text-[var(--accent-moss)]" />
          <span>多币种实时牌价</span>
        </h3>
        <p class="font-mono-tabular text-[11px] text-[var(--ink-muted)] mt-0.5">
          以人民币为本位币 · {{ updatedLabel }}
        </p>
      </div>

      <button
        type="button"
        class="p-1.5 rounded-lg text-[var(--ink-secondary)] hover:bg-[var(--paper-subtle)] transition-colors cursor-pointer"
        title="刷新实时汇率"
        aria-label="刷新实时汇率"
        @click="refreshExchangeRates(true)"
      >
        <RefreshCw class="w-3.5 h-3.5" :class="{ 'animate-spin text-[var(--accent-warm)]': appStore.isRefreshingRates }" />
      </button>
    </header>

    <!-- 快捷汇率换算条 -->
    <div class="p-2.5 rounded-xl bg-[var(--paper-subtle)]/80 border border-[var(--border-subtle)] flex flex-wrap items-center gap-2">
      <input
        v-model="calcInput"
        type="text"
        inputmode="decimal"
        aria-label="待换算外币金额"
        class="w-20 px-2.5 py-1 rounded-lg bg-[var(--paper-elevated)] border border-[var(--border-subtle)] font-mono-tabular text-[12.5px] text-[var(--ink-primary)]"
      />
      <select
        v-model="calcCurrency"
        aria-label="选择外币"
        class="px-2 py-1 rounded-lg bg-[var(--paper-elevated)] border border-[var(--border-subtle)] text-[12px] text-[var(--ink-primary)] cursor-pointer"
      >
        <option v-for="c in foreignCurrencies" :key="c.code" :value="c.code">
          {{ c.code }} · {{ c.name }}
        </option>
      </select>
      <ArrowRightLeft class="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
      <span class="font-mono-tabular text-[13.5px] font-semibold text-[var(--accent-warm)]">
        {{ formatYuan(calcCnyCents) }}
      </span>
    </div>

    <!-- 9 大常用外币栅格 -->
    <div class="grid grid-cols-3 gap-2">
      <button
        v-for="c in foreignCurrencies"
        :key="c.code"
        type="button"
        class="px-2.5 py-2 rounded-xl border text-left transition-all duration-150 cursor-pointer"
        :class="
          calcCurrency === c.code
            ? 'bg-[var(--accent-warm-soft)] border-[var(--accent-warm)]/35'
            : 'bg-[var(--paper-subtle)]/50 border-transparent hover:bg-[var(--paper-subtle)]'
        "
        @click="calcCurrency = c.code"
      >
        <div class="flex items-center justify-between gap-1 text-[11px]">
          <span class="font-mono-tabular font-semibold text-[var(--ink-primary)]">{{ c.code }}</span>
          <span class="text-[var(--ink-muted)] truncate">{{ c.name }}</span>
        </div>
        <div class="font-mono-tabular text-[12.5px] font-medium text-[var(--ink-secondary)] mt-0.5">
          {{ formatRate(lookupRateToCny(c.code, appStore.exchangeRates)) }}
        </div>
        <div class="font-mono-tabular text-[10px] text-[var(--ink-muted)]">
          {{ formatCurrencyAmount(10000, c.code) }} ≈ {{ formatYuan(convertToCnyCents(10000, lookupRateToCny(c.code, appStore.exchangeRates)), false) }}
        </div>
      </button>
    </div>
  </section>
</template>
