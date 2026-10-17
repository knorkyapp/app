// Why an issue link was refused, as data: the screen that shows the refusal
// words it, and can offer the task that already holds the issue.

/** The issue already belongs to another task — one issue, one task. */
export class IssueAlreadyLinkedError extends Error {
  constructor(
    /** the issue's identifier (ENG-214), or its id before that is known */
    readonly issue: string,
    /** the task that holds it */
    readonly taskId: string,
  ) {
    super(`issue ${issue} is already linked to task ${taskId}`)
    this.name = 'IssueAlreadyLinkedError'
  }
}
