// Projects.

import type { NewProject, Project } from '@/domain/types'
import { newProjectSchema } from '@/domain/schemas'
import type { SqlRow, SqlTx } from './executor'
import { getClient } from './clients'
import { SetClause, bool, first, optNum, optStr, str, type SqlContext } from './common'
import { defaultProjectId } from '@/domain/defaultProject'
import { DEFAULT_TASK_TYPE } from '@/domain/taskTypes'

function mapProject(row: SqlRow): Project {
  return {
    id: str(row, 'id'),
    workspaceId: str(row, 'workspace_id'),
    clientId: optStr(row, 'client_id'),
    name: str(row, 'name'),
    color: str(row, 'color'),
    hourlyRateCents: optNum(row, 'hourly_rate_cents'),
    defaultTaskType: str(row, 'default_task_type'),
    archived: bool(row, 'archived'),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
    deletedAt: optStr(row, 'deleted_at'),
  }
}

export async function listProjects(ctx: SqlContext): Promise<Project[]> {
  const rows = await ctx.db.all(
    'SELECT * FROM projects WHERE deleted_at IS NULL AND archived = 0 ORDER BY name',
  )
  return rows.map(mapProject)
}

export async function listAllProjects(ctx: SqlContext): Promise<Project[]> {
  const rows = await ctx.db.all('SELECT * FROM projects WHERE deleted_at IS NULL ORDER BY name')
  return rows.map(mapProject)
}

async function getProject(tx: SqlTx, id: string): Promise<Project> {
  const row = await first(tx, 'SELECT * FROM projects WHERE id = ?', [id])
  if (!row) throw new Error(`project ${id} not found`)
  return mapProject(row)
}

/** A project's client must live in the project's workspace. */
async function checkClientWorkspace(
  tx: SqlTx,
  clientId: string | null,
  workspaceId: string,
): Promise<void> {
  if (clientId === null) return
  const client = await getClient(tx, clientId)
  if (client.workspaceId !== workspaceId) {
    throw new Error(`client ${clientId} is not in workspace ${workspaceId}`)
  }
}

export async function createProject(ctx: SqlContext, input: NewProject): Promise<Project> {
  const p = newProjectSchema.parse(input)
  return ctx.db.transaction(async (tx) => {
    await checkClientWorkspace(tx, p.clientId, p.workspaceId)
    const id = ctx.ids.next()
    const now = ctx.clock.nowIso()
    await tx.run(
      `INSERT INTO projects (id, workspace_id, client_id, name, color, hourly_rate_cents, default_task_type, archived, created_at, updated_at, deleted_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?8, 0, ?7, ?7, NULL)`,
      [
        id,
        p.workspaceId,
        p.clientId,
        p.name,
        p.color,
        p.hourlyRateCents,
        now,
        p.defaultTaskType ?? DEFAULT_TASK_TYPE,
      ],
    )
    return getProject(tx, id)
  })
}

export async function ensureDefaultProject(
  ctx: SqlContext,
  input: { clientId: string; name: string },
): Promise<Project> {
  return ctx.db.transaction(async (tx) => {
    const client = await getClient(tx, input.clientId)
    if (client.deletedAt !== null) throw new Error(`client ${input.clientId} not found`)
    const id = defaultProjectId(client.id)
    const now = ctx.clock.nowIso()
    const row = await first(tx, 'SELECT * FROM projects WHERE id = ?', [id])
    if (!row) {
      const p = newProjectSchema.parse({
        ...input,
        color: client.color,
        workspaceId: client.workspaceId,
      })
      await tx.run(
        `INSERT INTO projects (id, workspace_id, client_id, name, color, hourly_rate_cents, archived, created_at, updated_at, deleted_at)
         VALUES (?1, ?2, ?3, ?4, ?5, NULL, 0, ?6, ?6, NULL)`,
        [id, client.workspaceId, client.id, p.name, p.color, now],
      )
    } else if (optStr(row, 'deleted_at') !== null || bool(row, 'archived')) {
      await tx.run(
        'UPDATE projects SET deleted_at = NULL, archived = 0, updated_at = ?2 WHERE id = ?1',
        [id, now],
      )
    }
    return getProject(tx, id)
  })
}

/**
 * Save the fields the caller actually edited. `baseline` is the project as
 * the caller loaded it; anything equal in both is left alone.
 *
 * `workspaceId` is deliberately not one of the columns this writes: a project
 * cannot change workspace, and the consistency check validates
 * `p.workspaceId` against the client's on the assumption that it is the value
 * already stored — writing it would outflank that check.
 */
export async function updateProject(
  ctx: SqlContext,
  p: Project,
  baseline: Project,
): Promise<Project> {
  return ctx.db.transaction(async (tx) => {
    // First, so nothing is written when it fails.
    await checkClientWorkspace(tx, p.clientId, p.workspaceId)
    const now = ctx.clock.nowIso()
    const set = new SetClause()
    set.set('client_id', p.clientId, baseline.clientId)
    set.set('name', p.name, baseline.name)
    set.set('color', p.color, baseline.color)
    set.set('hourly_rate_cents', p.hourlyRateCents, baseline.hourlyRateCents)
    set.set('default_task_type', p.defaultTaskType, baseline.defaultTaskType)
    set.set('archived', p.archived, baseline.archived)
    if (!set.isEmpty() && (await set.apply(tx, 'projects', p.id, now)) === 0) {
      throw new Error(`project ${p.id} not found`)
    }
    return getProject(tx, p.id)
  })
}

export async function archiveProject(ctx: SqlContext, id: string): Promise<void> {
  return ctx.db.transaction(async (tx) => {
    const changed = await tx.run('UPDATE projects SET archived=1, updated_at=? WHERE id=?', [
      ctx.clock.nowIso(),
      id,
    ])
    if (changed === 0) throw new Error(`project ${id} not found`)
  })
}
