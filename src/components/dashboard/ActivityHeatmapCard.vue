<script setup lang="ts">
import { computed, ref } from 'vue'
import { Flame } from 'lucide-vue-next'
import type { LifeEntry, Transaction } from '../../types/api'
import { buildActivityHeatmap, type HeatmapCell } from '../../utils/dashboardMetrics'
import { formatYuan } from '../../utils/format'

const props = defineProps<{
  entries: LifeEntry[]
  transactions: Transaction[]
}>()

const emit = defineEmits<{
  (e: 'selectDay', cell: HeatmapCell): void
}>()

type HeatMode = 'all' | 'entries' | 'expense'
const heatMode = ref<HeatMode>('all')
const hoveredCell = ref<HeatmapCell | null>(null)

function isCellActive(cell: HeatmapCell): boolean {
  return cell.entryCount > 0 || cell.txCount > 0
}

function handleCellClick(cell: HeatmapCell) {
  if (!isCellActive(cell)) return
  emit('selectDay', cell)
}

const heatmap = computed(() => buildActivityHeatmap(props.entries, props.transactions, 26))

function cellLevel(cell: HeatmapCell): 0 | 1 | 2 | 3 | 4 {
  if (heatMode.value === 'entries') return cell.entryLevel
  if (heatMode.value === 'expense') return cell.expenseLevel
  return cell.allLevel
}

function cellBg(cell: HeatmapCell): string {
  const lvl = cellLevel(cell)
  if (lvl === 0) return 'var(--paper-subtle)'
  const base = heatMode.value === 'entries' ? '56, 87, 69' : '168, 75, 40'
  const alphas = ['0', '0.24', '0.46', '0.72', '0.96']
  return `rgba(${base}, ${alphas[lvl]})`
}

const monthLabels = computed(() =>
  heatmap.value.weeksGrid.map((col) => {
    const found = col.find((c) => c.monthLabel)
    return found?.monthLabel ?? ''
  }),
)

const hoveredSummary = computed(() => {
  const c = hoveredCell.value
  if (!c) {
    return `近半年累计活跃 ${heatmap.value.totalActiveDays} 天 · 连续打卡 ${heatmap.value.currentStreak} 天`
  }
  const parts = [`${c.label}`]
  parts.push(`${c.entryCount} 篇散页`)
  if (c.photoCount > 0) parts.push(`${c.photoCount} 张影像`)
  if (c.txCount > 0) parts.push(`${c.txCount} 笔记账 (${formatYuan(c.expenseCents)})`)
  return parts.join(' · ')
})
</script>

<template>
  <section class="bento-card p-5 flex flex-col gap-3.5 h-full">
    <header class="flex flex-wrap items-start justify-between gap-2">
      <div>
        <h3 class="font-serif-editorial text-[15.5px] font-semibold text-[var(--ink-primary)] flex items-center gap-2">
          <Flame class="w-4 h-4 text-[var(--accent-warm)]" />
          <span>生活轨迹热力图</span>
        </h3>
        <p class="font-mono-tabular text-[11px] text-[var(--ink-muted)] mt-0.5 min-h-[16px]">
          {{ hoveredSummary }}
        </p>
      </div>

      <div class="inline-flex items-center p-0.5 rounded-lg bg-[var(--paper-subtle)] border border-[var(--border-subtle)] text-[11px]">
        <button
          type="button"
          class="px-2 py-0.5 rounded-md cursor-pointer transition-colors"
          :class="heatMode === 'all' ? 'bg-[var(--paper-elevated)] text-[var(--ink-primary)] font-medium shadow-xs' : 'text-[var(--ink-muted)]'"
          @click="heatMode = 'all'"
        >
          综合
        </button>
        <button
          type="button"
          class="px-2 py-0.5 rounded-md cursor-pointer transition-colors"
          :class="heatMode === 'entries' ? 'bg-[var(--paper-elevated)] text-[var(--ink-primary)] font-medium shadow-xs' : 'text-[var(--ink-muted)]'"
          @click="heatMode = 'entries'"
        >
          散页
        </button>
        <button
          type="button"
          class="px-2 py-0.5 rounded-md cursor-pointer transition-colors"
          :class="heatMode === 'expense' ? 'bg-[var(--paper-elevated)] text-[var(--ink-primary)] font-medium shadow-xs' : 'text-[var(--ink-muted)]'"
          @click="heatMode = 'expense'"
        >
          消费
        </button>
      </div>
    </header>

    <div class="overflow-x-auto paper-scroll pb-1">
      <div class="inline-flex flex-col gap-1 min-w-full">
        <!-- 月份标头 -->
        <div class="flex gap-1 pl-6 text-[10px] font-mono-tabular text-[var(--ink-muted)]">
          <span
            v-for="(lbl, wIdx) in monthLabels"
            :key="wIdx"
            class="w-3.5 shrink-0 truncate"
          >
            {{ lbl }}
          </span>
        </div>

        <div class="flex gap-1.5 items-start">
          <!-- 星期纵轴 -->
          <div class="flex flex-col gap-1 text-[9.5px] font-mono-tabular text-[var(--ink-muted)] w-4 shrink-0 pt-0.5">
            <span class="h-3.5 leading-[14px]">一</span>
            <span class="h-3.5 leading-[14px]" />
            <span class="h-3.5 leading-[14px]">三</span>
            <span class="h-3.5 leading-[14px]" />
            <span class="h-3.5 leading-[14px]">五</span>
            <span class="h-3.5 leading-[14px]" />
            <span class="h-3.5 leading-[14px]">日</span>
          </div>

          <!-- 26 周矩阵 -->
          <div class="flex gap-1 flex-1">
            <div
              v-for="(week, wIdx) in heatmap.weeksGrid"
              :key="wIdx"
              class="flex flex-col gap-1 shrink-0"
            >
              <button
                v-for="cell in week"
                :key="cell.dateKey"
                type="button"
                class="w-3.5 h-3.5 rounded-[3.5px] border border-[var(--border-subtle)]/50 transition-transform duration-150 hover:scale-125 focus-visible:scale-125"
                :class="
                  isCellActive(cell)
                    ? 'cursor-pointer hover:ring-2 hover:ring-[var(--accent-warm)]/50'
                    : 'cursor-default'
                "
                :style="{ backgroundColor: cellBg(cell) }"
                :aria-label="`${cell.label}: ${cell.entryCount}篇散页, ${cell.txCount}笔消费`"
                @mouseenter="hoveredCell = cell"
                @mouseleave="hoveredCell = null"
                @focus="hoveredCell = cell"
                @click="handleCellClick(cell)"
              />
            </div>
          </div>
        </div>
      </div>
    </div>

    <footer class="flex items-center justify-between text-[11px] text-[var(--ink-muted)] pt-1">
      <div class="flex items-center gap-3 font-mono-tabular">
        <span>活跃 {{ heatmap.totalActiveDays }} 天</span>
        <span>连续 {{ heatmap.currentStreak }} 天</span>
        <span v-if="hoveredCell && isCellActive(hoveredCell)" class="text-[var(--accent-warm)]">
          点击跳转当天记录 ↗
        </span>
      </div>
      <div class="flex items-center gap-1">
        <span>淡</span>
        <span
          v-for="lvl in [0, 1, 2, 3, 4]"
          :key="lvl"
          class="w-2.5 h-2.5 rounded-[2.5px] border border-[var(--border-subtle)]/60"
          :style="{
            backgroundColor:
              lvl === 0
                ? 'var(--paper-subtle)'
                : `rgba(${heatMode === 'entries' ? '56, 87, 69' : '168, 75, 40'}, ${['0', '0.24', '0.46', '0.72', '0.96'][lvl]})`,
          }"
        />
        <span>浓</span>
      </div>
    </footer>
  </section>
</template>
