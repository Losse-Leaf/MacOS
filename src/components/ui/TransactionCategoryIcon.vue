<script setup lang="ts">
import { computed } from 'vue'
import {
  BookOpen,
  Briefcase,
  Car,
  Gamepad2,
  HeartPulse,
  Home,
  Repeat,
  RotateCcw,
  ShoppingBag,
  Sparkles,
  Tag,
  TrendingUp,
  Utensils,
} from 'lucide-vue-next'
import type { TransactionIconKey } from '../../utils/transactionDisplay'

const props = defineProps<{
  iconKey: TransactionIconKey
  class?: string
}>()

const ICON_MAP: Record<TransactionIconKey, typeof Tag> = {
  dining: Utensils,
  transit: Car,
  shopping: ShoppingBag,
  housing: Home,
  subscription: Repeat,
  leisure: Gamepad2,
  medical: HeartPulse,
  study: BookOpen,
  salary: Briefcase,
  side: Sparkles,
  invest: TrendingUp,
  refund: RotateCcw,
  other: Tag,
}

const iconComponent = computed(() => ICON_MAP[props.iconKey] ?? Tag)
</script>

<template>
  <component :is="iconComponent" :class="props.class || 'w-4 h-4'" aria-hidden="true" />
</template>
