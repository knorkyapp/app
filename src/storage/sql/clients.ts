// Clients and their goal lists.

import type { Client, ClientGoal, ClientUpdate, NewClient } from '@/domain/types'
import { newClientSchema } from '@/domain/schemas'
import type { SqlRow, SqlTx } from './executor'
import { SetClause, bool, first, num, optNum, optStr, str, type SqlContext } from './common'

/** A goal as a save submits it: an existing goal carries its id, a new one none. */
interface SubmittedGoal {
  id?: string
  label: string
  minutes: number
}

function mapClient(row: SqlRow): Client {
  return {
    id: str(row, 'id'),
    workspaceId: str(row, 'workspace_id'),
    name: str(row, 'name'),
    color: str(row, 'color'),
    icon: str(row, 'icon'),
    hourlyRateCents: optNum(row, 'hourly_rate_cents'),
    currency: str(row, 'currency'),
    lexwareContactId: optStr(row, 'lexware_contact_id'),
    sevdeskContactId: optStr(row, 'sevdesk_contact_id'),
    easybillCustomerId: optStr(row, 'easybill_customer_id'),
    taxType: str(row, 'tax_type') as Client['taxType'],
    taxRatePercentage: num(row, 'tax_rate_percentage'),
    goals: [],
    archived: bool(row, 'archived'),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
    deletedAt: optStr(row, 'deleted_at'),
  }
}

/**
 * A client's goals, ascending by minutes — the order every caller expects.
 * `deleted_at IS NULL` because a removed goal is soft-deleted, so sync can
 * express the removal; it must still be invisible to everything above.
 */
async function loadGoals(tx: Pick<SqlTx, 'all'>, clientId: string): Promise<ClientGoal[]> {
  const rows = await tx.all(
    `SELECT id, client_id, label, minutes FROM client_goals
     WHERE client_id = ? AND deleted_at IS NULL ORDER BY minutes ASC`,
    [clientId],
  )
  return rows.map((r) => ({
    id: str(r, 'id'),
    clientId: str(r, 'client_id'),
    label: str(r, 'label'),
    minutes: num(r, 'minutes'),
  }))
}

/**
 * Every client's goals in one query, grouped by client, each list ascending
 * by minutes. One query beats one per client.
 */
async function goalIndex(tx: Pick<SqlTx, 'all'>): Promise<Map<string, ClientGoal[]>> {
  const rows = await tx.all(
    `SELECT id, client_id, label, minutes FROM client_goals
     WHERE deleted_at IS NULL ORDER BY minutes ASC`,
  )
  const index = new Map<string, ClientGoal[]>()
  for (const r of rows) {
    const goal = {
      id: str(r, 'id'),
      clientId: str(r, 'client_id'),
      label: str(r, 'label'),
      minutes: num(r, 'minutes'),
    }
    const list = index.get(goal.clientId)
    if (list) list.push(goal)
    else index.set(goal.clientId, [goal])
  }
  return index
}

/**
 * The id a submitted goal actually claims, or `undefined` for a brand-new
 * row. An empty id means "brand new", not "the row whose id is the empty
 * string": two new goals in one save would otherwise both insert id "" and
 * collide on `client_goals.id`, rejecting the whole save.
 */
const submittedId = (g: SubmittedGoal): string | undefined => (g.id ? g.id : undefined)

/**
 * Apply the submitted goal list to what is stored: update the goals that came
 * back with an id, insert the ones that did not, and soft-delete the ones the
 * user removed. Goals keep their ids across saves: deleting and reinserting
 * them with fresh ids is harmless on one device, but makes two syncing devices
 * double a client's goals on every save.
 */
function replaceGoals(
  ctx: SqlContext,
  tx: SqlTx,
  clientId: string,
  goals: readonly SubmittedGoal[],
  now: string,
): Promise<void> {
  return tx.savepoint(async (sp) => {
    const keep = goals.map(submittedId).filter((id): id is string => id !== undefined)
    const existing = (
      await sp.all('SELECT id FROM client_goals WHERE client_id = ? AND deleted_at IS NULL', [
        clientId,
      ])
    ).map((r) => str(r, 'id'))
    // Soft delete, like every other entity: a row that is simply gone is the
    // one change "deleting wins" cannot express, so a hard-deleted goal
    // reappears from the other device — and goals feed invoices. Marked
    // first, so a goal removed in the same save cannot collide with a new one
    // put in its place.
    for (const id of existing.filter((id) => !keep.includes(id))) {
      await sp.run('UPDATE client_goals SET deleted_at=?2, updated_at=?2 WHERE id=?1', [id, now])
    }
    for (const g of goals) {
      const id = submittedId(g)
      if (id !== undefined && existing.includes(id)) {
        await sp.run('UPDATE client_goals SET label=?2, minutes=?3, updated_at=?4 WHERE id=?1', [
          id,
          g.label,
          g.minutes,
          now,
        ])
        continue
      }
      // An id we have never seen is treated as new rather than refused: a goal
      // that arrived by sync and was then edited offline must not be lost to a
      // failed lookup.
      //
      // `ON CONFLICT` because the insert can still collide: `existing` holds
      // only this client's live goals, so an id the database keeps as a
      // tombstone — or one belonging to another client — would otherwise fail
      // the whole save. `deleted_at IS NULL` keeps "deleting wins" true by
      // refusing to revive a removed goal, and `client_id` keeps one client's
      // save from overwriting another client's goal. Either way the collision
      // leaves the stored row alone instead of refusing the save.
      await sp.run(
        `INSERT INTO client_goals (id, client_id, label, minutes, created_at, updated_at, deleted_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5, NULL)
         ON CONFLICT(id) DO UPDATE SET
           label      = excluded.label,
           minutes    = excluded.minutes,
           updated_at = excluded.updated_at
         WHERE client_goals.deleted_at IS NULL
           AND client_goals.client_id = excluded.client_id`,
        [id ?? ctx.ids.next(), clientId, g.label, g.minutes, now],
      )
    }
  })
}

/**
 * The same question for a goal list, order-insensitive, by the identity a
 * goal has across saves — `id`, `minutes`, `label`, never `clientId`: what a
 * form submits never carries one.
 */
function sameGoalSet(a: readonly SubmittedGoal[], b: readonly SubmittedGoal[]): boolean {
  if (a.length !== b.length) return false
  const key = (g: SubmittedGoal) => JSON.stringify([g.id ?? '', g.minutes, g.label])
  const ka = a.map(key).sort()
  const kb = b.map(key).sort()
  return ka.every((k, i) => k === kb[i])
}

async function withGoals(tx: Pick<SqlTx, 'all'>, rows: SqlRow[]): Promise<Client[]> {
  const goals = await goalIndex(tx)
  return rows.map((row) => {
    const client = mapClient(row)
    return { ...client, goals: goals.get(client.id) ?? [] }
  })
}

export async function listClients(ctx: SqlContext): Promise<Client[]> {
  return withGoals(
    ctx.db,
    await ctx.db.all(
      'SELECT * FROM clients WHERE deleted_at IS NULL AND archived = 0 ORDER BY name',
    ),
  )
}

export async function listAllClients(ctx: SqlContext): Promise<Client[]> {
  return withGoals(
    ctx.db,
    await ctx.db.all('SELECT * FROM clients WHERE deleted_at IS NULL ORDER BY name'),
  )
}

export async function getClient(tx: Pick<SqlTx, 'all'>, id: string): Promise<Client> {
  const row = await first(tx, 'SELECT * FROM clients WHERE id = ?', [id])
  if (!row) throw new Error(`client ${id} not found`)
  return { ...mapClient(row), goals: await loadGoals(tx, id) }
}

export async function createClient(ctx: SqlContext, input: NewClient): Promise<Client> {
  const c = newClientSchema.parse(input)
  return ctx.db.transaction(async (tx) => {
    const id = ctx.ids.next()
    const now = ctx.clock.nowIso()
    await tx.run(
      `INSERT INTO clients (id, workspace_id, name, color, icon, hourly_rate_cents, currency, lexware_contact_id, sevdesk_contact_id, easybill_customer_id, tax_type, tax_rate_percentage, archived, created_at, updated_at, deleted_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 0, ?13, ?13, NULL)`,
      [
        id,
        c.workspaceId,
        c.name,
        c.color,
        c.icon,
        c.hourlyRateCents,
        c.currency,
        c.lexwareContactId,
        c.sevdeskContactId,
        c.easybillCustomerId,
        c.taxType,
        c.taxRatePercentage,
        now,
      ],
    )
    await replaceGoals(ctx, tx, id, c.goals, now)
    return getClient(tx, id)
  })
}

/**
 * Save the fields the caller actually edited. `baseline` is the client as the
 * caller loaded it; anything equal in both is left alone, so a name another
 * device changed in the meantime survives an edit to the colour.
 *
 * `workspaceId` is deliberately not one of the columns this writes: doing so
 * would let a save move a client to a different workspace, a capability
 * nobody asked for.
 */
export async function updateClient(
  ctx: SqlContext,
  c: ClientUpdate,
  baseline: Client,
): Promise<Client> {
  return ctx.db.transaction(async (tx) => {
    const now = ctx.clock.nowIso()
    const set = new SetClause()
    set.set('name', c.name, baseline.name)
    set.set('color', c.color, baseline.color)
    set.set('icon', c.icon, baseline.icon)
    set.set('hourly_rate_cents', c.hourlyRateCents, baseline.hourlyRateCents)
    set.set('currency', c.currency, baseline.currency)
    set.set('lexware_contact_id', c.lexwareContactId, baseline.lexwareContactId)
    set.set('sevdesk_contact_id', c.sevdeskContactId, baseline.sevdeskContactId)
    set.set('easybill_customer_id', c.easybillCustomerId, baseline.easybillCustomerId)
    set.set('tax_type', c.taxType, baseline.taxType)
    set.set('tax_rate_percentage', c.taxRatePercentage, baseline.taxRatePercentage)
    set.set('archived', c.archived, baseline.archived)

    // Skipped wholesale when the caller did not touch the list, so a name edit
    // does not rewrite every goal row and hand sync a change it then has to
    // merge.
    const goalsChanged = !sameGoalSet(c.goals, baseline.goals)

    if (!set.isEmpty()) {
      if ((await set.apply(tx, 'clients', c.id, now)) === 0) {
        throw new Error(`client ${c.id} not found`)
      }
    } else if (goalsChanged) {
      // No scalar column changed, but the goal list did. The client's own
      // clock is what the reporting layer reads, so a goals-only edit must
      // still bump it — mirrors the tags-changed branch of `updateTask`.
      const changed = await tx.run(
        'UPDATE clients SET updated_at=? WHERE id=? AND deleted_at IS NULL',
        [now, c.id],
      )
      if (changed === 0) throw new Error(`client ${c.id} not found`)
    }
    if (goalsChanged) {
      await replaceGoals(
        ctx,
        tx,
        c.id,
        c.goals.map((g) => ({ id: g.id || undefined, label: g.label, minutes: g.minutes })),
        now,
      )
    }
    return getClient(tx, c.id)
  })
}

export async function archiveClient(ctx: SqlContext, id: string): Promise<void> {
  return ctx.db.transaction(async (tx) => {
    const changed = await tx.run('UPDATE clients SET archived=1, updated_at=? WHERE id=?', [
      ctx.clock.nowIso(),
      id,
    ])
    if (changed === 0) throw new Error(`client ${id} not found`)
  })
}

/** Permanently remove a client by soft-deleting it and all its projects, notes, tasks and entries. */
export async function deleteClient(ctx: SqlContext, id: string): Promise<void> {
  return ctx.db.transaction(async (tx) => {
    const now = ctx.clock.nowIso()
    await tx.run(
      `UPDATE time_entries SET deleted_at=?1, updated_at=?1
       WHERE deleted_at IS NULL AND task_id IN (
         SELECT t.id FROM tasks t JOIN projects p ON t.project_id = p.id WHERE p.client_id = ?2
       )`,
      [now, id],
    )
    await tx.run(
      `UPDATE tasks SET deleted_at=?1, updated_at=?1
       WHERE deleted_at IS NULL AND project_id IN (SELECT id FROM projects WHERE client_id = ?2)`,
      [now, id],
    )
    await tx.run(
      `UPDATE notes SET deleted_at=?1, updated_at=?1
       WHERE deleted_at IS NULL AND (
         client_id = ?2 OR project_id IN (SELECT id FROM projects WHERE client_id = ?2)
       )`,
      [now, id],
    )
    await tx.run(
      'UPDATE projects SET deleted_at=?1, updated_at=?1 WHERE deleted_at IS NULL AND client_id = ?2',
      [now, id],
    )
    const changed = await tx.run(
      'UPDATE clients SET deleted_at=?1, updated_at=?1 WHERE deleted_at IS NULL AND id = ?2',
      [now, id],
    )
    if (changed === 0) throw new Error(`client ${id} not found`)
  })
}
