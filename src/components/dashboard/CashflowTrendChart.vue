<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { TrendingUp } from 'lucide-vue-next'
import type { DailySeriesResult, MonthlyTrendPoint } from '../../utils/dashboardMetrics'
import { formatYuan } from '../../utils/format'

const props = withDefaults(
  defineProps<{
    monthlyTrend: MonthlyTrendPoint[]
    dailySeries: DailySeriesResult
    selectedYear: number
    selectedMonth: number
    initialMode?: 'monthly' | 'daily'
    activeDateKey?: string
  }>(),
  {
    initialMode: 'monthly',
    activeDateKey: '',
  },
)

const emit = defineEmits<{
  (e: 'selectMonth', year: number, month: number): void
  (e: 'selectDay', dateKey: string): void
}>()

const mode = ref<'monthly' | 'daily'>(props.initialMode)
const hoverMonthIdx = ref<number | null>(null)
const hoverDayIdx = ref<number | null>(null)

watch(
  () => props.initialMode,
  (val) => {
    mode.value = val
  },
)

// ── 6 个月收支趋势几何（统一坐标系：正值向上、负结余向下、左侧独立 Y 轴永不遮挡） ──
const SVG_W = 560
const SVG_H = 204
const PAD_L = 52
const PAD_R = 16
const PAD_T = 18
const PAD_B = 26
const PLOT_W = SVG_W - PAD_L - PAD_R
const PLOT_H = SVG_H - PAD_T - PAD_B

const monthlyScale = computed(() => {
  const list = props.monthlyTrend
  let maxVal = 100
  let minVal = 0
  for (const pt of list) {
    maxVal = Math.max(maxVal, pt.income, pt.expense, pt.balance)
    if (pt.balance < minVal) minVal = pt.balance
  }
  const span = Math.max(100, maxVal - minVal)
  const yOf = (val: number) => PAD_T + ((maxVal - val) / span) * PLOT_H
  return { maxVal, minVal, span, yOf, zeroY: yOf(0) }
})

const monthlyBars = computed(() => {
  const list = props.monthlyTrend
  if (!list.length) return []
  const { yOf, zeroY } = monthlyScale.value
  const slotW = PLOT_W / list.length
  const barW = Math.min(18, Math.max(10, slotW * 0.24))

  return list.map((pt, idx) => {
    const cx = PAD_L + slotW * idx + slotW / 2
    const incTop = yOf(pt.income)
    const incH = pt.income > 0 ? Math.max(4, zeroY - incTop) : 0
    const expTop = yOf(pt.expense)
    const expH = pt.expense > 0 ? Math.max(4, zeroY - expTop) : 0
    const balY = yOf(pt.balance)
    return {
      ...pt,
      idx,
      cx,
      slotX: PAD_L + slotW * idx + 4,
      slotW: Math.max(20, slotW - 8),
      barW,
      incX: cx - barW - 2,
      incY: zeroY - incH,
      incH,
      expX: cx + 2,
      expY: zeroY - expH,
      expH,
      balY,
      isCurrent: pt.year === props.selectedYear && pt.month === props.selectedMonth,
    }
  })
})

const balancePath = computed(() => {
  const pts = monthlyBars.value
  if (pts.length < 2) return ''
  let d = `M ${pts[0].cx.toFixed(1)} ${pts[0].balY.toFixed(1)}`
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1]
    const cur = pts[i]
    const midX = ((prev.cx + cur.cx) / 2).toFixed(1)
    d += ` C ${midX} ${prev.balY.toFixed(1)}, ${midX} ${cur.balY.toFixed(1)}, ${cur.cx.toFixed(1)} ${cur.balY.toFixed(1)}`
  }
  return d
})

const balanceAreaPath = computed(() => {
  const pts = monthlyBars.value
  if (pts.length < 2 || !balancePath.value) return ''
  const baseY = monthlyScale.value.zeroY.toFixed(1)
  return `${balancePath.value} L ${pts[pts.length - 1].cx.toFixed(1)} ${baseY} L ${pts[0].cx.toFixed(1)} ${baseY} Z`
})

function formatCompactYuanAxis(cents: number): string {
  const sign = cents < 0 ? '-' : ''
  const absYuan = Math.abs(cents) / 100
  if (absYuan >= 10000) return `${sign}¥${(absYuan / 10000).toFixed(1)}w`
  if (absYuan >= 1000) return `${sign}¥${(absYuan / 1000).toFixed(1)}k`
  return `${sign}¥${Math.round(absYuan)}`
}

const monthlyGridTicks = computed(() => {
  const { maxVal, minVal, yOf } = monthlyScale.value
  const values: number[] = [maxVal, Math.round(maxVal * 0.5), 0]
  if (minVal < -50) {
    values.push(minVal)
  }
  const seen = new Set<string>()
  return values
    .filter((v) => {
      const k = formatCompactYuanAxis(v)
      if (seen.has(k) && v !== 0) return false
      seen.add(k)
      return true
    })
    .map((value, idx) => ({
      idx,
      value,
      isZero: value === 0,
      y: yOf(value),
      label: formatCompactYuanAxis(value),
    }))
})

const hoveredMonthlyPopover = computed(() => {
  if (hoverMonthIdx.value === null) return null
  const pt = monthlyBars.value[hoverMonthIdx.value]
  if (!pt) return null
  const leftPct = Math.max(18, Math.min(82, (pt.cx / SVG_W) * 100))
  return { pt, leftPct }
})

const hoveredDailyPopover = computed(() => {
  if (hoverDayIdx.value === null) return null
  const bar = dailyBars.value[hoverDayIdx.value]
  if (!bar) return null
  const leftPct = Math.max(16, Math.min(84, (bar.cx / SVG_W) * 100))
  return { bar, leftPct }
})

// ── 本月逐日支出几何 ──
const dailyMax = computed(() => Math.max(100, props.dailySeries.maxExpense))

const dailyBars = computed(() => {
  const days = props.dailySeries.days
  if (!days.length) return []
  const slotW = PLOT_W / days.length
  const barW = Math.max(5, Math.min(13, slotW - 3))
  return days.map((d, idx) => {
    const cx = PAD_L + slotW * idx + slotW / 2
    const h = d.expense > 0 ? Math.max(4, (d.expense / dailyMax.value) * PLOT_H) : 2
    return {
      ...d,
      idx,
      cx,
      x: cx - barW / 2,
      w: barW,
      y: PAD_T + PLOT_H - h,
      h,
      isPeak: props.dailySeries.peakDay?.day === d.day && d.expense > 0,
      isSelected: props.activeDateKey === d.dateKey,
    }
  })
})

const avgLineY = computed(() => {
  const avg = props.dailySeries.avgDailyExpense
  if (avg <= 0) return null
  const ratio = Math.min(1, avg / dailyMax.value)
  return PAD_T + PLOT_H * (1 - ratio)
})

const activeTooltipText = computed(() => {
  if (mode.value === 'monthly') {
    const item =
      hoverMonthIdx.value !== null
        ? monthlyBars.value[hoverMonthIdx.value]
        : monthlyBars.value.find((m) => m.isCurrent) ?? monthlyBars.value[monthlyBars.value.length - 1]
    if (!item) return ''
    return `${item.label} · 支出 ${formatYuan(item.expense)} · 收入 ${formatYuan(item.income)} · 结余 ${formatYuan(item.balance)}`
  }
  const dayItem =
    hoverDayIdx.value !== null
      ? dailyBars.value[hoverDayIdx.value]
      : dailyBars.value.find((d) => d.isSelected) ??
        (props.dailySeries.peakDay ? dailyBars.value[props.dailySeries.peakDay.day - 1] : null)
  if (!dayItem) return ''
  return `${props.selectedMonth}月${dayItem.day}日 · 支出 ${formatYuan(dayItem.expense)} · ${dayItem.count} 笔`
})
</script>

<template>
  <section class="bento-card p-5 flex flex-col gap-3 h-full">
    <header class="flex flex-col gap-1 min-w-0">
      <div class="flex items-center justify-between gap-2 flex-nowrap">
        <h3 class="font-serif-editorial text-[15.5px] font-semibold text-[var(--ink-primary)] flex items-center gap-2 min-w-0 truncate">
          <TrendingUp class="w-4 h-4 text-[var(--accent-warm)] shrink-0" />
          <span class="truncate">{{ mode === 'monthly' ? '近 6 个月收支趋势' : `${selectedYear}年${selectedMonth}月 逐日消费脉冲` }}</span>
        </h3>

        <div class="shrink-0 inline-flex items-center p-0.5 rounded-lg bg-[var(--paper-subtle)] border border-[var(--border-subtle)] text-[11.5px] whitespace-nowrap">
          <button
            type="button"
            class="px-2.5 py-1 rounded-md transition-colors cursor-pointer"
            :class="mode === 'monthly' ? 'bg-[var(--paper-elevated)] text-[var(--ink-primary)] font-medium shadow-xs' : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'"
            @click="mode = 'monthly'"
          >
            近6月趋势
          </button>
          <button
            type="button"
            class="px-2.5 py-1 rounded-md transition-colors cursor-pointer"
            :class="mode === 'daily' ? 'bg-[var(--paper-elevated)] text-[var(--ink-primary)] font-medium shadow-xs' : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'"
            @click="mode = 'daily'"
          >
            本月逐日
          </button>
        </div>
      </div>

      <p class="font-mono-tabular text-[11px] text-[var(--ink-muted)] h-[16px] leading-[16px] truncate">
        {{ activeTooltipText || (mode === 'monthly' ? '点击任意月份柱条可跳至该月明细' : '点击日期柱条可筛选当日流水') }}
      </p>
    </header>

    <Transition name="pane-glide" mode="out-in">
      <!-- 视图 1：近 6 月双柱 + 结余折线 -->
      <div v-if="mode === 'monthly'" key="monthly" class="relative flex-1 flex flex-col justify-end">
        <div
          v-if="hoveredMonthlyPopover"
          class="pointer-events-none absolute top-0 z-20 -translate-x-1/2 px-2.5 py-1.5 rounded-lg bg-[var(--paper-elevated)]/95 backdrop-blur-sm border border-[var(--border-divider)] shadow-md text-[10.5px] font-mono-tabular whitespace-nowrap transition-[left] duration-150"
          :style="{ left: `${hoveredMonthlyPopover.leftPct}%` }"
        >
          <div class="font-semibold text-[var(--ink-primary)]">
            {{ hoveredMonthlyPopover.pt.label }} · {{ hoveredMonthlyPopover.pt.count }} 笔
          </div>
          <div class="flex items-center gap-2 text-[var(--ink-muted)] mt-0.5">
            <span class="text-[var(--accent-moss)]">收 {{ formatYuan(hoveredMonthlyPopover.pt.income, false) }}</span>
            <span class="text-[var(--accent-warm)]">支 {{ formatYuan(hoveredMonthlyPopover.pt.expense, false) }}</span>
          </div>
        </div>

        <svg :viewBox="`0 0 ${SVG_W} ${SVG_H}`" class="w-full h-[192px] overflow-visible" role="img" aria-label="近六个月收支趋势图">
          <defs>
            <linearGradient id="cashflow-balance-area" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="var(--ink-primary)" stop-opacity="0.14" />
              <stop offset="100%" stop-color="var(--ink-primary)" stop-opacity="0" />
            </linearGradient>
          </defs>

          <!-- 悬停高亮竖柱背景（限定在 PLOT_W 内，不侵入左侧 Y 轴留白区） -->
          <g v-for="pt in monthlyBars" :key="`bg-${pt.key}`">
            <rect
              :x="pt.slotX"
              :y="PAD_T"
              :width="pt.slotW"
              :height="PLOT_H"
              rx="10"
              :fill="hoverMonthIdx === pt.idx || pt.isCurrent ? 'var(--paper-subtle)' : 'transparent'"
              class="cursor-pointer transition-colors duration-150"
              @mouseenter="hoverMonthIdx = pt.idx"
              @mouseleave="hoverMonthIdx = null"
              @click="emit('selectMonth', pt.year, pt.month)"
            />
          </g>

          <!-- 水平参考虚线 + 左侧独立 Y 轴刻度 -->
          <g v-for="tick in monthlyGridTicks" :key="tick.idx">
            <line
              :x1="PAD_L"
              :x2="SVG_W - PAD_R"
              :y1="tick.y"
              :y2="tick.y"
              :stroke="tick.isZero ? 'var(--border-divider)' : 'var(--border-subtle)'"
              :stroke-dasharray="tick.isZero ? '4 3' : '3 4'"
            />
            <text
              :x="PAD_L - 8"
              :y="tick.y + 3"
              text-anchor="end"
              :fill="tick.isZero ? 'var(--ink-secondary)' : 'var(--ink-muted)'"
              class="font-mono-tabular text-[9.5px] pointer-events-none"
            >
              {{ tick.label }}
            </text>
          </g>

          <!-- 结余区域微光渐变 -->
          <path
            v-if="balanceAreaPath"
            :d="balanceAreaPath"
            fill="url(#cashflow-balance-area)"
            class="pointer-events-none transition-opacity duration-300"
          />

          <!-- 柱条与月份横轴标签 -->
          <g v-for="pt in monthlyBars" :key="pt.key">
            <line
              v-if="hoverMonthIdx === pt.idx"
              :x1="pt.cx"
              :x2="pt.cx"
              :y1="PAD_T"
              :y2="PAD_T + PLOT_H"
              stroke="var(--border-divider)"
              stroke-dasharray="2 3"
              class="pointer-events-none"
            />
            <!-- 收入柱 -->
            <rect
              v-if="pt.incH > 0"
              :x="pt.incX"
              :y="pt.incY"
              :width="pt.barW"
              :height="pt.incH"
              rx="4"
              fill="var(--accent-moss)"
              :style="{ animationDelay: `${pt.idx * 50}ms`, opacity: pt.isCurrent || hoverMonthIdx === pt.idx ? 0.95 : 0.65 }"
              class="chart-bar-anim pointer-events-none transition-opacity duration-150"
            />
            <!-- 支出柱 -->
            <rect
              v-if="pt.expH > 0"
              :x="pt.expX"
              :y="pt.expY"
              :width="pt.barW"
              :height="pt.expH"
              rx="4"
              fill="var(--accent-warm)"
              :style="{ animationDelay: `${pt.idx * 50 + 35}ms`, opacity: pt.isCurrent || hoverMonthIdx === pt.idx ? 1 : 0.72 }"
              class="chart-bar-anim pointer-events-none transition-opacity duration-150"
            />
            <text
              :x="pt.cx"
              :y="SVG_H - 6"
              text-anchor="middle"
              class="font-mono-tabular text-[11px] pointer-events-none"
              :fill="pt.isCurrent || hoverMonthIdx === pt.idx ? 'var(--ink-primary)' : 'var(--ink-muted)'"
              :font-weight="pt.isCurrent || hoverMonthIdx === pt.idx ? '600' : '400'"
            >
              {{ pt.shortLabel }}
            </text>
          </g>

          <!-- 结余折线叠加 -->
          <path
            v-if="balancePath"
            :d="balancePath"
            fill="none"
            stroke="var(--ink-primary)"
            stroke-width="1.8"
            stroke-linecap="round"
            class="chart-line-anim pointer-events-none opacity-75"
          />
          <circle
            v-for="pt in monthlyBars"
            :key="`dot-${pt.key}`"
            :cx="pt.cx"
            :cy="pt.balY"
            :r="hoverMonthIdx === pt.idx || pt.isCurrent ? 4 : 2.5"
            fill="var(--paper-elevated)"
            stroke="var(--ink-primary)"
            stroke-width="1.8"
            class="pointer-events-none transition-[r] duration-150"
          />
        </svg>

        <div class="flex items-center justify-end gap-4 text-[11px] text-[var(--ink-muted)] mt-1">
          <span class="inline-flex items-center gap-1.5">
            <span class="w-2 h-2 rounded-xs bg-[var(--accent-moss)]" /> 收入
          </span>
          <span class="inline-flex items-center gap-1.5">
            <span class="w-2 h-2 rounded-xs bg-[var(--accent-warm)]" /> 支出
          </span>
          <span class="inline-flex items-center gap-1.5">
            <span class="w-2.5 h-0.5 bg-[var(--ink-primary)]" /> 结余轨迹
          </span>
        </div>
      </div>

      <!-- 视图 2：本月逐日支出脉冲 -->
      <div v-else key="daily" class="relative flex-1 flex flex-col justify-end">
        <div
          v-if="hoveredDailyPopover"
          class="pointer-events-none absolute top-0 z-20 -translate-x-1/2 px-2.5 py-1 rounded-lg bg-[var(--paper-elevated)]/95 backdrop-blur-sm border border-[var(--border-divider)] shadow-md text-[10.5px] font-mono-tabular whitespace-nowrap transition-[left] duration-150"
          :style="{ left: `${hoveredDailyPopover.leftPct}%` }"
        >
          <span class="font-semibold text-[var(--ink-primary)]">
            {{ selectedMonth }}/{{ hoveredDailyPopover.bar.day }}
          </span>
          <span class="text-[var(--accent-warm)] ml-1.5">
            {{ formatYuan(hoveredDailyPopover.bar.expense) }}
          </span>
          <span v-if="hoveredDailyPopover.bar.count > 0" class="text-[var(--ink-muted)] ml-1">
            · {{ hoveredDailyPopover.bar.count }}笔
          </span>
        </div>

        <svg :viewBox="`0 0 ${SVG_W} ${SVG_H}`" class="w-full h-[186px] overflow-visible" role="img" aria-label="本月逐日消费柱状图">
          <line
            :x1="PAD_L"
            :x2="SVG_W - PAD_R"
            :y1="PAD_T + PLOT_H"
            :y2="PAD_T + PLOT_H"
            stroke="var(--border-divider)"
          />
          <g v-if="avgLineY !== null">
            <line
              :x1="PAD_L"
              :x2="SVG_W - PAD_R"
              :y1="avgLineY"
              :y2="avgLineY"
              stroke="var(--accent-moss)"
              stroke-width="1.2"
              stroke-dasharray="4 4"
              opacity="0.7"
            />
            <text
              :x="SVG_W - PAD_R"
              :y="Math.max(PAD_T + 10, avgLineY - 5)"
              text-anchor="end"
              fill="var(--accent-moss)"
              class="font-mono-tabular text-[10px]"
            >
              日均 {{ formatYuan(dailySeries.avgDailyExpense, false) }}
            </text>
          </g>

          <g v-for="bar in dailyBars" :key="bar.dateKey">
            <rect
              :x="bar.x - 2"
              :y="PAD_T"
              :width="bar.w + 4"
              :height="PLOT_H"
              fill="transparent"
              class="cursor-pointer"
              @mouseenter="hoverDayIdx = bar.idx"
              @mouseleave="hoverDayIdx = null"
              @click="emit('selectDay', activeDateKey === bar.dateKey ? '' : bar.dateKey)"
            />
            <line
              v-if="hoverDayIdx === bar.idx"
              :x1="bar.cx"
              :x2="bar.cx"
              :y1="PAD_T"
              :y2="PAD_T + PLOT_H"
              stroke="var(--border-divider)"
              stroke-dasharray="2 3"
              class="pointer-events-none"
            />
            <rect
              :x="bar.x"
              :y="bar.y"
              :width="bar.w"
              :height="bar.h"
              rx="3"
              :fill="
                bar.isSelected
                  ? 'var(--ink-primary)'
                  : bar.expense <= 0
                    ? 'var(--border-subtle)'
                    : 'var(--accent-warm)'
              "
              :style="{
                animationDelay: `${bar.idx * 12}ms`,
                opacity:
                  bar.expense <= 0
                    ? 0.7
                    : bar.isSelected || bar.isPeak || hoverDayIdx === bar.idx
                      ? 1
                      : 0.58,
              }"
              class="chart-bar-anim pointer-events-none transition-opacity duration-150"
            />
            <text
              v-if="bar.day === 1 || bar.day % 5 === 0 || bar.day === dailyBars.length"
              :x="bar.cx"
              :y="SVG_H - 6"
              text-anchor="middle"
              class="font-mono-tabular text-[10px] pointer-events-none"
              :fill="bar.isSelected ? 'var(--ink-primary)' : 'var(--ink-muted)'"
            >
              {{ bar.day }}
            </text>
          </g>
        </svg>

        <div class="flex items-center justify-between gap-4 text-[11px] text-[var(--ink-muted)] mt-1">
          <span>活跃消费 {{ dailySeries.activeDays }} 天</span>
          <span v-if="dailySeries.peakDay && dailySeries.peakDay.expense > 0" class="font-mono-tabular">
            峰值：{{ selectedMonth }}月{{ dailySeries.peakDay.day }}日 ({{ formatYuan(dailySeries.peakDay.expense) }})
          </span>
        </div>
      </div>
    </Transition>
  </section>
</template>
