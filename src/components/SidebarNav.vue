<script setup lang="ts">
import { computed } from 'vue'
import {
  BookOpen,
  CreditCard,
  ExternalLink,
  LayoutDashboard,
  Monitor,
  Moon,
  PanelLeftClose,
  Plus,
  Search,
  Settings,
  Sparkles,
  Sun,
} from 'lucide-vue-next'
import {
  activeInstallmentsCount,
  appStore,
  flushOutbox,
  selectSpace,
  setThemeMode,
  toggleSidebar,
  triggerPrimaryCreate,
  wantingWishesCount,
} from '../stores/appStore'
import type { ThemeMode } from '../types/api'
import { openExternalUrl } from '../services/credentials'
import { updaterState } from '../services/updater'
import { beijingDateParts, formatEditorialDateBadge, formatYuan, VESPER_SPACE_URL } from '../utils/format'

const todayStamp = computed(() => {
  void appStore.clockTick
  const parts = beijingDateParts()
  const badge = formatEditorialDateBadge(new Date().toISOString())
  return `${badge.monthShort} ${String(parts.day).padStart(2, '0')} · ${parts.year}`
})

const siteBrandTitle = computed(() => {
  const raw = (appStore.siteConfig.site_name || '散页').trim()
  const parts = raw.split(/\s*[·・]\s*/)
  return {
    main: parts[0] || raw,
    sub: parts.slice(1).join(' · '),
    full: raw,
  }
})

const monthlySpendRatioPct = computed(() => {
  const inc = appStore.currentMonthSummary.total_income
  const exp = appStore.currentMonthSummary.total_expense
  if (exp <= 0) return 0
  if (inc <= 0) return 100
  return Math.min(100, Math.round((exp / inc) * 100))
})

function cycleTheme() {
  const order: ThemeMode[] = ['system', 'light', 'dark']
  const next = order[(order.indexOf(appStore.themeMode) + 1) % order.length]
  setThemeMode(next)
}

function themeLabel(mode: ThemeMode): string {
  if (mode === 'light') return '暖色棉纸'
  if (mode === 'dark') return '暗房安全灯'
  return '跟随系统'
}
</script>

<template>
  <aside
    class="shrink-0 h-full flex flex-col select-none transition-[width,opacity] duration-200 overflow-hidden"
    :class="appStore.sidebarCollapsed ? 'w-0 opacity-0 pointer-events-none' : 'w-[224px] opacity-100 px-3 pb-3'"
    aria-label="主导航"
  >
    <!-- macOS 交通灯避让拖拽区 + 收起侧栏 -->
    <div data-tauri-drag-region class="tauri-drag h-11 shrink-0 flex items-center justify-end">
      <button
        type="button"
        class="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--paper-subtle)] transition-colors cursor-pointer"
        title="收起侧栏 (⌘\)"
        aria-label="收起侧栏"
        @click="toggleSidebar"
      >
        <PanelLeftClose class="w-4 h-4" />
      </button>
    </div>

    <!-- 刊头与主操作 -->
    <div class="px-1.5 pb-4 flex flex-col gap-3">
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0" :title="siteBrandTitle.full">
          <div class="font-serif-editorial text-[20px] font-semibold tracking-tight text-[var(--ink-primary)] leading-tight truncate">
            {{ siteBrandTitle.main }}
          </div>
          <div class="font-mono-tabular text-[10px] tracking-[0.12em] text-[var(--ink-muted)] mt-0.5 truncate">
            {{ siteBrandTitle.sub || todayStamp }}
          </div>
        </div>

        <button
          type="button"
          class="w-8 h-8 shrink-0 rounded-xl bg-[var(--accent-warm)] text-white flex items-center justify-center shadow-xs hover:opacity-92 active:scale-[0.96] transition-all cursor-pointer"
          title="快速新建 (⌘N)"
          aria-label="快速新建"
          @click="triggerPrimaryCreate"
        >
          <Plus class="w-4 h-4" />
        </button>
      </div>

      <!-- 全库聚光灯搜索胶囊 -->
      <button
        type="button"
        class="w-full px-3 py-1.5 rounded-xl bg-[var(--paper-subtle)]/90 border border-[var(--border-subtle)] hover:border-[var(--border-divider)] flex items-center justify-between gap-2 text-[12px] text-[var(--ink-muted)] transition-colors cursor-pointer"
        @click="appStore.showGlobalSearch = true"
      >
        <span class="inline-flex items-center gap-2">
          <Search class="w-3.5 h-3.5" />
          <span>搜索全库…</span>
        </span>
        <kbd class="font-mono-tabular text-[10px] px-1.5 py-0.5 rounded bg-[var(--paper-elevated)]/80 text-[var(--ink-muted)]">
          ⌘K
        </kbd>
      </button>
    </div>

    <nav class="flex-1 overflow-y-auto paper-scroll flex flex-col gap-5 px-0.5">
      <!-- 核心空间 -->
      <section class="flex flex-col gap-1">
        <button
          type="button"
          class="space-item"
          :class="appStore.activeSpace === 'overview' ? 'space-item-active' : 'space-item-idle'"
          @click="selectSpace('overview')"
        >
          <LayoutDashboard class="w-4 h-4 shrink-0" :class="appStore.activeSpace === 'overview' ? 'text-[var(--accent-warm)]' : 'text-[var(--ink-secondary)]'" />
          <span class="flex-1 text-left">数据大盘</span>
          <kbd class="font-mono-tabular text-[10px] text-[var(--ink-muted)]">⌘1</kbd>
        </button>

        <button
          type="button"
          class="space-item"
          :class="appStore.activeSpace === 'journal' ? 'space-item-active' : 'space-item-idle'"
          @click="selectSpace('journal')"
        >
          <BookOpen class="w-4 h-4 shrink-0" :class="appStore.activeSpace === 'journal' ? 'text-[var(--accent-warm)]' : 'text-[var(--ink-secondary)]'" />
          <span class="flex-1 text-left">散页手记</span>
          <span class="space-count">{{ appStore.entries.length }}</span>
        </button>

        <button
          type="button"
          class="space-item"
          :class="appStore.activeSpace === 'ledger' ? 'space-item-active' : 'space-item-idle'"
          @click="selectSpace('ledger')"
        >
          <CreditCard class="w-4 h-4 shrink-0" :class="appStore.activeSpace === 'ledger' ? 'text-[var(--accent-warm)]' : 'text-[var(--ink-secondary)]'" />
          <span class="flex-1 text-left">收支账本</span>
          <span v-if="activeInstallmentsCount > 0" class="space-count text-[var(--accent-warm)]">
            {{ activeInstallmentsCount }} 分期
          </span>
          <span v-else class="space-count">{{ appStore.transactions.length }}</span>
        </button>

        <button
          type="button"
          class="space-item"
          :class="appStore.activeSpace === 'wishlist' ? 'space-item-active' : 'space-item-idle'"
          @click="selectSpace('wishlist')"
        >
          <Sparkles class="w-4 h-4 shrink-0" :class="appStore.activeSpace === 'wishlist' ? 'text-[var(--accent-warm)]' : 'text-[var(--ink-secondary)]'" />
          <span class="flex-1 text-left">心愿图鉴</span>
          <span v-if="wantingWishesCount > 0" class="space-count">{{ wantingWishesCount }}</span>
        </button>
      </section>
    </nav>

    <!-- 独立影像展馆外链 -->
    <button
      type="button"
      class="mt-2 px-3 py-2 rounded-xl bg-[var(--paper-subtle)]/70 border border-[var(--border-subtle)] hover:border-[var(--accent-warm)]/40 hover:bg-[var(--paper-elevated)] text-left transition-all cursor-pointer group flex items-center justify-between gap-2"
      title="在浏览器中打开 Vesper Space 摄影与影像独立展馆"
      @click="openExternalUrl(VESPER_SPACE_URL)"
    >
      <div class="min-w-0 flex items-center gap-2">
        <span class="w-2 h-2 rounded-full bg-[var(--accent-warm)]/75 group-hover:bg-[var(--accent-warm)] transition-colors shrink-0" />
        <div class="min-w-0">
          <div class="text-[12px] font-medium text-[var(--ink-primary)] truncate">Vesper Space</div>
          <div class="text-[10.5px] text-[var(--ink-muted)] truncate">独立影像展馆</div>
        </div>
      </div>
      <ExternalLink class="w-3.5 h-3.5 text-[var(--ink-muted)] group-hover:text-[var(--accent-warm)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform shrink-0" />
    </button>

    <!-- 离线/待同步 Outbox 状态条 -->
    <button
      v-if="!appStore.isOnline || appStore.outboxQueue.length > 0"
      type="button"
      class="mt-2 px-3 py-2 rounded-xl bg-[var(--accent-warm-soft)]/70 border border-[var(--accent-warm)]/30 text-left flex items-center justify-between gap-2 text-[11.5px] cursor-pointer hover:bg-[var(--accent-warm-soft)] transition-colors"
      :title="
        appStore.outboxQueue.some((e) => e.lastError || e.needsAttention)
          ? '存在同步失败或需处理的离线记录，点击查看详情'
          : '点击查看待同步队列或立即同步'
      "
      @click="
        appStore.outboxQueue.some((e) => e.lastError || e.needsAttention) || !appStore.isOnline
          ? (appStore.showOutboxModal = true)
          : flushOutbox()
      "
    >
      <div class="min-w-0 flex items-center gap-2">
        <span
          class="w-2 h-2 rounded-full shrink-0"
          :class="
            appStore.isFlushingOutbox
              ? 'bg-[var(--accent-warm)] animate-pulse'
              : appStore.outboxQueue.some((e) => e.lastError)
                ? 'bg-red-600'
                : 'bg-[var(--accent-warm)]'
          "
        />
        <span class="truncate text-[var(--ink-primary)] font-medium">
          <template v-if="!appStore.isOnline">
            离线模式{{ appStore.outboxQueue.length > 0 ? ` · ${appStore.outboxQueue.length} 待上传` : '' }}
          </template>
          <template v-else-if="appStore.isFlushingOutbox">
            正在同步 {{ appStore.outboxQueue.length }} 条…
          </template>
          <template v-else>
            {{ appStore.outboxQueue.length }} 条待上传 · 点击重试
          </template>
        </span>
      </div>
    </button>

    <!-- 本月实时支出微卡 -->
    <button
      type="button"
      class="mt-2 px-3 py-2.5 rounded-xl bg-[var(--paper-subtle)]/85 border border-[var(--border-subtle)] hover:border-[var(--border-divider)] text-left transition-colors cursor-pointer"
      @click="selectSpace('ledger')"
    >
      <div class="flex items-center justify-between text-[10.5px] text-[var(--ink-muted)]">
        <span>{{ appStore.currentMonthSummary.month }}月累计支出</span>
        <span class="font-mono-tabular">结余 {{ formatYuan(appStore.currentMonthSummary.balance, false) }}</span>
      </div>
      <div class="font-mono-tabular text-[14.5px] font-semibold text-[var(--ink-primary)] mt-0.5">
        {{ formatYuan(appStore.currentMonthSummary.total_expense) }}
      </div>
      <div class="mt-1.5 h-1 w-full rounded-full bg-[var(--paper-elevated)] overflow-hidden">
        <div
          class="h-full rounded-full transition-[width] duration-500"
          :class="appStore.currentMonthSummary.balance >= 0 ? 'bg-[var(--accent-moss)]' : 'bg-[var(--accent-warm)]'"
          :style="{ width: `${monthlySpendRatioPct}%` }"
        />
      </div>
    </button>

    <!-- 底栏主理人 + 主题 + 设置 -->
    <div class="shrink-0 pt-2.5 mt-2 border-t border-[var(--border-subtle)] flex items-center gap-1.5 px-1">
      <div class="flex-1 min-w-0 flex items-center gap-2">
        <span
          class="w-2 h-2 rounded-full shrink-0"
          :class="appStore.isLoading ? 'bg-[var(--accent-warm)] animate-pulse' : 'bg-[var(--accent-moss)]'"
        />
        <span class="text-[12px] text-[var(--ink-secondary)] truncate">
          {{ appStore.profile.name || appStore.accountName || (appStore.isLoading ? '同步中…' : '已连接中枢') }}
        </span>
      </div>

      <button
        type="button"
        class="p-1.5 rounded-lg text-[var(--ink-secondary)] hover:bg-[var(--paper-elevated)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
        :title="`切换主题（当前：${themeLabel(appStore.themeMode)}）`"
        :aria-label="`切换主题，当前为${themeLabel(appStore.themeMode)}`"
        @click="cycleTheme"
      >
        <Sun v-if="appStore.themeMode === 'light'" class="w-3.5 h-3.5" />
        <Moon v-else-if="appStore.themeMode === 'dark'" class="w-3.5 h-3.5" />
        <Monitor v-else class="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        class="relative p-1.5 rounded-lg transition-colors cursor-pointer"
        :class="
          appStore.activeSpace === 'settings'
            ? 'bg-[var(--paper-elevated)] text-[var(--accent-warm)] shadow-xs'
            : 'text-[var(--ink-secondary)] hover:bg-[var(--paper-elevated)] hover:text-[var(--ink-primary)]'
        "
        :title="updaterState.availableUpdate ? `发现新版本 ${updaterState.availableUpdate.tagName}（点击查看）` : `偏好与版本设置 v${updaterState.currentVersion} (⌘,)`"
        aria-label="打开偏好与设备设置"
        @click="selectSpace('settings')"
      >
        <Settings class="w-3.5 h-3.5" />
        <span
          v-if="updaterState.availableUpdate"
          class="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[var(--accent-warm)]"
        />
      </button>
    </div>
  </aside>
</template>

<style scoped>
@reference "../styles/main.css";

.space-item {
  @apply relative w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13.5px] cursor-pointer;
  transition: background-color 140ms ease, color 140ms ease, transform 160ms var(--ease-smooth), box-shadow 180ms ease;
}
.space-item:active {
  transform: scale(0.985);
}
.space-item-idle {
  @apply text-[var(--ink-primary)] hover:bg-[var(--paper)]/65;
}
.space-item-active {
  @apply bg-[var(--paper-elevated)] text-[var(--ink-primary)] font-semibold;
  box-shadow: var(--shadow-card);
}
.space-item-active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 22%;
  bottom: 22%;
  width: 3px;
  border-radius: 9999px;
  background-color: var(--accent-warm);
}
.space-count {
  @apply font-mono-tabular text-[11px] text-[var(--ink-muted)];
}
</style>
