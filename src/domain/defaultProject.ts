// A client's own place for tasks that belong to no project of theirs.
//
// Tasks need a project (tasks.project_id is NOT NULL), so a task "without a
// project" lives in this one, made the first time a client gets such a task.
// Its id is derived from the client's, never random: every device names the
// same project, so two devices making it at once make one row, and any code
// can tell it apart without a column of its own.

const SUFFIX = ':no-project'

/** The id the client's no-project project has, or would have. */
export function defaultProjectId(clientId: string): string {
  return `${clientId}${SUFFIX}`
}

/** True for the id of a client's no-project project. */
export function isDefaultProjectId(id: string): boolean {
  return id.endsWith(SUFFIX) && id.length > SUFFIX.length
}

/** The client a no-project project id belongs to. */
export function clientOfDefaultProject(id: string): string {
  return id.slice(0, -SUFFIX.length)
}

/** True for a client's no-project project. */
export function isDefaultProject(p: { id: string; clientId: string | null }): boolean {
  return p.clientId !== null && p.id === defaultProjectId(p.clientId)
}
