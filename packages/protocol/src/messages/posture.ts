import { MAX_SKILL_RULES, PlanMode, SkillName } from '@podium/model'
import { z } from 'zod'

/**
 * How far an agent goes without asking a person, in Podium's words (POD-6858,
 * docs/design/harness-session-posture.md §4.3). No harness vocabulary: each
 * adapter's posture section maps it onto its own flags.
 *
 * - `supervised`: asks before it edits or runs a command.
 * - `autonomous`: works without asking, inside the harness's own safety net.
 * - `{ native }`: a mode the person picked from that harness's own served
 *   list. Opaque to product code.
 *
 * Folder trust is not a field: every folder a Podium session runs in was
 * chosen in Podium, so it is always trusted.
 *
 * `skillsOff`: skills the person switched off for this agent program in this
 * project, by name (`skillsForStart` in @podium/model). A harness that can
 * leave a skill out per launch does; for the others it has no effect, and the
 * Skills page says so. A daemon from before it strips the field.
 *
 * `skillsOnly`: the skills the project's profile keeps on. The daemon turns it
 * into more `skillsOff` before the launch, because only the machine knows what
 * is installed (`apps/daemon/src/skills/profile.ts`); no adapter reads it.
 *
 * `plan`: the session plans before it builds (POD-120), in the harness's own plan
 * mode. `mode` stays what the session works in once a plan is approved. A daemon
 * from before it strips the field and starts the session without planning.
 */
export const SessionPostureSchema = z.object({
  mode: z.union([z.enum(['supervised', 'autonomous']), z.object({ native: z.string().min(1) })]),
  skillsOff: z.array(SkillName).max(MAX_SKILL_RULES).optional(),
  skillsOnly: z
    .array(SkillName)
    .max(2 * MAX_SKILL_RULES)
    .optional(),
  plan: PlanMode.optional(),
})
export type SessionPosture = z.infer<typeof SessionPostureSchema>

/** The posture a session gets when nobody chose one (operator decision 2). */
export const DEFAULT_SESSION_POSTURE: SessionPosture = { mode: 'autonomous' }
