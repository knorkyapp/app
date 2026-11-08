// Why time was refused on a task, as data: the screen that shows the refusal
// words it.

/** The task does not track time (a to-do, or a type this app does not know). */
export class TaskHoldsNoTimeError extends Error {
  constructor(readonly taskId: string) {
    super(`task ${taskId} does not track time`)
    this.name = 'TaskHoldsNoTimeError'
  }
}
