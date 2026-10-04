import type { Client, ClientUpdate, NewClient, Project, Task } from '@/domain/types'
import type { Clock, IdGen } from '../../Repository'
import { createTestSqlRepository, type TestSqlRepository } from './testRepository'

/**
 * A SQL repository with a frozen clock that only `tick` moves, a minute at a
 * time — so a write that should not happen shows up as a changed
 * `updated_at` instead of passing because both writes landed in the same
 * millisecond.
 */
export function frozen(): { repo: TestSqlRepository; tick: () => void } {
  let t = Date.parse('2026-01-01T00:00:00.000Z')
  const clock: Clock = { nowIso: () => new Date(t).toISOString() }
  let n = 0
  const ids: IdGen = { next: () => `id-${String(++n).padStart(4, '0')}` }
  return { repo: createTestSqlRepository({ clock, ids }), tick: () => (t += 60_000) }
}

/** One value from the raw database. */
export function scalar(repo: TestSqlRepository, sql: string, ...params: unknown[]): unknown {
  const row = repo.database.prepare(sql).all(...(params as never[]))[0]
  return row ? Object.values(row)[0] : undefined
}

/** Every row of a query on the raw database. */
export function rows(
  repo: TestSqlRepository,
  sql: string,
  ...params: unknown[]
): Record<string, unknown>[] {
  return repo.database.prepare(sql).all(...(params as never[]))
}

/** Run a statement on the raw database, bypassing the repository. */
export function exec(repo: TestSqlRepository, sql: string, ...params: unknown[]): void {
  repo.database.prepare(sql).run(...(params as never[]))
}

export function updatedAtOf(repo: TestSqlRepository, table: string, id: string): string {
  return scalar(repo, `SELECT updated_at FROM ${table} WHERE id = ?`, id) as string
}

/** Rows written on this connection so far. */
export function totalChanges(repo: TestSqlRepository): number {
  return scalar(repo, 'SELECT total_changes()') as number
}

export async function makeWorkspace(repo: TestSqlRepository): Promise<string> {
  return (await repo.createWorkspace({ name: 'WS', color: '#123456' })).id
}

export function sampleClient(workspaceId: string): NewClient {
  return { workspaceId, name: 'Acme', color: '#ff0000' }
}

/** What a client form sends back: the client as loaded. */
export function asUpdate(c: Client): ClientUpdate {
  return { ...c, goals: c.goals.map((g) => ({ ...g })) }
}

export async function makeProject(repo: TestSqlRepository, workspaceId: string): Promise<Project> {
  const client = await repo.createClient(sampleClient(workspaceId))
  return repo.createProject({
    workspaceId,
    clientId: client.id,
    name: 'Website',
    color: '#00ff00',
  })
}

export async function makeTask(repo: TestSqlRepository, workspaceId: string): Promise<Task> {
  const project = await makeProject(repo, workspaceId)
  return repo.createTask({ projectId: project.id, title: 'Write the spec' })
}
