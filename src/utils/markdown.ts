function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function formatEditorialInline(raw: string): string {
  const escaped = escapeHtml(raw)
  return escaped
    .replace(
      /`([^`]+)`/g,
      '<code class="px-1.5 py-0.5 mx-0.5 text-[0.88em] font-mono-tabular bg-[var(--paper-subtle)] border border-[var(--border-subtle)] rounded text-[var(--ink-primary)]">$1</code>',
    )
    .replace(/\*\*([^*]+)\*\*/g, '<strong class="font-semibold text-[var(--ink-primary)]">$1</strong>')
}

const markdownCache = new Map<string, string>()

/**
 * 安全杂志风 Markdown / 排版渲染器（仅保留明确白名单内联样式并转义 HTML 防 XSS）
 */
export function renderEditorialMarkdown(content?: string | null): string {
  const text = content ?? ''
  if (!text.trim()) return ''
  const cached = markdownCache.get(text)
  if (cached !== undefined) return cached

  const lines = text.split(/\r?\n/)
  const html = lines
    .map((line) => {
      if (/^#{1,3}\s+/.test(line)) {
        const inner = formatEditorialInline(line.replace(/^#{1,3}\s+/, ''))
        return `<h3 class="mt-4 mb-1.5 font-serif-editorial text-[19px] font-semibold text-[var(--ink-primary)]">${inner}</h3>`
      }
      if (/^>\s?/.test(line)) {
        const inner = formatEditorialInline(line.replace(/^>\s?/, ''))
        return `<blockquote class="my-2 pl-4 pr-3 py-1.5 border-l-2 border-[var(--accent-warm)] bg-[var(--paper-subtle)]/75 rounded-r-md italic text-[var(--ink-primary)]/90 font-serif-editorial">${inner}</blockquote>`
      }
      if (/^[-*]\s+\[\s\]\s+/.test(line)) {
        const inner = formatEditorialInline(line.replace(/^[-*]\s+\[\s\]\s+/, ''))
        return `<div class="my-1.5 flex items-baseline gap-2.5"><span class="inline-flex items-center justify-center w-3.5 h-3.5 rounded border border-[var(--ink-muted)]/80 bg-[var(--paper)] text-[11px] font-mono-tabular leading-none select-none shrink-0 text-transparent">&#9744;</span><span class="text-[var(--ink-primary)]">${inner}</span></div>`
      }
      if (/^[-*]\s+\[[xX]\]\s+/.test(line)) {
        const inner = formatEditorialInline(line.replace(/^[-*]\s+\[[xX]\]\s+/, ''))
        return `<div class="my-1.5 flex items-baseline gap-2.5 text-[var(--ink-muted)]"><span class="inline-flex items-center justify-center w-3.5 h-3.5 rounded border border-[var(--accent-warm)] bg-[var(--accent-warm-soft)] text-[var(--accent-warm)] text-[11px] font-mono-tabular leading-none select-none shrink-0">&#10003;</span><span class="line-through decoration-[var(--accent-warm)]/45">${inner}</span></div>`
      }
      if (/^[-*]\s+/.test(line)) {
        const inner = formatEditorialInline(line.replace(/^[-*]\s+/, ''))
        return `<div class="my-1 flex items-baseline gap-2"><span class="text-[var(--accent-warm)] select-none">•</span><span>${inner}</span></div>`
      }
      if (!line.trim()) {
        return '<div class="h-3"></div>'
      }
      return `<div>${formatEditorialInline(line)}</div>`
    })
    .join('')

  if (markdownCache.size >= 600) {
    const oldestKey = markdownCache.keys().next().value
    if (oldestKey !== undefined) markdownCache.delete(oldestKey)
  }
  markdownCache.set(text, html)
  return html
}
