/**
 * Positions a [popover] element relative to a trigger button, flipping above
 * and clamping horizontally to remain inside the viewport.
 */
export function positionPopoverToTrigger(
  trigger: HTMLElement,
  popover: HTMLElement,
  options: { alignEnd?: boolean; offset?: number } = {},
) {
  const offset = options.offset ?? 6
  const t = trigger.getBoundingClientRect()
  const p = popover.getBoundingClientRect()
  const vw = window.innerWidth
  const vh = window.innerHeight
  const margin = 10

  const fitsBelow = t.bottom + offset + p.height + margin <= vh
  const fitsAbove = t.top - offset - p.height - margin >= 0
  const top =
    fitsBelow || !fitsAbove
      ? Math.min(vh - p.height - margin, t.bottom + offset)
      : Math.max(margin, t.top - offset - p.height)

  const preferredLeft = options.alignEnd ? t.right - p.width : t.left
  const left = Math.max(margin, Math.min(preferredLeft, vw - p.width - margin))

  popover.style.top = `${Math.round(top)}px`
  popover.style.left = `${Math.round(left)}px`
}

export function supportsCssPositionArea(): boolean {
  return typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('position-area', 'block-end')
}
