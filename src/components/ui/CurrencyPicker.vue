<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { Check, ChevronDown } from 'lucide-vue-next'
import { COMMON_CURRENCIES, currencyInfo, lookupRateToCny, type CurrencyInfo } from '../../utils/currency'
import { positionPopoverToTrigger, supportsCssPositionArea } from '../../utils/popoverPosition'

function formatCompactRate(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return '1.00'
  if (rate >= 1) return rate.toFixed(2)
  if (rate >= 0.1) return rate.toFixed(3)
  return rate.toFixed(4)
}

const props = withDefaults(
  defineProps<{
    modelValue: string
    currencies?: CurrencyInfo[]
    rates?: Record<string, number>
    compact?: boolean
    alignEnd?: boolean
  }>(),
  {
    currencies: () => COMMON_CURRENCIES,
    rates: () => ({}),
    compact: false,
    alignEnd: false,
  },
)

const emit = defineEmits<{
  (e: 'update:modelValue', code: string): void
}>()

const popoverId = `currency-picker-${useId()}`
const triggerRef = ref<HTMLButtonElement | null>(null)
const popoverRef = ref<HTMLElement | null>(null)
const isOpen = ref(false)

const current = computed(() => currencyInfo(props.modelValue))

function onPopoverToggle(e: Event) {
  const evt = e as ToggleEvent
  const open = evt.newState === 'open'
  isOpen.value = open
  if (open && !supportsCssPositionArea() && triggerRef.value && popoverRef.value) {
    positionPopoverToTrigger(triggerRef.value, popoverRef.value, { alignEnd: props.alignEnd })
  }
}

function selectCode(code: string) {
  emit('update:modelValue', code)
  const pop = popoverRef.value as (HTMLElement & { hidePopover?: () => void }) | null
  pop?.hidePopover?.()
}
</script>

<template>
  <div class="inline-flex shrink-0">
    <button
      ref="triggerRef"
      type="button"
      :popovertarget="popoverId"
      :aria-expanded="isOpen"
      aria-label="选择记账币种"
      class="inline-flex items-center gap-1.5 rounded-xl bg-[var(--paper-subtle)] hover:bg-[var(--paper)] border border-[var(--border-subtle)] hover:border-[var(--border-divider)] font-mono-tabular font-medium text-[var(--ink-primary)] transition-colors cursor-pointer select-none"
      :class="compact ? 'h-7 px-2 text-[11px]' : 'h-8 px-2.5 text-[12px]'"
    >
      <span class="text-[var(--accent-warm)] font-semibold">{{ current.symbol.trim() }}</span>
      <span>{{ current.code }}</span>
      <ChevronDown
        class="w-3 h-3 text-[var(--ink-muted)] transition-transform duration-150"
        :class="{ 'rotate-180': isOpen }"
        aria-hidden="true"
      />
    </button>

    <div
      :id="popoverId"
      ref="popoverRef"
      popover="auto"
      class="atelier-popover w-[312px] p-2.5"
      :class="alignEnd ? 'anchored-popover-end' : 'anchored-popover'"
      @toggle="onPopoverToggle"
      @pointerdown.stop
      @pointerup.stop
    >
      <div class="px-1.5 pb-2 flex items-center justify-between text-[11px] text-[var(--ink-muted)]">
        <span class="font-medium text-[var(--ink-secondary)]">选择输入币种</span>
        <span class="font-mono-tabular">按参考汇率折算 CNY</span>
      </div>
      <div class="grid grid-cols-2 gap-1.5 max-h-[280px] overflow-y-auto paper-scroll">
        <button
          v-for="item in currencies"
          :key="item.code"
          type="button"
          class="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border text-left transition-colors cursor-pointer"
          :class="
            current.code === item.code
              ? 'bg-[var(--accent-warm-soft)] border-[var(--accent-warm)]/40 text-[var(--ink-primary)]'
              : 'bg-[var(--paper-subtle)]/55 border-transparent hover:bg-[var(--paper-subtle)] hover:border-[var(--border-subtle)] text-[var(--ink-secondary)]'
          "
          @click="selectCode(item.code)"
        >
          <div class="min-w-0 flex items-center gap-2">
            <span
              class="min-w-8 px-1 h-6 rounded-lg flex items-center justify-center font-mono-tabular text-[11px] font-semibold shrink-0"
              :class="
                current.code === item.code
                  ? 'bg-[var(--accent-warm)] text-white'
                  : 'bg-[var(--paper-elevated)] text-[var(--ink-primary)] border border-[var(--border-subtle)]'
              "
            >
              {{ item.symbol.trim() }}
            </span>
            <div class="min-w-0">
              <div class="flex items-center gap-1">
                <span class="font-mono-tabular text-[12px] font-semibold text-[var(--ink-primary)]">
                  {{ item.code }}
                </span>
                <span class="text-[11px] text-[var(--ink-muted)] truncate">{{ item.name }}</span>
              </div>
              <div v-if="item.code !== 'CNY'" class="font-mono-tabular text-[10px] text-[var(--ink-muted)]">
                ≈ ¥{{ formatCompactRate(lookupRateToCny(item.code, rates)) }}
              </div>
              <div v-else class="text-[10px] text-[var(--ink-muted)]">本位币</div>
            </div>
          </div>

          <Check v-if="current.code === item.code" class="w-3.5 h-3.5 text-[var(--accent-warm)] shrink-0" />
        </button>
      </div>
    </div>
  </div>
</template>
