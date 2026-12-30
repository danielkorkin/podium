import {
  formatCount,
  formatShare,
  formatTick,
  formatTokens,
  formatUsageDate,
  formatUsageDateRange,
  formatUsd,
  niceAxisMax,
  USAGE_PROVIDER_LABEL,
  type UsageHistoryView,
  type UsageProvider,
  usageHistoryColumns,
} from '@podium/client-core/values'

/**
 * THE USAGE SHEET AS ONE PICTURE, painted on a canvas in the app's own theme.
 *
 * It is a picture people pass around, so it carries only figures: no machine
 * name, no account, no task titles. Every position is in CSS pixels; the canvas
 * is painted at twice that, so it stays sharp where it is pasted.
 */

const WIDTH = 1200
const PAD = 56
const RIGHT = WIDTH - PAD
const SCALE = 2
const MODEL_ROWS = 6

const SANS = '"Geist Variable", system-ui, sans-serif'
const MONO = '"Geist Mono Variable", ui-monospace, Menlo, monospace'

/** Stacked in this order everywhere, and never recoloured by rank. Checked for
 *  colour-blind separation and contrast on each theme's card. */
const PROVIDERS: readonly UsageProvider[] = ['anthropic', 'openai', 'xai', 'other']
const PROVIDER_INK: Record<'light' | 'dark', Record<UsageProvider, string>> = {
  dark: { anthropic: '#d97757', openai: '#5b87ee', xai: '#22a07c', other: '#b07ad0' },
  light: { anthropic: '#b8532e', openai: '#2a62f0', xai: '#0f8a68', other: '#8a55b8' },
}

/** Billing classes as steps of one ink: they are an amount split up, not identities. */
const CLASS_ALPHA = { cacheRead: 0.22, cacheWrite: 0.42, input: 0.66, output: 1 } as const

interface Theme {
  card: string
  border: string
  strong: string
  text: string
  muted: string
  dim: string
  providers: Record<UsageProvider, string>
}

function readTheme(): Theme {
  const root = document.documentElement
  const style = getComputedStyle(root)
  const token = (name: string, fallback: string): string =>
    style.getPropertyValue(name).trim() || fallback
  return {
    card: token('--card', '#23262d'),
    border: token('--border-strong', '#3a3f48'),
    strong: token('--text-strong', '#f2f3f5'),
    text: token('--foreground', '#d7dae0'),
    muted: token('--muted-foreground', '#a8adb6'),
    dim: token('--text-dim', '#949aa4'),
    providers: PROVIDER_INK[root.classList.contains('dark') ? 'dark' : 'light'],
  }
}

interface TextStyle {
  size: number
  color: string
  weight?: number
  mono?: boolean
  align?: CanvasTextAlign
  /** Shortened with an ellipsis past this. */
  max?: number
}

class Painter {
  constructor(
    readonly ctx: CanvasRenderingContext2D,
    readonly theme: Theme,
  ) {}

  /** Paint one line on the baseline `y`; answers its width. */
  text(value: string, x: number, y: number, style: TextStyle): number {
    const { ctx } = this
    ctx.font = `${style.weight ?? 400} ${style.size}px ${style.mono ? MONO : SANS}`
    ctx.fillStyle = style.color
    ctx.textAlign = style.align ?? 'left'
    let shown = value
    if (style.max !== undefined && ctx.measureText(shown).width > style.max) {
      while (shown.length > 1 && ctx.measureText(`${shown}…`).width > style.max)
        shown = shown.slice(0, -1)
      shown = `${shown}…`
    }
    ctx.fillText(shown, x, y)
    return ctx.measureText(shown).width
  }

  rect(x: number, y: number, w: number, h: number, color: string, radius = 0, alpha = 1): void {
    const { ctx } = this
    ctx.globalAlpha = alpha
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, radius)
    ctx.fill()
    ctx.globalAlpha = 1
  }

  rule(x: number, y: number, w: number, alpha = 0.11): void {
    this.rect(x, y, w, 1, this.theme.text, 0, alpha)
  }
}

export interface UsageImage {
  view: UsageHistoryView
  /** `All time`, `Last 7 days`. */
  label: string
}

/** The mark the browser tab uses; a picture without it is still a true picture. */
async function loadMark(): Promise<HTMLImageElement | null> {
  try {
    const image = new Image(64, 64)
    image.src = '/icon.svg'
    await image.decode()
    return image
  } catch {
    return null
  }
}

export async function paintUsageImage({ view, label }: UsageImage): Promise<Blob> {
  const [mark] = await Promise.all([
    loadMark(),
    // A canvas does not wait for a font: one not loaded yet paints as the fallback.
    ...[`400 16px ${SANS}`, `600 16px ${SANS}`, `400 16px ${MONO}`].map((font) =>
      document.fonts?.load(font).catch(() => []),
    ),
  ])
  const theme = readTheme()
  const models = view.models.filter((m) => m.estCostUsd > 0 || m.totalTokens > 0)
  const shownModels = models.slice(0, MODEL_ROWS)
  const providers = view.providers.filter((p) => p.totalTokens > 0)
  const heroBottom = Math.max(460, 296 + providers.length * 58)
  const height = heroBottom + 330 + shownModels.length * 44 + (models.length > MODEL_ROWS ? 28 : 0)

  const canvas = document.createElement('canvas')
  canvas.width = WIDTH * SCALE
  canvas.height = height * SCALE
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('No canvas')
  ctx.scale(SCALE, SCALE)
  const p = new Painter(ctx, theme)
  p.rect(0, 0, WIDTH, height, theme.card)

  // Header: whose picture this is, and the days it covers.
  if (mark) {
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(PAD, 36, 28, 28, 28 * 0.224)
    ctx.clip()
    ctx.drawImage(mark, PAD, 36, 28, 28)
    ctx.restore()
  }
  const nameX = mark ? PAD + 40 : PAD
  const nameWidth = p.text('Podium', nameX, 56, { size: 17, weight: 600, color: theme.strong })
  p.text('Usage', nameX + nameWidth + 8, 56, { size: 17, color: theme.dim })
  p.text(formatUsageDateRange(view.days), RIGHT, 56, {
    size: 13,
    mono: true,
    color: theme.muted,
    align: 'right',
  })
  p.rule(0, 88, WIDTH)

  paintAnswer(p, view, label, providers)
  paintDays(p, view, { x: 480, y: 128, width: RIGHT - 480, height: heroBottom - 128 - 44 })
  paintTotals(p, view, heroBottom + 8)
  paintClasses(p, view, heroBottom + 120)
  paintModels(p, view, shownModels, models.length, heroBottom + 246)

  p.rule(0, height - 52, WIDTH)
  p.text('At public list prices for the same tokens, not what was billed.', PAD, height - 21, {
    size: 12,
    color: theme.dim,
  })

  return await new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('The image could not be made'))),
      'image/png',
    ),
  )
}

/** The figure the sheet leads with, and who it went to. */
function paintAnswer(
  p: Painter,
  view: UsageHistoryView,
  label: string,
  providers: UsageHistoryView['providers'],
): void {
  const { theme } = p
  const right = 420
  p.text(`${label} · API-equivalent`, PAD, 138, { size: 13, weight: 500, color: theme.muted })
  p.text(formatUsd(view.total.estCostUsd), PAD, 200, {
    size: 60,
    weight: 600,
    color: theme.strong,
  })
  p.text(
    `${formatCount(view.activeDayCount)} of ${formatCount(view.days.length)} days · ${formatCount(view.total.messages)} replies`,
    PAD,
    230,
    { size: 14, color: theme.muted },
  )
  providers.forEach((row, i) => {
    const y = 286 + i * 58
    p.rect(PAD, y - 10, 10, 10, theme.providers[row.provider], 3)
    p.text(USAGE_PROVIDER_LABEL[row.provider], PAD + 20, y, {
      size: 16,
      weight: 500,
      color: theme.strong,
    })
    p.text(formatUsd(row.estCostUsd), right, y, {
      size: 16,
      weight: 500,
      color: theme.strong,
      align: 'right',
    })
    p.text(
      `${formatShare(row.estCostUsd, view.total.estCostUsd)} of cost · ${formatTokens(row.totalTokens)} tokens`,
      PAD + 20,
      y + 20,
      { size: 13, color: theme.dim },
    )
  })
}

/** Tokens over time, stacked by provider. The list beside it is its legend. */
function paintDays(
  p: Painter,
  view: UsageHistoryView,
  box: { x: number; y: number; width: number; height: number },
): void {
  const { theme, ctx } = p
  const { step, columns } = usageHistoryColumns(view.days)
  p.text(`Tokens per ${step}`, box.x, box.y + 10, { size: 14, weight: 500, color: theme.strong })
  const axisMax = niceAxisMax(Math.max(0, ...columns.map((c) => c.totalTokens)))
  const left = box.x + 52
  const top = box.y + 40
  const plotHeight = box.height - 40
  const bottom = top + plotHeight
  const width = box.x + box.width - left
  for (const share of [0, 0.5, 1]) {
    const y = bottom - plotHeight * share
    p.rule(left, y, width, share === 0 ? 0.2 : 0.09)
    p.text(formatTick(axisMax * share), left - 12, y + 4, {
      size: 11,
      mono: true,
      color: theme.dim,
      align: 'right',
    })
  }
  if (columns.length === 0) return
  const slot = width / columns.length
  const bar = Math.min(40, Math.max(1.5, slot - Math.min(2, slot * 0.25)))
  columns.forEach((column, i) => {
    if (column.totalTokens === 0) return
    const x = left + i * slot + (slot - bar) / 2
    const total = Math.max(2, (column.totalTokens / axisMax) * plotHeight)
    ctx.save()
    ctx.beginPath()
    const radius = Math.min(3, bar / 2, total)
    ctx.roundRect(x, bottom - total, bar, total, [radius, radius, 0, 0])
    ctx.clip()
    let y = bottom
    for (const provider of PROVIDERS) {
      const tokens = column.providers[provider]?.totalTokens ?? 0
      if (tokens === 0) continue
      const part = (tokens / column.totalTokens) * total
      y -= part
      p.rect(x, y, bar, part, theme.providers[provider])
      // A hairline of ground between two providers, where the part has room for it.
      if (y > bottom - total + 1 && part > 3) p.rect(x, y, bar, 1, theme.card)
    }
    ctx.restore()
  })
  const crossesYear =
    new Date(columns[0]!.startMs).getFullYear() !== new Date(columns.at(-1)!.startMs).getFullYear()
  const middle = Math.floor((columns.length - 1) / 2)
  const dates: [number, number, CanvasTextAlign][] = [
    [0, left, 'left'],
    [middle, left + (middle + 0.5) * slot, 'center'],
    [columns.length - 1, left + width, 'right'],
  ]
  for (const [i, x, align] of columns.length > 2 ? dates : dates.slice(0, 1))
    p.text(formatUsageDate(columns[i]!.startMs, crossesYear), x, bottom + 22, {
      size: 11,
      mono: true,
      color: theme.dim,
      align,
    })
}

function tokensOf(view: UsageHistoryView, key: keyof typeof CLASS_ALPHA): number {
  return view.composition.find((c) => c.key === key)?.tokens ?? 0
}

/** Five readings in one hairline-divided row, as on the sheet's masthead. */
function paintTotals(p: Painter, view: UsageHistoryView, y: number): void {
  const { theme } = p
  const cells = [
    { label: 'Tokens', value: formatTokens(view.total.totalTokens) },
    { label: 'Cache reads', value: formatTokens(tokensOf(view, 'cacheRead')) },
    { label: 'Input', value: formatTokens(tokensOf(view, 'input')) },
    { label: 'Output', value: formatTokens(tokensOf(view, 'output')) },
    { label: 'Saved by caching', value: formatUsd(view.cacheSavingsUsd) },
  ]
  p.rule(PAD, y, RIGHT - PAD)
  const width = (RIGHT - PAD) / cells.length
  cells.forEach((cell, i) => {
    const x = PAD + i * width
    if (i > 0) p.rect(x, y + 22, 1, 44, theme.text, 0, 0.11)
    const inset = i > 0 ? 20 : 0
    p.text(cell.label, x + inset, y + 34, { size: 13, color: theme.muted })
    p.text(cell.value, x + inset, y + 62, { size: 20, weight: 500, color: theme.strong })
  })
  p.rule(PAD, y + 88, RIGHT - PAD)
}

/** The same four classes by tokens and by cost: what fills a day is not what it costs. */
function paintClasses(p: Painter, view: UsageHistoryView, y: number): void {
  const { theme } = p
  const order = ['cacheRead', 'cacheWrite', 'input', 'output'] as const
  const rows = order.flatMap((key) => view.composition.filter((c) => c.key === key))
  const railX = PAD + 72
  const railWidth = RIGHT - railX
  const rails = [
    { label: 'Tokens', of: (c: (typeof rows)[number]) => c.tokens },
    { label: 'Cost', of: (c: (typeof rows)[number]) => c.estCostUsd },
  ]
  rails.forEach((rail, i) => {
    const top = y + 10 + i * 26
    p.text(rail.label, PAD, top + 10, { size: 13, color: theme.muted })
    const parts = rows.filter((c) => rail.of(c) > 0)
    const total = parts.reduce((n, c) => n + rail.of(c), 0)
    // Each part keeps at least 3px, so the room for the rest is what those leave.
    const room = railWidth - (parts.length - 1) * 2 - parts.length * 3
    let x = railX
    for (const part of parts) {
      const width = 3 + (rail.of(part) / total) * room
      p.rect(x, top, width, 12, theme.strong, 2, CLASS_ALPHA[part.key])
      x += width + 2
    }
  })
  let x = railX
  for (const row of rows) {
    p.rect(x, y + 71, 10, 10, theme.strong, 3, CLASS_ALPHA[row.key])
    const name = row.label.charAt(0).toUpperCase() + row.label.slice(1)
    x += 18
    x += p.text(name, x, y + 81, { size: 13, color: theme.muted }) + 8
    x += p.text(formatTokens(row.tokens), x, y + 81, { size: 13, color: theme.text }) + 28
  }
}

function paintModels(
  p: Painter,
  view: UsageHistoryView,
  shown: UsageHistoryView['models'],
  count: number,
  y: number,
): void {
  const { theme } = p
  const cols = { tokens: 880, share: 1000, cost: RIGHT }
  const head: TextStyle = { size: 12, color: theme.dim }
  p.text('Model', PAD, y, head)
  p.text('Tokens', cols.tokens, y, { ...head, align: 'right' })
  p.text('Share of cost', cols.share, y, { ...head, align: 'right' })
  p.text('API-equivalent', cols.cost, y, { ...head, align: 'right' })
  p.rule(PAD, y + 12, RIGHT - PAD)
  const top = shown[0]?.estCostUsd ?? 0
  shown.forEach((model, i) => {
    const base = y + 40 + i * 44
    p.text(model.model, PAD, base, { size: 15, weight: 500, color: theme.strong, max: 340 })
    p.rect(420, base - 8, 340, 6, theme.text, 3, 0.07)
    if (top > 0 && model.estCostUsd > 0)
      p.rect(
        420,
        base - 8,
        Math.max(3, (model.estCostUsd / top) * 340),
        6,
        theme.providers[model.provider],
        3,
      )
    p.text(formatTokens(model.totalTokens), cols.tokens, base, {
      size: 14,
      color: theme.muted,
      align: 'right',
    })
    p.text(formatShare(model.estCostUsd, view.total.estCostUsd), cols.share, base, {
      size: 14,
      color: theme.muted,
      align: 'right',
    })
    p.text(formatUsd(model.estCostUsd), cols.cost, base, {
      size: 15,
      weight: 500,
      color: theme.strong,
      align: 'right',
    })
    if (i < shown.length - 1) p.rule(PAD, base + 16, RIGHT - PAD, 0.07)
  })
  if (count > shown.length) {
    const more = count - shown.length
    p.text(`and ${more} more ${more === 1 ? 'model' : 'models'}`, PAD, y + 40 + shown.length * 44, {
      size: 13,
      color: theme.dim,
    })
  }
}
