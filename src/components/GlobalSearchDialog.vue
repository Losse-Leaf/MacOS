<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  BookOpen,
  CreditCard,
  ExternalLink,
  PenLine,
  Search,
  Sparkles,
  SunMoon,
  X,
} from 'lucide-vue-next'
import { useModalDialog } from '../composables/useModalDialog'
import { api } from '../services/api'
import { openExternalUrl } from '../services/credentials'
import { appStore, selectEntry, selectSpace, setThemeMode, showToast } from '../stores/appStore'
import type { LifeEntry, ThemeMode, Transaction, Wish } from '../types/api'
import {
  categoryColorVar,
  compactListDate,
  deriveDisplayTitle,
  formatYuan,
  VESPER_SPACE_URL,
} from '../utils/format'
import { presentTransaction } from '../utils/transactionDisplay'

interface CommandAction {
  id: string
  label: string
  hint: string
  keywords: string
  shortcut?: string
  icon: typeof PenLine
  run: () => void
}

const dialogRef = ref<HTMLDialogElement | null>(null)
const listRef = ref<HTMLElement | null>(null)
const query = ref('')
const remoteEntries = ref<LifeEntry[]>([])
const remoteWishes = ref<Wish[]>([])
const isSearching = ref(false)
const activeIndex = ref(0)

let timer: ReturnType<typeof setTimeout> | null = null

const quickCommands: CommandAction[] = [
  {
    id: 'new-entry',
    label: '写新散页',
    hint: '记录灵感与日常',
    keywords: '写 散页 日记 手记 create entry note',
    shortcut: '⌘N',
    icon: PenLine,
    run: () => {
      appStore.showNewEntryModal = true
    },
  },
  {
    id: 'new-tx',
    label: '记一笔收支',
    hint: '支持多币种与分期',
    keywords: '记账 账目 消费 收入 ledger transaction expense',
    icon: CreditCard,
    run: () => {
      appStore.transactionModal = { open: true, editing: null }
    },
  },
  {
    id: 'new-wish',
    label: '许下新心愿',
    hint: '添加好物、旅程或里程碑',
    keywords: '心愿 愿望 清单 wish wishlist',
    icon: Sparkles,
    run: () => {
      appStore.wishModal = { open: true, editing: null }
    },
  },
  {
    id: 'toggle-theme',
    label: '切换外观材质',
    hint: '跟随系统 / 暖色棉纸 / 暗房安全灯',
    keywords: '主题 深色 浅色 暗房 theme dark light',
    icon: SunMoon,
    run: () => {
      const order: ThemeMode[] = ['system', 'light', 'dark']
      const next = order[(order.indexOf(appStore.themeMode) + 1) % order.length]
      setThemeMode(next)
      showToast(next === 'light' ? '已切换：暖色棉纸' : next === 'dark' ? '已切换：暗房安全灯' : '已切换：跟随系统')
    },
  },
  {
    id: 'vesper-space',
    label: '打开 Vesper Space 独立影像展馆',
    hint: '在浏览器查看摄影与影像归档',
    keywords: '展馆 画廊 摄影 vesper space gallery photo',
    shortcut: '↗',
    icon: ExternalLink,
    run: () => {
      void openExternalUrl(VESPER_SPACE_URL)
    },
  },
]

const filteredCommands = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return quickCommands
  return quickCommands.filter(
    (c) => c.label.toLowerCase().includes(q) || c.keywords.toLowerCase().includes(q),
  )
})

const { closeModal, handleCancel } = useModalDialog(
  dialogRef,
  () => appStore.showGlobalSearch,
  () => {
    if (timer) clearTimeout(timer)
    globalSearchAbort?.abort()
    appStore.showGlobalSearch = false
  },
  {
    onOpen: () => {
      query.value = ''
      activeIndex.value = 0
      remoteEntries.value = []
      remoteWishes.value = []
    },
  },
)

let globalSearchSeq = 0
let globalSearchAbort: AbortController | null = null

watch(query, (val) => {
  activeIndex.value = 0
  if (timer) clearTimeout(timer)
  globalSearchAbort?.abort()
  globalSearchAbort = null
  const trimmed = val.trim()
  remoteEntries.value = []
  remoteWishes.value = []
  if (!trimmed) {
    globalSearchSeq += 1
    isSearching.value = false
    return
  }
  timer = setTimeout(async () => {
    const seq = ++globalSearchSeq
    const controller = new AbortController()
    globalSearchAbort = controller
    isSearching.value = true
    try {
      const res = await api.searchGlobalArchive(trimmed, 20, controller.signal)
      if (seq === globalSearchSeq && !controller.signal.aborted) {
        remoteEntries.value = res.entries ?? []
        remoteWishes.value = res.wishes ?? []
      }
    } catch {
      if (seq === globalSearchSeq && !controller.signal.aborted) {
        remoteEntries.value = []
        remoteWishes.value = []
      }
    } finally {
      if (seq === globalSearchSeq) {
        isSearching.value = false
      }
    }
  }, 150)
})

const mergedEntries = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return appStore.entries.slice(0, 8)
  const local = appStore.entries.filter((e) =>
    `${e.title} ${e.content} ${e.location ?? ''}`.toLowerCase().includes(q),
  )
  const seen = new Set(local.map((e) => e.id))
  return [...local, ...remoteEntries.value.filter((e) => !seen.has(e.id))].slice(0, 15)
})

const mergedTransactions = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return appStore.transactions.slice(0, 4)
  return appStore.transactions
    .filter((tx) =>
      `${tx.title} ${tx.category} ${tx.note ?? ''} ${tx.payment_method ?? ''} ${tx.currency ?? ''}`
        .toLowerCase()
        .includes(q),
    )
    .slice(0, 10)
})

const mergedWishes = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return appStore.wishes.slice(0, 4)
  const local = appStore.wishes.filter((w) =>
    `${w.title} ${w.spec ?? ''} ${w.note ?? ''}`.toLowerCase().includes(q),
  )
  const seen = new Set(local.map((w) => w.id))
  return [...local, ...remoteWishes.value.filter((w) => !seen.has(w.id))].slice(0, 8)
})

function runCommand(cmd: CommandAction) {
  closeModal()
  cmd.run()
}

async function openEntry(entry: LifeEntry) {
  await selectEntry(entry.id, true)
  closeModal()
}

function openTransaction(tx: Transaction) {
  closeModal()
  selectSpace('ledger', { ledgerTab: 'transactions' })
  appStore.transactionModal = { open: true, editing: tx }
}

function openWishlist(wish: Wish) {
  selectSpace('wishlist')
  appStore.searchQuery = wish.title
  closeModal()
}

type FlatResult =
  | { kind: 'cmd'; item: CommandAction }
  | { kind: 'entry'; item: LifeEntry }
  | { kind: 'tx'; item: Transaction }
  | { kind: 'wish'; item: Wish }

const flatResults = computed<FlatResult[]>(() => [
  ...filteredCommands.value.map((item) => ({ kind: 'cmd' as const, item })),
  ...mergedEntries.value.map((item) => ({ kind: 'entry' as const, item })),
  ...mergedTransactions.value.map((item) => ({ kind: 'tx' as const, item })),
  ...mergedWishes.value.map((item) => ({ kind: 'wish' as const, item })),
])

const txOffset = computed(() => filteredCommands.value.length + mergedEntries.value.length)
const wishOffset = computed(() => txOffset.value + mergedTransactions.value.length)

function moveSelection(delta: number) {
  const len = flatResults.value.length
  if (len === 0) return
  activeIndex.value = (activeIndex.value + delta + len) % len
  void nextTick().then(() => {
    const el = listRef.value?.querySelector(`[data-pal-idx="${activeIndex.value}"]`)
    if (el instanceof HTMLElement) el.scrollIntoView({ block: 'nearest' })
  })
}

function confirmSelection() {
  const hit = flatResults.value[activeIndex.value]
  if (!hit) return
  if (hit.kind === 'cmd') {
    runCommand(hit.item)
  } else if (hit.kind === 'entry') {
    void openEntry(hit.item)
  } else if (hit.kind === 'tx') {
    openTransaction(hit.item)
  } else {
    openWishlist(hit.item)
  }
}
</script>

<template>
  <dialog
    ref="dialogRef"
    closedby="any"
    aria-labelledby="global-search-title"
    class="w-[620px] rounded-2xl bg-[var(--paper-elevated)] border border-[var(--border-divider)] shadow-2xl overflow-hidden"
    @cancel="handleCancel"
    @close="appStore.showGlobalSearch = false"
  >
    <div class="flex flex-col max-h-[75vh]">
      <div class="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center gap-3">
        <Search class="w-4 h-4 text-[var(--accent-warm)] shrink-0" />
        <input
          v-model="query"
          type="search"
          autofocus
          placeholder="全局搜索散页、账目、心愿或输入快捷指令… (⌘K)"
          aria-labelledby="global-search-title"
          class="flex-1 bg-transparent text-[14px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus-visible:shadow-none focus-visible:border-transparent focus-visible:outline-none"
          @keydown.down.prevent="moveSelection(1)"
          @keydown.up.prevent="moveSelection(-1)"
          @keydown.enter.prevent="confirmSelection"
        />
        <span id="global-search-title" class="sr-only">全局档案搜索与指令面板</span>
        <button
          type="button"
          class="p-1 rounded-md text-[var(--ink-muted)] hover:bg-[var(--paper-subtle)] cursor-pointer"
          aria-label="关闭全局搜索"
          @click="closeModal"
        >
          <X class="w-4 h-4" />
        </button>
      </div>

      <div ref="listRef" class="flex-1 overflow-y-auto paper-scroll p-3 flex flex-col gap-3.5">
        <!-- 快捷指令 -->
        <div v-if="filteredCommands.length > 0" class="flex flex-col gap-1">
          <div class="px-2 py-0.5 text-[10.5px] font-semibold tracking-wider text-[var(--ink-muted)]">
            快捷指令
          </div>
          <button
            v-for="(cmd, cIdx) in filteredCommands"
            :key="cmd.id"
            :data-pal-idx="cIdx"
            type="button"
            class="w-full px-3 py-2 rounded-xl flex items-center justify-between gap-3 text-left hover:bg-[var(--paper-subtle)] transition-colors cursor-pointer"
            :class="activeIndex === cIdx ? 'bg-[var(--paper-subtle)] ring-1 ring-[var(--accent-warm)]/45' : ''"
            @mouseenter="activeIndex = cIdx"
            @click="runCommand(cmd)"
          >
            <div class="flex items-center gap-2.5 min-w-0">
              <span class="w-7 h-7 rounded-lg bg-[var(--paper-subtle)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
                <component :is="cmd.icon" class="w-3.5 h-3.5 text-[var(--accent-warm)]" />
              </span>
              <div class="min-w-0">
                <div class="text-[13px] font-medium text-[var(--ink-primary)] truncate">{{ cmd.label }}</div>
                <div class="text-[11px] text-[var(--ink-muted)] truncate">{{ cmd.hint }}</div>
              </div>
            </div>
            <kbd
              v-if="cmd.shortcut"
              class="font-mono-tabular text-[10.5px] px-1.5 py-0.5 rounded bg-[var(--paper-subtle)] border border-[var(--border-subtle)] text-[var(--ink-muted)] shrink-0"
            >
              {{ cmd.shortcut }}
            </kbd>
          </button>
        </div>

        <!-- 散页档案 -->
        <div v-if="mergedEntries.length > 0" class="flex flex-col gap-1">
          <div class="px-2 py-0.5 text-[10.5px] font-semibold tracking-wider text-[var(--ink-muted)]">
            散页档案（{{ mergedEntries.length }}）
          </div>
          <button
            v-for="(entry, idx) in mergedEntries"
            :key="entry.id"
            :data-pal-idx="filteredCommands.length + idx"
            type="button"
            class="w-full px-3 py-2 rounded-xl flex items-center justify-between gap-3 text-left hover:bg-[var(--paper-subtle)] transition-colors cursor-pointer"
            :class="activeIndex === filteredCommands.length + idx ? 'bg-[var(--paper-subtle)] ring-1 ring-[var(--accent-warm)]/45' : ''"
            @mouseenter="activeIndex = filteredCommands.length + idx"
            @click="openEntry(entry)"
          >
            <div class="flex items-center gap-2.5 min-w-0">
              <BookOpen class="w-4 h-4 text-[var(--accent-moss)] shrink-0" />
              <div class="min-w-0">
                <div class="text-[13px] font-medium text-[var(--ink-primary)] truncate">
                  {{ deriveDisplayTitle(entry) }}
                </div>
                <div class="text-[11.5px] text-[var(--ink-muted)] truncate">
                  {{ entry.content }}
                </div>
              </div>
            </div>
            <span class="font-mono-tabular text-[11px] text-[var(--ink-muted)] shrink-0">
              {{ compactListDate(entry.occurred_at) }}
            </span>
          </button>
        </div>

        <!-- 收支账目 -->
        <div v-if="mergedTransactions.length > 0" class="flex flex-col gap-1">
          <div class="px-2 py-0.5 text-[10.5px] font-semibold tracking-wider text-[var(--ink-muted)]">
            收支账目（{{ mergedTransactions.length }}）
          </div>
          <button
            v-for="(tx, tIdx) in mergedTransactions"
            :key="tx.id"
            :data-pal-idx="txOffset + tIdx"
            type="button"
            class="w-full px-3 py-2 rounded-xl flex items-center justify-between gap-3 text-left hover:bg-[var(--paper-subtle)] transition-colors cursor-pointer"
            :class="activeIndex === txOffset + tIdx ? 'bg-[var(--paper-subtle)] ring-1 ring-[var(--accent-warm)]/45' : ''"
            @mouseenter="activeIndex = txOffset + tIdx"
            @click="openTransaction(tx)"
          >
            <div class="flex items-center gap-2.5 min-w-0">
              <span class="w-2.5 h-2.5 rounded-full shrink-0" :style="{ backgroundColor: categoryColorVar(tx.category) }" />
              <div class="min-w-0">
                <div class="text-[13px] font-medium text-[var(--ink-primary)] truncate">
                  {{ presentTransaction(tx).displayTitle }}
                </div>
                <div class="text-[11px] text-[var(--ink-muted)] truncate">
                  {{ tx.category }}<template v-if="tx.payment_method"> · {{ tx.payment_method }}</template> · {{ compactListDate(tx.occurred_at) }}
                </div>
              </div>
            </div>
            <span
              class="font-mono-tabular text-[12.5px] font-semibold shrink-0"
              :class="tx.type === 'income' ? 'text-[var(--accent-moss)]' : 'text-[var(--ink-primary)]'"
            >
              {{ tx.type === 'income' ? '+' : '-' }}{{ formatYuan(tx.amount) }}
            </span>
          </button>
        </div>

        <!-- 心愿清单 -->
        <div v-if="mergedWishes.length > 0" class="flex flex-col gap-1">
          <div class="px-2 py-0.5 text-[10.5px] font-semibold tracking-wider text-[var(--ink-muted)]">
            心愿清单（{{ mergedWishes.length }}）
          </div>
          <button
            v-for="(wish, wIdx) in mergedWishes"
            :key="wish.id"
            :data-pal-idx="wishOffset + wIdx"
            type="button"
            class="w-full px-3 py-2 rounded-xl flex items-center justify-between gap-3 text-left hover:bg-[var(--paper-subtle)] transition-colors cursor-pointer"
            :class="activeIndex === wishOffset + wIdx ? 'bg-[var(--paper-subtle)] ring-1 ring-[var(--accent-warm)]/45' : ''"
            @mouseenter="activeIndex = wishOffset + wIdx"
            @click="openWishlist(wish)"
          >
            <div class="flex items-center gap-2.5 min-w-0">
              <Sparkles class="w-4 h-4 text-[var(--spectrum-leisure)] shrink-0" />
              <span class="text-[13px] font-medium text-[var(--ink-primary)] truncate">
                {{ wish.title }}
              </span>
            </div>
            <span class="text-[11px] text-[var(--ink-muted)] shrink-0">前往心愿清单</span>
          </button>
        </div>

        <div
          v-if="!isSearching && flatResults.length === 0"
          class="py-10 text-center text-[13px] text-[var(--ink-muted)]"
        >
          没有找到匹配的记录或指令
        </div>
      </div>

      <div class="px-4 py-2 border-t border-[var(--border-subtle)] bg-[var(--paper-subtle)]/45 flex items-center justify-between text-[11px] font-mono-tabular text-[var(--ink-muted)]">
        <span>↑ ↓ 选择 · ↵ 执行或打开 · Esc 关闭</span>
        <span>{{ flatResults.length }} 项结果</span>
      </div>
    </div>
  </dialog>
</template>
