import { nextTick } from 'vue'

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

interface ViewTransitionLike {
  finished: Promise<void>
}

type DocumentWithTransition = Document & {
  startViewTransition?: (cb: () => void | Promise<void>) => ViewTransitionLike
}

/**
 * Progressive-enhancement View Transition helper for single-document space switches.
 * Shifts focus via `onAfterDom` once DOM update / transition finishes.
 */
export async function runViewTransition(
  update: () => void | Promise<void>,
  onAfterDom?: () => void,
): Promise<void> {
  if (typeof document === 'undefined') {
    await update()
    onAfterDom?.()
    return
  }

  const doc = document as DocumentWithTransition
  if (typeof doc.startViewTransition !== 'function' || prefersReducedMotion()) {
    await update()
    await nextTick()
    onAfterDom?.()
    return
  }

  try {
    const vt = doc.startViewTransition(async () => {
      await update()
      await nextTick()
    })
    await vt.finished.catch(() => {})
    onAfterDom?.()
  } catch {
    await update()
    await nextTick()
    onAfterDom?.()
  }
}
