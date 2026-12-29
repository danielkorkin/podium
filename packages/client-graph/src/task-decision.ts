import { lazy } from '@podium/mobx-helpers'
import { action, observable } from 'mobx'
import type { IssueModel, SessionModel } from './models'

export type DecisionTask = Pick<IssueModel, 'sessions'>

/** What a task's open diff can decide: the offers its agents wait on, newest first. */
export class TaskDecisionView {
  /** The offer just answered here, by its time. */
  @observable accessor answered: string | null = null

  constructor(private readonly task: DecisionTask) {}

  /** An agent on this task is computing now, so its files can still change. */
  @lazy get working(): boolean {
    return this.task.sessions.ready.some(
      (session) => !session.archived && session.word === 'working',
    )
  }
  @lazy get waiting(): SessionModel[] {
    return this.task.sessions.ready
      .filter((session) => !session.archived && session.offer)
      .sort((a, b) => ((a.offer?.createdAt ?? '') < (b.offer?.createdAt ?? '') ? 1 : -1))
  }
  @lazy get next(): SessionModel | undefined {
    return this.waiting.find((session) => session.offer?.createdAt !== this.answered)
  }
  @action answer(at: string): void {
    this.answered = at
  }
}
