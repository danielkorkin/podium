/**
 * EVERY SCREEN THAT IS NEW ON THE PHONE, in one list: its name, its symbol, its Labs flag, and the
 * task that builds it. The entry rows on Projects, Usage and Settings and the placeholder each
 * route shows until then are drawn from here, so a row and its screen cannot disagree.
 *
 * Building one: replace the route file's `placeholder('…')` with your screen, and drop `soon`.
 * Rows with `soon` are only shown in development builds, so nobody meets an empty screen.
 */
import type { FeatureId } from '@podium/protocol'
import {
  type AppIcon,
  Bell,
  Book,
  ChartBar,
  CircleDot,
  Cpu,
  FileText,
  Folder,
  GitBranch,
  GitCommit,
  GitMerge,
  History,
  Key,
  ListChecks,
  Moon,
  Pencil,
  Puzzle,
  RefreshCw,
  Repeat,
  Square,
  SquareTerminal,
  UserPlus,
  Users,
  Workflow,
} from '../components/icons'

export interface Place {
  readonly title: string
  readonly icon: AppIcon
  /** What the person finds there, for the placeholder. */
  readonly about: string
  /** Hidden, row and screen, unless this Labs feature is on. */
  readonly feature?: FeatureId
  /** Not built yet: the task that builds it. */
  readonly soon?: string
}

const place = (p: Place): Place => p

export const PLACES = {
  // One project (POD-184, POD-185)
  project: place({
    title: 'Project',
    icon: Folder,
    about: 'Pull requests, GitHub issues, files and changes of this project.',
  }),
  pullRequests: place({
    title: 'Pull requests',
    icon: GitMerge,
    about: 'Open pull requests, their checks and reviews.',
    soon: 'POD-184',
  }),
  pullRequest: place({
    title: 'Pull request',
    icon: GitMerge,
    about: 'Its checks, reviews, comments and changes.',
    soon: 'POD-184',
  }),
  githubIssues: place({
    title: 'GitHub issues',
    icon: CircleDot,
    about: 'Issues on GitHub, and starting a task from one.',
    soon: 'POD-184',
  }),
  githubIssue: place({
    title: 'GitHub issue',
    icon: CircleDot,
    about: 'The issue, its comments, and starting a task from it.',
    soon: 'POD-184',
  }),
  branches: place({
    title: 'Branches',
    icon: GitBranch,
    about: 'Branches and the tasks they belong to.',
    soon: 'POD-184',
  }),
  files: place({
    title: 'Files',
    icon: Folder,
    about: 'The project’s files, to read.',
    soon: 'POD-185',
  }),
  file: place({
    title: 'File',
    icon: FileText,
    about: 'One file, to read.',
    soon: 'POD-185',
  }),
  changes: place({
    title: 'Changes',
    icon: FileText,
    about: 'What changed, file by file.',
    soon: 'POD-185',
  }),
  commits: place({
    title: 'Commits',
    icon: GitCommit,
    about: 'Commits and what each one changed.',
    soon: 'POD-185',
  }),
  checkpoints: place({
    title: 'Checkpoints',
    icon: History,
    about: 'Files saved after each agent turn, and putting them back.',
    soon: 'POD-185',
  }),
  // Every project (POD-186)
  automations: place({
    title: 'Automations',
    icon: Repeat,
    about: 'Agent work that starts on a schedule.',
    feature: 'automations',
    soon: 'POD-186',
  }),
  automation: place({
    title: 'Automation',
    icon: Repeat,
    about: 'When it runs, what it does, and its past runs.',
    feature: 'automations',
    soon: 'POD-186',
  }),
  newAutomation: place({
    title: 'New automation',
    icon: Repeat,
    about: 'Choose when it runs and what the agent does.',
    feature: 'automations',
    soon: 'POD-186',
  }),
  workflows: place({
    title: 'Workflows',
    icon: Workflow,
    about: 'Work in several steps, with the runs in progress.',
    feature: 'workflows',
    soon: 'POD-186',
  }),
  workflowRun: place({
    title: 'Workflow run',
    icon: Workflow,
    about: 'Each step of this run and how it went.',
    feature: 'workflows',
    soon: 'POD-186',
  }),
  workflowLibrary: place({
    title: 'Workflow library',
    icon: Workflow,
    about: 'The workflows you can run.',
    feature: 'workflows',
    soon: 'POD-186',
  }),
  agentProfiles: place({
    title: 'Agent profiles',
    icon: Cpu,
    about: 'The agents that workflows use.',
    feature: 'workflows',
    soon: 'POD-186',
  }),
  // Usage (POD-187)
  planHistory: place({
    title: 'Plan history',
    icon: ChartBar,
    about: 'How much of each plan was used, week by week.',
    soon: 'POD-187',
  }),
  taskCosts: place({
    title: 'All tasks',
    icon: ListChecks,
    about: 'What each task cost.',
    soon: 'POD-187',
  }),
  providers: place({
    title: 'Providers',
    icon: ChartBar,
    about: 'Usage for each provider and account.',
    soon: 'POD-187',
  }),
  // Settings (POD-188, POD-197, POD-198)
  notifications: place({
    title: 'Notifications',
    icon: Bell,
    about: 'What may interrupt you, and when.',
    soon: 'POD-188',
  }),
  account: place({
    title: 'Account',
    icon: Users,
    about: 'Your name, password and sign-in.',
    soon: 'POD-188',
  }),
  updates: place({
    title: 'Updates',
    icon: RefreshCw,
    about: 'The version of Podium on each computer.',
    soon: 'POD-188',
  }),
  agentDefaults: place({
    title: 'Agent defaults',
    icon: Cpu,
    about: 'The agent, model and effort new work starts with.',
    soon: 'POD-188',
  }),
  keepAwake: place({
    title: 'Keep awake',
    icon: Moon,
    about: 'Whether a computer stays awake while agents work.',
    soon: 'POD-188',
  }),
  projectSettings: place({
    title: 'Projects',
    icon: Folder,
    about: 'The projects Podium knows, and how each is set up.',
    soon: 'POD-188',
  }),
  machines: place({
    title: 'Machines',
    icon: SquareTerminal,
    about: 'The computers your agents run on.',
    soon: 'POD-188',
  }),
  machine: place({
    title: 'Machine',
    icon: SquareTerminal,
    about: 'Its agents, projects and state.',
    soon: 'POD-188',
  }),
  credentials: place({
    title: 'Credentials',
    icon: Key,
    about: 'The plans and keys your agents use.',
    soon: 'POD-197',
  }),
  credential: place({
    title: 'Credential',
    icon: Key,
    about: 'What it is used for and who may use it.',
    soon: 'POD-197',
  }),
  newCredential: place({
    title: 'Add a credential',
    icon: Key,
    about: 'Sign in with a plan, or add a key.',
    soon: 'POD-197',
  }),
  shareCredential: place({
    title: 'Share a credential',
    icon: UserPlus,
    about: 'Choose who else may use it.',
    soon: 'POD-197',
  }),
  memory: place({
    title: 'Memory',
    icon: Book,
    about: 'What agents remember between tasks.',
    soon: 'POD-198',
  }),
  prompts: place({
    title: 'Saved prompts',
    icon: Pencil,
    about: 'Prompts you use again and again.',
    soon: 'POD-198',
  }),
  prompt: place({
    title: 'Saved prompt',
    icon: Pencil,
    about: 'Its name and text.',
    soon: 'POD-198',
  }),
  skills: place({
    title: 'Skills',
    icon: Square,
    about: 'What agents have been taught to do.',
    soon: 'POD-198',
  }),
  tools: place({
    title: 'MCP and plugins',
    icon: Puzzle,
    about: 'Tools your agents can reach.',
    soon: 'POD-198',
  }),
  agentRules: place({
    title: 'Agent rules',
    icon: FileText,
    about: 'Instructions every agent follows.',
    soon: 'POD-198',
  }),
  projectRules: place({
    title: 'Project rules',
    icon: FileText,
    about: 'Instructions for agents in one project.',
    soon: 'POD-198',
  }),
  members: place({
    title: 'Members',
    icon: Users,
    about: 'Who can use this server, and what they may do.',
    soon: 'POD-198',
  }),
} as const satisfies Record<string, Place>

export type PlaceName = keyof typeof PLACES
