<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import {
  Check,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Globe,
  Keyboard,
  Laptop,
  LogOut,
  MapPin,
  Monitor,
  Moon,
  RefreshCw,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  X,
} from 'lucide-vue-next'
import { api, isValidHubUrl } from '../services/api'
import {
  checkForAppUpdate,
  copyInstallCommand,
  openReleasePage,
  startInAppUpdate,
  updaterState,
} from '../services/updater'
import {
  appStore,
  logout,
  mediaUrl,
  refreshAll,
  refreshTrustedDevices,
  setHubUrl,
  setThemeMode,
  showToast,
} from '../stores/appStore'
import type { ThemeMode, TrustedDevice } from '../types/api'
import { parseOccurredDate } from '../utils/format'

const draftHubUrl = ref(appStore.hubUrl)
const profileName = ref(appStore.profile.name)
const profileCity = ref(appStore.profile.current_city || appStore.profile.location)
const profileMotto = ref(appStore.profile.motto)
const profileBio = ref(appStore.profile.bio)
const profileDirty = ref(false)
const savingProfile = ref(false)
const isTauriEnv = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
const closeToTray = ref(true)
const globalShortcutEnabled = ref(true)
const savingDesktopPref = ref(false)
const editingDeviceId = ref<string | null>(null)
const editingDeviceName = ref('')
const renamingDeviceId = ref<string | null>(null)

watch(
  () => appStore.hubUrl,
  (url) => {
    draftHubUrl.value = url
  },
)

watch(
  () => appStore.profile,
  (prof) => {
    if (profileDirty.value) return
    profileName.value = prof.name ?? ''
    profileCity.value = prof.current_city || prof.location || ''
    profileMotto.value = prof.motto ?? ''
    profileBio.value = prof.bio ?? ''
  },
  { deep: true },
)

async function loadDesktopPrefs() {
  if (!isTauriEnv) return
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    const prefs = await invoke<{ close_to_tray: boolean; global_shortcut_enabled: boolean }>('get_desktop_prefs')
    closeToTray.value = prefs.close_to_tray
    globalShortcutEnabled.value = prefs.global_shortcut_enabled
  } catch {
    // ignore outside desktop host
  }
}

async function toggleCloseToTray(next: boolean) {
  if (!isTauriEnv || savingDesktopPref.value) return
  savingDesktopPref.value = true
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    const prefs = await invoke<{ close_to_tray: boolean; global_shortcut_enabled: boolean }>('set_close_to_tray', {
      enabled: next,
    })
    closeToTray.value = prefs.close_to_tray
    showToast(prefs.close_to_tray ? '关闭主窗口将最小化到菜单栏' : '关闭主窗口将直接退出')
  } catch (err) {
    showToast(err instanceof Error ? err.message : '更新桌面偏好失败', true)
  } finally {
    savingDesktopPref.value = false
  }
}

async function toggleGlobalShortcut(next: boolean) {
  if (!isTauriEnv || savingDesktopPref.value) return
  savingDesktopPref.value = true
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    const prefs = await invoke<{ close_to_tray: boolean; global_shortcut_enabled: boolean }>(
      'set_global_shortcut_enabled',
      { enabled: next },
    )
    globalShortcutEnabled.value = prefs.global_shortcut_enabled
    showToast(prefs.global_shortcut_enabled ? '已启用全局速记快捷键 ⌘⇧L' : '已停用全局速记快捷键')
  } catch (err) {
    showToast(err instanceof Error ? err.message : '更新快捷键设置失败', true)
  } finally {
    savingDesktopPref.value = false
  }
}

function startRenameDevice(dev: TrustedDevice) {
  editingDeviceId.value = dev.device_id
  editingDeviceName.value = dev.name
}

function cancelRenameDevice() {
  editingDeviceId.value = null
  editingDeviceName.value = ''
}

async function submitDeviceRename(dev: TrustedDevice) {
  const nextName = editingDeviceName.value.trim()
  if (!nextName || nextName === dev.name || renamingDeviceId.value) {
    cancelRenameDevice()
    return
  }
  renamingDeviceId.value = dev.device_id
  try {
    const updated = await api.updateDeviceName(dev.device_id, nextName)
    appStore.trustedDevices = appStore.trustedDevices.map((item) =>
      item.device_id === dev.device_id ? { ...item, name: updated.name } : item,
    )
    cancelRenameDevice()
    showToast('设备名称已更新')
  } catch (err) {
    showToast(err instanceof Error ? err.message : '重命名设备失败', true)
  } finally {
    renamingDeviceId.value = null
  }
}

onMounted(() => {
  void refreshTrustedDevices()
  void loadDesktopPrefs()
})

const hubHostLabel = computed(() => {
  try {
    return new URL(appStore.hubUrl).host || appStore.hubUrl
  } catch {
    return appStore.hubUrl
  }
})

const avatarInitial = computed(() => {
  const name = (profileName.value || appStore.accountName || '散').trim()
  return name.slice(0, 1) || '散'
})

const accountDisplayName = computed(
  () => appStore.profile.name || appStore.accountName || appStore.accountEmail || '已配对主理人',
)

function deviceMeta(dev: TrustedDevice): { icon: typeof Laptop; label: string } {
  const plat = (dev.platform || '').toLowerCase()
  const name = (dev.name || '').toLowerCase()
  if (plat.includes('mac') || plat.includes('desktop') || name.includes('mac')) {
    return { icon: Laptop, label: 'macOS 桌面端' }
  }
  if (plat === 'web' || name.includes('web') || name.includes('chrome') || name.includes('safari')) {
    return { icon: Globe, label: 'Web 浏览器' }
  }
  if (
    plat.includes('android') ||
    plat.includes('ios') ||
    plat === 'device' ||
    plat.includes('mobile') ||
    /iphone|ipad|iqoo|pixel|android|xiaomi|huawei|oppo|vivo/.test(name)
  ) {
    return { icon: Smartphone, label: '移动设备' }
  }
  return { icon: Monitor, label: dev.platform || '授信终端' }
}

async function saveHub() {
  if (!isValidHubUrl(draftHubUrl.value)) {
    showToast('服务器地址必须以 http:// 或 https:// 开头', true)
    return
  }
  await setHubUrl(draftHubUrl.value)
}

async function saveProfile() {
  savingProfile.value = true
  try {
    appStore.profile = await api.updateCuratorProfile({
      name: profileName.value.trim(),
      current_city: profileCity.value.trim(),
      motto: profileMotto.value.trim(),
      bio: profileBio.value.trim(),
    })
    profileDirty.value = false
    showToast('主理人档案已更新')
  } catch (err) {
    showToast(err instanceof Error ? err.message : '保存档案失败', true)
  } finally {
    savingProfile.value = false
  }
}

function revokeDevice(id: string, name: string) {
  appStore.confirmRequest = {
    title: '吊销设备会话？',
    message: `吊销后「${name}」需要重新通过 Vesper Auth 登录才能访问中枢。`,
    confirmText: '确认吊销',
    danger: true,
    onConfirm: async () => {
      await api.revokeDevice(id)
      showToast('已吊销该设备访问权')
      await refreshTrustedDevices()
    },
  }
}

function confirmLogout() {
  appStore.confirmRequest = {
    title: '退出当前账号？',
    message: '退出后将清除本机访问令牌并返回登录门禁页。',
    confirmText: '退出登录',
    danger: true,
    onConfirm: async () => {
      await logout()
    },
  }
}

const shortcutItems = [
  { key: '⌘ K', desc: '全库搜索' },
  { key: '⌘ N', desc: '快速新建' },
  { key: '⌘ 1–4', desc: '切换空间' },
  { key: '⌘ \\', desc: '收起侧栏' },
  { key: '⌘ E', desc: '原地编辑' },
  { key: '⌘ F', desc: '页内筛选' },
  { key: '⌘ R', desc: '立即同步' },
  { key: '↑ / ↓', desc: '翻阅手稿' },
]
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col bg-[var(--paper)]">
    <!-- 顶部工作室抬头 -->
    <header
      data-tauri-drag-region
      class="tauri-drag shrink-0 px-8 pt-5 pb-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-4"
      :class="appStore.sidebarCollapsed ? 'pl-[112px]' : ''"
    >
      <div class="flex items-baseline gap-3">
        <h1 class="font-serif-editorial text-[24px] font-semibold tracking-tight text-[var(--ink-primary)]">
          偏好与连接
        </h1>
        <span class="text-[12px] text-[var(--ink-muted)]">工作台材质、主理人档案与中枢设备</span>
      </div>

      <div class="flex items-center gap-2">
        <span class="inline-flex items-center gap-2 px-3 h-8 rounded-xl bg-[var(--paper-subtle)] border border-[var(--border-subtle)] font-mono-tabular text-[11.5px] text-[var(--ink-secondary)]">
          <span
            class="w-2 h-2 rounded-full shrink-0"
            :class="appStore.isLoading ? 'bg-[var(--accent-warm)] animate-pulse' : 'bg-[var(--accent-moss)]'"
          />
          <span>{{ hubHostLabel }}</span>
        </span>

        <button
          type="button"
          class="inline-flex items-center gap-1.5 px-3 h-8 rounded-xl bg-[var(--paper-subtle)] hover:bg-[var(--paper-elevated)] border border-[var(--border-subtle)] text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
          @click="refreshAll(false)"
        >
          <RefreshCw class="w-3.5 h-3.5" :class="{ 'animate-spin text-[var(--accent-warm)]': appStore.isLoading }" />
          <span>立即同步</span>
        </button>
      </div>
    </header>

    <!-- 12 栏双翼 Bento 设置面板 -->
    <div class="flex-1 min-h-0 overflow-y-auto paper-scroll px-8 py-6">
      <div class="bento-container max-w-[1080px] mx-auto pb-10">
        <div class="bento-split-grid items-start">
          <!-- 左翼 7/12：主理人档案 + 中枢与设备 -->
          <div class="bento-col-7 flex flex-col gap-4 stagger-grid">
            <!-- 主理人档案 -->
            <section class="settings-card">
              <div class="flex items-center justify-between gap-3">
                <div class="flex items-center gap-3.5 min-w-0">
                  <div class="w-11 h-11 rounded-2xl overflow-hidden shrink-0 border border-[var(--border-subtle)] bg-[var(--accent-warm-soft)] flex items-center justify-center">
                    <img
                      v-if="appStore.profile.avatar_url"
                      :src="mediaUrl(appStore.profile.avatar_url)"
                      alt="主理人头像"
                      class="w-full h-full object-cover"
                    />
                    <span v-else class="font-serif-editorial text-[19px] font-semibold text-[var(--accent-warm)]">
                      {{ avatarInitial }}
                    </span>
                  </div>
                  <div class="min-w-0">
                    <div class="flex items-center gap-2">
                      <h2 class="settings-title truncate">{{ profileName || '主理人档案' }}</h2>
                      <span
                        v-if="profileCity"
                        class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--paper-subtle)] text-[11px] text-[var(--ink-secondary)] shrink-0"
                      >
                        <MapPin class="w-3 h-3 text-[var(--accent-warm)]" />
                        <span>{{ profileCity }}</span>
                      </span>
                    </div>
                    <p class="text-[11.5px] text-[var(--ink-muted)] truncate mt-0.5">
                      {{ profileMotto || '在桌面与全端档案中同步展示' }}
                    </p>
                  </div>
                </div>

                <span
                  class="text-[11px] px-2 py-0.5 rounded-full shrink-0"
                  :class="
                    profileDirty
                      ? 'bg-[var(--accent-warm-soft)] text-[var(--accent-warm)] font-medium'
                      : 'text-[var(--ink-muted)]'
                  "
                >
                  {{ profileDirty ? '未保存更改' : '全端已同步' }}
                </span>
              </div>

              <div class="grid grid-cols-2 gap-3 pt-1">
                <label class="flex flex-col gap-1.5 text-[12px] text-[var(--ink-secondary)]">
                  <span>称呼</span>
                  <input v-model="profileName" type="text" class="settings-input" @input="profileDirty = true" />
                </label>
                <label class="flex flex-col gap-1.5 text-[12px] text-[var(--ink-secondary)]">
                  <span>当前常驻城市</span>
                  <input v-model="profileCity" type="text" class="settings-input" @input="profileDirty = true" />
                </label>
              </div>

              <label class="flex flex-col gap-1.5 text-[12px] text-[var(--ink-secondary)]">
                <span>一句话座右铭</span>
                <input v-model="profileMotto" type="text" class="settings-input" @input="profileDirty = true" />
              </label>

              <label class="flex flex-col gap-1.5 text-[12px] text-[var(--ink-secondary)]">
                <span>个人简介</span>
                <textarea
                  v-model="profileBio"
                  rows="3"
                  placeholder="写几句关于自己的介绍…"
                  class="settings-input resize-none leading-relaxed"
                  @input="profileDirty = true"
                />
              </label>

              <div class="flex items-center justify-end pt-0.5">
                <button
                  type="button"
                  :disabled="savingProfile"
                  class="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-[12.5px] font-medium transition-all cursor-pointer disabled:opacity-50"
                  :class="
                    profileDirty
                      ? 'bg-[var(--accent-warm)] text-white shadow-xs hover:opacity-92'
                      : 'bg-[var(--paper-subtle)] border border-[var(--border-subtle)] text-[var(--ink-primary)] hover:border-[var(--border-divider)]'
                  "
                  @click="saveProfile"
                >
                  <Check class="w-3.5 h-3.5" />
                  <span>{{ savingProfile ? '保存中…' : '保存档案' }}</span>
                </button>
              </div>
            </section>

            <!-- 同步中枢与授信设备 -->
            <section class="settings-card">
              <div class="flex items-center justify-between">
                <h2 class="settings-title flex items-center gap-2">
                  <Laptop class="w-4 h-4 text-[var(--accent-moss)]" />
                  <span>同步中枢与授信设备</span>
                  <span class="font-mono-tabular text-[11px] font-normal px-1.5 py-0.5 rounded-full bg-[var(--paper-subtle)] text-[var(--ink-muted)]">
                    {{ appStore.trustedDevices.length }} 台
                  </span>
                </h2>
                <button
                  type="button"
                  class="inline-flex items-center gap-1 text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer"
                  @click="refreshTrustedDevices"
                >
                  <RefreshCw class="w-3.5 h-3.5" />
                  <span>刷新列表</span>
                </button>
              </div>

              <form class="flex items-center gap-2" @submit.prevent="saveHub">
                <input
                  v-model="draftHubUrl"
                  type="url"
                  class="settings-input flex-1 font-mono-tabular"
                  aria-label="中枢地址"
                />
                <button
                  type="submit"
                  class="px-3.5 h-9 rounded-xl border border-[var(--border-subtle)] bg-[var(--paper-subtle)] text-[12.5px] hover:border-[var(--border-divider)] hover:bg-[var(--paper)] transition-colors cursor-pointer shrink-0"
                >
                  切换地址
                </button>
              </form>

              <div class="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] overflow-hidden">
                <div
                  v-for="dev in appStore.trustedDevices"
                  :key="dev.device_id"
                  class="px-3.5 py-2.5 bg-[var(--paper)]/55 hover:bg-[var(--paper-subtle)]/55 transition-colors flex items-center justify-between gap-3"
                >
                  <div class="flex items-center gap-3 min-w-0">
                    <span
                      class="w-8 h-8 rounded-xl shrink-0 flex items-center justify-center border"
                      :class="
                        dev.is_current || dev.device_id === appStore.deviceId
                          ? 'bg-[var(--accent-moss-soft)] border-[var(--accent-moss)]/30 text-[var(--accent-moss)]'
                          : 'bg-[var(--paper-subtle)] border-[var(--border-subtle)] text-[var(--ink-secondary)]'
                      "
                    >
                      <component :is="deviceMeta(dev).icon" class="w-4 h-4" />
                    </span>

                    <div class="min-w-0 flex-1">
                      <form
                        v-if="editingDeviceId === dev.device_id"
                        class="flex items-center gap-1.5"
                        @submit.prevent="submitDeviceRename(dev)"
                      >
                        <input
                          v-model="editingDeviceName"
                          type="text"
                          maxlength="48"
                          class="h-7 px-2 rounded-lg border border-[var(--border-divider)] bg-[var(--paper)] text-[12.5px] text-[var(--ink-primary)] min-w-0 flex-1"
                          aria-label="新设备名称"
                          @keydown.esc.prevent="cancelRenameDevice"
                        />
                        <button
                          type="submit"
                          :disabled="renamingDeviceId === dev.device_id"
                          class="p-1 rounded-md text-[var(--accent-moss)] hover:bg-[var(--accent-moss-soft)] cursor-pointer shrink-0"
                          aria-label="保存设备名称"
                        >
                          <Check class="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          class="p-1 rounded-md text-[var(--ink-muted)] hover:bg-[var(--paper)] cursor-pointer shrink-0"
                          aria-label="取消重命名"
                          @click="cancelRenameDevice"
                        >
                          <X class="w-3.5 h-3.5" />
                        </button>
                      </form>
                      <div v-else class="flex items-center gap-2 text-[13px] font-medium">
                        <span class="truncate text-[var(--ink-primary)]">{{ dev.name }}</span>
                        <span
                          v-if="dev.is_current || dev.device_id === appStore.deviceId"
                          class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[var(--accent-moss-soft)] text-[var(--accent-moss)] text-[10.5px] font-medium shrink-0"
                        >
                          <span class="w-1.5 h-1.5 rounded-full bg-[var(--accent-moss)]" />
                          <span>当前设备</span>
                        </span>
                      </div>
                      <div class="text-[11px] font-mono-tabular text-[var(--ink-muted)] mt-0.5">
                        {{ deviceMeta(dev).label }} · 最近活跃 {{ parseOccurredDate(dev.last_active_at).dotDateTime || dev.last_active_at }}
                      </div>
                    </div>
                  </div>

                  <div class="flex items-center gap-1 shrink-0">
                    <button
                      v-if="editingDeviceId !== dev.device_id"
                      type="button"
                      class="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--paper)] transition-colors cursor-pointer"
                      title="重命名设备"
                      aria-label="重命名设备"
                      @click="startRenameDevice(dev)"
                    >
                      <Edit3 class="w-3.5 h-3.5" />
                    </button>
                    <button
                      v-if="!dev.is_current && dev.device_id !== appStore.deviceId"
                      type="button"
                      class="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-[var(--accent-warm)] hover:bg-[var(--accent-warm-soft)] transition-colors cursor-pointer shrink-0"
                      title="吊销设备访问权"
                      aria-label="吊销设备"
                      @click="revokeDevice(dev.device_id, dev.name)"
                    >
                      <Trash2 class="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div v-if="appStore.trustedDevices.length === 0" class="px-3.5 py-5 text-center text-[12px] text-[var(--ink-muted)]">
                  暂无授信设备记录
                </div>
              </div>

              <div class="pt-2 flex items-center justify-between border-t border-[var(--border-subtle)]">
                <div class="text-[12px] text-[var(--ink-muted)]">
                  当前登录：<span class="text-[var(--ink-primary)] font-medium">{{ accountDisplayName }}</span>
                </div>
                <button
                  type="button"
                  class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--accent-warm-soft)] text-[var(--accent-warm)] text-[12px] font-medium hover:opacity-90 cursor-pointer"
                  @click="confirmLogout"
                >
                  <LogOut class="w-3.5 h-3.5" />
                  <span>退出账号登录</span>
                </button>
              </div>
            </section>
          </div>

          <!-- 右翼 5/12：外观微缩窗预览 + 版本更新 + 快捷键速查 -->
          <div class="bento-col-5 flex flex-col gap-4 stagger-grid">
            <!-- 外观主题：微缩双态桌面窗口色板 -->
            <section class="settings-card">
              <h2 class="settings-title">外观与材质</h2>
              <div class="grid grid-cols-3 gap-2.5">
                <button
                  v-for="item in [
                    { id: 'system', label: '跟随系统', desc: '自动适配', icon: Monitor },
                    { id: 'light', label: '暖色棉纸', desc: '日间阅读', icon: Sun },
                    { id: 'dark', label: '暗房安全灯', desc: '夜间暗室', icon: Moon },
                  ] as { id: ThemeMode; label: string; desc: string; icon: typeof Monitor }[]"
                  :key="item.id"
                  type="button"
                  class="p-2 rounded-2xl border text-left transition-all cursor-pointer flex flex-col gap-2"
                  :class="
                    appStore.themeMode === item.id
                      ? 'bg-[var(--accent-warm-soft)]/50 border-[var(--accent-warm)]/45 shadow-xs'
                      : 'bg-[var(--paper-subtle)]/65 border-[var(--border-subtle)] hover:border-[var(--border-divider)]'
                  "
                  @click="setThemeMode(item.id)"
                >
                  <!-- 微缩窗口预览 -->
                  <div
                    v-if="item.id === 'light'"
                    class="h-12 w-full rounded-lg border border-black/10 bg-[#FAF8F4] flex overflow-hidden"
                  >
                    <div class="w-5 h-full bg-[#EFECE6] border-r border-black/5 p-1 flex flex-col gap-1">
                      <div class="flex gap-0.5">
                        <span class="w-1 h-1 rounded-full bg-[#E66A5A]" />
                        <span class="w-1 h-1 rounded-full bg-[#E8B24D]" />
                      </div>
                      <span class="h-1 w-full rounded-full bg-black/15 mt-0.5" />
                      <span class="h-1 w-2/3 rounded-full bg-black/10" />
                    </div>
                    <div class="flex-1 p-1.5 flex flex-col justify-center gap-1">
                      <span class="h-1.5 w-3/4 rounded-full bg-[#A84B28]" />
                      <span class="h-1 w-1/2 rounded-full bg-[#5C5852]/40" />
                    </div>
                  </div>

                  <div
                    v-else-if="item.id === 'dark'"
                    class="h-12 w-full rounded-lg border border-white/10 bg-[#161513] flex overflow-hidden"
                  >
                    <div class="w-5 h-full bg-[#0D0C0B] border-r border-white/5 p-1 flex flex-col gap-1">
                      <div class="flex gap-0.5">
                        <span class="w-1 h-1 rounded-full bg-[#E66A5A]/80" />
                        <span class="w-1 h-1 rounded-full bg-[#E8B24D]/80" />
                      </div>
                      <span class="h-1 w-full rounded-full bg-white/20 mt-0.5" />
                      <span class="h-1 w-2/3 rounded-full bg-white/10" />
                    </div>
                    <div class="flex-1 p-1.5 flex flex-col justify-center gap-1">
                      <span class="h-1.5 w-3/4 rounded-full bg-[#DD6B4B]" />
                      <span class="h-1 w-1/2 rounded-full bg-[#ABA59B]/45" />
                    </div>
                  </div>

                  <!-- 跟随系统：利落 50/50 双半区对比 -->
                  <div
                    v-else
                    class="h-12 w-full rounded-lg border border-black/12 flex overflow-hidden"
                  >
                    <div class="w-1/2 h-full bg-[#FAF8F4] p-1.5 flex flex-col justify-center gap-1 border-r border-black/15">
                      <span class="h-1.5 w-4/5 rounded-full bg-[#A84B28]" />
                      <span class="h-1 w-3/5 rounded-full bg-[#5C5852]/45" />
                    </div>
                    <div class="w-1/2 h-full bg-[#161513] p-1.5 flex flex-col justify-center gap-1">
                      <span class="h-1.5 w-4/5 rounded-full bg-[#DD6B4B]" />
                      <span class="h-1 w-3/5 rounded-full bg-[#ABA59B]/50" />
                    </div>
                  </div>

                  <div class="flex items-center justify-between gap-1 px-0.5">
                    <div class="min-w-0">
                      <div
                        class="text-[12px] font-medium truncate flex items-center gap-1"
                        :class="appStore.themeMode === item.id ? 'text-[var(--accent-warm)]' : 'text-[var(--ink-primary)]'"
                      >
                        <span>{{ item.label }}</span>
                      </div>
                      <div class="text-[10px] text-[var(--ink-muted)] truncate">{{ item.desc }}</div>
                    </div>
                    <Check v-if="appStore.themeMode === item.id" class="w-3.5 h-3.5 text-[var(--accent-warm)] shrink-0" />
                  </div>
                </button>
              </div>
            </section>

            <!-- 桌面行为 -->
            <section v-if="isTauriEnv" class="settings-card">
              <h2 class="settings-title">桌面行为</h2>
              <div class="flex flex-col gap-3">
                <label class="flex items-center justify-between gap-3 cursor-pointer">
                  <div class="min-w-0">
                    <div class="text-[13px] font-medium text-[var(--ink-primary)]">关闭主窗口时最小化到菜单栏</div>
                    <div class="text-[11px] text-[var(--ink-muted)]">点按红灯或 ⌘W 后保持托盘常驻，随时唤起</div>
                  </div>
                  <input
                    type="checkbox"
                    :checked="closeToTray"
                    :disabled="savingDesktopPref"
                    class="w-4 h-4 accent-[var(--accent-warm)] cursor-pointer shrink-0"
                    @change="toggleCloseToTray(($event.target as HTMLInputElement).checked)"
                  />
                </label>
                <label class="flex items-center justify-between gap-3 cursor-pointer pt-2 border-t border-[var(--border-subtle)]">
                  <div class="min-w-0">
                    <div class="text-[13px] font-medium text-[var(--ink-primary)]">全局速记快捷键 ⌘⇧L</div>
                    <div class="text-[11px] text-[var(--ink-muted)]">在任意桌面应用中快速唤起散页并打开新散页</div>
                  </div>
                  <input
                    type="checkbox"
                    :checked="globalShortcutEnabled"
                    :disabled="savingDesktopPref"
                    class="w-4 h-4 accent-[var(--accent-warm)] cursor-pointer shrink-0"
                    @change="toggleGlobalShortcut(($event.target as HTMLInputElement).checked)"
                  />
                </label>
              </div>
            </section>

            <!-- 版本与更新 -->
            <section class="settings-card">
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <h2 class="settings-title flex items-center gap-2">
                    <Sparkles class="w-4 h-4 text-[var(--accent-warm)]" />
                    <span>版本与更新</span>
                  </h2>
                  <span class="px-2 py-0.5 rounded-full text-[11px] font-mono-tabular bg-[var(--paper-subtle)] border border-[var(--border-subtle)] text-[var(--ink-secondary)]">
                    v{{ updaterState.currentVersion }}
                  </span>
                </div>
                <button
                  type="button"
                  :disabled="updaterState.checking || updaterState.updating"
                  class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--paper-subtle)] text-[11.5px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-divider)] disabled:opacity-50 cursor-pointer"
                  @click="checkForAppUpdate(true)"
                >
                  <RefreshCw class="w-3.5 h-3.5" :class="updaterState.checking ? 'animate-spin' : ''" />
                  <span>{{ updaterState.checking ? '检查中…' : '检查更新' }}</span>
                </button>
              </div>

              <div
                v-if="updaterState.availableUpdate"
                class="p-3.5 rounded-xl bg-[var(--accent-warm-soft)]/50 border border-[var(--accent-warm)]/35 flex flex-col gap-2.5"
              >
                <div class="flex items-center justify-between gap-2">
                  <div class="text-[13px] font-medium text-[var(--ink-primary)]">
                    发现新版本 {{ updaterState.availableUpdate.tagName }}
                  </div>
                  <span class="text-[10.5px] font-mono-tabular text-[var(--ink-muted)] truncate">
                    {{ updaterState.availableUpdate.assetName }}
                  </span>
                </div>

                <pre
                  v-if="updaterState.availableUpdate.body"
                  class="text-[11.5px] text-[var(--ink-secondary)] whitespace-pre-wrap font-sans leading-relaxed max-h-24 overflow-y-auto paper-scroll"
                >{{ updaterState.availableUpdate.body }}</pre>

                <div v-if="updaterState.updating" class="flex flex-col gap-1.5">
                  <div class="h-1.5 rounded-full bg-[var(--paper)] overflow-hidden">
                    <div
                      class="h-full bg-[var(--accent-warm)] transition-all duration-300"
                      :style="{ width: `${Math.round(updaterState.progress * 100)}%` }"
                    />
                  </div>
                  <div class="flex items-center justify-between text-[11px] font-mono-tabular text-[var(--ink-secondary)]">
                    <span>{{ updaterState.progressMessage || '正在更新…' }}</span>
                    <span>{{ Math.round(updaterState.progress * 100) }}%</span>
                  </div>
                </div>

                <div class="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    :disabled="updaterState.updating"
                    class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--accent-warm)] text-white text-[12px] font-medium hover:opacity-92 disabled:opacity-50 cursor-pointer"
                    @click="startInAppUpdate"
                  >
                    <Download class="w-3.5 h-3.5" />
                    <span>{{ updaterState.updating ? '更新中…' : '一键更新' }}</span>
                  </button>
                  <button
                    type="button"
                    :disabled="updaterState.updating"
                    class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--paper)] text-[11.5px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer"
                    @click="copyInstallCommand"
                  >
                    <Copy class="w-3 h-3" />
                    <span>命令</span>
                  </button>
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--paper)] text-[11.5px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer"
                    @click="openReleasePage"
                  >
                    <ExternalLink class="w-3 h-3" />
                    <span>发布页</span>
                  </button>
                </div>
              </div>

              <div v-else class="flex flex-col gap-2.5">
                <div
                  class="px-3 py-2 rounded-xl text-[11.5px] leading-relaxed"
                  :class="
                    updaterState.error
                      ? 'bg-[var(--accent-warm-soft)] text-[var(--accent-warm)]'
                      : 'bg-[var(--paper-subtle)]/75 text-[var(--ink-secondary)]'
                  "
                >
                  <span v-if="updaterState.error">{{ updaterState.error }}</span>
                  <span v-else-if="updaterState.checked">
                    已是最新版本 · 支持 SHA-256 校验应用内热更
                  </span>
                  <span v-else>
                    点击右上角检查 GitHub Releases 最新版本
                  </span>
                </div>

                <div class="flex items-center justify-end gap-3 text-[11.5px]">
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer"
                    @click="copyInstallCommand"
                  >
                    <Copy class="w-3 h-3" />
                    <span>终端安装命令</span>
                  </button>
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer"
                    @click="openReleasePage"
                  >
                    <ExternalLink class="w-3 h-3" />
                    <span>GitHub 发布页</span>
                  </button>
                </div>
              </div>
            </section>

            <!-- 桌面快捷键速查（防折行 2 列清晰列表） -->
            <section class="settings-card">
              <h2 class="settings-title flex items-center gap-2">
                <Keyboard class="w-4 h-4 text-[var(--accent-moss)]" />
                <span>桌面快捷键速查</span>
              </h2>
              <div class="grid grid-cols-2 gap-2 text-[12px]">
                <div
                  v-for="sc in shortcutItems"
                  :key="sc.key"
                  class="px-2.5 py-2 rounded-xl bg-[var(--paper-subtle)]/75 border border-[var(--border-subtle)] flex items-center justify-between gap-2"
                >
                  <span class="text-[var(--ink-secondary)] whitespace-nowrap">{{ sc.desc }}</span>
                  <kbd class="font-mono-tabular text-[10.5px] px-1.5 py-0.5 rounded bg-[var(--paper-elevated)] border border-[var(--border-subtle)] text-[var(--ink-primary)] whitespace-nowrap shrink-0">
                    {{ sc.key }}
                  </kbd>
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
@reference "../styles/main.css";
.settings-card {
  @apply p-5 rounded-2xl bg-[var(--paper-elevated)] border border-[var(--border-subtle)] flex flex-col gap-3.5;
  box-shadow: var(--shadow-card);
}
.settings-title {
  @apply font-serif-editorial text-[16px] font-semibold text-[var(--ink-primary)];
}
.settings-input {
  @apply px-3 py-2 rounded-xl bg-[var(--paper-subtle)] border border-[var(--border-subtle)] text-[13px] text-[var(--ink-primary)] focus:bg-[var(--paper-elevated)] focus:border-[var(--border-divider)] transition-colors;
}
</style>
