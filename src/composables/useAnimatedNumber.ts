import { onBeforeUnmount, ref, watch, type Ref } from 'vue'

/**
 * 数值平滑滚动动画 Composable：在 prefers-reduced-motion 下立刻落定终值。
 */
export function useAnimatedNumber(source: () => number, durationMs = 520): Ref<number> {
  const displayed = ref<number>(source())
  let rafId = 0

  function cancel() {
    if (rafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId)
      rafId = 0
    }
  }

  function prefersReducedMotion(): boolean {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  }

  watch(
    source,
    (nextVal) => {
      cancel()
      const target = Number.isFinite(nextVal) ? nextVal : 0
      const startVal = Number.isFinite(displayed.value) ? displayed.value : 0
      if (target === startVal || prefersReducedMotion() || typeof requestAnimationFrame !== 'function') {
        displayed.value = target
        return
      }
      const startAt = performance.now()
      const step = (now: number) => {
        const progress = Math.min(1, (now - startAt) / Math.max(120, durationMs))
        const eased = 1 - Math.pow(1 - progress, 3)
        displayed.value = Math.round(startVal + (target - startVal) * eased)
        if (progress < 1) {
          rafId = requestAnimationFrame(step)
        } else {
          displayed.value = target
          rafId = 0
        }
      }
      rafId = requestAnimationFrame(step)
    },
    { flush: 'post' },
  )

  onBeforeUnmount(cancel)
  return displayed
}
