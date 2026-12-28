/**
 * OPEN "NEW TASK" ALREADY FILLED IN, from anywhere. `NewTaskHost`, mounted once in the app
 * shell, shows the ordinary New task dialog for the latest request. Nothing is created until
 * the person submits it.
 *
 * No React or dialog imports, so a caller pays nothing for the dialog until it opens.
 */
import { action, observableRef } from 'mobx'

export interface NewTaskRequest {
  readonly repoPath: string
  /** The machine to run on, chosen in the dialog; absent leaves it on Auto. */
  readonly machineId?: string
  readonly title: string
  readonly description: string
  /** The GitHub issue the new task is linked to. */
  readonly githubIssueUrl?: string
}

interface OpenRequest extends NewTaskRequest {
  /** A new number per opening: a second request starts a fresh dialog. */
  readonly opening: number
}

class NewTaskState {
  @observableRef accessor request: OpenRequest | null = null
}
const state = new NewTaskState()
let openings = 0

/** Open the prefilled dialog (replacing an open one). */
export const openNewTask = action((request: NewTaskRequest): void => {
  state.request = { ...request, opening: ++openings }
})

/** Close the dialog, if open. */
export const closeNewTask = action((): void => {
  state.request = null
})

/** The open request, observed by the host. */
export function newTaskRequest(): OpenRequest | null {
  return state.request
}
