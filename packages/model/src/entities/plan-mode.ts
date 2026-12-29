import { z } from 'zod'

/**
 * WHETHER A SESSION PLANS BEFORE IT BUILDS (POD-120), in Podium's words. Each agent program has
 * a plan mode of its own (Claude Code's and Grok's permission mode, Codex's collaboration mode,
 * OpenCode's `plan` agent, Cursor's and Antigravity's `plan` mode); the adapters and drivers map
 * these onto it.
 *
 * - `review`: it plans, then waits for the person to approve the plan or ask for changes.
 * - `auto`: it plans, then starts building without asking.
 *
 * An approved plan ends plan mode; the session goes on in the permission mode it started with.
 */
export const PlanMode = z.enum(['review', 'auto'])
export type PlanMode = z.infer<typeof PlanMode>

/** {@link PlanMode}, or `off`: what a person picks and what a machine reports. */
export const PlanModeChoice = z.enum(['off', 'review', 'auto'])
export type PlanModeChoice = z.infer<typeof PlanModeChoice>
