import {
  Activity,
  ArrowUp,
  BellRing,
  Bookmark,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Circle,
  ClipboardPaste,
  Cloud,
  Cpu,
  Gauge,
  Hourglass,
  type LucideIcon,
  Mic,
  MicOff,
  Paperclip,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Square,
} from 'lucide-react'

const GLYPHS: Record<string, LucideIcon> = {
  activity_zone: Activity,
  notifications_active: BellRing,
  add: Plus,
  qr_code_scanner: QrCode,
  arrow_upward: ArrowUp,
  attach_file: Paperclip,
  bookmark: Bookmark,
  chevron_left: ChevronLeft,
  chevron_right: ChevronRight,
  cloud: Cloud,
  expand_more: ChevronDown,
  content_paste: ClipboardPaste,
  hourglass_empty: Hourglass,
  memory: Cpu,
  mic: Mic,
  mic_off: MicOff,
  refresh: RefreshCw,
  search: Search,
  speed: Gauge,
  stop: Square,
  unfold_more: ChevronsUpDown,
}

/**
 * The plain Vite harness has no Expo module runtime. Keep its few captured
 * controls legible with the matching Lucide web glyph.
 */
export function SymbolView({
  name,
  size = 24,
  tintColor = 'currentColor',
}: {
  name: string | { web?: string }
  size?: number
  tintColor?: string
}) {
  const webName = typeof name === 'string' ? name : name.web
  const Glyph = (webName && GLYPHS[webName]) || Circle
  return <Glyph aria-hidden size={size} color={tintColor} />
}
