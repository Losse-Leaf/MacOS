<script setup lang="ts">
import { ref } from 'vue'
import { CreditCard, Edit3, Plus, Trash2, X } from 'lucide-vue-next'
import { useModalDialog } from '../../composables/useModalDialog'
import {
  appStore,
  deleteCreditChannelAction,
  saveCreditChannelAction,
  showToast,
} from '../../stores/appStore'
import type { CreditChannel } from '../../types/api'

const dialogRef = ref<HTMLDialogElement | null>(null)
const editingId = ref<number | null>(null)
const nameInput = ref('')
const codeInput = ref('')
const repayDayInput = ref(10)
const isSaving = ref(false)
const deletingId = ref<number | null>(null)
const errorMsg = ref('')

function resetForm() {
  editingId.value = null
  nameInput.value = ''
  codeInput.value = ''
  repayDayInput.value = 10
  errorMsg.value = ''
}

const { closeModal, handleCancel } = useModalDialog(
  dialogRef,
  () => appStore.showCreditChannelsModal,
  () => {
    appStore.showCreditChannelsModal = false
  },
  {
    onOpen: resetForm,
    canClose: () => !isSaving.value,
  },
)

function startEdit(ch: CreditChannel) {
  editingId.value = ch.id
  nameInput.value = ch.name
  codeInput.value = ch.code
  repayDayInput.value = ch.repayment_day || 10
  errorMsg.value = ''
}

async function submitChannel() {
  const cleanName = nameInput.value.trim()
  if (!cleanName) {
    errorMsg.value = '请输入渠道名称'
    return
  }
  const day = Number(repayDayInput.value)
  if (!Number.isInteger(day) || day < 1 || day > 28) {
    errorMsg.value = '每月还款日须在 1 到 28 号之间'
    return
  }

  isSaving.value = true
  errorMsg.value = ''
  try {
    await saveCreditChannelAction({
      id: editingId.value,
      name: cleanName,
      code: codeInput.value.trim() || undefined,
      repayment_day: day,
    })
    showToast(editingId.value ? '已更新分期渠道' : '已新增分期渠道')
    resetForm()
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : '保存分期渠道失败'
  } finally {
    isSaving.value = false
  }
}

function requestDelete(ch: CreditChannel) {
  appStore.confirmRequest = {
    title: '删除分期渠道？',
    message: `确定删除渠道「${ch.name}」吗？若该渠道下存在未结清分期，请先处理对应分期计划。`,
    confirmText: '删除',
    danger: true,
    onConfirm: async () => {
      deletingId.value = ch.id
      try {
        await deleteCreditChannelAction(ch.id)
        if (editingId.value === ch.id) resetForm()
        showToast('已删除分期渠道')
      } catch (err) {
        showToast(err instanceof Error ? err.message : '删除分期渠道失败', true)
      } finally {
        deletingId.value = null
      }
    },
  }
}
</script>

<template>
  <dialog
    ref="dialogRef"
    aria-labelledby="credit-channels-dialog-title"
    class="w-[540px] max-w-[92vw] m-auto rounded-2xl bg-[var(--paper-elevated)] border border-[var(--border-divider)] shadow-2xl p-0 text-[var(--ink-primary)]"
    @cancel="handleCancel"
  >
    <div class="flex flex-col max-h-[82vh]">
      <header class="px-6 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <CreditCard class="w-4 h-4 text-[var(--accent-warm)]" />
          <h2 id="credit-channels-dialog-title" class="font-serif-editorial text-[16.5px] font-semibold">
            分期信用渠道管理
          </h2>
        </div>
        <button
          type="button"
          class="p-1.5 rounded-lg text-[var(--ink-muted)] hover:bg-[var(--paper-subtle)] cursor-pointer"
          aria-label="关闭"
          @click="closeModal"
        >
          <X class="w-4 h-4" />
        </button>
      </header>

      <div class="flex-1 min-h-0 overflow-y-auto paper-scroll p-6 flex flex-col gap-5">
        <form
          class="p-4 rounded-xl bg-[var(--paper-subtle)]/80 border border-[var(--border-subtle)] flex flex-col gap-3"
          @submit.prevent="submitChannel"
        >
          <div class="flex items-center justify-between">
            <span class="text-[12px] font-medium text-[var(--ink-primary)]">
              {{ editingId ? '编辑现有渠道' : '新增信用分期渠道' }}
            </span>
            <button
              v-if="editingId"
              type="button"
              class="text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
              @click="resetForm"
            >
              取消编辑
            </button>
          </div>

          <div class="grid grid-cols-12 gap-2.5">
            <label class="col-span-5 flex flex-col gap-1 text-[11px] text-[var(--ink-muted)]">
              <span>渠道名称</span>
              <input
                v-model="nameInput"
                type="text"
                placeholder="如：招行信用卡 / 花呗"
                class="px-2.5 py-1.5 rounded-lg bg-[var(--paper-elevated)] border border-[var(--border-subtle)] text-[12.5px] text-[var(--ink-primary)]"
              />
            </label>
            <label class="col-span-4 flex flex-col gap-1 text-[11px] text-[var(--ink-muted)]">
              <span>渠道编码（可选）</span>
              <input
                v-model="codeInput"
                type="text"
                placeholder="自动生成或如 cmb"
                class="px-2.5 py-1.5 rounded-lg bg-[var(--paper-elevated)] border border-[var(--border-subtle)] text-[12.5px] font-mono-tabular text-[var(--ink-primary)]"
              />
            </label>
            <label class="col-span-3 flex flex-col gap-1 text-[11px] text-[var(--ink-muted)]">
              <span>每月还款日</span>
              <input
                v-model.number="repayDayInput"
                type="number"
                min="1"
                max="28"
                class="px-2.5 py-1.5 rounded-lg bg-[var(--paper-elevated)] border border-[var(--border-subtle)] text-[12.5px] font-mono-tabular text-[var(--ink-primary)]"
              />
            </label>
          </div>

          <p v-if="errorMsg" class="text-[11.5px] text-[var(--accent-warm)]">{{ errorMsg }}</p>

          <div class="flex justify-end">
            <button
              type="submit"
              :disabled="isSaving"
              class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[var(--accent-warm)] text-white text-[12px] font-medium hover:opacity-92 disabled:opacity-50 cursor-pointer"
            >
              <Plus v-if="!editingId" class="w-3.5 h-3.5" />
              <span>{{ isSaving ? '保存中…' : editingId ? '保存修改' : '创建渠道' }}</span>
            </button>
          </div>
        </form>

        <section class="flex flex-col gap-2">
          <div class="text-[11.5px] text-[var(--ink-muted)] flex items-center justify-between">
            <span>已配置渠道</span>
            <span class="font-mono-tabular">{{ appStore.creditChannels.length }} 个</span>
          </div>

          <div
            v-if="appStore.creditChannels.length === 0"
            class="py-8 text-center text-[12px] text-[var(--ink-muted)] rounded-xl border border-dashed border-[var(--border-subtle)]"
          >
            暂无信用分期渠道，可在上方创建。
          </div>

          <ul v-else class="flex flex-col gap-2">
            <li
              v-for="ch in appStore.creditChannels"
              :key="ch.id"
              class="px-3.5 py-2.5 rounded-xl bg-[var(--paper-subtle)]/55 border border-[var(--border-subtle)] flex items-center justify-between gap-3"
            >
              <div class="min-w-0">
                <div class="text-[13px] font-medium text-[var(--ink-primary)] truncate">
                  {{ ch.name }}
                </div>
                <div class="text-[11px] text-[var(--ink-muted)] font-mono-tabular">
                  {{ ch.code }} · 每月 {{ ch.repayment_day }} 日还款
                </div>
              </div>
              <div class="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  class="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--paper-elevated)] cursor-pointer"
                  aria-label="编辑渠道"
                  @click="startEdit(ch)"
                >
                  <Edit3 class="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  :disabled="deletingId === ch.id"
                  class="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-[var(--accent-warm)] hover:bg-[var(--paper-elevated)] cursor-pointer disabled:opacity-45"
                  aria-label="删除渠道"
                  @click="requestDelete(ch)"
                >
                  <Trash2 class="w-3.5 h-3.5" />
                </button>
              </div>
            </li>
          </ul>
        </section>
      </div>
    </div>
  </dialog>
</template>
