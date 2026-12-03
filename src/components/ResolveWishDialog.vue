<script setup lang="ts">
import { ref } from 'vue'
import { Check, ImagePlus, X } from 'lucide-vue-next'
import { useModalDialog } from '../composables/useModalDialog'
import { api } from '../services/api'
import { appStore, mediaUrl, refreshWishesDomain, showToast } from '../stores/appStore'
import type { Attachment } from '../types/api'
import {
  datetimeLocalToBeijingISO,
  parseYuanToCents,
  toDatetimeLocalValue,
} from '../utils/format'
import { compressClientImage } from '../utils/imageCompressor'

const dialogRef = ref<HTMLDialogElement | null>(null)
const resolutionType = ref<'exact' | 'altered' | 'relinquished'>('exact')
const actualTitle = ref('')
const actualCostText = ref('')
const fulfilledLocal = ref('')
const createTransaction = ref(true)
const createLifeEntry = ref(true)
const entryContent = ref('')
const wantsInstallment = ref(false)
const installmentChannelCode = ref('')
const installmentMonths = ref(12)
const repaymentDay = ref(10)
const attachments = ref<Attachment[]>([])
const sessionUploadedKeys = new Set<string>()
const isUploading = ref(false)
const isSaving = ref(false)
const errorMsg = ref('')
const fileInputRef = ref<HTMLInputElement | null>(null)

function cleanupUncommitted() {
  if (sessionUploadedKeys.size > 0) {
    const keys = Array.from(sessionUploadedKeys)
    sessionUploadedKeys.clear()
    void api.cleanupUploads(keys)
  }
}

const { closeModal, handleCancel } = useModalDialog(
  dialogRef,
  () => Boolean(appStore.resolveWishTarget),
  () => {
    cleanupUncommitted()
    appStore.resolveWishTarget = null
  },
  {
    onOpen: () => {
      sessionUploadedKeys.clear()
      const target = appStore.resolveWishTarget
      if (!target) return
      resolutionType.value = 'exact'
      actualTitle.value = target.title
      actualCostText.value = target.budget > 0 ? (target.budget / 100).toFixed(2) : '0'
      fulfilledLocal.value = toDatetimeLocalValue()
      createTransaction.value = target.budget > 0
      createLifeEntry.value = true
      entryContent.value = `心愿「${target.title}」终于如愿以偿。`
      wantsInstallment.value = false
      installmentChannelCode.value = appStore.creditChannels[0]?.code ?? ''
      installmentMonths.value = 12
      repaymentDay.value = appStore.creditChannels[0]?.repayment_day ?? 10
      attachments.value = []
      errorMsg.value = ''
    },
    canClose: () => !isSaving.value,
  },
)

async function handleFiles(files: FileList | File[]) {
  const imgs = Array.from(files).filter((f) => f.type.startsWith('image/'))
  if (!imgs.length) return
  isUploading.value = true
  errorMsg.value = ''
  try {
    for (const rawFile of imgs) {
      const compressed = await compressClientImage(rawFile)
      const uploaded = await api.uploadImageFile(compressed)
      attachments.value.push(uploaded)
      if (uploaded.object_key) sessionUploadedKeys.add(uploaded.object_key)
    }
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : '图片上传失败'
  } finally {
    isUploading.value = false
  }
}

function removeUploaded(idx: number) {
  const [removed] = attachments.value.splice(idx, 1)
  if (removed?.object_key && sessionUploadedKeys.has(removed.object_key)) {
    sessionUploadedKeys.delete(removed.object_key)
    void api.cleanupUploads([removed.object_key])
  }
}

async function submit() {
  const target = appStore.resolveWishTarget
  if (!target || isSaving.value || isUploading.value) return

  let cost = 0
  if (resolutionType.value !== 'relinquished' && actualCostText.value.trim()) {
    const parsed = parseYuanToCents(actualCostText.value)
    if (parsed === null || parsed < 0) {
      errorMsg.value = '请输入有效的非负实际花费'
      return
    }
    cost = parsed
  }

  const fulfilledIso = datetimeLocalToBeijingISO(fulfilledLocal.value)
  if (new Date(fulfilledIso).getTime() > Date.now() + 60_000) {
    errorMsg.value = '达成时间不能晚于当前时间'
    return
  }

  const resolvedAsTransaction = resolutionType.value !== 'relinquished' && createTransaction.value && cost > 0
  const useInstallment = resolvedAsTransaction && wantsInstallment.value

  isSaving.value = true
  errorMsg.value = ''
  try {
    await api.resolveWish(target.id, {
      fulfilled_at: fulfilledIso,
      actual_cost: resolutionType.value === 'relinquished' ? 0 : cost,
      resolution_type: resolutionType.value,
      actual_title: actualTitle.value.trim() || null,
      create_transaction: resolvedAsTransaction,
      create_life_entry: createLifeEntry.value,
      entry_content: createLifeEntry.value ? entryContent.value.trim() : null,
      attachment_ids: attachments.value.length > 0 ? attachments.value.map((a) => a.id) : undefined,
      is_installment: useInstallment ? true : undefined,
      installment_channel_code: useInstallment ? installmentChannelCode.value || null : null,
      installment_total_amount: useInstallment ? cost : null,
      installment_months: useInstallment ? Math.max(1, installmentMonths.value) : null,
      repayment_day: useInstallment ? repaymentDay.value : null,
    })
    const resolvedAsEntry = createLifeEntry.value
    sessionUploadedKeys.clear()
    closeModal()
    showToast(
      resolutionType.value === 'relinquished'
        ? `已释怀归档「${target.title}」`
        : `心愿「${target.title}」已圆满归档`,
    )
    await refreshWishesDomain(true, {
      withLedger: resolvedAsTransaction,
      withEntries: resolvedAsEntry,
    })
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : '操作失败'
  } finally {
    isSaving.value = false
  }
}
</script>

<template>
  <dialog
    ref="dialogRef"
    closedby="any"
    aria-labelledby="resolve-wish-title"
    class="w-[520px] rounded-2xl bg-[var(--paper-elevated)] border border-[var(--border-divider)] shadow-xl overflow-hidden"
    @cancel="handleCancel"
    @close="
      cleanupUncommitted();
      appStore.resolveWishTarget = null;
    "
  >
    <form class="flex flex-col" @submit.prevent="submit">
      <div class="px-6 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between">
        <h2 id="resolve-wish-title" class="font-serif-editorial text-[17px] font-semibold">
          {{ resolutionType === 'relinquished' ? '主动释怀心愿' : '圆满实现心愿' }}
        </h2>
        <button
          type="button"
          class="p-1.5 rounded-lg text-[var(--ink-muted)] hover:bg-[var(--paper-subtle)] cursor-pointer"
          aria-label="关闭窗口"
          @click="closeModal"
        >
          <X class="w-4 h-4" />
        </button>
      </div>

      <div class="p-6 flex flex-col gap-4 max-h-[75vh] overflow-y-auto paper-scroll">
        <div class="flex items-center gap-2">
          <button
            v-for="opt in [
              { id: 'exact', label: '如愿达成' },
              { id: 'altered', label: '平替/改期' },
              { id: 'relinquished', label: '主动释怀' },
            ] as const"
            :key="opt.id"
            type="button"
            class="flex-1 py-1.5 rounded-lg text-[12.5px] border cursor-pointer"
            :class="
              resolutionType === opt.id
                ? 'bg-[var(--accent-warm-soft)] border-[var(--accent-warm)]/40 text-[var(--accent-warm)] font-medium'
                : 'bg-[var(--paper-subtle)] border-transparent text-[var(--ink-secondary)]'
            "
            @click="resolutionType = opt.id"
          >
            {{ opt.label }}
          </button>
        </div>

        <label v-if="resolutionType === 'altered'" class="flex flex-col gap-1 text-[12px] text-[var(--ink-secondary)]">
          <span>实际实现内容</span>
          <input
            v-model="actualTitle"
            type="text"
            class="px-3 py-2 rounded-lg bg-[var(--paper-subtle)] border border-[var(--border-subtle)] text-[13px]"
          />
        </label>

        <div class="grid gap-3" :class="resolutionType === 'relinquished' ? 'grid-cols-1' : 'grid-cols-2'">
          <label
            v-if="resolutionType !== 'relinquished'"
            class="flex flex-col gap-1 text-[12px] text-[var(--ink-secondary)]"
          >
            <span>实际花费（元）</span>
            <input
              v-model="actualCostText"
              type="text"
              inputmode="decimal"
              autofocus
              class="px-3 py-2 rounded-lg bg-[var(--paper-subtle)] border border-[var(--border-subtle)] font-mono-tabular text-[13px]"
            />
          </label>
          <label class="flex flex-col gap-1 text-[12px] text-[var(--ink-secondary)]">
            <span>{{ resolutionType === 'relinquished' ? '释怀时间' : '达成时间' }}</span>
            <input
              v-model="fulfilledLocal"
              type="datetime-local"
              :max="toDatetimeLocalValue()"
              class="px-2.5 py-2 rounded-lg bg-[var(--paper-subtle)] border border-[var(--border-subtle)] font-mono-tabular text-[12px]"
            />
          </label>
        </div>

        <div class="flex flex-col gap-2 text-[12.5px] text-[var(--ink-secondary)]">
          <label v-if="resolutionType !== 'relinquished'" class="inline-flex items-center gap-2 cursor-pointer">
            <input v-model="createTransaction" type="checkbox" />
            <span>同步记入收支流水</span>
          </label>
          <label
            v-if="resolutionType !== 'relinquished' && createTransaction"
            class="inline-flex items-center gap-2 cursor-pointer pl-5"
          >
            <input v-model="wantsInstallment" type="checkbox" />
            <span>按分期付款计入</span>
          </label>
          <div
            v-if="resolutionType !== 'relinquished' && createTransaction && wantsInstallment"
            class="pl-5 grid grid-cols-3 gap-2 pt-1"
          >
            <label class="flex flex-col gap-1 text-[11px] text-[var(--ink-muted)]">
              <span>分期渠道</span>
              <select
                v-model="installmentChannelCode"
                class="px-2 py-1.5 rounded-lg bg-[var(--paper-subtle)] border border-[var(--border-subtle)] text-[12px] text-[var(--ink-primary)]"
              >
                <option value="">默认渠道</option>
                <option v-for="ch in appStore.creditChannels" :key="ch.code" :value="ch.code">
                  {{ ch.name }}
                </option>
              </select>
            </label>
            <label class="flex flex-col gap-1 text-[11px] text-[var(--ink-muted)]">
              <span>期数</span>
              <input
                v-model.number="installmentMonths"
                type="number"
                min="2"
                max="60"
                class="px-2 py-1.5 rounded-lg bg-[var(--paper-subtle)] border border-[var(--border-subtle)] font-mono-tabular text-[12px] text-[var(--ink-primary)]"
              />
            </label>
            <label class="flex flex-col gap-1 text-[11px] text-[var(--ink-muted)]">
              <span>每月还款日</span>
              <input
                v-model.number="repaymentDay"
                type="number"
                min="1"
                max="28"
                class="px-2 py-1.5 rounded-lg bg-[var(--paper-subtle)] border border-[var(--border-subtle)] font-mono-tabular text-[12px] text-[var(--ink-primary)]"
              />
            </label>
          </div>

          <label class="inline-flex items-center gap-2 cursor-pointer">
            <input v-model="createLifeEntry" type="checkbox" />
            <span>同步生成一篇散页纪念</span>
          </label>
        </div>

        <textarea
          v-if="createLifeEntry"
          v-model="entryContent"
          rows="3"
          placeholder="记录这一刻的心境…"
          class="px-3 py-2 rounded-lg bg-[var(--paper-subtle)] border border-[var(--border-subtle)] text-[13px] resize-none leading-relaxed"
        />

        <div class="p-3 rounded-xl bg-[var(--paper-subtle)]/70 border border-[var(--border-subtle)] flex flex-col gap-2">
          <div class="flex items-center justify-between">
            <span class="text-[12px] text-[var(--ink-secondary)]">
              纪念照片（{{ attachments.length }}）
            </span>
            <div>
              <input
                ref="fileInputRef"
                type="file"
                accept="image/*"
                multiple
                class="hidden"
                @change="
                  (e) => {
                    const input = e.target as HTMLInputElement;
                    if (input.files) void handleFiles(input.files);
                    input.value = '';
                  }
                "
              />
              <button
                type="button"
                :disabled="isUploading"
                class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--paper-elevated)] border border-[var(--border-subtle)] text-[11.5px] cursor-pointer hover:border-[var(--border-divider)]"
                @click="fileInputRef?.click()"
              >
                <ImagePlus class="w-3.5 h-3.5 text-[var(--accent-warm)]" />
                <span>{{ isUploading ? '上传中…' : '添加照片' }}</span>
              </button>
            </div>
          </div>
          <div v-if="attachments.length > 0" class="grid grid-cols-4 gap-2">
            <div
              v-for="(att, idx) in attachments"
              :key="att.id"
              class="relative aspect-square rounded-lg overflow-hidden bg-[var(--paper)] border border-[var(--border-subtle)] group"
            >
              <img :src="mediaUrl(att.thumbnail_url || att.url)" :alt="att.original_filename" class="w-full h-full object-cover" />
              <button
                type="button"
                class="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/65 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 cursor-pointer"
                aria-label="移除照片"
                @click="removeUploaded(idx)"
              >
                <X class="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>

        <p v-if="errorMsg" class="text-[12px] text-[var(--accent-warm)] bg-[var(--accent-warm-soft)] px-3 py-2 rounded-lg">
          {{ errorMsg }}
        </p>
      </div>

      <div class="px-6 py-3.5 border-t border-[var(--border-subtle)] flex justify-end gap-2">
        <button
          type="button"
          class="px-3.5 py-1.5 rounded-lg border border-[var(--border-subtle)] text-[12.5px] text-[var(--ink-secondary)] cursor-pointer"
          @click="closeModal"
        >
          取消
        </button>
        <button
          type="submit"
          :disabled="isSaving || isUploading"
          class="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[var(--accent-warm)] text-white text-[12.5px] font-medium cursor-pointer disabled:opacity-50"
        >
          <Check class="w-3.5 h-3.5" />
          <span>{{
            isSaving
              ? '归档中…'
              : resolutionType === 'relinquished'
                ? '确认释怀'
                : '确认圆满'
          }}</span>
        </button>
      </div>
    </form>
  </dialog>
</template>
