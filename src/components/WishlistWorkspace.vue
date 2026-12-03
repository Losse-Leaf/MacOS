<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Calendar, CheckCircle2, Edit3, Plus, RefreshCw, Search, Sparkles, Trash2, X } from 'lucide-vue-next'
import { useAnimatedNumber } from '../composables/useAnimatedNumber'
import { appStore, deleteWishOfflineAware, mediaUrl, refreshAll, showToast, wantingWishesCount } from '../stores/appStore'
import type { Wish } from '../types/api'
import { buildWishlistInsights, computeTargetDaysDelta } from '../utils/dashboardMetrics'
import { formatYuan } from '../utils/format'

const kindFilter = ref<'all' | 'item' | 'travel' | 'milestone'>('all')
const statusFilter = ref<'all' | 'wanting' | 'fulfilled'>('all')
const filterInputRef = ref<HTMLInputElement | null>(null)

const insights = computed(() => buildWishlistInsights(appStore.wishes))
const animatedFulfillmentRate = useAnimatedNumber(() => insights.value.fulfillmentRate)
const animatedPendingBudget = useAnimatedNumber(() => insights.value.pendingBudgetCents)

const totalBudgetCents = computed(() => insights.value.pendingBudgetCents)

const fulfilledCount = computed(
  () => appStore.wishes.filter((w) => w.status === 'fulfilled' || w.status === 'relinquished').length,
)

const wishMetaById = computed(() => {
  const map = new Map<
    number,
    {
      targetDelta: ReturnType<typeof computeTargetDaysDelta>
      costDelta: { text: string; isSaving: boolean } | null
    }
  >()
  for (const w of appStore.wishes) {
    const targetDelta =
      w.status === 'fulfilled' || w.status === 'relinquished'
        ? null
        : computeTargetDaysDelta(w.target_date)
    let costDelta: { text: string; isSaving: boolean } | null = null
    if (w.status === 'fulfilled' && w.budget > 0 && w.actual_cost > 0) {
      const diff = w.budget - w.actual_cost
      if (diff > 0) costDelta = { text: `省 ${formatYuan(diff, false)}`, isSaving: true }
      else if (diff < 0) costDelta = { text: `超 ${formatYuan(Math.abs(diff), false)}`, isSaving: false }
    }
    map.set(w.id, { targetDelta, costDelta })
  }
  return map
})

const filteredWishes = computed(() => {
  const q = appStore.searchQuery.trim().toLowerCase()
  return appStore.wishes.filter((w) => {
    if (kindFilter.value !== 'all' && w.kind !== kindFilter.value) return false
    const isArchived = w.status === 'fulfilled' || w.status === 'relinquished'
    if (statusFilter.value === 'wanting' && isArchived) return false
    if (statusFilter.value === 'fulfilled' && !isArchived) return false
    if (q) {
      const hay = `${w.title} ${w.note ?? ''} ${w.spec ?? ''}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })
})

function kindLabel(kind: string): string {
  if (kind === 'travel') return '旅程'
  if (kind === 'milestone') return '里程碑'
  return '好物'
}

function statusLabel(status: string): string {
  if (status === 'fulfilled') return '已圆满'
  if (status === 'relinquished') return '已释怀'
  if (status === 'shelved') return '暂搁'
  return '心愿中'
}

function askDeleteWish(wish: Wish) {
  appStore.confirmRequest = {
    title: '移除这个心愿？',
    message: `确定移除「${wish.title}」吗？`,
    confirmText: '确认移除',
    danger: true,
    onConfirm: async () => {
      const res = await deleteWishOfflineAware(wish)
      showToast(res.queued ? '已离线删除，恢复网络后同步' : '已移除心愿')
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
    <!-- 一体化心愿图鉴头部 -->
    <header
      data-tauri-drag-region
      class="tauri-drag shrink-0 px-8 pt-5 pb-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-4"
    >
      <div class="flex flex-col gap-1.5">
        <div
          class="flex items-baseline gap-3 transition-[padding] duration-200"
          :class="appStore.sidebarCollapsed ? 'pl-[84px]' : ''"
        >
          <h1 class="font-serif-editorial text-[24px] font-semibold tracking-tight text-[var(--ink-primary)]">
            心愿图鉴
          </h1>
          <span class="font-mono-tabular text-[12px] text-[var(--ink-muted)]">
            {{ wantingWishesCount }} 待实现 · {{ fulfilledCount }} 已归档 · 预算 {{ formatYuan(totalBudgetCents) }}
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-2 pt-0.5">
          <div
            role="group"
            aria-label="心愿维度筛选"
            class="inline-flex items-center p-0.5 rounded-xl bg-[var(--paper-subtle)] border border-[var(--border-subtle)]"
          >
            <button
              v-for="k in (['all', 'item', 'travel', 'milestone'] as const)"
              :key="k"
              type="button"
              :aria-pressed="kindFilter === k"
              class="px-2.5 py-1 rounded-[9px] text-[12px] transition-all cursor-pointer"
              :class="
                kindFilter === k
                  ? 'bg-[var(--paper-elevated)] text-[var(--ink-primary)] font-medium shadow-xs'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              "
              @click="kindFilter = k"
            >
              {{ k === 'all' ? '全部维度' : kindLabel(k) }}
            </button>
          </div>

          <div
            role="group"
            aria-label="心愿状态筛选"
            class="inline-flex items-center p-0.5 rounded-xl bg-[var(--paper-subtle)] border border-[var(--border-subtle)]"
          >
            <button
              v-for="s in (['all', 'wanting', 'fulfilled'] as const)"
              :key="s"
              type="button"
              :aria-pressed="statusFilter === s"
              class="px-2.5 py-1 rounded-[9px] text-[12px] transition-all cursor-pointer"
              :class="
                statusFilter === s
                  ? 'bg-[var(--paper-elevated)] text-[var(--ink-primary)] font-medium shadow-xs'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              "
              @click="statusFilter = s"
            >
              {{ s === 'all' ? '全部状态' : s === 'wanting' ? '心愿中' : '已归档' }}
            </button>
          </div>
        </div>
      </div>

      <div class="flex items-center gap-2">
        <div class="relative flex items-center w-48">
          <Search class="w-3.5 h-3.5 text-[var(--ink-muted)] absolute left-2.5 pointer-events-none" />
          <input
            ref="filterInputRef"
            v-model="appStore.searchQuery"
            type="search"
            placeholder="筛选心愿… (⌘F)"
            aria-label="筛选心愿"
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
          type="button"
          class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[var(--accent-warm)] text-white text-[12.5px] font-medium hover:opacity-92 cursor-pointer"
          @click="appStore.wishModal = { open: true, editing: null }"
        >
          <Plus class="w-3.5 h-3.5" />
          <span>许下心愿</span>
        </button>
      </div>
    </header>

    <div class="flex-1 overflow-y-auto paper-scroll px-8 py-6">
      <!-- 心愿可视化进度与维度光谱舱 -->
      <section
        v-if="appStore.wishes.length > 0"
        class="bento-container max-w-[1120px] mx-auto mb-5"
        aria-label="心愿统计与维度分布"
      >
        <div class="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          <!-- 实现进度环 -->
          <article class="bento-card p-4 flex items-center justify-between gap-3">
            <div class="min-w-0">
              <div class="text-[11.5px] text-[var(--ink-muted)]">心愿达成度</div>
              <div class="font-mono-tabular text-[22px] font-semibold text-[var(--ink-primary)] mt-0.5">
                {{ animatedFulfillmentRate }}<span class="text-[12.5px] font-normal text-[var(--ink-muted)] ml-0.5">%</span>
              </div>
              <div class="text-[11px] font-mono-tabular text-[var(--ink-muted)] mt-0.5 flex flex-wrap gap-2">
                <span>已圆满 {{ insights.fulfilledCount }} / {{ insights.total - insights.relinquishedCount }}</span>
                <span
                  v-if="insights.fulfilledCount > 0 && insights.savingsDeltaCents !== 0"
                  :class="insights.savingsDeltaCents > 0 ? 'text-[var(--accent-moss)]' : 'text-[var(--accent-warm)]'"
                >
                  {{ insights.savingsDeltaCents > 0 ? `较预算省 ${formatYuan(insights.savingsDeltaCents, false)}` : `超预算 ${formatYuan(Math.abs(insights.savingsDeltaCents), false)}` }}
                </span>
              </div>
            </div>

            <div class="relative w-13 h-13 shrink-0 flex items-center justify-center">
              <svg viewBox="0 0 56 56" class="w-full h-full -rotate-90" aria-hidden="true">
                <circle cx="28" cy="28" r="22" fill="none" stroke="var(--paper-subtle)" stroke-width="5" />
                <circle
                  cx="28"
                  cy="28"
                  r="22"
                  fill="none"
                  stroke="var(--accent-warm)"
                  stroke-width="5"
                  stroke-linecap="round"
                  :stroke-dasharray="`${Math.max(0, Math.min(100, animatedFulfillmentRate)) * 1.382} 138.2`"
                  class="transition-[stroke-dasharray] duration-500"
                />
              </svg>
              <span class="absolute font-mono-tabular text-[10.5px] font-semibold text-[var(--ink-primary)]">
                {{ insights.wantingCount }}
              </span>
            </div>
          </article>

          <!-- 交互式维度光谱条 -->
          <article class="bento-card p-4 flex flex-col justify-between gap-2.5">
            <div class="flex items-center justify-between text-[11.5px]">
              <span class="text-[var(--ink-muted)]">心愿维度光谱</span>
              <span class="font-mono-tabular text-[var(--ink-muted)]">点击维度可筛选</span>
            </div>

            <div class="h-2.5 w-full rounded-full bg-[var(--paper-subtle)] overflow-hidden flex gap-0.5">
              <button
                v-for="kb in insights.kindBuckets.filter((b) => b.count > 0)"
                :key="kb.kind"
                type="button"
                class="h-full transition-opacity duration-200 cursor-pointer"
                :style="{
                  width: `${Math.max(6, Math.round(kb.share * 100))}%`,
                  backgroundColor: kb.colorVar,
                  opacity: kindFilter !== 'all' && kindFilter !== kb.kind ? 0.3 : 1,
                }"
                :title="`${kb.label}: ${kb.count} 个 · 预算 ${formatYuan(kb.budgetCents)}`"
                @click="kindFilter = kindFilter === kb.kind ? 'all' : kb.kind"
              />
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <button
                v-for="kb in insights.kindBuckets"
                :key="kb.kind"
                type="button"
                class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] transition-colors cursor-pointer"
                :class="
                  kindFilter === kb.kind
                    ? 'bg-[var(--paper-subtle)] text-[var(--ink-primary)] font-medium'
                    : 'text-[var(--ink-secondary)] hover:bg-[var(--paper-subtle)]/70'
                "
                @click="kindFilter = kindFilter === kb.kind ? 'all' : kb.kind"
              >
                <span class="w-2 h-2 rounded-full" :style="{ backgroundColor: kb.colorVar }" />
                <span>{{ kb.label }}</span>
                <span class="font-mono-tabular text-[var(--ink-muted)]">{{ kb.count }}</span>
              </button>
            </div>
          </article>

          <!-- 待实现预算 + 最近目标日期 -->
          <article class="bento-card p-4 flex flex-col justify-between gap-2">
            <div>
              <div class="text-[11.5px] text-[var(--ink-muted)]">待实现总预算</div>
              <div class="font-mono-tabular text-[22px] font-semibold text-[var(--ink-primary)] mt-0.5">
                {{ formatYuan(animatedPendingBudget) }}
              </div>
            </div>
            <div v-if="insights.nearestTarget" class="text-[11px] flex items-center gap-1.5 truncate">
              <Calendar class="w-3.5 h-3.5 shrink-0 text-[var(--accent-warm)]" />
              <span class="truncate text-[var(--ink-secondary)]">{{ insights.nearestTarget.wish.title }}</span>
              <span
                class="font-mono-tabular shrink-0 px-1.5 py-0.5 rounded bg-[var(--accent-warm-soft)] text-[var(--accent-warm)]"
              >
                {{ insights.nearestTarget.delta.label }}
              </span>
            </div>
            <div v-else class="text-[11px] text-[var(--ink-muted)]">
              已释怀 {{ insights.relinquishedCount }} 项 · 给喜欢留一点耐心
            </div>
          </article>
        </div>
      </section>

      <div
        v-if="filteredWishes.length === 0"
        class="py-20 flex flex-col items-center justify-center gap-3 text-[var(--ink-muted)]"
      >
        <Sparkles class="w-8 h-8 opacity-45" />
        <div class="font-serif-editorial text-[16px] text-[var(--ink-primary)]">
          {{ appStore.wishes.length === 0 ? '心愿图鉴暂时为空' : '没有匹配的心愿' }}
        </div>
        <p class="text-[12.5px]">
          {{
            appStore.wishes.length === 0
              ? '种下一个想买的好物、想去的旅途或人生里程碑吧。'
              : '可尝试放宽维度或状态筛选条件。'
          }}
        </p>
        <button
          v-if="appStore.wishes.length === 0"
          type="button"
          class="mt-1 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--accent-warm)] text-white text-[12.5px] font-medium hover:opacity-92 transition-opacity cursor-pointer"
          @click="appStore.wishModal = { open: true, editing: null }"
        >
          <Plus class="w-3.5 h-3.5" />
          <span>许下第一个心愿</span>
        </button>
        <button
          v-else
          type="button"
          class="mt-1 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[var(--paper-subtle)] hover:bg-[var(--paper-elevated)] border border-[var(--border-subtle)] text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
          @click="
            kindFilter = 'all';
            statusFilter = 'all';
            appStore.searchQuery = '';
          "
        >
          <span>重置筛选</span>
        </button>
      </div>

      <div
        v-else
        class="relative max-w-[1120px] mx-auto grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 pb-10"
      >
        <article
          v-for="wish in filteredWishes"
          :key="wish.id"
          class="group bento-card bento-card-interactive overflow-hidden flex flex-col"
        >
          <div
            v-if="wish.attachments?.length"
            class="h-44 w-full overflow-hidden bg-[var(--paper-subtle)] cursor-zoom-in"
            @click="appStore.lightboxState = { attachments: wish.attachments, index: 0 }"
          >
            <img
              :src="mediaUrl(wish.attachments[0].thumbnail_url || wish.attachments[0].url)"
              :alt="wish.title"
              loading="lazy"
              class="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
            />
          </div>

          <div class="p-4.5 flex-1 flex flex-col gap-2.5">
            <div class="flex items-start justify-between gap-2">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="px-2 py-0.5 rounded-full bg-[var(--paper-subtle)] text-[11px] text-[var(--ink-secondary)]">
                  {{ kindLabel(wish.kind) }}
                </span>
                <span
                  class="px-2 py-0.5 rounded-full text-[11px] font-medium"
                  :class="
                    wish.status === 'fulfilled'
                      ? 'bg-[var(--accent-moss-soft)] text-[var(--accent-moss)]'
                      : wish.status === 'relinquished'
                        ? 'bg-[var(--paper-subtle)] text-[var(--ink-muted)]'
                        : 'bg-[var(--accent-warm-soft)] text-[var(--accent-warm)]'
                  "
                >
                  {{ statusLabel(wish.status) }}
                </span>
                <span
                  v-if="wishMetaById.get(wish.id)?.targetDelta"
                  class="px-2 py-0.5 rounded-full font-mono-tabular text-[10.5px]"
                  :class="
                    wishMetaById.get(wish.id)!.targetDelta!.isOverdue
                      ? 'bg-[var(--accent-warm-soft)] text-[var(--accent-warm)]'
                      : 'bg-[var(--paper-subtle)] text-[var(--ink-muted)]'
                  "
                >
                  {{ wishMetaById.get(wish.id)!.targetDelta!.label }}
                </span>
              </div>

              <div class="flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                <button
                  type="button"
                  class="p-1 rounded-md hover:bg-[var(--paper-subtle)] text-[var(--ink-secondary)] cursor-pointer"
                  aria-label="编辑心愿"
                  @click="appStore.wishModal = { open: true, editing: wish }"
                >
                  <Edit3 class="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  class="p-1 rounded-md hover:bg-[var(--accent-warm-soft)] text-[var(--accent-warm)] cursor-pointer"
                  aria-label="删除心愿"
                  @click="askDeleteWish(wish)"
                >
                  <Trash2 class="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <h3 class="font-serif-editorial text-[18px] font-semibold text-[var(--ink-primary)] leading-snug">
              {{ wish.actual_title || wish.title }}
            </h3>

            <p v-if="wish.spec || wish.note" class="text-[12.5px] text-[var(--ink-secondary)] line-clamp-3 leading-relaxed">
              {{ wish.spec || wish.note }}
            </p>

            <div class="mt-auto pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
              <div class="text-[12.5px] font-mono-tabular text-[var(--ink-secondary)] flex items-center gap-2 min-w-0">
                <span v-if="wish.status === 'fulfilled' && wish.actual_cost > 0">
                  实付 {{ formatYuan(wish.actual_cost) }}
                </span>
                <span v-else-if="wish.budget > 0">
                  预算 {{ formatYuan(wish.budget) }}
                </span>
                <span v-else class="font-sans text-[var(--ink-muted)]">无预算约束</span>
                <span
                  v-if="wishMetaById.get(wish.id)?.costDelta"
                  class="px-1.5 py-0.5 rounded text-[10px] font-medium"
                  :class="wishMetaById.get(wish.id)!.costDelta!.isSaving ? 'bg-[var(--accent-moss-soft)] text-[var(--accent-moss)]' : 'bg-[var(--accent-warm-soft)] text-[var(--accent-warm)]'"
                >
                  {{ wishMetaById.get(wish.id)!.costDelta!.text }}
                </span>
              </div>

              <button
                v-if="wish.status !== 'fulfilled' && wish.status !== 'relinquished'"
                type="button"
                class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--accent-warm-soft)] text-[var(--accent-warm)] text-[11.5px] font-medium hover:opacity-90 cursor-pointer shrink-0"
                @click="appStore.resolveWishTarget = wish"
              >
                <CheckCircle2 class="w-3.5 h-3.5" />
                <span>圆满实现</span>
              </button>
            </div>
          </div>
        </article>
      </div>
    </div>
  </div>
</template>
