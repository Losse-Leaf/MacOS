<script setup lang="ts">
import { computed, ref } from 'vue'
import { PieChart } from 'lucide-vue-next'
import { categoryColorVar, formatYuan } from '../../utils/format'

export interface DonutSpectrumItem {
  category: string
  cents: number
  percent: number
  ratio: number
}

const props = withDefaults(
  defineProps<{
    items: DonutSpectrumItem[]
    totalExpense: number
    selectedCategory?: string
    title?: string
    subtitle?: string
    compact?: boolean
  }>(),
  {
    selectedCategory: 'all',
    title: '支出构成光谱',
    subtitle: '点击切片或图例筛选对应类目',
    compact: false,
  },
)

const emit = defineEmits<{
  (e: 'select', category: string): void
}>()

const hoveredCategory = ref<string | null>(null)

const RADIUS = 58
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

const segments = computed(() => {
  const total = props.totalExpense > 0 ? props.totalExpense : props.items.reduce((s, it) => s + it.cents, 0)
  if (total <= 0 || props.items.length === 0) return []

  const gapPx = props.items.length > 1 ? 2.4 : 0
  let offsetAccum = 0

  return props.items.map((item) => {
    const rawLen = (item.cents / total) * CIRCUMFERENCE
    const dashLen = Math.max(2, rawLen - gapPx)
    const dashOffset = -offsetAccum
    offsetAccum += rawLen
    return {
      ...item,
      dashArray: `${dashLen} ${Math.max(0, CIRCUMFERENCE - dashLen)}`,
      dashOffset,
      color: categoryColorVar(item.category),
    }
  })
})

const activeCategory = computed(() => {
  if (hoveredCategory.value) return hoveredCategory.value
  if (props.selectedCategory && props.selectedCategory !== 'all') return props.selectedCategory
  return null
})

const centerDisplay = computed(() => {
  if (activeCategory.value) {
    const found = props.items.find((it) => it.category === activeCategory.value)
    if (found) {
      return {
        label: `${found.category} · ${found.percent}%`,
        value: formatYuan(found.cents),
        color: categoryColorVar(found.category),
      }
    }
  }
  return {
    label: '本月累计支出',
    value: formatYuan(props.totalExpense),
    color: 'var(--ink-primary)',
  }
})
</script>

<template>
  <section class="bento-card p-5 flex flex-col gap-4 h-full">
    <header class="flex items-start justify-between gap-2">
      <div>
        <h3 class="font-serif-editorial text-[15.5px] font-semibold text-[var(--ink-primary)] flex items-center gap-2">
          <PieChart class="w-4 h-4 text-[var(--accent-warm)]" />
          <span>{{ title }}</span>
        </h3>
        <p class="text-[11.5px] text-[var(--ink-muted)] mt-0.5">{{ subtitle }}</p>
      </div>
      <button
        v-if="selectedCategory && selectedCategory !== 'all'"
        type="button"
        class="px-2 py-0.5 rounded-full text-[11px] bg-[var(--accent-warm-soft)] text-[var(--accent-warm)] hover:opacity-85 cursor-pointer"
        @click="emit('select', 'all')"
      >
        清除筛选
      </button>
    </header>

    <div
      v-if="segments.length === 0"
      class="flex-1 min-h-[170px] flex flex-col items-center justify-center gap-1.5 text-[var(--ink-muted)] text-[12px]"
    >
      <PieChart class="w-7 h-7 opacity-35" />
      <span>本月暂无支出构成数据</span>
    </div>

    <div v-else class="flex-1 flex flex-col sm:flex-row items-center gap-5 min-h-[168px]">
      <!-- 交互式 SVG 圆环 -->
      <div class="relative shrink-0" :class="compact ? 'w-[144px] h-[144px]' : 'w-[164px] h-[164px]'">
        <svg viewBox="0 0 156 156" class="w-full h-full -rotate-90 overflow-visible" role="img" aria-label="支出构成环形图">
          <circle
            cx="78"
            cy="78"
            :r="RADIUS"
            fill="none"
            stroke="var(--paper-subtle)"
            stroke-width="16"
          />
          <circle
            v-for="seg in segments"
            :key="seg.category"
            cx="78"
            cy="78"
            :r="RADIUS"
            fill="none"
            :stroke="seg.color"
            :stroke-width="activeCategory === seg.category ? 20 : 15"
            :stroke-dasharray="seg.dashArray"
            :stroke-dashoffset="seg.dashOffset"
            stroke-linecap="round"
            class="cursor-pointer transition-[stroke-width,opacity,filter] duration-200"
            :style="{
              opacity: activeCategory && activeCategory !== seg.category ? 0.32 : 1,
              filter: activeCategory === seg.category ? 'drop-shadow(0 2px 6px rgba(25,23,22,0.18))' : 'none',
            }"
            @mouseenter="hoveredCategory = seg.category"
            @mouseleave="hoveredCategory = null"
            @click="emit('select', selectedCategory === seg.category ? 'all' : seg.category)"
          />
        </svg>

        <div class="absolute inset-0 flex flex-col items-center justify-center text-center px-4 pointer-events-none">
          <span class="text-[10.5px] text-[var(--ink-muted)] truncate max-w-full">
            {{ centerDisplay.label }}
          </span>
          <span
            class="font-mono-tabular text-[15px] font-semibold mt-0.5 tracking-tight truncate max-w-full"
            :style="{ color: centerDisplay.color }"
          >
            {{ centerDisplay.value }}
          </span>
        </div>
      </div>

      <!-- 交互式图例列表（附带底层比例微条） -->
      <div class="flex-1 w-full min-w-0 flex flex-col gap-1.5">
        <button
          v-for="seg in segments.slice(0, compact ? 5 : 7)"
          :key="seg.category"
          type="button"
          class="relative overflow-hidden w-full px-2.5 py-1.5 rounded-xl flex items-center gap-2 text-[12px] transition-colors cursor-pointer"
          :class="
            selectedCategory === seg.category || hoveredCategory === seg.category
              ? 'bg-[var(--paper-subtle)] text-[var(--ink-primary)] font-medium'
              : 'text-[var(--ink-secondary)] hover:bg-[var(--paper-subtle)]/65 hover:text-[var(--ink-primary)]'
          "
          @mouseenter="hoveredCategory = seg.category"
          @mouseleave="hoveredCategory = null"
          @click="emit('select', selectedCategory === seg.category ? 'all' : seg.category)"
        >
          <span
            class="pointer-events-none absolute inset-y-0 left-0 origin-left transition-transform duration-300"
            :style="{
              width: '100%',
              transform: `scaleX(${Math.max(0.04, Math.min(1, seg.ratio))})`,
              backgroundColor: 'color-mix(in srgb, ' + seg.color + ' 11%, transparent)',
            }"
          />
          <span class="relative z-10 w-2.5 h-2.5 rounded-full shrink-0" :style="{ backgroundColor: seg.color }" />
          <span class="relative z-10 truncate">{{ seg.category }}</span>
          <span class="relative z-10 flex-1" />
          <span class="relative z-10 font-mono-tabular text-[11px] text-[var(--ink-muted)]">{{ seg.percent }}%</span>
          <span class="relative z-10 font-mono-tabular text-[12px] text-[var(--ink-primary)] min-w-[66px] text-right">
            {{ formatYuan(seg.cents, false) }}
          </span>
        </button>
      </div>
    </div>
  </section>
</template>
