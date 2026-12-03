<script setup lang="ts">
import { computed, ref } from 'vue'
import { Edit3, Plus, Sparkles, Tag, Trash2, X } from 'lucide-vue-next'
import { useModalDialog } from '../../composables/useModalDialog'
import {
  appStore,
  createCategoryOptionAction,
  deleteCategoryOptionAction,
  deleteCategoryRuleAction,
  refreshCategoriesAndRules,
  showToast,
  updateCategoryOptionAction,
  upsertCategoryRuleAction,
} from '../../stores/appStore'
import type { CategoryOption, CategoryScope } from '../../types/api'

type TabKind = CategoryScope | 'rules'

const dialogRef = ref<HTMLDialogElement | null>(null)
const activeTab = ref<TabKind>('expense')

const editingCatId = ref<number | null>(null)
const catName = ref('')
const catGroup = ref('')
const catKeywords = ref('')
const renameRecords = ref(true)

const ruleType = ref<'expense' | 'income'>('expense')
const ruleMatch = ref('')
const ruleCategory = ref('')

const isSaving = ref(false)
const errorMsg = ref('')

function resetForms() {
  editingCatId.value = null
  catName.value = ''
  catGroup.value = ''
  catKeywords.value = ''
  renameRecords.value = true
  ruleMatch.value = ''
  ruleCategory.value = appStore.expenseCategories[0] || ''
  errorMsg.value = ''
}

const { closeModal, handleCancel } = useModalDialog(
  dialogRef,
  () => appStore.showCategoryManagerModal,
  () => {
    appStore.showCategoryManagerModal = false
  },
  {
    onOpen: () => {
      resetForms()
      void refreshCategoriesAndRules()
    },
    canClose: () => !isSaving.value,
  },
)

const scopedItems = computed(() =>
  activeTab.value === 'rules'
    ? []
    : appStore.categoryItems.filter((it) => it.scope === activeTab.value),
)

const ruleCategoryChoices = computed(() =>
  ruleType.value === 'income' ? appStore.incomeCategories : appStore.expenseCategories,
)

function startEditCat(item: CategoryOption) {
  editingCatId.value = item.id
  catName.value = item.name
  catGroup.value = item.group_name ?? ''
  catKeywords.value = item.keywords ?? ''
  errorMsg.value = ''
}

async function submitCategory() {
  if (activeTab.value === 'rules') return
  const cleanName = catName.value.trim()
  if (!cleanName) {
    errorMsg.value = '请输入名称'
    return
  }
  isSaving.value = true
  errorMsg.value = ''
  try {
    if (editingCatId.value) {
      await updateCategoryOptionAction(editingCatId.value, {
        name: cleanName,
        group_name: catGroup.value.trim() || undefined,
        keywords: catKeywords.value.trim(),
        rename_records: renameRecords.value,
      })
      showToast('已更新分类字典')
    } else {
      await createCategoryOptionAction({
        scope: activeTab.value,
        name: cleanName,
        group_name: catGroup.value.trim() || undefined,
        keywords: catKeywords.value.trim() || undefined,
      })
      showToast('已新增分类')
    }
    resetForms()
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : '保存分类失败'
  } finally {
    isSaving.value = false
  }
}

function requestDeleteCat(item: CategoryOption) {
  appStore.confirmRequest = {
    title: `删除「${item.name}」？`,
    message: `确定删除该分类吗？如已有账单引用，后端将迁移至兜底分类「其他」。`,
    confirmText: '删除',
    danger: true,
    onConfirm: async () => {
      try {
        await deleteCategoryOptionAction(item.id, '其他')
        if (editingCatId.value === item.id) resetForms()
        showToast('已删除分类')
      } catch (err) {
        showToast(err instanceof Error ? err.message : '删除分类失败', true)
      }
    },
  }
}

async function submitRule() {
  const cleanMatch = ruleMatch.value.trim()
  const cleanCat = ruleCategory.value.trim()
  if (!cleanMatch || !cleanCat) {
    errorMsg.value = '请填写匹配关键词与目标分类'
    return
  }
  isSaving.value = true
  errorMsg.value = ''
  try {
    await upsertCategoryRuleAction({
      tx_type: ruleType.value,
      match_key: cleanMatch.toLowerCase(),
      display_name: cleanMatch,
      category: cleanCat,
      source: 'manual',
    })
    ruleMatch.value = ''
    showToast('已保存自动归类规则')
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : '保存归类规则失败'
  } finally {
    isSaving.value = false
  }
}

async function handleDeleteRule(id: number) {
  try {
    await deleteCategoryRuleAction(id)
    showToast('已删除自动归类规则')
  } catch (err) {
    showToast(err instanceof Error ? err.message : '删除规则失败', true)
  }
}
</script>

<template>
  <dialog
    ref="dialogRef"
    aria-labelledby="category-manager-dialog-title"
    class="w-[620px] max-w-[94vw] m-auto rounded-2xl bg-[var(--paper-elevated)] border border-[var(--border-divider)] shadow-2xl p-0 text-[var(--ink-primary)]"
    @cancel="handleCancel"
  >
    <div class="flex flex-col max-h-[84vh]">
      <header class="px-6 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <Tag class="w-4 h-4 text-[var(--accent-warm)]" />
          <h2 id="category-manager-dialog-title" class="font-serif-editorial text-[16.5px] font-semibold">
            自定义分类与自动归类管理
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

      <div class="px-6 pt-4 pb-2 flex items-center gap-1.5 border-b border-[var(--border-subtle)]">
        <button
          v-for="tab in [
            { id: 'expense', label: '支出分类' },
            { id: 'income', label: '收入分类' },
            { id: 'payment', label: '支付方式' },
            { id: 'rules', label: '自动归类规则' },
          ]"
          :key="tab.id"
          type="button"
          class="px-3 py-1.5 rounded-lg text-[12px] transition-colors cursor-pointer"
          :class="
            activeTab === tab.id
              ? 'bg-[var(--accent-warm-soft)] text-[var(--accent-warm)] font-semibold'
              : 'text-[var(--ink-secondary)] hover:bg-[var(--paper-subtle)]'
          "
          @click="activeTab = tab.id as TabKind; resetForms()"
        >
          {{ tab.label }}
        </button>
      </div>

      <div class="flex-1 min-h-0 overflow-y-auto paper-scroll p-6 flex flex-col gap-4">
        <template v-if="activeTab !== 'rules'">
          <form
            class="p-4 rounded-xl bg-[var(--paper-subtle)]/80 border border-[var(--border-subtle)] flex flex-col gap-3"
            @submit.prevent="submitCategory"
          >
            <div class="flex items-center justify-between">
              <span class="text-[12px] font-medium text-[var(--ink-primary)]">
                {{ editingCatId ? '编辑分类条目' : '新增分类条目' }}
              </span>
              <button
                v-if="editingCatId"
                type="button"
                class="text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
                @click="resetForms"
              >
                取消编辑
              </button>
            </div>

            <div class="grid grid-cols-12 gap-2.5">
              <label class="col-span-4 flex flex-col gap-1 text-[11px] text-[var(--ink-muted)]">
                <span>名称</span>
                <input
                  v-model="catName"
                  type="text"
                  placeholder="如：宠物 / 咖啡"
                  class="px-2.5 py-1.5 rounded-lg bg-[var(--paper-elevated)] border border-[var(--border-subtle)] text-[12.5px] text-[var(--ink-primary)]"
                />
              </label>
              <label class="col-span-3 flex flex-col gap-1 text-[11px] text-[var(--ink-muted)]">
                <span>分组名（可选）</span>
                <input
                  v-model="catGroup"
                  type="text"
                  placeholder="日常 / 兴趣"
                  class="px-2.5 py-1.5 rounded-lg bg-[var(--paper-elevated)] border border-[var(--border-subtle)] text-[12.5px] text-[var(--ink-primary)]"
                />
              </label>
              <label class="col-span-5 flex flex-col gap-1 text-[11px] text-[var(--ink-muted)]">
                <span>快捷识别关键词（逗号分隔）</span>
                <input
                  v-model="catKeywords"
                  type="text"
                  placeholder="瑞幸,星巴克,Manner"
                  class="px-2.5 py-1.5 rounded-lg bg-[var(--paper-elevated)] border border-[var(--border-subtle)] text-[12.5px] text-[var(--ink-primary)]"
                />
              </label>
            </div>

            <div class="flex items-center justify-between gap-3">
              <label
                v-if="editingCatId"
                class="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--ink-secondary)] cursor-pointer"
              >
                <input v-model="renameRecords" type="checkbox" />
                <span>同步更新历史账单分类名称</span>
              </label>
              <span v-else />

              <button
                type="submit"
                :disabled="isSaving"
                class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[var(--accent-warm)] text-white text-[12px] font-medium hover:opacity-92 disabled:opacity-50 cursor-pointer"
              >
                <Plus v-if="!editingCatId" class="w-3.5 h-3.5" />
                <span>{{ isSaving ? '保存中…' : editingCatId ? '保存修改' : '添加' }}</span>
              </button>
            </div>
            <p v-if="errorMsg" class="text-[11.5px] text-[var(--accent-warm)]">{{ errorMsg }}</p>
          </form>

          <ul class="flex flex-col gap-2">
            <li
              v-for="item in scopedItems"
              :key="item.id"
              class="px-3.5 py-2.5 rounded-xl bg-[var(--paper-subtle)]/55 border border-[var(--border-subtle)] flex items-center justify-between gap-3"
            >
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <span class="text-[13px] font-medium text-[var(--ink-primary)]">{{ item.name }}</span>
                  <span
                    v-if="item.group_name"
                    class="px-1.5 py-0.5 rounded bg-[var(--paper-elevated)] text-[10px] text-[var(--ink-muted)]"
                  >
                    {{ item.group_name }}
                  </span>
                  <span
                    v-if="item.is_builtin"
                    class="px-1.5 py-0.5 rounded bg-[var(--paper-subtle)] text-[10px] text-[var(--ink-muted)]"
                  >
                    内置
                  </span>
                </div>
                <div v-if="item.keywords" class="text-[11px] text-[var(--ink-muted)] truncate mt-0.5">
                  关键词：{{ item.keywords }}
                </div>
              </div>

              <div class="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  class="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--paper-elevated)] cursor-pointer"
                  aria-label="编辑"
                  @click="startEditCat(item)"
                >
                  <Edit3 class="w-3.5 h-3.5" />
                </button>
                <button
                  v-if="!item.is_builtin"
                  type="button"
                  class="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-[var(--accent-warm)] hover:bg-[var(--paper-elevated)] cursor-pointer"
                  aria-label="删除"
                  @click="requestDeleteCat(item)"
                >
                  <Trash2 class="w-3.5 h-3.5" />
                </button>
              </div>
            </li>
          </ul>
        </template>

        <template v-else>
          <form
            class="p-4 rounded-xl bg-[var(--paper-subtle)]/80 border border-[var(--border-subtle)] flex flex-col gap-3"
            @submit.prevent="submitRule"
          >
            <div class="flex items-center gap-1.5 text-[12px] font-medium text-[var(--ink-primary)]">
              <Sparkles class="w-3.5 h-3.5 text-[var(--accent-warm)]" />
              <span>新增商户/关键词自动归类记忆</span>
            </div>
            <div class="grid grid-cols-12 gap-2.5">
              <label class="col-span-3 flex flex-col gap-1 text-[11px] text-[var(--ink-muted)]">
                <span>收支类型</span>
                <select
                  v-model="ruleType"
                  class="px-2.5 py-1.5 rounded-lg bg-[var(--paper-elevated)] border border-[var(--border-subtle)] text-[12.5px] text-[var(--ink-primary)]"
                  @change="ruleCategory = ruleCategoryChoices[0] || ''"
                >
                  <option value="expense">支出</option>
                  <option value="income">收入</option>
                </select>
              </label>
              <label class="col-span-5 flex flex-col gap-1 text-[11px] text-[var(--ink-muted)]">
                <span>商户/标题关键词</span>
                <input
                  v-model="ruleMatch"
                  type="text"
                  placeholder="如：Claude / 盒马"
                  class="px-2.5 py-1.5 rounded-lg bg-[var(--paper-elevated)] border border-[var(--border-subtle)] text-[12.5px] text-[var(--ink-primary)]"
                />
              </label>
              <label class="col-span-4 flex flex-col gap-1 text-[11px] text-[var(--ink-muted)]">
                <span>映射分类</span>
                <select
                  v-model="ruleCategory"
                  class="px-2.5 py-1.5 rounded-lg bg-[var(--paper-elevated)] border border-[var(--border-subtle)] text-[12.5px] text-[var(--ink-primary)]"
                >
                  <option v-for="c in ruleCategoryChoices" :key="c" :value="c">{{ c }}</option>
                </select>
              </label>
            </div>
            <p v-if="errorMsg" class="text-[11.5px] text-[var(--accent-warm)]">{{ errorMsg }}</p>
            <div class="flex justify-end">
              <button
                type="submit"
                :disabled="isSaving"
                class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[var(--accent-warm)] text-white text-[12px] font-medium hover:opacity-92 disabled:opacity-50 cursor-pointer"
              >
                <Plus class="w-3.5 h-3.5" />
                <span>{{ isSaving ? '保存中…' : '保存规则' }}</span>
              </button>
            </div>
          </form>

          <ul class="flex flex-col gap-2">
            <li
              v-for="rule in appStore.categoryRules"
              :key="rule.id"
              class="px-3.5 py-2 rounded-xl bg-[var(--paper-subtle)]/55 border border-[var(--border-subtle)] flex items-center justify-between gap-3"
            >
              <div class="min-w-0">
                <div class="text-[12.5px] font-medium text-[var(--ink-primary)] truncate">
                  {{ rule.display_name }} → <span class="text-[var(--accent-warm)]">{{ rule.category }}</span>
                </div>
                <div class="text-[10.5px] text-[var(--ink-muted)] font-mono-tabular">
                  {{ rule.tx_type === 'income' ? '收入' : '支出' }} · 命中 {{ rule.hit_count }} 次 · {{ rule.source }}
                </div>
              </div>
              <button
                type="button"
                class="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-[var(--accent-warm)] hover:bg-[var(--paper-elevated)] cursor-pointer"
                aria-label="删除规则"
                @click="handleDeleteRule(rule.id)"
              >
                <Trash2 class="w-3.5 h-3.5" />
              </button>
            </li>
          </ul>
        </template>
      </div>
    </div>
  </dialog>
</template>
