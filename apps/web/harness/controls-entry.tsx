/**
 * Every shared control in every state (POD-210). Serve it with
 * `vite.harness.config.ts` and open /harness/controls.html. `?theme=light` picks
 * the theme, `?density=compact` the density, and `?scene=` opens one overlay: menu, context, select, combobox,
 * dialog, alert, hint, toast.
 *
 * The Hover, Pressed and Focus columns are ordinary controls marked `data-force`;
 * controls-shots.ts sets those pseudo-states on them, so what you see in a
 * picture is the real CSS and not an imitation of it.
 */
import {
  ArrowRight,
  Bell,
  Copy,
  FolderPlus,
  GitBranch,
  HelpCircle,
  LayoutGrid,
  List,
  MoreHorizontal,
  Pencil,
  Pin,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { type JSX, type ReactElement, type ReactNode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { toast } from 'sonner'
import { ThemeProvider } from '@/app/theme'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge, StatusWord } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Combobox, ComboboxOption } from '@/components/ui/combobox'
import {
  ContextMenu,
  type ContextMenuAnchor,
  ContextMenuHeading,
  ContextMenuSection,
  contextMenuAnchor,
} from '@/components/ui/context-menu'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Hint } from '@/components/ui/hint'
import { IconButton } from '@/components/ui/icon-button'
import { Input } from '@/components/ui/input'
import { Kbd, Shortcut } from '@/components/ui/kbd'
import { ListRow } from '@/components/ui/list-row'
import { Radio, RadioGroup } from '@/components/ui/radio-group'
import { SegmentedControl } from '@/components/ui/segmented'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Toaster } from '@/components/ui/sonner'
import { Spinner } from '@/components/ui/spinner'
import { EmptyState, ErrorState, InlineError, LoadingState, Notice } from '@/components/ui/states'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { TooltipProvider } from '@/components/ui/tooltip'
import { WorkingMark } from '@/lib/motion/WorkingMark'
import '@/index.css'
import '@/styles.css'

const params = new URLSearchParams(location.search)
const scene = params.get('scene') ?? 'all'
const light = params.get('theme') === 'light'
localStorage.setItem('podium.theme.mode', light ? 'light' : 'dark')
document.documentElement.setAttribute('data-theme', 'podium')
document.documentElement.classList.toggle('dark', !light)
if (params.get('density') === 'compact') document.documentElement.dataset.density = 'compact'

const COLUMNS = ['Rest', 'Hover', 'Pressed', 'Focus', 'Disabled', 'Pending'] as const
const FORCE: Partial<Record<(typeof COLUMNS)[number], string>> = {
  Hover: 'hover',
  Pressed: 'hover active',
  Focus: 'focus focus-visible',
}

type Extra = { disabled?: boolean; pending?: boolean }

function StateRow({
  name,
  pending = false,
  children,
}: {
  name: string
  pending?: boolean
  children: (extra: Extra) => ReactElement
}): JSX.Element {
  return (
    <>
      <div className="type-secondary text-muted-foreground">{name}</div>
      {COLUMNS.map((column) => (
        <div key={column} data-force={FORCE[column]} className="flex min-w-0 items-center">
          {column === 'Pending' && !pending ? (
            <span className="text-text-faint">–</span>
          ) : (
            children({ disabled: column === 'Disabled', pending: column === 'Pending' })
          )}
        </div>
      ))}
    </>
  )
}

function Panel({ title, children }: { title: string; children: ReactNode }): JSX.Element {
  return (
    <section
      data-panel={title}
      className="min-w-0 rounded-xl border border-border bg-card p-4 text-foreground"
    >
      <h2 className="mb-3 label-mono">{title}</h2>
      {children}
    </section>
  )
}

function StateGrid({ children }: { children: ReactNode }): JSX.Element {
  return (
    <div className="grid grid-cols-[132px_repeat(6,minmax(0,1fr))] items-center gap-x-4 gap-y-3">
      <span />
      {COLUMNS.map((column) => (
        <span key={column} className="type-micro text-text-dim">
          {column}
        </span>
      ))}
      {children}
    </div>
  )
}

const VIEWS = [
  { value: 'board', label: 'Board' },
  { value: 'list', label: 'List' },
  { value: 'graph', label: 'Timeline', disabled: true },
] as const
type View = (typeof VIEWS)[number]['value']

function Buttons(): JSX.Element {
  return (
    <Panel title="Buttons">
      <StateGrid>
        {(['default', 'outline', 'secondary', 'ghost', 'destructive', 'link'] as const).map(
          (variant) => (
            <StateRow key={variant} name={variant} pending>
              {(extra) => (
                <Button variant={variant} pendingLabel="Starting…" {...extra}>
                  Start agent
                </Button>
              )}
            </StateRow>
          ),
        )}
        <StateRow name="28px, 24px" pending>
          {(extra) => (
            <span className="flex items-center gap-2">
              <Button variant="outline" size="sm" pendingLabel="Open" {...extra}>
                Open
              </Button>
              <Button variant="outline" size="xs" pendingLabel="Open" {...extra}>
                Open
              </Button>
            </span>
          )}
        </StateRow>
        <StateRow name="icon, 32 28 24" pending>
          {(extra) => (
            <span className="flex items-center gap-1">
              <IconButton label="New task" size="default" {...extra}>
                <Plus />
              </IconButton>
              <IconButton label="More" {...extra}>
                <MoreHorizontal />
              </IconButton>
              <IconButton label="Close" size="xs" {...extra}>
                <X />
              </IconButton>
            </span>
          )}
        </StateRow>
      </StateGrid>
    </Panel>
  )
}

function Fields(): JSX.Element {
  const [view, setView] = useState<View>('board')
  return (
    <Panel title="Fields and choices">
      <StateGrid>
        <StateRow name="input">
          {({ disabled }) => <Input aria-label="Name" placeholder="Name" disabled={disabled} />}
        </StateRow>
        <StateRow name="textarea">
          {({ disabled }) => (
            <Textarea
              aria-label="Note"
              defaultValue="Keep the retry"
              disabled={disabled}
              className="min-h-10"
            />
          )}
        </StateRow>
        <StateRow name="select">
          {({ disabled }) => (
            <Select defaultValue="auto" disabled={disabled}>
              <SelectTrigger aria-label="Model" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">auto</SelectItem>
              </SelectContent>
            </Select>
          )}
        </StateRow>
        <StateRow name="combobox">
          {({ disabled }) => (
            <Combobox
              label="Choose a task"
              searchLabel="Search tasks"
              items={[]}
              value=""
              onValueChange={() => {}}
              renderItem={() => null}
              query=""
              onQueryChange={() => {}}
              open={false}
              onOpenChange={() => {}}
              empty="No tasks yet."
              noMatch={() => null}
              disabled={disabled}
            />
          )}
        </StateRow>
        <StateRow name="switch">
          {({ disabled }) => (
            <span className="flex items-center gap-1.5">
              <Switch aria-label="On" defaultChecked disabled={disabled} />
              <Switch aria-label="Off" disabled={disabled} />
              <Switch aria-label="Small, on" size="sm" defaultChecked disabled={disabled} />
              <Switch aria-label="Small, off" size="sm" disabled={disabled} />
            </span>
          )}
        </StateRow>
        <StateRow name="checkbox">
          {({ disabled }) => (
            <span className="flex items-center gap-3">
              <Checkbox aria-label="On" defaultChecked disabled={disabled} />
              <Checkbox aria-label="Off" disabled={disabled} />
              <Checkbox aria-label="Some" indeterminate disabled={disabled} />
            </span>
          )}
        </StateRow>
        <StateRow name="radio">
          {({ disabled }) => (
            <RadioGroup
              aria-label="Where"
              defaultValue="here"
              disabled={disabled}
              className="flex-row gap-3"
            >
              <Radio value="here" aria-label="Here" />
              <Radio value="there" aria-label="There" />
            </RadioGroup>
          )}
        </StateRow>
      </StateGrid>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <SegmentedControl label="View" value={view} onValueChange={setView} options={VIEWS} />
        <SegmentedControl
          label="View, small"
          size="sm"
          value={view}
          onValueChange={setView}
          options={VIEWS}
        />
        <SegmentedControl
          label="View, icons"
          size="sm"
          iconOnly
          value={view === 'graph' ? 'board' : view}
          onValueChange={setView}
          options={[
            { value: 'board', label: 'Board', icon: <LayoutGrid size={14} /> },
            { value: 'list', label: 'List', icon: <List size={14} /> },
          ]}
        />
        <Tabs defaultValue="open">
          <TabsList>
            <TabsTrigger value="open">Open</TabsTrigger>
            <TabsTrigger value="snoozed">Snoozed</TabsTrigger>
            <TabsTrigger value="closed" disabled>
              Closed
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <Tabs defaultValue="open">
          <TabsList variant="line">
            <TabsTrigger value="open">Open</TabsTrigger>
            <TabsTrigger value="snoozed">Snoozed</TabsTrigger>
          </TabsList>
        </Tabs>
        <Input aria-label="Port" aria-invalid defaultValue="80800" className="w-24" />
      </div>
    </Panel>
  )
}

function Labels(): JSX.Element {
  const variants = [
    'secondary',
    'outline',
    'attention',
    'live',
    'success',
    'warning',
    'destructive',
    'proposal',
  ] as const
  return (
    <Panel title="Badges, status words, keycaps">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {variants.map((variant) => (
            <Badge key={variant} variant={variant}>
              {variant}
            </Badge>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {variants.map((variant) => (
            <Badge key={variant} variant={variant} size="sm">
              {variant}
            </Badge>
          ))}
          <Badge size="count">12</Badge>
          <Badge variant="needs-you" size="count">
            3
          </Badge>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <StatusWord tone="needs-you">Needs you · answer</StatusWord>
          <StatusWord tone="working">Working</StatusWord>
          <StatusWord tone="waiting">Waiting on POD-12</StatusWord>
          <StatusWord tone="idle">Idle</StatusWord>
          <StatusWord tone="done">Done</StatusWord>
          <StatusWord tone="error">Stopped with an error</StatusWord>
          <StatusWord tone="warning">Near the limit</StatusWord>
          <StatusWord tone="proposal">Proposed</StatusWord>
        </div>
        <div className="flex flex-wrap items-center gap-4 type-secondary text-muted-foreground">
          <Shortcut keys="mod+k" />
          <Shortcut keys="shift+enter" />
          <Kbd>Esc</Kbd>
          <span className="flex items-center gap-2">
            <Spinner size={12} /> <Spinner /> <Spinner size={16} /> <Spinner size={24} /> loading
          </span>
          <span className="flex items-center gap-2">
            <WorkingMark size={14} /> an agent at work
          </span>
        </div>
      </div>
    </Panel>
  )
}

function Rows(): JSX.Element {
  const open = () => {}
  const actions = (
    <>
      <IconButton label="Pin" size="xs">
        <Pin />
      </IconButton>
      <IconButton label="More" size="xs">
        <MoreHorizontal />
      </IconButton>
    </>
  )
  return (
    <Panel title="List rows">
      <div className="grid grid-cols-2 gap-x-6">
        <div className="flex flex-col gap-0.5">
          <ListRow
            leading={<HelpCircle size={14} className="text-attention" />}
            title="Checkout that survives an outage"
            subtitle="Which retry limit should I use?"
            trailing="12m"
            onClick={open}
          />
          <div data-force="hover" data-force-row>
            <ListRow
              leading={<GitBranch size={14} />}
              title="Hovered, with its actions"
              subtitle="Merge the billing fix"
              actions={actions}
              onClick={open}
            />
          </div>
          <div data-force="hover active">
            <ListRow title="Pressed" subtitle="Second line" onClick={open} />
          </div>
          <div data-force="focus focus-visible">
            <ListRow title="Focused" subtitle="Second line" onClick={open} />
          </div>
        </div>
        <div className="flex flex-col gap-0.5">
          <ListRow title="Selected" subtitle="Second line" selected onClick={open} />
          <ListRow title="Opening" subtitle="Second line" pending onClick={open} />
          <ListRow title="Not available" subtitle="Second line" disabled onClick={open} />
          <ListRow title="One line" trailing="2h" onClick={open} />
        </div>
      </div>
    </Panel>
  )
}

function States(): JSX.Element {
  return (
    <Panel title="Empty, loading, error, offline">
      <div className="grid grid-cols-3 gap-4 [&>*]:rounded-lg [&>*]:border [&>*]:border-hairline-soft">
        <EmptyState
          icon={<FolderPlus />}
          title="No projects yet"
          action={
            <Button size="sm" variant="outline">
              Add a project
            </Button>
          }
        >
          Projects hold the tasks your agents work on.
        </EmptyState>
        <LoadingState label="Loading projects…" />
        <ErrorState title="Couldn't load projects" onRetry={() => {}}>
          The server didn't answer. Your work is safe.
        </ErrorState>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <InlineError onRetry={() => {}}>Couldn't save the name.</InlineError>
        <InlineError retrying onRetry={() => {}}>
          Couldn't save the name.
        </InlineError>
        <Notice tone="offline" title="You're offline">
          Messages wait here and go out when you're back.
        </Notice>
        <Notice title="A new version is ready" onDismiss={() => {}}>
          Agents keep running while it installs.
        </Notice>
        <Notice tone="warning" title="Claude is at 92% of its weekly limit" />
        <Notice
          tone="error"
          title="The agent stopped"
          action={
            <Button size="xs" variant="outline">
              Try again
            </Button>
          }
        >
          Rate limited until 14:00.
        </Notice>
      </div>
    </Panel>
  )
}

function MenuRows(): JSX.Element {
  return (
    <>
      <DropdownMenuItem shortcut="enter">
        <ArrowRight /> Open
      </DropdownMenuItem>
      <DropdownMenuItem shortcut="mod+c">
        <Copy /> Copy link
      </DropdownMenuItem>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Bell /> Snooze
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          <DropdownMenuItem>For 1 hour</DropdownMenuItem>
          <DropdownMenuItem>Until tomorrow</DropdownMenuItem>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuItem disabled description="The agent is mid-turn">
        <ArrowRight /> Hand off
      </DropdownMenuItem>
    </>
  )
}

const TASKS: Record<string, { name: string; detail: string }> = {
  a: { name: 'Checkout that survives an outage', detail: 'HAR-1 · harbor-checkout' },
  b: { name: 'Glossary', detail: 'TID-3 · tidewater-docs' },
  c: { name: 'Glossary', detail: 'LAN-8 · lantern-mobile' },
  d: {
    name: 'Fallback when the provider is down for longer than five minutes and the customer is still on the page',
    detail: 'HAR-9 · harbor-checkout',
  },
}

/** `?scene=combobox`, `combobox-empty`, `-loading`, `-no-match`, `-error`: one opened. */
function ComboboxDemo(): JSX.Element {
  const state = scene.startsWith('combobox') ? scene.slice('combobox-'.length) : null
  const [open, setOpen] = useState(state !== null)
  const [query, setQuery] = useState(
    state === 'no-match' ? 'invoices' : state === 'error' ? 'gloss' : '',
  )
  const [value, setValue] = useState('d')
  const none = state === 'empty' || state === 'loading' || state === 'no-match'
  const items = none
    ? []
    : Object.keys(TASKS).filter((id) =>
        `${TASKS[id]?.name} ${TASKS[id]?.detail}`.toLowerCase().includes(query.toLowerCase()),
      )
  return (
    <div className="w-80">
      <Combobox
        label="Choose a task"
        searchLabel="Search tasks"
        items={items}
        value={value}
        onValueChange={setValue}
        renderItem={(id) => (
          <ComboboxOption detail={TASKS[id]?.detail}>{TASKS[id]?.name}</ComboboxOption>
        )}
        query={query}
        onQueryChange={setQuery}
        open={open}
        onOpenChange={setOpen}
        pending={state === 'loading'}
        error={
          state === 'error'
            ? 'Couldn’t search every task, only the ones on this device.'
            : undefined
        }
        onRetry={state === 'error' ? () => {} : undefined}
        empty="No tasks yet."
        noMatch={(typed) => `No task matches “${typed}”.`}
      />
    </div>
  )
}

function Overlays(): JSX.Element {
  const [menuAt, setMenuAt] = useState<ContextMenuAnchor | null>(
    scene === 'context' ? { x: 220, y: 120 } : null,
  )
  const [picked, setPicked] = useState('nothing yet')
  const [pinned, setPinned] = useState(true)
  useEffect(() => {
    if (scene !== 'toast') return
    // The toaster listens from its own effect, which runs after this one.
    const timer = setTimeout(() => {
      toast.success('Saved', { duration: Infinity })
      toast.error("Couldn't merge the branch", {
        description: 'main has moved. Rebase, then try again.',
        action: { label: 'Rebase', onClick: () => {} },
        duration: Infinity,
      })
      toast.loading('Merging…', { duration: Infinity })
    }, 0)
    return () => clearTimeout(timer)
  }, [])
  return (
    <Panel title="Overlays">
      <div className="flex flex-wrap items-center gap-3">
        <DropdownMenu defaultOpen={scene === 'menu'}>
          <DropdownMenuTrigger render={<Button variant="outline" />}>Menu</DropdownMenuTrigger>
          <DropdownMenuContent className="w-56">
            <MenuRows />
            <DropdownMenuCheckboxItem checked={pinned} onCheckedChange={setPinned}>
              <Pin /> Pinned
            </DropdownMenuCheckboxItem>
            <DropdownMenuItem variant="destructive">
              <Trash2 /> Delete…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          variant="outline"
          data-testid="context-target"
          onContextMenu={(event) => {
            event.preventDefault()
            setMenuAt(contextMenuAnchor(event))
          }}
        >
          Right-click me
        </Button>
        <span data-testid="picked" className="type-secondary text-text-dim">
          Picked: {picked}
        </span>
        <Select defaultOpen={scene === 'select'} defaultValue="medium">
          <SelectTrigger aria-label="Effort" className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectItem value="low">Low</SelectItem>
            <SelectItem value="medium">Medium</SelectItem>
            <SelectItem value="high">High</SelectItem>
            <SelectItem value="max" disabled>
              Max
            </SelectItem>
          </SelectContent>
        </Select>
        <ComboboxDemo />
        <IconButton label="Search" shortcut="mod+k" size="default">
          <Search />
        </IconButton>
        <Hint label="Nothing to merge yet" disabled>
          <Button variant="outline" disabled>
            Merge
          </Button>
        </Hint>
      </div>
      {menuAt && (
        <ContextMenu anchor={menuAt} onClose={() => setMenuAt(null)} label="Task actions">
          <ContextMenuHeading detail="POD-12">TASK</ContextMenuHeading>
          <DropdownMenuItem onClick={() => setPicked('Rename')}>
            <Pencil /> Rename
          </DropdownMenuItem>
          <MenuRows />
          <ContextMenuSection label="Manage">
            <DropdownMenuItem onClick={() => setPicked('Archive')}>
              <FolderPlus /> Archive
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={() => setPicked('Delete')}>
              <Trash2 /> Delete…
            </DropdownMenuItem>
          </ContextMenuSection>
        </ContextMenu>
      )}
      <Dialog defaultOpen={scene === 'dialog'}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New project</DialogTitle>
            <DialogDescription>Agents work in a copy of this folder.</DialogDescription>
          </DialogHeader>
          <Input aria-label="Folder" placeholder="~/code/shop" />
          <DialogFooter>
            <Button variant="outline">Cancel</Button>
            <Button>Add project</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AlertDialog defaultOpen={scene === 'alert'}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this task?</AlertDialogTitle>
            <AlertDialogDescription>
              2 agents stop. You can restore the task later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Panel>
  )
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <ThemeProvider>
    <TooltipProvider>
      <main className="flex min-h-full flex-col gap-4 bg-background p-6">
        {scene === 'all' && (
          <>
            <Buttons />
            <Fields />
            <Labels />
            <Rows />
            <States />
          </>
        )}
        <Overlays />
      </main>
      <Toaster />
    </TooltipProvider>
  </ThemeProvider>,
)
