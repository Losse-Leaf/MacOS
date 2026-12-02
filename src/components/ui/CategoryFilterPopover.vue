<script setup lang="ts">
import { ref, useId } from 'vue'
import { Check, ChevronDown, X } from 'lucide-vue-next'
import { categoryColorVar } from '../../utils/format'
import { positionPopoverToTrigger, supportsCssPositionArea } from '../../utils/popoverPosition'

const props = withDefaults(
  defineProps<{
    modelValue: string
    categories: string[]
    counts?: Record<string, number>
  }>(),
  {
    counts: () => ({}),
  },
)

const emit = defineEmits<{
  (e: 'update:modelValue', cat: string): void
}>()

const popoverId = `category-filter-${useId()}`
const triggerRef = ref<HTMLButtonElement | null>(null)
const popoverRef = ref<HTMLElement | null>(null)
const isOpen = ref(false)

function onPopoverToggle(e: Event) {
  const evt = e as ToggleEvent
  const open = evt.newState === 'open'
  isOpen.value = open
  if (open && !supportsCssPositionArea() && triggerRef.value && popoverRef.value) {
    positionPopoverToTrigger(triggerRef.value, popoverRef.value)
  }
}

function selectCat(cat: string) {
  emit('update:modelValue', cat)
  const pop = popoverRef.value as (HTMLElement & { hidePopover?: () => void }) | null
  pop?.hidePopover?.()
}
</script>

<template>
  <div class="inline-flex items-center gap-1 shrink-0">
    <button
      ref="triggerRef"
      type="button"
      :popovertarget="popoverId"
      :aria-expanded="isOpen"
      class="h-8 px-2.5 rounded-xl border inline-flex items-center gap-1.5 text-[12px] transition-colors cursor-pointer select-none"
      :class="
        modelValue !== 'all'
          ? 'bg-[var(--accent-warm-soft)] border-[var(--accent-warm)]/35 text-[var(--accent-warm)] font-medium'
          : 'bg-[var(--paper-subtle)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-divider)]'
      "
    >
      <span
        v-if="modelValue !== 'all'"
        class="w-2 h-2 rounded-full shrink-0"
        :style="{ backgroundColor: categoryColorVar(modelValue) }"
      />
      <span>{{ modelValue === 'all' ? '全部分类' : modelValue }}</span>
      <ChevronDown
        class="w-3.5 h-3.5 opacity-70 transition-transform duration-150"
        :class="{ 'rotate-180': isOpen }"
        aria-hidden="true"
      />
    </button>

    <button
      v-if="modelValue !== 'all'"
      type="button"
      class="w-6 h-8 rounded-lg inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--paper-subtle)] cursor-pointer"
      title="清除分类筛选"
      aria-label="清除分类筛选"
      @click="selectCat('all')"
    >
      <X class="w-3.5 h-3.5" />
    </button>

    <div
      :id="popoverId"
      ref="popoverRef"
      popover="auto"
      class="atelier-popover anchored-popover w-[336px] p-2.5"
      @toggle="onPopoverToggle"
      @pointerdown.stop
      @pointerup.stop
    >
      <div class="flex items-center justify-between px-1 pb-2">
        <span class="text-[11px] font-medium text-[var(--ink-secondary)]">按收支分类筛选</span>
        <button
          type="button"
          class="text-[11px] px-2 py-0.5 rounded-md cursor-pointer transition-colors"
          :class="
            modelValue === 'all'
              ? 'bg-[var(--accent-warm-soft)] text-[var(--accent-warm)] font-medium'
              : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--paper-subtle)]'
          "
          @click="selectCat('all')"
        >
          全部分类
        </button>
      </div>

      <div class="grid grid-cols-3 gap-1.5 max-h-[240px] overflow-y-auto paper-scroll">
        <button
          v-for="cat in categories"
          :key="cat"
          type="button"
          class="px-2 py-1.5 rounded-xl border flex items-center justify-between gap-1 text-[12px] transition-colors cursor-pointer"
          :class="
            modelValue === cat
              ? 'bg-[var(--accent-warm-soft)] border-[var(--accent-warm)]/40 text-[var(--ink-primary)] font-medium'
              : 'bg-[var(--paper-subtle)]/55 border-transparent hover:bg-[var(--paper-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
          "
          @click="selectCat(cat)"
        >
          <span class="inline-flex items-center gap-1.5 min-w-0">
            <span class="w-2 h-2 rounded-full shrink-0" :style="{ backgroundColor: categoryColorVar(cat) }" />
            <span class="truncate">{{ cat }}</span>
          </span>
          <Check v-if="modelValue === cat" class="w-3 h-3 text-[var(--accent-warm)] shrink-0" />
          <span v-else-if="counts[cat]" class="font-mono-tabular text-[10px] text-[var(--ink-muted)] shrink-0">
            {{ counts[cat] }}
          </span>
        </button>
      </div>
    </div>
  </div>
</template>
