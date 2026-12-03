<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { AlertTriangle, CheckCircle2, PanelLeftOpen, RefreshCw, X } from 'lucide-vue-next'
import ConfirmDialog from './components/ConfirmDialog.vue'
import OverviewDashboard from './components/OverviewDashboard.vue'
import PairingGate from './components/PairingGate.vue'
import SidebarNav from './components/SidebarNav.vue'

const GlobalSearchDialog = defineAsyncComponent(() => import('./components/GlobalSearchDialog.vue'))
const LedgerWorkspace = defineAsyncComponent(() => import('./components/LedgerWorkspace.vue'))
const LightboxDialog = defineAsyncComponent(() => import('./components/LightboxDialog.vue'))
const NewEntryDialog = defineAsyncComponent(() => import('./components/NewEntryDialog.vue'))
const ResolveWishDialog = defineAsyncComponent(() => import('./components/ResolveWishDialog.vue'))
const SettingsView = defineAsyncComponent(() => import('./components/SettingsView.vue'))
const StreamWorkspace = defineAsyncComponent(() => import('./components/StreamWorkspace.vue'))
const TransactionDialog = defineAsyncComponent(() => import('./components/TransactionDialog.vue'))
const WishDialog = defineAsyncComponent(() => import('./components/WishDialog.vue'))
const WishlistWorkspace = defineAsyncComponent(() => import('./components/WishlistWorkspace.vue'))
const CreditChannelsDialog = defineAsyncComponent(
  () => import('./components/ledger/CreditChannelsDialog.vue'),
)
const CategoryManagerDialog = defineAsyncComponent(
  () => import('./components/ledger/CategoryManagerDialog.vue'),
)
const OutboxInspectorDialog = defineAsyncComponent(
  () => import('./components/OutboxInspectorDialog.vue'),
)
import {
  appStore,
  bootstrapApp,
  displayedStreamEntries,
  refreshAll,
  refreshIfStale,
  selectEntry,
  selectSpace,
  setWorkspaceFocusHandler,
  toggleSidebar,
  triggerPrimaryCreate,
} from './stores/appStore'
import { deriveDisplayTitle } from './utils/format'
import { checkForAppUpdate, initUpdater } from './services/updater'

const mainStageRef = ref<HTMLElement | null>(null)
const tauriUnlisteners: Array<() => void> = []

const windowTitle = computed(() => {
  if (!appStore.isPaired) return '散页 · 配对中枢'
  const suffix = !appStore.isOnline
    ? ' · 离线'
    : appStore.outboxQueue.length > 0
      ? ` · 待同步 ${appStore.outboxQueue.length}`
      : ''
  if (appStore.activeSpace === 'journal') {
    const selected = appStore.entries.find((e) => e.id === appStore.selectedEntryId)
    if (selected) {
      return `散页 · ${deriveDisplayTitle(selected)}${suffix}`
    }
    return `散页 · 生命流${suffix}`
  }
  const spaceLabelMap: Record<string, string> = {
    overview: '概览',
    ledger: '账单',
    wishlist: '心愿',
    settings: '设置',
  }
  return `散页 · ${spaceLabelMap[appStore.activeSpace] ?? 'Loose-Leaf'}${suffix}`
})

watch(
  windowTitle,
  (title) => {
    if (typeof document !== 'undefined') {
      document.title = title
    }
    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
      void import('@tauri-apps/api/window')
        .then(({ getCurrentWindow }) => getCurrentWindow().setTitle(title))
        .catch(() => {})
    }
  },
  { immediate: true },
)

async function handleCloseWindowAction() {
  const openDialogs = document.querySelectorAll('dialog[open]')
  const topDialog = openDialogs[openDialogs.length - 1]
  if (topDialog instanceof HTMLDialogElement) {
    topDialog.dispatchEvent(new Event('cancel', { cancelable: true }))
    return
  }
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window')
      await getCurrentWindow().close()
    } catch {
      // ignore close failure outside desktop host
    }
  }
}

function handleNativeMenuAction(action: string) {
  if (!appStore.isPaired && action !== 'close-window') return
  switch (action) {
    case 'open-settings':
    case 'space-settings':
      selectSpace('settings')
      break
    case 'primary-create':
      triggerPrimaryCreate()
      break
    case 'new-entry':
      appStore.showNewEntryModal = true
      break
    case 'sync-now':
      void refreshAll(false)
      break
    case 'close-window':
      void handleCloseWindowAction()
      break
    case 'space-overview':
      selectSpace('overview')
      break
    case 'space-stream':
      selectSpace('journal')
      break
    case 'space-ledger':
      selectSpace('ledger')
      break
    case 'space-wishes':
      selectSpace('wishlist')
      break
    case 'open-search':
      appStore.showGlobalSearch = true
      break
    case 'toggle-sidebar':
      toggleSidebar()
      break
  }
}

async function initTauriShellListeners() {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return
  try {
    const { listen } = await import('@tauri-apps/api/event')
    const unlistenMenu = await listen<string>('menu-action', (event) => {
      if (typeof event.payload === 'string') {
        handleNativeMenuAction(event.payload)
      }
    })
    const unlistenQuickCapture = await listen('open-quick-capture', () => {
      if (!appStore.isPaired) return
      appStore.showNewEntryModal = true
    })
    const unlistenQuickLedger = await listen('open-quick-ledger', () => {
      if (!appStore.isPaired) return
      selectSpace('ledger', { ledgerTab: 'transactions' })
      appStore.transactionModal = { open: true, editing: null }
    })
    tauriUnlisteners.push(unlistenMenu, unlistenQuickCapture, unlistenQuickLedger)
  } catch {
    // ignore listener error in preview
  }
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName.toLowerCase()
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable
}

function handleGlobalKeydown(e: KeyboardEvent) {
  if (!appStore.isPaired) return
  if (document.querySelector('dialog[open]')) return
  const meta = e.metaKey || e.ctrlKey
  const key = e.key.toLowerCase()

  if (meta && e.key === '\\') {
    e.preventDefault()
    toggleSidebar()
    return
  }
  if (meta && key === 'k') {
    e.preventDefault()
    appStore.showGlobalSearch = true
    return
  }
  if (meta && key === 'n') {
    e.preventDefault()
    triggerPrimaryCreate()
    return
  }
  if (meta && key === 'r') {
    e.preventDefault()
    void refreshAll(false)
    return
  }
  if (meta && key === 'f') {
    e.preventDefault()
    window.dispatchEvent(new CustomEvent('looseleaf-focus-filter'))
    return
  }
  if (meta && key === ',') {
    e.preventDefault()
    selectSpace('settings')
    return
  }
  if (meta && key === 'e' && appStore.activeSpace === 'journal' && appStore.selectedEntryId) {
    e.preventDefault()
    appStore.editEntryToken += 1
    return
  }
  if (meta && key === '1') {
    e.preventDefault()
    selectSpace('overview')
    return
  }
  if (meta && key === '2') {
    e.preventDefault()
    selectSpace('journal')
    return
  }
  if (meta && key === '3') {
    e.preventDefault()
    selectSpace('ledger')
    return
  }
  if (meta && key === '4') {
    e.preventDefault()
    selectSpace('wishlist')
    return
  }

  if (!meta && !isTypingTarget(e.target) && appStore.activeSpace === 'journal') {
    const list = displayedStreamEntries.value
    if (!list.length) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const idx = list.findIndex((x) => x.id === appStore.selectedEntryId)
      const nextIdx =
        idx < 0
          ? 0
          : e.key === 'ArrowDown'
            ? Math.min(list.length - 1, idx + 1)
            : Math.max(0, idx - 1)
      void selectEntry(list[nextIdx].id)
    }
  }
}

function handleVisibilityRefresh() {
  if (document.visibilityState === 'visible') {
    refreshIfStale()
  }
}

function handleWindowFocus() {
  refreshIfStale()
}

onMounted(() => {
  setWorkspaceFocusHandler(() => {
    mainStageRef.value?.focus({ preventScroll: true })
  })
  void bootstrapApp()
  void initUpdater().then(() => checkForAppUpdate(false))
  void initTauriShellListeners()
  window.addEventListener('keydown', handleGlobalKeydown)
  window.addEventListener('focus', handleWindowFocus)
  document.addEventListener('visibilitychange', handleVisibilityRefresh)
})

onBeforeUnmount(() => {
  setWorkspaceFocusHandler(null)
  while (tauriUnlisteners.length > 0) {
    const fn = tauriUnlisteners.pop()
    fn?.()
  }
  window.removeEventListener('keydown', handleGlobalKeydown)
  window.removeEventListener('focus', handleWindowFocus)
  document.removeEventListener('visibilitychange', handleVisibilityRefresh)
})
</script>

<template>
  <div v-if="appStore.booting" class="h-full w-full flex items-center justify-center bg-[var(--canvas)]">
    <RefreshCw class="w-5 h-5 animate-spin text-[var(--accent-warm)]" />
  </div>

  <PairingGate v-else-if="!appStore.isPaired" />

  <div
    v-else
    class="h-full w-full flex bg-[var(--canvas)] text-[var(--ink-primary)] overflow-hidden p-2 transition-[padding] duration-200"
    :class="appStore.sidebarCollapsed ? 'pl-2' : 'pl-0'"
  >
    <SidebarNav />

    <!-- 浮动纸张主舞台 -->
    <main
      ref="mainStageRef"
      tabindex="-1"
      class="workspace-stage relative flex-1 min-w-0 h-full rounded-2xl bg-[var(--paper)] border border-[var(--border-subtle)] overflow-hidden flex flex-col focus:outline-none"
      style="box-shadow: var(--shadow-stage);"
    >
      <!-- 侧栏折叠时的呼出按钮（避开交通灯区域） -->
      <button
        v-if="appStore.sidebarCollapsed"
        type="button"
        class="tauri-no-drag absolute top-2.5 left-[72px] z-30 p-1.5 rounded-lg bg-[var(--paper-subtle)]/90 border border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] shadow-xs cursor-pointer"
        title="展开侧栏 (⌘\)"
        aria-label="展开侧栏"
        @click="toggleSidebar"
      >
        <PanelLeftOpen class="w-4 h-4" />
      </button>

      <!-- 同步异常提醒条 -->
      <div
        v-if="appStore.errorBanner"
        role="alert"
        class="shrink-0 px-4 py-2 bg-[var(--accent-warm-soft)] border-b border-[var(--accent-warm)]/25 flex items-center justify-between gap-3 text-[12px] text-[var(--ink-primary)]"
        :class="appStore.sidebarCollapsed ? 'pl-[112px]' : ''"
      >
        <div class="flex items-center gap-2 min-w-0">
          <AlertTriangle class="w-3.5 h-3.5 text-[var(--accent-warm)] shrink-0" />
          <span class="truncate">{{ appStore.errorBanner }}</span>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <button
            type="button"
            class="px-2.5 py-0.5 rounded-md bg-[var(--accent-warm)] text-white text-[11.5px] font-medium hover:opacity-90 cursor-pointer"
            @click="refreshAll(false)"
          >
            重试同步
          </button>
          <button
            type="button"
            class="p-1 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
            aria-label="忽略提示"
            @click="appStore.errorBanner = ''"
          >
            <X class="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <OverviewDashboard v-if="appStore.activeSpace === 'overview'" key="overview" />
      <StreamWorkspace v-else-if="appStore.activeSpace === 'journal'" key="journal" />
      <LedgerWorkspace v-else-if="appStore.activeSpace === 'ledger'" key="ledger" />
      <WishlistWorkspace v-else-if="appStore.activeSpace === 'wishlist'" key="wishlist" />
      <SettingsView v-else key="settings" />
    </main>

    <!-- 全局弹窗（均接入原生 top-layer 入离场动效） -->
    <NewEntryDialog />
    <TransactionDialog />
    <WishDialog />
    <ResolveWishDialog />
    <GlobalSearchDialog />
    <LightboxDialog />
    <CreditChannelsDialog />
    <CategoryManagerDialog />
    <OutboxInspectorDialog />
    <ConfirmDialog />

    <!-- Toast 浮层 -->
    <Transition name="toast-pop">
      <div
        v-if="appStore.toast"
        role="status"
        class="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl bg-[var(--paper-elevated)] border border-[var(--border-divider)] shadow-lg flex items-center gap-2 text-[12.5px]"
      >
        <AlertTriangle v-if="appStore.toast.isError" class="w-4 h-4 text-[var(--accent-warm)] shrink-0" />
        <CheckCircle2 v-else class="w-4 h-4 text-[var(--accent-moss)] shrink-0" />
        <span>{{ appStore.toast.message }}</span>
      </div>
    </Transition>
  </div>
</template>
