<script setup lang="ts">
import { computed, ref } from 'vue'
import { CornerDownLeft, Plus } from 'lucide-vue-next'
import { appStore, saveTransactionOfflineAware, showToast } from '../../stores/appStore'
import { formatCurrencyAmount, isForeignCurrency, parseQuickMultiCurrencyInput } from '../../utils/currency'
import { beijingDateParts, categoryColorVar, formatBeijingISO, formatYuan, inferQuickLedgerCategory } from '../../utils/format'
import CurrencyPicker from '../ui/CurrencyPicker.vue'

withDefaults(
  defineProps<{
    showFullForm?: boolean
  }>(),
  {
    showFullForm: false,
  },
)

const emit = defineEmits<{
  (e: 'submitted'): void
  (e: 'openFullForm'): void
}>()

const quickInput = ref('')
const quickCurrency = ref('CNY')
const isSubmitting = ref(false)

const parsedQuick = computed(() =>
  parseQuickMultiCurrencyInput(quickInput.value, appStore.exchangeRates, quickCurrency.value),
)

const inferredCategory = computed(() => {
  const { title, type } = parsedQuick.value
  const known = type === 'income' ? appStore.incomeCategories : appStore.expenseCategories
  return inferQuickLedgerCategory(title, type, known, appStore.categoryItems)
})

async function submitQuick() {
  if (isSubmitting.value) return
  const parsed = parsedQuick.value
  if (!parsed.amountCents || parsed.amountCents <= 0) {
    showToast('请输入金额与摘要（如：42.5 咖啡 或 $19.99 Claude）', true)
    return
  }

  isSubmitting.value = true
  try {
    const resolvedCategory = inferredCategory.value
    const res = await saveTransactionOfflineAware({
      payload: {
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
      },
    })

    quickInput.value = ''
    const toastAmount = isForeignCurrency(parsed.currency)
      ? `${formatCurrencyAmount(parsed.originalAmount ?? 0, parsed.currency)} (≈ ${formatYuan(parsed.amountCents)})`
      : formatYuan(parsed.amountCents)
    showToast(res.queued ? `已离线记入${resolvedCategory}：${toastAmount}` : `已记入${resolvedCategory}：${toastAmount}`)

    const now = beijingDateParts()
    appStore.selectedLedgerYear = now.year
    appStore.selectedLedgerMonth = now.month
    emit('submitted')
  } catch (err) {
    showToast(err instanceof Error ? err.message : '快速记账失败', true)
  } finally {
    isSubmitting.value = false
  }
}
</script>

<template>
  <form
    class="bento-card px-3 py-2 flex flex-wrap items-center gap-2.5 focus-within:border-[var(--accent-warm)]/45 focus-within:shadow-md transition-all"
    @submit.prevent="submitQuick"
  >
    <CurrencyPicker v-model="quickCurrency" :rates="appStore.exchangeRates" />

    <span class="w-px h-5 bg-[var(--border-subtle)] shrink-0" aria-hidden="true" />

    <input
      v-model="quickInput"
      type="text"
      placeholder="快速记账：42.5 咖啡、$19.99 Claude、+3500 稿费… 回车即记"
      aria-label="快速记账输入框"
      class="flex-1 min-w-[200px] h-8 bg-transparent text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus-visible:shadow-none focus-visible:border-transparent focus-visible:outline-none"
    />

    <Transition name="pane-glide">
      <div
        v-if="parsedQuick.amountCents"
        class="inline-flex items-center gap-1.5 px-2.5 h-7 rounded-lg bg-[var(--paper-subtle)] border border-[var(--border-subtle)] text-[11.5px] font-mono-tabular text-[var(--ink-secondary)] shrink-0"
      >
        <span
          class="w-2 h-2 rounded-full shrink-0"
          :style="{ backgroundColor: categoryColorVar(inferredCategory) }"
        />
        <span class="font-sans text-[var(--ink-muted)]">
          {{ parsedQuick.type === 'income' ? '收入' : '支出' }} · {{ inferredCategory }}
        </span>
        <span class="font-semibold text-[var(--ink-primary)]">
          <template v-if="isForeignCurrency(parsedQuick.currency)">
            {{ formatCurrencyAmount(parsedQuick.originalAmount ?? 0, parsedQuick.currency) }} ≈ {{ formatYuan(parsedQuick.amountCents) }}
          </template>
          <template v-else>
            {{ formatYuan(parsedQuick.amountCents) }}
          </template>
        </span>
      </div>
    </Transition>

    <div class="flex items-center gap-1.5 shrink-0">
      <button
        type="submit"
        :disabled="!parsedQuick.amountCents || isSubmitting"
        class="inline-flex items-center gap-1 h-8 px-3.5 rounded-xl text-[12px] font-medium transition-all cursor-pointer disabled:cursor-not-allowed"
        :class="
          parsedQuick.amountCents
            ? 'bg-[var(--accent-warm)] text-white hover:opacity-92 active:scale-[0.98]'
            : 'bg-[var(--paper-subtle)] text-[var(--ink-muted)]'
        "
      >
        <CornerDownLeft class="w-3.5 h-3.5" aria-hidden="true" />
        <span>{{ isSubmitting ? '记入中…' : '记入' }}</span>
      </button>

      <button
        v-if="showFullForm"
        type="button"
        class="inline-flex items-center gap-1 h-8 px-3 rounded-xl bg-[var(--paper-subtle)] hover:bg-[var(--paper)] border border-[var(--border-subtle)] text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
        @click="emit('openFullForm')"
      >
        <Plus class="w-3.5 h-3.5" aria-hidden="true" />
        <span>完整表单</span>
      </button>
    </div>
  </form>
</template>
