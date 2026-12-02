<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { Check, ChevronDown } from 'lucide-vue-next'
import { positionPopoverToTrigger, supportsCssPositionArea } from '../../utils/popoverPosition'

export interface OptionPickerItem {
  value: string
  label: string
  colorVar?: string
  hint?: string
}

const props = withDefaults(
  defineProps<{
    modelValue: string
    options: OptionPickerItem[]
    placeholder?: string
    ariaLabel?: string
    compact?: boolean
    alignEnd?: boolean
  }>(),
  {
    placeholder: '请选择',
    ariaLabel: '选择选项',
    compact: false,
    alignEnd: false,
  },
)

const emit = defineEmits<{
  (e: 'update:modelValue', val: string): void
  (e: 'change', val: string): void
}>()

const popoverId = `option-picker-${useId()}`
const triggerRef = ref<HTMLButtonElement | null>(null)
const popoverRef = ref<HTMLElement | null>(null)
const isOpen = ref(false)

const currentOption = computed(
  () => props.options.find((o) => o.value === props.modelValue) ?? null,
)

const useTwoCols = computed(() => props.options.length >= 6)

function onPopoverToggle(e: Event) {
  const evt = e as ToggleEvent
  const open = evt.newState === 'open'
  isOpen.value = open
  if (open && !supportsCssPositionArea() && triggerRef.value && popoverRef.value) {
    positionPopoverToTrigger(triggerRef.value, popoverRef.value, { alignEnd: props.alignEnd })
  }
}

function selectValue(val: string) {
  emit('update:modelValue', val)
  emit('change', val)
  const pop = popoverRef.value as (HTMLElement & { hidePopover?: () => void }) | null
  pop?.hidePopover?.()
}
</script>

<template>
  <div class="inline-flex w-full">
    <button
      ref="triggerRef"
      type="button"
      :popovertarget="popoverId"
      :aria-expanded="isOpen"
      :aria-label="ariaLabel"
      class="w-full inline-flex items-center justify-between gap-2 rounded-xl bg-[var(--paper-subtle)] hover:bg-[var(--paper)] border border-[var(--border-subtle)] hover:border-[var(--border-divider)] text-left text-[var(--ink-primary)] transition-colors cursor-pointer select-none"
      :class="compact ? 'h-8 px-2.5 text-[12px]' : 'h-9 px-3 text-[12.5px]'"
    >
      <span class="inline-flex items-center gap-2 min-w-0">
        <span
          v-if="currentOption?.colorVar"
          class="w-2 h-2 rounded-full shrink-0"
          :style="{ backgroundColor: currentOption.colorVar }"
        />
        <span class="truncate" :class="!currentOption ? 'text-[var(--ink-muted)]' : ''">
          {{ currentOption?.label || placeholder }}
        </span>
      </span>
      <ChevronDown
        class="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0 transition-transform duration-150"
        :class="{ 'rotate-180': isOpen }"
        aria-hidden="true"
      />
    </button>

    <div
      :id="popoverId"
      ref="popoverRef"
      popover="auto"
      class="atelier-popover p-2"
      :class="[
        alignEnd ? 'anchored-popover-end' : 'anchored-popover',
        useTwoCols ? 'w-[276px]' : 'w-[220px]',
      ]"
      @toggle="onPopoverToggle"
      @pointerdown.stop
      @pointerup.stop
    >
      <div
        class="grid gap-1 max-h-[240px] overflow-y-auto paper-scroll"
        :class="useTwoCols ? 'grid-cols-2' : 'grid-cols-1'"
      >
        <button
          v-for="opt in options"
          :key="opt.value"
          type="button"
          class="px-2.5 py-1.5 rounded-xl border flex items-center justify-between gap-1.5 text-[12px] text-left transition-colors cursor-pointer"
          :class="
            modelValue === opt.value
              ? 'bg-[var(--accent-warm-soft)] border-[var(--accent-warm)]/40 text-[var(--ink-primary)] font-medium'
              : 'bg-[var(--paper-subtle)]/50 border-transparent hover:bg-[var(--paper-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
          "
          @click="selectValue(opt.value)"
        >
          <span class="inline-flex items-center gap-1.5 min-w-0">
            <span
              v-if="opt.colorVar"
              class="w-2 h-2 rounded-full shrink-0"
              :style="{ backgroundColor: opt.colorVar }"
            />
            <span class="truncate">{{ opt.label }}</span>
          </span>
          <span class="inline-flex items-center gap-1 shrink-0">
            <span v-if="opt.hint" class="font-mono-tabular text-[10px] text-[var(--ink-muted)]">
              {{ opt.hint }}
            </span>
            <Check v-if="modelValue === opt.value" class="w-3 h-3 text-[var(--accent-warm)]" />
          </span>
        </button>
      </div>
    </div>
  </div>
</template>
