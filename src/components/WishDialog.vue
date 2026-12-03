<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, ImagePlus, X } from 'lucide-vue-next'
import { useModalDialog } from '../composables/useModalDialog'
import { api } from '../services/api'
import { appStore, mediaUrl, saveWishOfflineAware, showToast } from '../stores/appStore'
import type { Attachment } from '../types/api'
import { parseYuanToCents, toDateInputValue } from '../utils/format'
import { compressClientImage } from '../utils/imageCompressor'

interface StagedWishPhoto {
  id: string
  file: File
  previewUrl: string
}

const dialogRef = ref<HTMLDialogElement | null>(null)
const titleInput = ref('')
const kind = ref<'item' | 'travel' | 'milestone'>('item')
const specInput = ref('')
const noteInput = ref('')
const budgetText = ref('')
const targetDate = ref('')
const isPrivate = ref(false)
const attachments = ref<Attachment[]>([])
const stagedPhotos = ref<StagedWishPhoto[]>([])
const sessionUploadedKeys = new Set<string>()
const hadOriginalAttachments = ref(false)
const isUploading = ref(false)
const isSaving = ref(false)
const errorMsg = ref('')
const fileInputRef = ref<HTMLInputElement | null>(null)

const isEditing = computed(() => Boolean(appStore.wishModal.editing))

function revokeStaged() {
  for (const item of stagedPhotos.value) {
    URL.revokeObjectURL(item.previewUrl)
  }
  stagedPhotos.value = []
}

function cleanupUncommitted() {
  if (sessionUploadedKeys.size > 0) {
    const keys = Array.from(sessionUploadedKeys)
    sessionUploadedKeys.clear()
    void api.cleanupUploads(keys)
  }
  revokeStaged()
}

const { closeModal, handleCancel } = useModalDialog(
  dialogRef,
  () => appStore.wishModal.open,
  () => {
    cleanupUncommitted()
    appStore.wishModal = { open: false, editing: null }
  },
  {
    onOpen: () => {
      sessionUploadedKeys.clear()
      revokeStaged()
      const target = appStore.wishModal.editing
      if (target) {
        titleInput.value = target.title
        kind.value = target.kind === 'travel' ? 'travel' : target.kind === 'milestone' ? 'milestone' : 'item'
        specInput.value = target.spec ?? ''
        noteInput.value = target.note ?? ''
        budgetText.value = target.budget > 0 ? (target.budget / 100).toFixed(2) : ''
        targetDate.value = toDateInputValue(target.target_date)
        isPrivate.value = Boolean(target.is_private)
        attachments.value = [...(target.attachments ?? [])]
        hadOriginalAttachments.value = (target.attachments?.length ?? 0) > 0
      } else {
        titleInput.value = ''
        kind.value = 'item'
        specInput.value = ''
        noteInput.value = ''
        budgetText.value = ''
        targetDate.value = ''
        isPrivate.value = false
        attachments.value = []
        hadOriginalAttachments.value = false
      }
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
      if (!appStore.isOnline) {
        stagedPhotos.value.push({
          id: crypto.randomUUID(),
          file: compressed,
          previewUrl: URL.createObjectURL(compressed),
        })
        continue
      }
      try {
        const uploaded = await api.uploadImageFile(compressed)
        attachments.value.push(uploaded)
        if (uploaded.object_key) sessionUploadedKeys.add(uploaded.object_key)
      } catch {
        stagedPhotos.value.push({
          id: crypto.randomUUID(),
          file: compressed,
          previewUrl: URL.createObjectURL(compressed),
        })
      }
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

function removeStaged(idx: number) {
  const [removed] = stagedPhotos.value.splice(idx, 1)
  if (removed) URL.revokeObjectURL(removed.previewUrl)
}

async function submit() {
  if (isSaving.value || isUploading.value) return
  if (!titleInput.value.trim()) {
    errorMsg.value = '心愿标题不能为空'
    return
  }
  let budget = 0
  if (budgetText.value.trim()) {
    const parsed = parseYuanToCents(budgetText.value)
    if (parsed === null || parsed < 0) {
      errorMsg.value = '请输入有效的非负预算金额'
      return
    }
    budget = parsed
  }
  isSaving.value = true
  errorMsg.value = ''
  try {
    const editing = appStore.wishModal.editing
    const attIds = attachments.value.map((a) => a.id)
    const shouldClearAttachments =
      Boolean(editing) && hadOriginalAttachments.value && attIds.length === 0 && stagedPhotos.value.length === 0

    const res = await saveWishOfflineAware({
      editingId: editing?.id ?? null,
      payload: {
        title: titleInput.value.trim(),
        kind: kind.value,
        spec: specInput.value.trim(),
        note: noteInput.value.trim(),
        budget,
        target_date: targetDate.value.trim(),
        is_private: isPrivate.value,
        attachment_ids: attIds.length > 0 ? attIds : undefined,
        clear_attachments: shouldClearAttachments ? true : undefined,
        client_request_id: editing ? undefined : crypto.randomUUID(),
      },
      stagedFiles: stagedPhotos.value.map((s) => s.file),
    })

    sessionUploadedKeys.clear()
    revokeStaged()
    closeModal()
    showToast(res.queued ? '已离线暂存心愿，联网后自动同步' : editing ? '已更新心愿' : '已种下新心愿')
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : '保存心愿失败'
  } finally {
    isSaving.value = false
  }
}
</script>

<template>
  <dialog
    ref="dialogRef"
    closedby="any"
    aria-labelledby="wish-dialog-title"
    class="w-[500px] rounded-2xl bg-[var(--paper-elevated)] border border-[var(--border-divider)] shadow-xl overflow-hidden"
    @cancel="handleCancel"
    @close="
      cleanupUncommitted();
      appStore.wishModal = { open: false, editing: null };
    "
  >
    <form class="flex flex-col" @submit.prevent="submit">
      <div class="px-6 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between">
        <h2 id="wish-dialog-title" class="font-serif-editorial text-[17px] font-semibold">
          {{ isEditing ? '编辑心愿' : '许下新心愿' }}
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
            v-for="item in [
              { id: 'item', label: '心愿好物' },
              { id: 'travel', label: '向往旅程' },
              { id: 'milestone', label: '人生里程碑' },
            ] as const"
            :key="item.id"
            type="button"
            class="flex-1 py-1.5 rounded-lg text-[12.5px] border cursor-pointer"
            :class="
              kind === item.id
                ? 'bg-[var(--accent-warm-soft)] border-[var(--accent-warm)]/40 text-[var(--accent-warm)] font-medium'
                : 'bg-[var(--paper-subtle)] border-transparent text-[var(--ink-secondary)]'
            "
            @click="kind = item.id"
          >
            {{ item.label }}
          </button>
        </div>

        <label class="flex flex-col gap-1 text-[12px] text-[var(--ink-secondary)]">
          <span>心愿名称</span>
          <input
            v-model="titleInput"
            type="text"
            autofocus
            placeholder="想要实现的目标或物品"
            class="px-3 py-2 rounded-lg bg-[var(--paper-subtle)] border border-[var(--border-subtle)] text-[13.5px] text-[var(--ink-primary)]"
          />
        </label>

        <div class="grid grid-cols-2 gap-3">
          <label class="flex flex-col gap-1 text-[12px] text-[var(--ink-secondary)]">
            <span>预期预算（元，可选）</span>
            <input
              v-model="budgetText"
              type="text"
              inputmode="decimal"
              placeholder="0.00"
              class="px-3 py-2 rounded-lg bg-[var(--paper-subtle)] border border-[var(--border-subtle)] font-mono-tabular text-[13px] text-[var(--ink-primary)]"
            />
          </label>
          <label class="flex flex-col gap-1 text-[12px] text-[var(--ink-secondary)]">
            <span>目标日期（可选）</span>
            <input
              v-model="targetDate"
              type="date"
              class="px-3 py-2 rounded-lg bg-[var(--paper-subtle)] border border-[var(--border-subtle)] font-mono-tabular text-[12.5px] text-[var(--ink-primary)]"
            />
          </label>
        </div>

        <label class="flex flex-col gap-1 text-[12px] text-[var(--ink-secondary)]">
          <span>规格 / 细节（可选）</span>
          <input
            v-model="specInput"
            type="text"
            placeholder="例如：银色 32G / 秋季去 Kyoto"
            class="px-3 py-2 rounded-lg bg-[var(--paper-subtle)] border border-[var(--border-subtle)] text-[12.5px] text-[var(--ink-primary)]"
          />
        </label>

        <label class="flex flex-col gap-1 text-[12px] text-[var(--ink-secondary)]">
          <span>缘由备注</span>
          <textarea
            v-model="noteInput"
            rows="3"
            placeholder="为什么想实现它…"
            class="px-3 py-2 rounded-lg bg-[var(--paper-subtle)] border border-[var(--border-subtle)] text-[12.5px] text-[var(--ink-primary)] resize-none leading-relaxed"
          />
        </label>

        <div class="p-3 rounded-xl bg-[var(--paper-subtle)]/70 border border-[var(--border-subtle)] flex flex-col gap-2">
          <div class="flex items-center justify-between">
            <span class="text-[12px] text-[var(--ink-secondary)]">
              配图附件（{{ attachments.length + stagedPhotos.length }}）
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
                <span>{{ isUploading ? '处理中…' : '添加照片' }}</span>
              </button>
            </div>
          </div>

          <div v-if="attachments.length > 0 || stagedPhotos.length > 0" class="grid grid-cols-4 gap-2">
            <div
              v-for="(att, idx) in attachments"
              :key="att.id"
              class="relative aspect-square rounded-lg overflow-hidden bg-[var(--paper)] border border-[var(--border-subtle)] group"
            >
              <img :src="mediaUrl(att.thumbnail_url || att.url)" :alt="att.original_filename" class="w-full h-full object-cover" />
              <button
                type="button"
                class="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/65 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 cursor-pointer"
                aria-label="移除配图"
                @click="removeUploaded(idx)"
              >
                <X class="w-3 h-3" />
              </button>
            </div>
            <div
              v-for="(staged, idx) in stagedPhotos"
              :key="staged.id"
              class="relative aspect-square rounded-lg overflow-hidden bg-[var(--paper)] border border-dashed border-[var(--accent-warm)]/60 group"
            >
              <img :src="staged.previewUrl" :alt="staged.file.name" class="w-full h-full object-cover opacity-85" />
              <button
                type="button"
                class="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/65 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 cursor-pointer"
                aria-label="移除待传配图"
                @click="removeStaged(idx)"
              >
                <X class="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>

        <label class="inline-flex items-center gap-2 text-[12.5px] text-[var(--ink-secondary)] cursor-pointer">
          <input v-model="isPrivate" type="checkbox" />
          <span>仅自己可见</span>
        </label>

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
          <span>{{ isSaving ? '保存中…' : '保存心愿' }}</span>
        </button>
      </div>
    </form>
  </dialog>
</template>
