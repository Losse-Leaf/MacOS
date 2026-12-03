<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  BookOpen,
  Check,
  Copy,
  Edit3,
  ExternalLink,
  ImagePlus,
  Lock,
  LockOpen,
  MapPin,
  Navigation,
  Plus,
  Trash2,
  X,
} from 'lucide-vue-next'
import { api } from '../services/api'
import { openExternalUrl } from '../services/credentials'
import {
  activeStreamEntry,
  appStore,
  deleteEntryOfflineAware,
  mediaUrl,
  saveEntryOfflineAware,
  selectSpace,
  showToast,
} from '../stores/appStore'
import type { Attachment, EntryCategory } from '../types/api'
import { estimateReadingStats } from '../utils/dashboardMetrics'
import { extractPhotoExif, reverseGeocodeCoordinates } from '../utils/exifReader'
import {
  ALL_ENTRY_CATEGORIES,
  datetimeLocalToBeijingISO,
  deriveDisplayTitle,
  entryAccentVar,
  entryBadgeLabel,
  formatEditorialDateBadge,
  hasDistinctTitle,
  isSpaceExhibitionCategory,
  normalizeCategory,
  parseOccurredDate,
  toBackendCategory,
  toDatetimeLocalValue,
  VESPER_SPACE_URL,
} from '../utils/format'
import { compressClientImage } from '../utils/imageCompressor'
import { renderEditorialMarkdown } from '../utils/markdown'

interface StagedEditPhoto {
  id: string
  file: File
  previewUrl: string
}

const isEditing = ref(false)
const editTitle = ref('')
const editContent = ref('')
const editCategory = ref<EntryCategory>('daily')
const editLocation = ref('')
const editOccurredLocal = ref('')
const editOccurredTouched = ref(false)
const editIsPrivate = ref(false)
const editAttachments = ref<Attachment[]>([])
const stagedPhotos = ref<StagedEditPhoto[]>([])
const sessionUploadedKeys = new Set<string>()
const exifCoords = ref<{ lat: number; lon: number } | null>(null)
const isGeocoding = ref(false)
const isUploading = ref(false)
const isSaving = ref(false)
const editError = ref('')
const isDragOver = ref(false)
const textareaRef = ref<HTMLTextAreaElement | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)

const entry = computed(() => activeStreamEntry.value)
const renderedMarkdown = computed(() => (entry.value ? renderEditorialMarkdown(entry.value.content) : ''))

function revokeEditStagedUrls() {
  for (const item of stagedPhotos.value) {
    URL.revokeObjectURL(item.previewUrl)
  }
  stagedPhotos.value = []
}

function cleanupSessionUploads() {
  if (sessionUploadedKeys.size > 0) {
    const keys = Array.from(sessionUploadedKeys)
    sessionUploadedKeys.clear()
    void api.cleanupUploads(keys)
  }
  revokeEditStagedUrls()
}

function isEditDirty(): boolean {
  if (!isEditing.value || !entry.value) return false
  const orig = entry.value
  const origIds = orig.attachments.map((a) => a.id).join(',')
  const currIds = editAttachments.value.map((a) => a.id).join(',')
  return (
    editTitle.value !== orig.title ||
    editContent.value !== orig.content ||
    editCategory.value !== normalizeCategory(orig.category) ||
    editLocation.value !== (orig.location ?? '') ||
    editOccurredLocal.value !== toDatetimeLocalValue(orig.occurred_at) ||
    editIsPrivate.value !== orig.is_private ||
    origIds !== currIds ||
    stagedPhotos.value.length > 0
  )
}

function requestCancelEdit() {
  if (!isEditing.value) return
  if (!isEditDirty()) {
    cleanupSessionUploads()
    isEditing.value = false
    editError.value = ''
    return
  }
  appStore.confirmRequest = {
    title: '放弃未保存的编辑？',
    message: '当前散页手稿仍有未保存修改，确定放弃并退出编辑态吗？',
    confirmText: '放弃修改',
    danger: true,
    onConfirm: () => {
      cleanupSessionUploads()
      isEditing.value = false
      editError.value = ''
    },
  }
}

const readingStats = computed(() => (entry.value ? estimateReadingStats(entry.value) : null))
const syncedToVesperSpace = computed(() =>
  Boolean(entry.value && (isSpaceExhibitionCategory(entry.value.category) || entry.value.attachments.length > 0)),
)

const photoGridClass = computed(() => {
  const count = entry.value?.attachments.length ?? 0
  if (count === 1) return 'grid-cols-1'
  if (count === 2 || count === 4) return 'grid-cols-2'
  return 'grid-cols-3'
})

watch(
  () => entry.value?.id,
  () => {
    if (isEditing.value) {
      cleanupSessionUploads()
      isEditing.value = false
    }
    editError.value = ''
  },
)

watch(
  () => appStore.editEntryToken,
  () => {
    if (!entry.value) return
    if (isEditing.value) {
      requestCancelEdit()
    } else {
      void startEdit()
    }
  },
)

async function startEdit() {
  if (!entry.value) return
  sessionUploadedKeys.clear()
  revokeEditStagedUrls()
  const target = entry.value
  editTitle.value = target.title
  editContent.value = target.content
  editCategory.value = normalizeCategory(target.category)
  editLocation.value = target.location ?? ''
  editOccurredLocal.value = toDatetimeLocalValue(target.occurred_at)
  editOccurredTouched.value = false
  editIsPrivate.value = target.is_private
  editAttachments.value = [...target.attachments]
  exifCoords.value = null
  editError.value = ''
  isEditing.value = true
  await nextTick()
  textareaRef.value?.focus()
}

async function resolveEditExifLocation() {
  if (!exifCoords.value || isGeocoding.value) return
  isGeocoding.value = true
  try {
    const place = await reverseGeocodeCoordinates(exifCoords.value.lat, exifCoords.value.lon)
    if (place) {
      editLocation.value = place
      showToast(`已填入照片拍摄地：${place}`)
    } else {
      showToast('未能从坐标解析出具体地名', true)
    }
  } finally {
    isGeocoding.value = false
  }
}

async function handleFiles(files: FileList | File[]) {
  const list = Array.from(files).filter((f) => f.type.startsWith('image/'))
  if (!list.length) return
  isUploading.value = true
  editError.value = ''
  try {
    for (const rawFile of list) {
      const exif = await extractPhotoExif(rawFile)
      if (exif.occurredAt && !editOccurredTouched.value) {
        editOccurredLocal.value = toDatetimeLocalValue(exif.occurredAt)
      }
      if (
        typeof exif.latitude === 'number' &&
        typeof exif.longitude === 'number' &&
        !exifCoords.value
      ) {
        exifCoords.value = { lat: exif.latitude, lon: exif.longitude }
      }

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
        editAttachments.value.push(uploaded)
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
    editError.value = err instanceof Error ? err.message : '图片上传失败'
  } finally {
    isUploading.value = false
  }
}

function removeEditAttachment(idx: number) {
  const [removed] = editAttachments.value.splice(idx, 1)
  if (removed?.object_key && sessionUploadedKeys.has(removed.object_key)) {
    sessionUploadedKeys.delete(removed.object_key)
    void api.cleanupUploads([removed.object_key])
  }
}

function removeStagedPhoto(idx: number) {
  const [removed] = stagedPhotos.value.splice(idx, 1)
  if (removed) URL.revokeObjectURL(removed.previewUrl)
}

function handlePaste(e: ClipboardEvent) {
  if (!isEditing.value || !e.clipboardData) return
  const imgs: File[] = []
  for (const item of Array.from(e.clipboardData.items)) {
    if (item.type.startsWith('image/')) {
      const f = item.getAsFile()
      if (f) imgs.push(f)
    }
  }
  if (imgs.length) {
    e.preventDefault()
    void handleFiles(imgs)
  }
}

function handleDrop(e: DragEvent) {
  isDragOver.value = false
  if (!isEditing.value || !e.dataTransfer?.files?.length) return
  void handleFiles(e.dataTransfer.files)
}

async function saveEdit() {
  if (!entry.value || isSaving.value || isUploading.value) return
  const cleanTitle = editTitle.value.trim()
  const cleanContent = editContent.value.trim()
  if (!cleanTitle && !cleanContent && editAttachments.value.length === 0 && stagedPhotos.value.length === 0) {
    editError.value = '标题、正文与配图不能同时为空'
    return
  }

  isSaving.value = true
  editError.value = ''
  try {
    const ids = editAttachments.value.map((a) => a.id)
    const res = await saveEntryOfflineAware({
      editingId: entry.value.id,
      updatePayload: {
        type: entry.value.type === 'wish' ? 'wish' : 'life',
        category: toBackendCategory(editCategory.value),
        title: cleanTitle,
        content: cleanContent,
        occurred_at: datetimeLocalToBeijingISO(editOccurredLocal.value),
        location: editLocation.value.trim(),
        is_private: editIsPrivate.value,
        attachment_ids: ids,
        clear_attachments: ids.length === 0 && stagedPhotos.value.length === 0,
      },
      stagedFiles: stagedPhotos.value.map((s) => s.file),
    })

    sessionUploadedKeys.clear()
    revokeEditStagedUrls()
    isEditing.value = false
    showToast(res.queued ? '已离线暂存修改，联网后自动同步' : '已更新散页手稿')
  } catch (err) {
    editError.value = err instanceof Error ? err.message : '保存失败'
  } finally {
    isSaving.value = false
  }
}

async function togglePrivacy() {
  if (!entry.value) return
  const target = entry.value
  try {
    const nextPrivate = !target.is_private
    const res = await saveEntryOfflineAware({
      editingId: target.id,
      updatePayload: { is_private: nextPrivate },
    })
    showToast(
      res.queued
        ? '已离线修改隐私状态，联网后自动同步'
        : res.entry.is_private
          ? '已设为仅自己可见（私密）'
          : '已设为公开可见',
    )
  } catch (err) {
    showToast(err instanceof Error ? err.message : '切换隐私失败', true)
  }
}

async function copyMarkdown() {
  if (!entry.value) return
  const e = entry.value
  const lines: string[] = []
  const t = deriveDisplayTitle(e)
  if (t) lines.push(`# ${t}`, '')
  if (e.content.trim()) lines.push(e.content.trim(), '')
  lines.push(`> ${parseOccurredDate(e.occurred_at).dotDateTime}${e.location ? ` · ${e.location}` : ''}`)
  await navigator.clipboard.writeText(lines.join('\n'))
  showToast('已拷贝 Markdown 至剪贴板')
}

function askDelete() {
  if (!entry.value) return
  const target = entry.value
  appStore.confirmRequest = {
    title: '删除这篇散页？',
    message: `删除后「${deriveDisplayTitle(target)}」将从时间流中移除（关联账目不会被删除）。`,
    confirmText: '确认删除',
    danger: true,
    onConfirm: async () => {
      const res = await deleteEntryOfflineAware(target)
      showToast(res.queued ? '已离线删除，联网后自动同步' : '已删除散页手稿')
    },
  }
}

function tileSpanClass(total: number, index: number): string {
  if (total === 1) return 'max-h-[520px] flex justify-start bg-transparent border-0'
  if (total === 3) {
    return index === 0 ? 'col-span-2 row-span-2 aspect-[4/3]' : 'aspect-[4/3]'
  }
  if (total <= 4) return 'aspect-[4/3]'
  return 'aspect-square'
}
</script>

<template>
  <div
    class="h-full flex flex-col bg-[var(--paper)] min-w-0"
    @dragover.prevent="isDragOver = isEditing"
    @dragleave="isDragOver = false"
    @drop.prevent="handleDrop"
  >
    <div
      v-if="!entry"
      data-tauri-drag-region
      class="tauri-drag flex-1 flex flex-col items-center justify-center text-center px-8 gap-3 text-[var(--ink-muted)]"
    >
      <BookOpen class="w-9 h-9 opacity-50" />
      <div class="font-serif-editorial text-[18px] text-[var(--ink-secondary)]">
        从左侧挑选一篇散页
      </div>
      <p class="text-[12.5px]">支持 ↑ / ↓ 翻阅，⌘E 原地编辑，⌘N 写新散页</p>
      <button
        type="button"
        class="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--accent-warm)] text-white text-[13px] font-medium cursor-pointer hover:opacity-92"
        @click="appStore.showNewEntryModal = true"
      >
        <Plus class="w-4 h-4" />
        <span>写新散页</span>
      </button>
    </div>

    <!-- 原地编辑态 -->
    <template v-else-if="isEditing">
      <div
        data-tauri-drag-region
        class="tauri-drag h-12 shrink-0 px-7 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3"
      >
        <span class="text-[12.5px] font-medium text-[var(--ink-secondary)]">正在原地编辑手稿</span>

        <div class="flex items-center gap-2">
          <button
            type="button"
            class="px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] text-[12px] text-[var(--ink-secondary)] hover:bg-[var(--paper-subtle)] cursor-pointer"
            @click="requestCancelEdit"
          >
            取消
          </button>
          <button
            type="button"
            :disabled="isSaving || isUploading"
            class="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[var(--accent-warm)] text-white text-[12px] font-medium hover:opacity-92 disabled:opacity-50 cursor-pointer"
            @click="saveEdit"
          >
            <Check class="w-3.5 h-3.5" />
            <span>{{ isSaving ? '保存中…' : '保存修改' }}</span>
          </button>
        </div>
      </div>

      <div
        class="flex-1 overflow-y-auto paper-scroll px-10 py-7"
        :class="{ 'ring-2 ring-inset ring-[var(--accent-warm)]/60 bg-[var(--accent-warm-soft)]/25': isDragOver }"
        @paste="handlePaste"
        @keydown.meta.s.prevent="saveEdit"
        @keydown.ctrl.s.prevent="saveEdit"
        @keydown.meta.enter.prevent="saveEdit"
        @keydown.ctrl.enter.prevent="saveEdit"
        @keydown.esc.stop="requestCancelEdit"
      >
        <div class="max-w-[680px] mx-auto flex flex-col gap-5">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex flex-wrap items-center gap-1.5">
              <button
                v-for="cat in ALL_ENTRY_CATEGORIES"
                :key="cat.id"
                type="button"
                class="px-2.5 py-1 rounded-full text-[12px] border transition-colors cursor-pointer"
                :class="
                  editCategory === cat.id
                    ? 'bg-[var(--accent-warm-soft)] border-[var(--accent-warm)]/40 text-[var(--accent-warm)] font-medium'
                    : 'bg-[var(--paper-subtle)] border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                "
                @click="editCategory = cat.id"
              >
                {{ cat.label }}
              </button>
            </div>

            <label class="inline-flex items-center gap-1.5 text-[12px] text-[var(--ink-secondary)] cursor-pointer">
              <input v-model="editIsPrivate" type="checkbox" class="rounded" />
              <Lock v-if="editIsPrivate" class="w-3.5 h-3.5 text-[var(--accent-warm)]" />
              <span>仅自己可见</span>
            </label>
          </div>

          <div class="flex flex-wrap items-center gap-3">
            <input
              v-model="editOccurredLocal"
              type="datetime-local"
              aria-label="发生时刻"
              class="px-2.5 py-1.5 rounded-lg bg-[var(--paper-subtle)] border border-[var(--border-subtle)] text-[12px] font-mono-tabular text-[var(--ink-primary)]"
              @input="editOccurredTouched = true"
            />
            <div class="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--paper-subtle)] border border-[var(--border-subtle)] focus-within:border-[var(--accent-warm)]/55 focus-within:ring-2 focus-within:ring-[var(--accent-warm-soft)] transition-all">
              <MapPin class="w-3.5 h-3.5 text-[var(--ink-muted)]" />
              <input
                v-model="editLocation"
                type="text"
                placeholder="地点（可选）"
                aria-label="地点"
                class="bg-transparent text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] w-44 focus-visible:shadow-none focus-visible:border-transparent focus-visible:outline-none"
              />
            </div>
            <button
              v-if="exifCoords"
              type="button"
              :disabled="isGeocoding"
              class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--paper-subtle)] border border-[var(--border-subtle)] hover:border-[var(--border-divider)] text-[11.5px] text-[var(--ink-secondary)] cursor-pointer disabled:opacity-50"
              @click="resolveEditExifLocation"
            >
              <Navigation class="w-3 h-3 text-[var(--accent-warm)]" />
              <span>{{ isGeocoding ? '解析中…' : '从照片 GPS 解析地点' }}</span>
            </button>
          </div>

          <input
            v-model="editTitle"
            type="text"
            placeholder="标题（可留空，自动取正文首行）"
            aria-label="标题"
            class="w-full bg-transparent font-serif-editorial text-[28px] font-semibold text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)]/60 border-b border-[var(--border-subtle)] focus-visible:shadow-none focus-visible:outline-none focus-visible:border-b-[var(--accent-warm)]/60 pb-2"
          />

          <textarea
            ref="textareaRef"
            v-model="editContent"
            rows="10"
            placeholder="写下此刻的想法… 支持直接 ⌘V 粘贴或拖拽图片"
            aria-label="正文"
            class="w-full bg-transparent text-[15.5px] leading-[1.9] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)]/60 resize-y min-h-[220px] focus-visible:shadow-none focus-visible:border-transparent focus-visible:outline-none"
          />

          <div class="p-3.5 rounded-2xl bg-[var(--paper-subtle)]/70 border border-[var(--border-subtle)] flex flex-col gap-3">
            <div class="flex items-center justify-between">
              <span class="text-[12px] font-medium text-[var(--ink-secondary)]">
                相纸与配图（{{ editAttachments.length + stagedPhotos.length }}）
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
                  class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--paper-elevated)] border border-[var(--border-subtle)] text-[12px] text-[var(--ink-primary)] hover:border-[var(--border-divider)] cursor-pointer"
                  @click="fileInputRef?.click()"
                >
                  <ImagePlus class="w-3.5 h-3.5 text-[var(--accent-warm)]" />
                  <span>{{ isUploading ? '上传中…' : '添加照片' }}</span>
                </button>
              </div>
            </div>

            <div v-if="editAttachments.length > 0 || stagedPhotos.length > 0" class="grid grid-cols-4 gap-2.5">
              <div
                v-for="(att, idx) in editAttachments"
                :key="att.id"
                class="relative aspect-square rounded-xl overflow-hidden bg-[var(--paper)] border border-[var(--border-subtle)] group"
              >
                <img
                  :src="mediaUrl(att.thumbnail_url || att.url)"
                  :alt="att.original_filename"
                  class="w-full h-full object-cover"
                />
                <button
                  type="button"
                  class="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/65 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                  aria-label="移除照片"
                  @click="removeEditAttachment(idx)"
                >
                  <X class="w-3.5 h-3.5" />
                </button>
              </div>
              <div
                v-for="(staged, idx) in stagedPhotos"
                :key="staged.id"
                class="relative aspect-square rounded-xl overflow-hidden bg-[var(--paper)] border border-dashed border-[var(--accent-warm)]/60 group"
              >
                <img
                  :src="staged.previewUrl"
                  :alt="staged.file.name"
                  class="w-full h-full object-cover opacity-85"
                />
                <span class="absolute bottom-1 left-1 px-1 py-0.2 rounded bg-black/65 text-[9.5px] text-white">待同步</span>
                <button
                  type="button"
                  class="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/65 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                  aria-label="移除待传照片"
                  @click="removeStagedPhoto(idx)"
                >
                  <X class="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          <p v-if="editError" class="text-[12px] text-[var(--accent-warm)] bg-[var(--accent-warm-soft)] px-3 py-2 rounded-lg">
            {{ editError }}
          </p>
        </div>
      </div>
    </template>

    <!-- Monograph 杂志纯净阅读画布 -->
    <template v-else>
      <div
        data-tauri-drag-region
        class="tauri-drag h-12 shrink-0 px-7 flex items-center justify-between gap-3"
      >
        <div class="flex items-center gap-2">
          <span
            class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium"
            :style="{
              color: entryAccentVar(entry),
              backgroundColor: 'color-mix(in srgb, ' + entryAccentVar(entry) + ' 11%, transparent)',
            }"
          >
            {{ entryBadgeLabel(entry) }}
          </span>

          <span
            v-if="entry.is_private"
            class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11.5px] font-medium text-[var(--accent-warm)] bg-[var(--accent-warm-soft)]"
          >
            <Lock class="w-3 h-3" />
            <span>私密</span>
          </span>

          <button
            v-if="syncedToVesperSpace && !entry.is_private"
            type="button"
            class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-[var(--paper-subtle)] border border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:border-[var(--accent-warm)]/40 hover:text-[var(--accent-warm)] transition-colors cursor-pointer"
            title="在 Vesper Space 独立影像展馆查看"
            @click="openExternalUrl(VESPER_SPACE_URL)"
          >
            <span>Vesper Space</span>
            <ExternalLink class="w-2.5 h-2.5" />
          </button>
        </div>

        <div class="flex items-center gap-1">
          <button
            type="button"
            class="reader-icon-btn"
            title="原地编辑散页 (⌘E)"
            aria-label="原地编辑散页"
            @click="startEdit"
          >
            <Edit3 class="w-4 h-4" />
          </button>

          <button
            type="button"
            class="reader-icon-btn"
            :class="entry.is_private ? 'text-[var(--accent-warm)]' : ''"
            :title="entry.is_private ? '设为公开可见' : '设为仅自己可见'"
            :aria-label="entry.is_private ? '设为公开可见' : '设为仅自己可见'"
            @click="togglePrivacy"
          >
            <LockOpen v-if="entry.is_private" class="w-4 h-4" />
            <Lock v-else class="w-4 h-4" />
          </button>

          <button
            type="button"
            class="reader-icon-btn"
            title="拷贝 Markdown"
            aria-label="拷贝 Markdown"
            @click="copyMarkdown"
          >
            <Copy class="w-4 h-4" />
          </button>

          <button
            type="button"
            class="reader-icon-btn text-[var(--accent-warm)] hover:bg-[var(--accent-warm-soft)]"
            title="删除散页"
            aria-label="删除散页"
            @click="askDelete"
          >
            <Trash2 class="w-4 h-4" />
          </button>

          <span class="w-px h-4 bg-[var(--border-subtle)] mx-1.5" />

          <button
            type="button"
            class="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[var(--accent-warm)] text-white text-[12px] font-medium hover:opacity-92 active:scale-[0.98] transition-all cursor-pointer"
            title="写新散页 (⌘N)"
            @click="appStore.showNewEntryModal = true"
          >
            <Plus class="w-3.5 h-3.5" />
            <span>写散页</span>
          </button>
        </div>
      </div>

      <article class="relative flex-1 overflow-y-auto paper-scroll px-10 py-6">
        <div class="reader-scroll-progress" aria-hidden="true" />
        <Transition name="monograph-fade" mode="out-in">
          <div :key="entry.id" class="max-w-[680px] mx-auto flex flex-col gap-5 pb-10">
            <!-- 日期、地点与阅读节奏 Kicker -->
            <div class="flex flex-wrap items-center gap-2 text-[11.5px] font-mono-tabular tracking-wide text-[var(--ink-muted)]">
              <time :datetime="entry.occurred_at">
                {{ parseOccurredDate(entry.occurred_at).dotDateTime }}
              </time>
              <span>·</span>
              <span>{{ formatEditorialDateBadge(entry.occurred_at).weekday }}</span>
              <span v-if="entry.location?.trim()" class="font-sans">· {{ entry.location.trim() }}</span>
              <template v-if="readingStats && readingStats.charCount > 0">
                <span>·</span>
                <span>{{ readingStats.charCount }} 字 · 约 {{ readingStats.readingMinutes }} 分钟</span>
              </template>
            </div>

            <button
              v-if="entry.wish"
              type="button"
              class="self-start inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--paper-subtle)] border border-[var(--border-subtle)] text-[11.5px] text-[var(--ink-secondary)] hover:border-[var(--border-divider)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
              @click="
                selectSpace('wishlist');
                appStore.searchQuery = entry.wish.title;
              "
            >
              <span>关联心愿 · {{ entry.wish.actual_title || entry.wish.title }}</span>
            </button>

            <h2
              v-if="hasDistinctTitle(entry)"
              class="selectable-text font-serif-editorial text-[30px] font-semibold tracking-tight text-[var(--ink-primary)] leading-[1.25]"
            >
              {{ entry.title }}
            </h2>

            <div
              v-if="entry.content.trim()"
              class="selectable-text editorial-markdown text-[15.5px] leading-[1.9] text-[var(--ink-primary)] break-words"
              v-html="renderedMarkdown"
            />

            <!-- 非对称杂志级相册排版 -->
            <div
              v-if="entry.attachments.length > 0"
              class="grid gap-2.5 pt-2"
              :class="photoGridClass"
            >
              <button
                v-for="(att, idx) in entry.attachments"
                :key="att.id"
                type="button"
                class="group relative overflow-hidden rounded-2xl transition-all cursor-zoom-in"
                :class="[
                  tileSpanClass(entry.attachments.length, idx),
                  entry.attachments.length > 1
                    ? 'bg-[var(--paper-subtle)] border border-[var(--border-subtle)] hover:border-[var(--accent-warm)]/45'
                    : '',
                ]"
                @click="appStore.lightboxState = { attachments: entry.attachments, index: idx }"
              >
                <img
                  :src="mediaUrl(att.thumbnail_url || att.url)"
                  :alt="att.original_filename || deriveDisplayTitle(entry)"
                  loading="lazy"
                  :class="
                    entry.attachments.length === 1
                      ? 'max-h-[520px] w-auto max-w-full rounded-2xl border border-[var(--border-subtle)] object-contain transition-transform duration-300 group-hover:scale-[1.01]'
                      : 'w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300'
                  "
                />
              </button>
            </div>
          </div>
        </Transition>
      </article>
    </template>
  </div>
</template>

<style scoped>
@reference "../styles/main.css";

.reader-icon-btn {
  @apply p-1.5 rounded-lg text-[var(--ink-secondary)] hover:bg-[var(--paper-subtle)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer;
}

.editorial-markdown :deep(p) {
  @apply my-3 first:mt-0 last:mb-0;
}
.editorial-markdown :deep(h1),
.editorial-markdown :deep(h2),
.editorial-markdown :deep(h3) {
  @apply font-serif-editorial font-semibold text-[var(--ink-primary)] mt-5 mb-2 first:mt-0;
}
.editorial-markdown :deep(h1) {
  @apply text-[22px];
}
.editorial-markdown :deep(h2) {
  @apply text-[19px];
}
.editorial-markdown :deep(h3) {
  @apply text-[16.5px];
}
.editorial-markdown :deep(blockquote) {
  @apply my-3 pl-4 border-l-2 border-[var(--accent-warm)]/45 text-[var(--ink-secondary)] italic;
}
.editorial-markdown :deep(ul),
.editorial-markdown :deep(ol) {
  @apply my-3 pl-6 flex flex-col gap-1;
}
.editorial-markdown :deep(ul) {
  @apply list-disc;
}
.editorial-markdown :deep(ol) {
  @apply list-decimal;
}
.editorial-markdown :deep(code) {
  @apply px-1.5 py-0.5 rounded bg-[var(--paper-subtle)] font-mono-tabular text-[13.5px];
}
.editorial-markdown :deep(pre) {
  @apply my-3 p-3.5 rounded-xl bg-[var(--paper-subtle)] border border-[var(--border-subtle)] overflow-x-auto text-[13px];
}
.editorial-markdown :deep(a) {
  @apply text-[var(--accent-warm)] underline underline-offset-2;
}
</style>
