<script setup lang="ts">
import { ref } from 'vue'
import { AlertTriangle, RefreshCw, Trash2, X } from 'lucide-vue-next'
import { useModalDialog } from '../composables/useModalDialog'
import { appStore, discardOutboxEvent, flushOutbox, retryOutboxEvent } from '../stores/appStore'

const dialogRef = ref<HTMLDialogElement | null>(null)

const { closeModal, handleCancel } = useModalDialog(
  dialogRef,
  () => appStore.showOutboxModal,
  () => {
    appStore.showOutboxModal = false
  },
)

function describeEvent(ev: (typeof appStore.outboxQueue)[number]): string {
  const domainMap = { entry: '散页', transaction: '账目', wish: '心愿' }
  const opMap = { PENDING_CREATE: '新建', PENDING_UPDATE: '修改', PENDING_DELETE: '删除' }
  const title =
    (typeof ev.payload?.title === 'string' && ev.payload.title.trim()) ||
    (typeof ev.payload?.content === 'string' && ev.payload.content.trim().slice(0, 24)) ||
    `#${ev.serverId ?? Math.abs(ev.localId)}`
  return `${opMap[ev.op] ?? ev.op}${domainMap[ev.entityType] ?? ev.entityType} · ${title}`
}
</script>

<template>
  <dialog
    ref="dialogRef"
    aria-labelledby="outbox-inspector-title"
    class="w-[520px] max-w-[92vw] m-auto rounded-2xl bg-[var(--paper-elevated)] border border-[var(--border-divider)] shadow-2xl p-0 text-[var(--ink-primary)]"
    @cancel="handleCancel"
  >
    <div class="flex flex-col max-h-[80vh]">
      <header class="px-6 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <AlertTriangle class="w-4 h-4 text-[var(--accent-warm)]" />
          <h2 id="outbox-inspector-title" class="font-serif-editorial text-[16px] font-semibold">
            离线待同步队列 ({{ appStore.outboxQueue.length }})
          </h2>
        </div>
        <div class="flex items-center gap-2">
          <button
            v-if="appStore.outboxQueue.length > 0 && appStore.isOnline"
            type="button"
            :disabled="appStore.isFlushingOutbox"
            class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--accent-warm)] text-white text-[11.5px] font-medium cursor-pointer disabled:opacity-50"
            @click="flushOutbox({ includeNeedsAttention: true })"
          >
            <RefreshCw class="w-3 h-3" :class="{ 'animate-spin': appStore.isFlushingOutbox }" />
            <span>全部重试</span>
          </button>
          <button
            type="button"
            class="p-1.5 rounded-lg text-[var(--ink-muted)] hover:bg-[var(--paper-subtle)] cursor-pointer"
            aria-label="关闭"
            @click="closeModal"
          >
            <X class="w-4 h-4" />
          </button>
        </div>
      </header>

      <div class="flex-1 min-h-0 overflow-y-auto paper-scroll p-5 flex flex-col gap-2.5">
        <p v-if="appStore.outboxQueue.length === 0" class="py-8 text-center text-[12px] text-[var(--ink-muted)]">
          所有本地修改已全部同步上云。
        </p>

        <div
          v-for="ev in appStore.outboxQueue"
          :key="ev.id"
          class="p-3.5 rounded-xl bg-[var(--paper-subtle)]/70 border flex flex-col gap-2"
          :class="ev.needsAttention ? 'border-red-500/40' : 'border-[var(--border-subtle)]'"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="text-[12.5px] font-medium text-[var(--ink-primary)] truncate">
              {{ describeEvent(ev) }}
            </span>
            <div class="flex items-center gap-1 shrink-0">
              <button
                type="button"
                :disabled="!appStore.isOnline || appStore.isFlushingOutbox"
                class="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[var(--paper-elevated)] border border-[var(--border-subtle)] text-[11px] hover:border-[var(--accent-warm)] cursor-pointer disabled:opacity-45"
                @click="retryOutboxEvent(ev.id)"
              >
                <RefreshCw class="w-3 h-3" />
                <span>重试</span>
              </button>
              <button
                type="button"
                class="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-[var(--accent-warm)] hover:bg-[var(--accent-warm-soft)] cursor-pointer"
                @click="discardOutboxEvent(ev.id)"
              >
                <Trash2 class="w-3 h-3" />
                <span>丢弃</span>
              </button>
            </div>
          </div>
          <div class="text-[11px] text-[var(--ink-muted)] font-mono-tabular flex items-center justify-between gap-2">
            <span>重试次数：{{ ev.retryCount }}</span>
            <span v-if="ev.needsAttention" class="text-[var(--accent-warm)]">需要人工确认/重试</span>
          </div>
          <p v-if="ev.lastError" class="text-[11px] text-[var(--accent-warm)] break-all">
            {{ ev.lastError }}
          </p>
        </div>
      </div>
    </div>
  </dialog>
</template>
