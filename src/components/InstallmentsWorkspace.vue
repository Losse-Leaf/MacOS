<script setup lang="ts">
import { computed, ref } from 'vue'
import { CalendarClock, CheckCircle2, ChevronDown, ChevronRight, CreditCard, Layers, Plus, RotateCcw, Trash2 } from 'lucide-vue-next'
import { useAnimatedNumber } from '../composables/useAnimatedNumber'
import { api } from '../services/api'
import { appStore, refreshInstallmentsDomain, showToast } from '../stores/appStore'
import type { InstallmentPlanDetail, InstallmentPlanSummary } from '../types/api'
import { buildInstallmentInsights } from '../utils/dashboardMetrics'
import { categoryColorVar, compactListDate, formatYuan, parseYuanToCents } from '../utils/format'
import OptionPicker, { type OptionPickerItem } from './ui/OptionPicker.vue'

const expandedPlanId = ref<number | null>(null)
const detailByPlanId = ref<Record<number, InstallmentPlanDetail>>({})
const loadingDetailId = ref<number | null>(null)
const showCreateForm = ref(false)
const newTitle = ref('')
const newPrincipal = ref('')
const newPeriods = ref(12)
const newFeeMode = ref<'none' | 'fixed_per_period' | 'total_fee'>('none')
const newFeeText = ref('0')
const newChannelCode = ref('')
const newRepayDay = ref(10)
const newCategoryName = ref('')
const isCreating = ref(false)

function openCreateForm() {
  showCreateForm.value = !showCreateForm.value
  if (showCreateForm.value) {
    const ch = appStore.creditChannels[0]
    newChannelCode.value = ch?.code ?? ''
    newRepayDay.value = ch?.repayment_day ?? 10
    newCategoryName.value = appStore.expenseCategories.includes('购物')
      ? '购物'
      : (appStore.expenseCategories[0] || '购物')
  }
}

function onChannelSelectChange() {
  const matched = appStore.creditChannels.find((c) => c.code === newChannelCode.value)
  if (matched && matched.repayment_day > 0) {
    newRepayDay.value = matched.repayment_day
  }
}

const filteredPlans = computed(() => {
  const q = appStore.searchQuery.trim().toLowerCase()
  return appStore.installmentPlans.filter((p) => {
    if (!q) return true
    return `${p.title} ${p.channel_name ?? ''} ${p.category_name ?? ''}`.toLowerCase().includes(q)
  })
})

const feeModeOptions: OptionPickerItem[] = [
  { value: 'none', label: '免息分期' },
  { value: 'fixed_per_period', label: '每期固定 (元)' },
  { value: 'total_fee', label: '总手续费 (元)' },
]

const channelOptions = computed<OptionPickerItem[]>(() =>
  appStore.creditChannels.length === 0
    ? [{ value: '', label: '默认渠道' }]
    : appStore.creditChannels.map((ch) => ({
        value: ch.code,
        label: ch.name,
        hint: ch.repayment_day ? `每月${ch.repayment_day}日` : undefined,
      })),
)

const categoryPickerOptions = computed<OptionPickerItem[]>(() =>
  appStore.expenseCategories.map((cat) => ({
    value: cat,
    label: cat,
    colorVar: categoryColorVar(cat),
  })),
)

function onFeeModeChange(val: string) {
  newFeeMode.value = (val === 'fixed_per_period' || val === 'total_fee' ? val : 'none')
}

const insights = computed(() => buildInstallmentInsights(appStore.installmentPlans))
const animatedRemainingPrincipal = useAnimatedNumber(() => insights.value.remainingPrincipal)
const animatedRemainingFee = useAnimatedNumber(() => insights.value.remainingFee)
const animatedProgressPct = useAnimatedNumber(() => insights.value.overallProgressPct)

function planProgressPct(plan: InstallmentPlanSummary): number {
  if (plan.periods <= 0) return 0
  return Math.min(100, Math.round((plan.paid_periods / plan.periods) * 100))
}

async function toggleExpand(plan: InstallmentPlanSummary) {
  if (expandedPlanId.value === plan.id) {
    expandedPlanId.value = null
    return
  }
  expandedPlanId.value = plan.id
  await loadDetail(plan.id)
}

async function loadDetail(planId: number) {
  loadingDetailId.value = planId
  try {
    detailByPlanId.value[planId] = await api.fetchInstallmentPlanDetail(planId)
  } catch (err) {
    showToast(err instanceof Error ? err.message : '加载期次明细失败', true)
  } finally {
    if (loadingDetailId.value === planId) {
      loadingDetailId.value = null
    }
  }
}

async function payItem(planId: number, itemId: number) {
  try {
    await api.payInstallmentItem(itemId, {
      pay_account: appStore.paymentMethods[0] || '银行卡',
    })
    showToast('已标记本期已还并自动生成还款流水')
    await Promise.all([loadDetail(planId), refreshInstallmentsDomain(true)])
  } catch (err) {
    showToast(err instanceof Error ? err.message : '操作失败', true)
  }
}

async function unpayItem(planId: number, itemId: number) {
  try {
    await api.unpayInstallmentItem(itemId)
    showToast('已撤销本期还款状态')
    await Promise.all([loadDetail(planId), refreshInstallmentsDomain(true)])
  } catch (err) {
    showToast(err instanceof Error ? err.message : '撤销失败', true)
  }
}

function settlePlan(plan: InstallmentPlanSummary) {
  appStore.confirmRequest = {
    title: '提前结清全部分期？',
    message: `将按剩余本金 ${formatYuan(plan.remaining_principal)} 把「${plan.title}」剩余所有期次标记为已还并生成结清流水。`,
    confirmText: '确认结清',
    danger: false,
    onConfirm: async () => {
      await api.settleInstallmentPlan(plan.id, {
        paid_amount: plan.remaining_principal,
        pay_account: appStore.paymentMethods[0] || '银行卡',
      })
      showToast('分期计划已全部结清')
      await Promise.all([loadDetail(plan.id), refreshInstallmentsDomain(true)])
    },
  }
}

function deletePlan(plan: InstallmentPlanSummary) {
  appStore.confirmRequest = {
    title: '删除分期计划？',
    message: `确定删除分期计划「${plan.title}」吗？`,
    confirmText: '删除',
    danger: true,
    onConfirm: async () => {
      await api.deleteInstallmentPlan(plan.id)
      if (expandedPlanId.value === plan.id) expandedPlanId.value = null
      showToast('已删除分期计划')
      await refreshInstallmentsDomain(true)
    },
  }
}

async function submitNewPlan() {
  if (isCreating.value) return
  const principal = parseYuanToCents(newPrincipal.value)
  if (!newTitle.value.trim() || !principal || principal <= 0) {
    showToast('请填写名称和有效本金', true)
    return
  }
  if (!Number.isInteger(newPeriods.value) || newPeriods.value < 1 || newPeriods.value > 120) {
    showToast('分期期数须为 1 至 120 期', true)
    return
  }
  const feeValue = newFeeMode.value === 'none' ? 0 : parseYuanToCents(newFeeText.value)
  if (feeValue === null || feeValue < 0) {
    showToast('手续费金额无效', true)
    return
  }
  isCreating.value = true
  try {
    await api.createInstallmentPlan({
      title: newTitle.value.trim(),
      channel_code: newChannelCode.value || appStore.creditChannels[0]?.code,
      kind: 'expense',
      principal,
      periods: newPeriods.value,
      fee_mode: newFeeMode.value,
      fee_value: feeValue,
      repay_day: Math.min(31, Math.max(1, newRepayDay.value || 10)),
      category_name: newCategoryName.value || appStore.expenseCategories[0] || '购物',
    })
    newTitle.value = ''
    newPrincipal.value = ''
    newFeeText.value = '0'
    showCreateForm.value = false
    showToast('已创建分期还款计划')
    await refreshInstallmentsDomain(true)
  } catch (err) {
    showToast(err instanceof Error ? err.message : '创建分期失败', true)
  } finally {
    isCreating.value = false
  }
}
</script>

<template>
  <div class="flex-1 min-h-0 overflow-y-auto paper-scroll px-8 py-6 bg-[var(--paper)]">
    <div class="bento-container max-w-[1040px] mx-auto flex flex-col gap-5 pb-10">
      <!-- 顶部操作条 + 分期负债与进度大盘 -->
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="font-serif-editorial text-[19px] font-semibold text-[var(--ink-primary)] flex items-center gap-2">
            <Layers class="w-4 h-4 text-[var(--accent-warm)]" />
            <span>分期负债与还款进度</span>
          </h2>
          <p class="font-mono-tabular text-[11.5px] text-[var(--ink-muted)] mt-0.5">
            进行中 {{ insights.activeCount }} 笔 · 已结清 {{ insights.settledCount }} 笔
            <span v-if="insights.overdueCount > 0" class="text-[var(--accent-warm)] font-medium">
              · {{ insights.overdueCount }} 笔待处理逾期
            </span>
          </p>
        </div>

        <div class="flex items-center gap-2">
          <button
            type="button"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--paper-subtle)] hover:bg-[var(--paper-elevated)] border border-[var(--border-subtle)] text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer transition-colors"
            @click="appStore.showCreditChannelsModal = true"
          >
            <CreditCard class="w-3.5 h-3.5 text-[var(--accent-warm)]" />
            <span>分期渠道</span>
          </button>

          <button
            type="button"
            class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[var(--accent-warm)] text-white text-[12.5px] font-medium cursor-pointer hover:opacity-92 active:scale-[0.98] transition-all"
            @click="openCreateForm"
          >
            <Plus class="w-3.5 h-3.5 transition-transform duration-200" :class="{ 'rotate-45': showCreateForm }" />
            <span>{{ showCreateForm ? '收起表单' : '新建分期' }}</span>
          </button>
        </div>
      </div>

      <!-- 4 联可视化还款 Cockpit + 平滑折叠创建表单（包裹同一 flex-col，避免闭合时产生双倍 gap） -->
      <div class="flex flex-col">
        <section class="bento-kpi-grid stagger-grid" aria-label="分期概览指标">
        <!-- Card 1: 总体结清进度环 -->
        <article class="bento-card p-4 flex items-center justify-between gap-3">
          <div class="min-w-0">
            <div class="text-[11.5px] text-[var(--ink-muted)]">整体结清进度</div>
            <div class="font-mono-tabular text-[24px] font-semibold text-[var(--ink-primary)] mt-1">
              {{ animatedProgressPct }}<span class="text-[13px] font-normal text-[var(--ink-muted)] ml-0.5">%</span>
            </div>
            <div class="font-mono-tabular text-[11px] text-[var(--ink-muted)] mt-0.5">
              已还 {{ formatYuan(insights.paidPrincipal + insights.paidFee, false) }}
            </div>
          </div>

          <div class="relative w-14 h-14 shrink-0 flex items-center justify-center">
            <svg viewBox="0 0 56 56" class="w-full h-full -rotate-90" aria-hidden="true">
              <circle cx="28" cy="28" r="22" fill="none" stroke="var(--paper-subtle)" stroke-width="5" />
              <circle
                cx="28"
                cy="28"
                r="22"
                fill="none"
                stroke="var(--accent-moss)"
                stroke-width="5"
                stroke-linecap="round"
                :stroke-dasharray="`${Math.max(0, Math.min(100, animatedProgressPct)) * 1.382} 138.2`"
                class="transition-[stroke-dasharray] duration-500"
              />
            </svg>
            <span class="absolute font-mono-tabular text-[10.5px] font-semibold text-[var(--ink-primary)]">
              {{ insights.activeCount }}/{{ appStore.installmentPlans.length }}
            </span>
          </div>
        </article>

        <!-- Card 2: 待还本金 -->
        <article class="bento-card p-4 flex flex-col justify-between gap-2">
          <div>
            <div class="text-[11.5px] text-[var(--ink-muted)]">剩余待还本金</div>
            <div class="font-mono-tabular text-[22px] font-semibold text-[var(--accent-warm)] mt-1">
              {{ formatYuan(animatedRemainingPrincipal) }}
            </div>
          </div>
          <div class="flex flex-col gap-1">
            <div class="h-1.5 w-full rounded-full bg-[var(--paper-subtle)] overflow-hidden">
              <div
                class="h-full rounded-full bg-[var(--accent-moss)] transition-[width] duration-500"
                :style="{ width: `${insights.totalPrincipal > 0 ? Math.round((insights.paidPrincipal / insights.totalPrincipal) * 100) : 0}%` }"
              />
            </div>
            <div class="font-mono-tabular text-[10.5px] text-[var(--ink-muted)] flex justify-between">
              <span>已还 {{ formatYuan(insights.paidPrincipal, false) }}</span>
              <span>总本金 {{ formatYuan(insights.totalPrincipal, false) }}</span>
            </div>
          </div>
        </article>

        <!-- Card 3: 待还息费 -->
        <article class="bento-card p-4 flex flex-col justify-between gap-2">
          <div>
            <div class="text-[11.5px] text-[var(--ink-muted)]">剩余总息费</div>
            <div class="font-mono-tabular text-[22px] font-semibold text-[var(--ink-primary)] mt-1">
              {{ formatYuan(animatedRemainingFee) }}
            </div>
          </div>
          <div class="font-mono-tabular text-[11px] text-[var(--ink-muted)]">
            累计已付息费 {{ formatYuan(insights.paidFee) }}
          </div>
        </article>

        <!-- Card 4: 下一期还款提醒 -->
        <article class="bento-card p-4 flex flex-col justify-between gap-2">
          <div class="text-[11.5px] text-[var(--ink-muted)]">近期还款节点</div>
          <template v-if="insights.nextDuePlan">
            <div class="min-w-0">
              <div class="text-[13.5px] font-semibold text-[var(--ink-primary)] truncate">
                {{ insights.nextDuePlan.title }}
              </div>
              <div class="font-mono-tabular text-[16px] font-semibold text-[var(--accent-warm)] mt-0.5">
                {{ formatYuan(insights.nextDuePlan.next_total) }}
              </div>
            </div>
            <div class="font-mono-tabular text-[11px]" :class="insights.nextDuePlan.is_overdue ? 'text-[var(--accent-warm)] font-medium' : 'text-[var(--ink-muted)]'">
              {{ insights.nextDuePlan.is_overdue ? `已逾期 ${insights.nextDuePlan.overdue_days} 天` : `到期 ${compactListDate(insights.nextDuePlan.next_due_date) || insights.nextDuePlan.next_due_date}` }}
            </div>
          </template>
          <template v-else>
            <div class="text-[14px] font-medium text-[var(--accent-moss)]">全部计划已结清</div>
            <div class="text-[11px] text-[var(--ink-muted)]">暂无待还分期期次</div>
          </template>
        </article>
      </section>

        <!-- 平滑折叠创建表单 -->
        <div class="collapse-grid" :data-open="showCreateForm">
          <div class="collapse-grid-inner pt-4">
          <form
            class="p-4 rounded-2xl bg-[var(--paper-elevated)] border border-[var(--border-divider)] flex flex-col gap-3"
            @submit.prevent="submitNewPlan"
          >
            <div class="grid grid-cols-4 gap-3">
              <label class="col-span-2 flex flex-col gap-1 text-[12px] text-[var(--ink-secondary)]">
                <span>计划名称</span>
                <input
                  v-model="newTitle"
                  type="text"
                  placeholder="例如：MacBook Pro"
                  class="px-3 py-1.5 rounded-lg bg-[var(--paper-subtle)] border border-[var(--border-subtle)] text-[12.5px]"
                />
              </label>
              <label class="flex flex-col gap-1 text-[12px] text-[var(--ink-secondary)]">
                <span>本金（元）</span>
                <input
                  v-model="newPrincipal"
                  type="text"
                  placeholder="6000"
                  class="px-3 py-1.5 rounded-lg bg-[var(--paper-subtle)] border border-[var(--border-subtle)] font-mono-tabular text-[12.5px]"
                />
              </label>
              <label class="flex flex-col gap-1 text-[12px] text-[var(--ink-secondary)]">
                <span>期数</span>
                <input
                  v-model.number="newPeriods"
                  type="number"
                  min="1"
                  max="120"
                  class="px-3 py-1.5 rounded-lg bg-[var(--paper-subtle)] border border-[var(--border-subtle)] font-mono-tabular text-[12.5px]"
                />
              </label>
            </div>

            <div class="grid grid-cols-5 gap-3 items-end">
              <div class="flex flex-col gap-1 text-[12px] text-[var(--ink-secondary)]">
                <span>信贷渠道</span>
                <OptionPicker
                  v-model="newChannelCode"
                  :options="channelOptions"
                  aria-label="选择信贷渠道"
                  compact
                  @change="onChannelSelectChange"
                />
              </div>
              <label class="flex flex-col gap-1 text-[12px] text-[var(--ink-secondary)]">
                <span>每月还款日</span>
                <input
                  v-model.number="newRepayDay"
                  type="number"
                  min="1"
                  max="31"
                  class="h-8 px-2.5 rounded-xl bg-[var(--paper-subtle)] border border-[var(--border-subtle)] font-mono-tabular text-[12.5px]"
                />
              </label>
              <div class="flex flex-col gap-1 text-[12px] text-[var(--ink-secondary)]">
                <span>消费类目</span>
                <OptionPicker
                  v-model="newCategoryName"
                  :options="categoryPickerOptions"
                  aria-label="选择消费类目"
                  compact
                />
              </div>
              <div class="flex flex-col gap-1 text-[12px] text-[var(--ink-secondary)]">
                <span>手续费模式</span>
                <OptionPicker
                  :model-value="newFeeMode"
                  :options="feeModeOptions"
                  aria-label="选择手续费模式"
                  compact
                  @update:model-value="onFeeModeChange"
                />
              </div>
              <div class="flex items-center gap-2">
                <input
                  v-if="newFeeMode !== 'none'"
                  v-model="newFeeText"
                  type="text"
                  placeholder="手续费(元)"
                  class="w-24 h-8 px-2.5 rounded-xl bg-[var(--paper-subtle)] border border-[var(--border-subtle)] font-mono-tabular text-[12px]"
                />
                <button
                  type="submit"
                  :disabled="isCreating"
                  class="flex-1 h-8 px-3 rounded-xl bg-[var(--accent-warm)] text-white text-[12.5px] font-medium hover:opacity-92 transition-opacity cursor-pointer disabled:opacity-50"
                >
                  {{ isCreating ? '创建中…' : '创建' }}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
      </div>

      <div
        v-if="filteredPlans.length === 0"
        class="py-16 flex flex-col items-center justify-center gap-2 text-[var(--ink-muted)]"
      >
        <CalendarClock class="w-8 h-8 opacity-45" />
        <div class="font-serif-editorial text-[16px] text-[var(--ink-primary)]">暂无分期计划</div>
        <p class="text-[12px]">在记账时勾选分期或在此新建分期计划后，各期还款进度将在此展示。</p>
      </div>

      <div v-else class="flex flex-col gap-3">
        <div
          v-for="plan in filteredPlans"
          :key="plan.id"
          class="bento-card overflow-hidden"
        >
          <div class="p-4 flex flex-col gap-3">
            <div class="flex flex-wrap items-center justify-between gap-4">
              <button
                type="button"
                class="flex items-center gap-3 text-left flex-1 min-w-[240px] cursor-pointer"
                @click="toggleExpand(plan)"
              >
                <ChevronDown
                  v-if="expandedPlanId === plan.id"
                  class="w-4 h-4 text-[var(--ink-muted)] transition-transform duration-150"
                />
                <ChevronRight
                  v-else
                  class="w-4 h-4 text-[var(--ink-muted)] transition-transform duration-150"
                />
                <div class="flex flex-col gap-0.5 min-w-0">
                  <div class="flex items-center gap-2 flex-wrap">
                    <span class="font-semibold text-[14.5px] text-[var(--ink-primary)]">{{ plan.title }}</span>
                    <span
                      class="px-2 py-0.5 rounded-full text-[11px] font-medium"
                      :class="
                        plan.status === 'settled'
                          ? 'bg-[var(--accent-moss-soft)] text-[var(--accent-moss)]'
                          : plan.is_overdue
                            ? 'bg-[var(--accent-warm-soft)] text-[var(--accent-warm)]'
                            : 'bg-[var(--paper-subtle)] text-[var(--ink-secondary)]'
                      "
                    >
                      {{ plan.status === 'settled' ? '已结清' : plan.is_overdue ? `逾期 ${plan.overdue_days} 天` : `已还 ${plan.paid_periods}/${plan.periods} 期` }}
                    </span>
                  </div>
                  <div class="text-[12px] text-[var(--ink-muted)] font-mono-tabular">
                    本金 {{ formatYuan(plan.principal) }} · {{ plan.channel_name || plan.channel_code }} · 每月 {{ plan.repay_day }} 日
                    <span v-if="plan.next_due_date && plan.status === 'active'">
                      · 下期 {{ compactListDate(plan.next_due_date) || plan.next_due_date }}
                    </span>
                  </div>
                </div>
              </button>

              <div class="flex items-center gap-4">
                <div class="text-right">
                  <div class="text-[11px] text-[var(--ink-muted)]">待还总额</div>
                  <div class="font-mono-tabular text-[15px] font-semibold text-[var(--ink-primary)]">
                    {{ formatYuan(plan.remaining_total) }}
                  </div>
                </div>

                <button
                  v-if="plan.status === 'active'"
                  type="button"
                  class="px-2.5 py-1 rounded-lg bg-[var(--paper-subtle)] text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer transition-colors"
                  @click="settlePlan(plan)"
                >
                  提前结清
                </button>
                <button
                  type="button"
                  class="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-[var(--accent-warm)] hover:bg-[var(--accent-warm-soft)] cursor-pointer transition-colors"
                  aria-label="删除分期计划"
                  @click="deletePlan(plan)"
                >
                  <Trash2 class="w-4 h-4" />
                </button>
              </div>
            </div>

            <!-- 分段期次进度可视化胶囊条 -->
            <div class="flex items-center gap-3 pl-7">
              <div v-if="plan.periods <= 24" class="flex-1 flex items-center gap-1" :aria-label="`已还 ${plan.paid_periods} / ${plan.periods} 期`">
                <span
                  v-for="idx in plan.periods"
                  :key="idx"
                  class="flex-1 h-1.5 rounded-full transition-colors duration-300"
                  :class="
                    idx <= plan.paid_periods
                      ? 'bg-[var(--accent-moss)]'
                      : idx === plan.paid_periods + 1 && plan.is_overdue
                        ? 'bg-[var(--accent-warm)]'
                        : idx === plan.paid_periods + 1 && plan.status === 'active'
                          ? 'bg-[var(--accent-warm)]/45'
                          : 'bg-[var(--paper-subtle)]'
                  "
                />
              </div>
              <div v-else class="flex-1 h-1.5 rounded-full bg-[var(--paper-subtle)] overflow-hidden">
                <div
                  class="h-full rounded-full bg-[var(--accent-moss)] transition-[width] duration-500"
                  :style="{ width: `${planProgressPct(plan)}%` }"
                />
              </div>
              <span class="font-mono-tabular text-[10.5px] text-[var(--ink-muted)] shrink-0">
                {{ planProgressPct(plan) }}%
              </span>
            </div>
          </div>

          <!-- 平滑折叠期次明细表 -->
          <div class="collapse-grid" :data-open="expandedPlanId === plan.id">
            <div class="collapse-grid-inner">
              <div class="border-t border-[var(--border-subtle)] bg-[var(--paper-subtle)]/40 px-5 py-3">
                <div v-if="loadingDetailId === plan.id" class="py-4 text-center text-[12px] text-[var(--ink-muted)]">
                  加载期次明细…
                </div>
                <table
                  v-else-if="detailByPlanId[plan.id]?.items?.length"
                  class="w-full text-[12.5px] border-collapse"
                >
                  <thead>
                    <tr class="text-[11.5px] text-[var(--ink-muted)] border-b border-[var(--border-subtle)]">
                      <th class="py-1.5 text-left font-medium">期次</th>
                      <th class="py-1.5 text-left font-medium">到期日</th>
                      <th class="py-1.5 text-right font-medium">应还本金</th>
                      <th class="py-1.5 text-right font-medium">手续费</th>
                      <th class="py-1.5 text-right font-medium">状态</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-[var(--border-subtle)]">
                    <tr v-for="item in detailByPlanId[plan.id].items" :key="item.id" class="hover:bg-[var(--paper-elevated)]/55 transition-colors">
                      <td class="py-2 font-mono-tabular">第 {{ item.seq }} 期</td>
                      <td class="py-2 font-mono-tabular text-[var(--ink-secondary)]">{{ item.due_date }}</td>
                      <td class="py-2 text-right font-mono-tabular">{{ formatYuan(item.principal_part) }}</td>
                      <td class="py-2 text-right font-mono-tabular text-[var(--ink-muted)]">{{ formatYuan(item.fee_part) }}</td>
                      <td class="py-2 text-right">
                        <button
                          v-if="item.status !== 'paid'"
                          type="button"
                          class="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--accent-warm-soft)] text-[var(--accent-warm)] text-[11.5px] font-medium hover:opacity-90 cursor-pointer"
                          @click="payItem(plan.id, item.id)"
                        >
                          <CheckCircle2 class="w-3 h-3" />
                          <span>标记已还</span>
                        </button>
                        <button
                          v-else
                          type="button"
                          class="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11.5px] text-[var(--accent-moss)] hover:bg-[var(--paper)] cursor-pointer"
                          @click="unpayItem(plan.id, item.id)"
                        >
                          <RotateCcw class="w-3 h-3" />
                          <span>已还（撤销）</span>
                        </button>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
