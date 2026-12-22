import { describe, it, expect, beforeEach } from 'vitest'
import { defaultProjectId, isDefaultProject } from '@/domain/defaultProject'
import type { Clock, IdGen, Repository } from './Repository'
import type { SavedView, TimeEntry } from '@/domain/types'
import { TaskHoldsNoTimeError } from './taskTypeErrors'

/**
 * The behaviour every Repository must share, run against each one: the
 * memory adapter (demo mode and most frontend tests) and the SQL adapter (the
 * desktop, and the signed-in web app). A test here that one passes and the
 * other fails means the two have drifted apart.
 */

/** A repository plus the two test seams both adapters offer. */
export type ContractRepository = Repository & {
  /** A running entry with a NULL owner, as written before entries had owners. */
  setEntryOwner(id: string, owner: string | null): Promise<TimeEntry>
  /** A heartbeat no product path writes directly. */
  setEntryHeartbeat(id: string, heartbeatAt: string): Promise<TimeEntry>
  /** Any type string, as a newer app might have synced. No product path writes it. */
  setTaskType(id: string, taskType: string): Promise<void>
}

export type RepositoryFactory = (deps?: { clock?: Clock; ids?: IdGen }) => ContractRepository

export function repositoryContract(name: string, createRepo: RepositoryFactory): void {
  /** Deterministic seams. */
  function fixtures(): { repo: ContractRepository; tick: () => void } {
    let t = Date.parse('2026-06-04T08:00:00.000Z')
    const clock: Clock = { nowIso: () => new Date(t).toISOString() }
    let n = 0
    const ids: IdGen = { next: () => `id-${++n}` }
    const repo = createRepo({ clock, ids })
    return { repo, tick: () => (t += 60_000) }
  }

  /** Creates a workspace and returns its id; clients and projects require one. */
  async function seedWorkspace(repo: Repository): Promise<string> {
    const ws = await repo.createWorkspace({ name: 'WS', color: '#000000' })
    return ws.id
  }

  /** Setup helper that creates a repo with a workspace + project + task ready to use. */
  async function setup() {
    const { repo, tick } = fixtures()
    const workspaceId = await seedWorkspace(repo)
    const p = await repo.createProject({ workspaceId, name: 'Website', color: '#00ff00' })
    const task = await repo.createTask({ projectId: p.id, title: 'Build' })
    return { repo, tick, taskId: task.id, workspaceId }
  }

  describe(`${name} — workspaces`, () => {
    let repo: Repository
    beforeEach(() => (repo = fixtures().repo))

    it('creates and lists a workspace with defaults applied', async () => {
      const w = await repo.createWorkspace({ name: 'Acme HQ', color: '#ff0000' })
      expect(w.currency).toBe('EUR')
      expect(w.archived).toBe(false)
      expect(w.organizationId).toBeNull()
      expect(w.sortOrder).toBe(0)
      expect(await repo.listWorkspaces()).toHaveLength(1)
    })

    it('validates input (empty name rejected)', async () => {
      await expect(repo.createWorkspace({ name: '', color: '#fff000' })).rejects.toThrow()
    })

    it('archiving hides the workspace from list but keeps it retrievable internally', async () => {
      const w = await repo.createWorkspace({ name: 'Acme HQ', color: '#ff0000' })
      await repo.archiveWorkspace(w.id)
      expect(await repo.listWorkspaces()).toHaveLength(0)
      expect(await repo.listAllWorkspaces()).toHaveLength(1)
    })

    it('updateWorkspace round-trips changes', async () => {
      const w = await repo.createWorkspace({ name: 'Acme HQ', color: '#ff0000' })
      const updated = await repo.updateWorkspace({ ...w, name: 'Acme Global' }, w)
      expect(updated.name).toBe('Acme Global')
      const reloaded = (await repo.listAllWorkspaces()).find((x) => x.id === w.id)
      expect(reloaded?.name).toBe('Acme Global')
    })

    // `baseline` is the row the caller loaded before editing, same contract as
    // `updateTask`: only the columns that differ from it are written, so a
    // value another device changed in the meantime survives an edit to an
    // unrelated field.
    it('does not write a field the caller never edited', async () => {
      const loaded = await repo.createWorkspace({ name: 'Acme HQ', color: '#ff0000' })

      // another device renames it behind the caller's back
      await repo.updateWorkspace({ ...loaded, name: 'Renamed elsewhere' }, loaded)

      // the caller still holds the original and edits only the colour
      const saved = await repo.updateWorkspace({ ...loaded, color: '#00ff00' }, loaded)

      expect(saved.color).toBe('#00ff00')
      // the name was never edited, so the save must not have written it
      expect(saved.name).toBe('Renamed elsewhere')
    })

    it('clears a nullable field to null as a real write', async () => {
      // `null` must be written, not treated as "leave alone" — otherwise a
      // future refactor could special-case it as absent-therefore-unchanged.
      const { repo, tick } = fixtures()
      const created = await repo.createWorkspace({
        name: 'Acme HQ',
        color: '#ff0000',
        hourlyRateCents: 9500,
        organizationId: 'org-1',
      })
      tick()

      const saved = await repo.updateWorkspace(
        { ...created, hourlyRateCents: null, organizationId: null },
        created,
      )

      expect(saved.hourlyRateCents).toBeNull()
      expect(saved.organizationId).toBeNull()
      expect(saved.updatedAt).not.toBe(created.updatedAt)
    })

    it('an unchanged workspace save does not bump updatedAt', async () => {
      const { repo, tick } = fixtures()
      const loaded = await repo.createWorkspace({ name: 'Acme HQ', color: '#ff0000' })
      tick() // move the clock forward so an accidental bump would be visible

      const saved = await repo.updateWorkspace({ ...loaded }, loaded)

      expect(saved.updatedAt).toBe(loaded.updatedAt)
    })

    it('changing one workspace field bumps updatedAt', async () => {
      const { repo, tick } = fixtures()
      const loaded = await repo.createWorkspace({ name: 'Acme HQ', color: '#ff0000' })
      tick()

      const saved = await repo.updateWorkspace({ ...loaded, archived: true }, loaded)

      expect(saved.archived).toBe(true)
      expect(saved.updatedAt).not.toBe(loaded.updatedAt)
    })

    it('deleteWorkspace cascades soft-delete to its clients, projects, tasks and entries', async () => {
      const w = await repo.createWorkspace({ name: 'Acme HQ', color: '#ff0000' })
      const c = await repo.createClient({ workspaceId: w.id, name: 'Acme', color: '#ff0000' })
      const p = await repo.createProject({
        workspaceId: w.id,
        name: 'Website',
        color: '#00ff00',
        clientId: c.id,
      })
      const t = await repo.createTask({ projectId: p.id, title: 'Build' })
      const e = await repo.startTimer(t.id, '', 'test-device')
      await repo.stopTimer(e.id, 0)

      await repo.deleteWorkspace(w.id)

      expect(await repo.listAllWorkspaces()).toHaveLength(0)
      expect(await repo.listAllClients()).toHaveLength(0)
      expect(await repo.listAllProjects()).toHaveLength(0)
      expect(await repo.listTasks({ projectId: p.id, includeDone: true })).toHaveLength(0)
      expect(
        await repo.listEntries({
          from: '1970-01-01T00:00:00.000Z',
          to: '2999-12-31T00:00:00.000Z',
        }),
      ).toHaveLength(0)
    })
  })

  describe(`${name} — clients`, () => {
    let repo: Repository
    beforeEach(() => (repo = fixtures().repo))

    it('creates and lists a client with defaults applied', async () => {
      const workspaceId = await seedWorkspace(repo)
      const c = await repo.createClient({ workspaceId, name: 'Acme', color: '#ff0000' })
      expect(c.workspaceId).toBe(workspaceId)
      expect(c.currency).toBe('EUR')
      expect(c.archived).toBe(false)
      expect(await repo.listClients()).toHaveLength(1)
    })

    it('validates input (empty name rejected)', async () => {
      const workspaceId = await seedWorkspace(repo)
      await expect(repo.createClient({ workspaceId, name: '', color: '#fff000' })).rejects.toThrow()
    })

    it('validates input (missing workspaceId rejected)', async () => {
      await expect(
        // @ts-expect-error deliberately omitting the required workspaceId
        repo.createClient({ name: 'Acme', color: '#fff000' }),
      ).rejects.toThrow()
    })

    it('archiving hides the client from list but keeps it retrievable internally', async () => {
      const workspaceId = await seedWorkspace(repo)
      const c = await repo.createClient({ workspaceId, name: 'Acme', color: '#ff0000' })
      await repo.archiveClient(c.id)
      expect(await repo.listClients()).toHaveLength(0)
    })

    it('round-trips a list of client goals, sorted ascending', async () => {
      const repo = createRepo()
      const ws = await repo.createWorkspace({ name: 'WS', color: '#123456' })
      const created = await repo.createClient({
        workspaceId: ws.id,
        name: 'Acme',
        color: '#ff0000',
        goals: [
          { label: 'Stretch', minutes: 6000 },
          { label: 'Minimum', minutes: 3600 },
        ],
      })

      expect(created.goals.map((g) => g.minutes)).toEqual([3600, 6000])
      expect(created.goals[0].label).toBe('Minimum')
      expect(created.goals[0].clientId).toBe(created.id)
      expect(created.goals[0].id).toBeTruthy()

      const [reloaded] = await repo.listClients()
      expect(reloaded.goals.map((g) => g.minutes)).toEqual([3600, 6000])
    })

    it('replaces the whole goal list on update, dropping removed ones', async () => {
      const repo = createRepo()
      const ws = await repo.createWorkspace({ name: 'WS', color: '#123456' })
      const created = await repo.createClient({
        workspaceId: ws.id,
        name: 'Acme',
        color: '#ff0000',
        goals: [
          { label: 'a', minutes: 3600 },
          { label: 'b', minutes: 4800 },
        ],
      })

      await repo.updateClient(
        { ...created, goals: [{ ...created.goals[1], minutes: 5400 }] },
        created,
      )

      const [reloaded] = await repo.listClients()
      expect(reloaded.goals).toHaveLength(1)
      expect(reloaded.goals[0].minutes).toBe(5400)
    })

    it('honours a goal id it has never seen rather than assigning a new one', async () => {
      // A goal that arrived by sync, or from a restored backup, and was then edited
      // offline must not be given a fresh identity by the save that carries it.
      // `replaceGoals` in sql/clients.ts treats an unknown id the same way.
      const repo = createRepo()
      const ws = await repo.createWorkspace({ name: 'WS', color: '#123456' })
      const created = await repo.createClient({
        workspaceId: ws.id,
        name: 'Acme',
        color: '#ff0000',
        goals: [{ id: 'g-from-elsewhere', label: 'Minimum', minutes: 3600 }],
      })
      expect(created.goals.map((g) => g.id)).toEqual(['g-from-elsewhere'])

      const updated = await repo.updateClient(
        {
          ...created,
          goals: [
            ...created.goals,
            { id: 'g-from-elsewhere-too', clientId: created.id, label: 'Stretch', minutes: 6000 },
          ],
        },
        created,
      )

      expect(updated.goals.map((g) => g.id)).toEqual(['g-from-elsewhere', 'g-from-elsewhere-too'])
    })

    it('reads an empty goal id as "brand new", like both repositories do', async () => {
      // `submittedGoalId` here and `submittedId` in sql/clients.ts both normalise '', so
      // the schema must accept it too, or one payload would throw in memory and
      // save on the desktop.
      const repo = createRepo()
      const ws = await repo.createWorkspace({ name: 'WS', color: '#123456' })

      const created = await repo.createClient({
        workspaceId: ws.id,
        name: 'Acme',
        color: '#ff0000',
        goals: [{ id: '', label: 'Minimum', minutes: 3600 }],
      })

      expect(created.goals).toHaveLength(1)
      expect(created.goals[0].id).toBeTruthy()
    })

    it('defaults a client to no goals', async () => {
      const repo = createRepo()
      const ws = await repo.createWorkspace({ name: 'WS', color: '#123456' })
      const created = await repo.createClient({
        workspaceId: ws.id,
        name: 'Acme',
        color: '#ff0000',
      })
      expect(created.goals).toEqual([])
    })

    it("keeps a client's sevDesk and easybill contacts", async () => {
      const repo = createRepo()
      const ws = await seedWorkspace(repo)
      const created = await repo.createClient({
        workspaceId: ws,
        name: 'Acme',
        color: '#ff0000',
        sevdeskContactId: '123',
        easybillCustomerId: '456',
      })
      expect(created.sevdeskContactId).toBe('123')
      expect(created.easybillCustomerId).toBe('456')

      const updated = await repo.updateClient(
        { ...created, sevdeskContactId: null, easybillCustomerId: null },
        created,
      )
      expect(updated.sevdeskContactId).toBeNull()
      expect(updated.easybillCustomerId).toBeNull()
      const [read] = (await repo.listClients()).filter((c) => c.id === created.id)
      expect([read.sevdeskContactId, read.easybillCustomerId]).toEqual([null, null])
    })

    it('round-trips "in daily total" on a workspace', async () => {
      const repo = createRepo()
      const plain = await repo.createWorkspace({ name: 'Plain', color: '#3257e8' })
      expect(plain.inDailyTotal).toBe(true)
      const own = await repo.createWorkspace({
        name: 'Private',
        color: '#3257e8',
        inDailyTotal: false,
      })
      expect(own.inDailyTotal).toBe(false)
      const updated = await repo.updateWorkspace({ ...own, inDailyTotal: true }, own)
      expect(updated.inDailyTotal).toBe(true)
      const [read] = (await repo.listWorkspaces()).filter((w) => w.id === own.id)
      expect(read.inDailyTotal).toBe(true)
    })

    it('round-trips the Lexware contact and tax treatment', async () => {
      const repo = createRepo()
      const ws = await repo.createWorkspace({ name: 'W', color: '#3257e8' })
      const created = await repo.createClient({
        workspaceId: ws.id,
        name: 'Acme',
        color: '#3257e8',
        lexwareContactId: 'c-123',
        taxType: 'vatfree',
        taxRatePercentage: 0,
      })
      expect(created.lexwareContactId).toBe('c-123')
      expect(created.taxType).toBe('vatfree')

      const updated = await repo.updateClient(
        {
          ...created,
          lexwareContactId: null,
          taxType: 'gross',
        },
        created,
      )
      expect(updated.lexwareContactId).toBeNull()
      expect(updated.taxType).toBe('gross')
    })

    it('clears a nullable field to null as a real write', async () => {
      // `null` must be written, not treated as "leave alone" — otherwise a
      // future refactor could special-case it as absent-therefore-unchanged.
      const { repo, tick } = fixtures()
      const ws = await seedWorkspace(repo)
      const created = await repo.createClient({
        workspaceId: ws,
        name: 'Acme',
        color: '#ff0000',
        hourlyRateCents: 5000,
        lexwareContactId: 'c-123',
      })
      tick()

      const saved = await repo.updateClient(
        { ...created, hourlyRateCents: null, lexwareContactId: null },
        created,
      )

      expect(saved.hourlyRateCents).toBeNull()
      expect(saved.lexwareContactId).toBeNull()
      expect(saved.updatedAt).not.toBe(created.updatedAt)
    })

    it('does not write a field the caller never edited', async () => {
      const repo = createRepo()
      const ws = await seedWorkspace(repo)
      const loaded = await repo.createClient({ workspaceId: ws, name: 'Acme', color: '#ff0000' })

      // another device renames it behind the caller's back
      await repo.updateClient({ ...loaded, name: 'Renamed elsewhere' }, loaded)

      // the caller still holds the original and edits only the colour
      const saved = await repo.updateClient({ ...loaded, color: '#00ff00' }, loaded)

      expect(saved.color).toBe('#00ff00')
      // the name was never edited, so the save must not have written it
      expect(saved.name).toBe('Renamed elsewhere')
    })

    it('an unchanged client save does not bump updatedAt', async () => {
      const { repo, tick } = fixtures()
      const ws = await seedWorkspace(repo)
      const loaded = await repo.createClient({ workspaceId: ws, name: 'Acme', color: '#ff0000' })
      tick() // move the clock forward so an accidental bump would be visible

      const saved = await repo.updateClient({ ...loaded }, loaded)

      expect(saved.updatedAt).toBe(loaded.updatedAt)
    })

    it('changing one client field bumps updatedAt', async () => {
      const { repo, tick } = fixtures()
      const ws = await seedWorkspace(repo)
      const loaded = await repo.createClient({ workspaceId: ws, name: 'Acme', color: '#ff0000' })
      tick()

      const saved = await repo.updateClient({ ...loaded, archived: true }, loaded)

      expect(saved.archived).toBe(true)
      expect(saved.updatedAt).not.toBe(loaded.updatedAt)
    })

    it('a goal another device added survives an unrelated client save', async () => {
      // Guards the `goalsTouched` skip: it must key off `client.goals` vs.
      // `baseline.goals`, never `client.goals` alone. Without the guard, a save
      // built from a stale (goal-less) snapshot would pass its own empty goals
      // straight into the goal diff and delete a goal another device added
      // since this snapshot was loaded.
      const repo = createRepo()
      const ws = await seedWorkspace(repo)
      const loaded = await repo.createClient({ workspaceId: ws, name: 'Acme', color: '#ff0000' })

      // another device adds a goal
      await repo.updateClient({ ...loaded, goals: [{ label: 'minimum', minutes: 3600 }] }, loaded)

      // the caller still holds the goal-less snapshot and edits only the name
      const saved = await repo.updateClient({ ...loaded, name: 'Acme Ltd' }, loaded)

      expect(saved.name).toBe('Acme Ltd')
      expect(saved.goals).toHaveLength(1)
    })

    it('a goal-only change still bumps the client updatedAt', async () => {
      // client_goals rows carry their own timestamps, but the client's own
      // clock is what the reporting layer reads.
      const { repo, tick } = fixtures()
      const ws = await seedWorkspace(repo)
      const loaded = await repo.createClient({ workspaceId: ws, name: 'Acme', color: '#ff0000' })
      tick()

      const saved = await repo.updateClient(
        { ...loaded, goals: [{ label: 'minimum', minutes: 3600 }] },
        loaded,
      )

      expect(saved.goals).toHaveLength(1)
      expect(saved.updatedAt).not.toBe(loaded.updatedAt)
    })

    // Counterparts of db/tests/client_goals.rs's `a_stale_save_carrying_a_removed_goal_is_not_refused`
    // and `a_goal_id_belonging_to_another_client_touches_neither`. Every store and
    // page test runs against this double, so a divergence here would certify
    // behaviour the desktop does not have, such as breaking the "deleting wins"
    // conflict rule.
    it('the same goals in a different order are not a change', async () => {
      // Mirrors `sameGoalSet` in sql/clients.ts: the form can hand the same goals back in
      // a different order, and that is not an edit.
      const { repo, tick } = fixtures()
      const ws = await seedWorkspace(repo)
      const loaded = await repo.createClient({
        workspaceId: ws,
        name: 'Acme',
        color: '#ff0000',
        goals: [
          { label: 'minimum', minutes: 3600 },
          { label: 'target', minutes: 4800 },
        ],
      })
      tick() // an accidental write would now be visible

      const saved = await repo.updateClient(
        { ...loaded, goals: [...loaded.goals].reverse() },
        loaded,
      )

      expect(saved.goals).toEqual(loaded.goals)
      expect(saved.updatedAt).toBe(loaded.updatedAt)
    })

    it('a stale save that resubmits a removed goal does not revive it', async () => {
      const { repo } = fixtures()
      const ws = await seedWorkspace(repo)
      const created = await repo.createClient({
        workspaceId: ws,
        name: 'Acme',
        color: '#ff0000',
        goals: [{ label: 'minimum', minutes: 3600 }],
      })
      const removed = created.goals[0].id

      // the user removes the goal
      await repo.updateClient({ ...created, goals: [] }, created)

      // a second window, still holding the goal, edits it and saves
      const saved = await repo.updateClient(
        { ...created, name: 'Acme Ltd', goals: [{ id: removed, label: 'minimum', minutes: 4800 }] },
        created,
      )

      expect(saved.name).toBe('Acme Ltd') // the rest of the save must land
      expect(saved.goals).toEqual([])
    })

    it('a goal id belonging to another client is not adopted', async () => {
      const { repo } = fixtures()
      const ws = await seedWorkspace(repo)
      const other = await repo.createClient({
        workspaceId: ws,
        name: 'Other',
        color: '#0000ff',
        goals: [{ label: 'theirs', minutes: 3600 }],
      })
      const mine = await repo.createClient({ workspaceId: ws, name: 'Mine', color: '#ff0000' })

      const saved = await repo.updateClient(
        { ...mine, goals: [{ id: other.goals[0].id, label: 'mine', minutes: 6000 }] },
        mine,
      )

      expect(saved.goals).toEqual([])
      const [theirs] = (await repo.listAllClients()).filter((c) => c.id === other.id)
      expect(theirs.goals).toEqual([
        { id: other.goals[0].id, clientId: other.id, label: 'theirs', minutes: 3600 },
      ])
    })

    it('defaults an unconfigured client to net 19% with no contact', async () => {
      const repo = createRepo()
      const ws = await repo.createWorkspace({ name: 'W', color: '#3257e8' })
      const created = await repo.createClient({
        workspaceId: ws.id,
        name: 'Acme',
        color: '#3257e8',
      })
      expect(created.lexwareContactId).toBeNull()
      expect(created.taxType).toBe('net')
      expect(created.taxRatePercentage).toBe(19)
    })

    it('deleteClient cascade soft-deletes its projects, tasks and entries', async () => {
      const workspaceId = await seedWorkspace(repo)
      const c = await repo.createClient({ workspaceId, name: 'Acme', color: '#ff0000' })
      const p = await repo.createProject({
        workspaceId,
        name: 'Website',
        color: '#00ff00',
        clientId: c.id,
      })
      const t = await repo.createTask({ projectId: p.id, title: 'Build' })
      const e = await repo.startTimer(t.id, '', 'test-device')
      await repo.stopTimer(e.id, 0)

      await repo.deleteClient(c.id)

      expect(await repo.listAllClients()).toHaveLength(0) // gone (even from archived view)
      expect(await repo.listAllProjects()).toHaveLength(0)
      expect(await repo.listTasks({ projectId: p.id, includeDone: true })).toHaveLength(0)
      expect(
        await repo.listEntries({
          from: '1970-01-01T00:00:00.000Z',
          to: '2999-12-31T00:00:00.000Z',
        }),
      ).toHaveLength(0)
    })
  })

  describe(`${name} — projects & tasks`, () => {
    let repo: Repository
    beforeEach(() => (repo = fixtures().repo))

    it('creates a project with a nullable client', async () => {
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'Internal', color: '#00ff00' })
      expect(p.clientId).toBeNull()
      expect(p.workspaceId).toBe(workspaceId)
    })

    it('createTask stores the given type', async () => {
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'P', color: '#00ff00' })
      const t = await repo.createTask({ projectId: p.id, title: 'x', taskType: 'todo' })
      expect(t.taskType).toBe('todo')
      expect((await repo.listTasks({ projectId: p.id }))[0]!.taskType).toBe('todo')
    })

    it("createTask falls back to the project's default type", async () => {
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({
        workspaceId,
        name: 'P',
        color: '#00ff00',
        defaultTaskType: 'todo',
      })
      const t = await repo.createTask({ projectId: p.id, title: 'x' })
      expect(t.taskType).toBe('todo')
      const timed = await repo.createTask({ projectId: p.id, title: 'y', taskType: 'timed' })
      expect(timed.taskType).toBe('timed')
    })

    it('a due date is stored at creation, changed, cleared and kept by other edits', async () => {
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'P', color: '#00ff00' })
      const plain = await repo.createTask({ projectId: p.id, title: 'plain' })
      expect(plain.dueDate).toBeNull()
      const t = await repo.createTask({ projectId: p.id, title: 'x', dueDate: '2026-11-14' })
      expect(t.dueDate).toBe('2026-11-14')
      const moved = await repo.updateTask({ ...t, dueDate: '2026-11-21' }, t)
      expect(moved.dueDate).toBe('2026-11-21')
      const renamed = await repo.updateTask({ ...moved, title: 'y' }, moved)
      expect(renamed.dueDate).toBe('2026-11-21')
      const cleared = await repo.updateTask({ ...renamed, dueDate: null }, renamed)
      expect(cleared.dueDate).toBeNull()
      expect(
        (await repo.listTasks({ projectId: p.id })).find((x) => x.id === t.id)!.dueDate,
      ).toBeNull()
    })

    it('a due date that is not a real day is refused', async () => {
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'P', color: '#00ff00' })
      await expect(
        repo.createTask({ projectId: p.id, title: 'x', dueDate: '2026-02-30' }),
      ).rejects.toThrow()
      const t = await repo.createTask({ projectId: p.id, title: 'x' })
      await expect(repo.updateTask({ ...t, dueDate: 'Friday' }, t)).rejects.toThrow()
      expect((await repo.listTasks({ projectId: p.id }))[0]!.dueDate).toBeNull()
    })

    it('a task made from a note remembers it, and other edits keep it', async () => {
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'P', color: '#00ff00' })
      const plain = await repo.createTask({ projectId: p.id, title: 'plain' })
      expect(plain.noteId ?? null).toBeNull()
      const t = await repo.createTask({
        projectId: p.id,
        title: 'call',
        taskType: 'todo',
        noteId: 'note-1',
      })
      expect(t).toMatchObject({ taskType: 'todo', noteId: 'note-1' })
      const renamed = await repo.updateTask({ ...t, title: 'call Anna' }, t)
      expect(renamed.noteId).toBe('note-1')
      const listed = (await repo.listTasks({ projectId: p.id })).find((x) => x.id === t.id)!
      expect(listed.noteId).toBe('note-1')
    })

    it('a star and a My Day are set, kept by other edits and cleared', async () => {
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'P', color: '#00ff00' })
      const t = await repo.createTask({ projectId: p.id, title: 'x' })
      expect(t.starred).toBe(false)
      expect(t.myDay).toBeNull()
      const picked = await repo.updateTask({ ...t, starred: true, myDay: '2026-11-24' }, t)
      expect(picked.starred).toBe(true)
      expect(picked.myDay).toBe('2026-11-24')
      const renamed = await repo.updateTask({ ...picked, title: 'y' }, picked)
      expect(renamed).toMatchObject({ starred: true, myDay: '2026-11-24' })
      const cleared = await repo.updateTask({ ...renamed, starred: false, myDay: null }, renamed)
      expect(cleared).toMatchObject({ starred: false, myDay: null })
      const listed = (await repo.listTasks({ projectId: p.id })).find((x) => x.id === t.id)!
      expect(listed).toMatchObject({ starred: false, myDay: null })
    })

    it('a My Day that is not a real day is refused', async () => {
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'P', color: '#00ff00' })
      const t = await repo.createTask({ projectId: p.id, title: 'x' })
      await expect(repo.updateTask({ ...t, myDay: 'today' }, t)).rejects.toThrow()
      expect((await repo.listTasks({ projectId: p.id }))[0]!.myDay).toBeNull()
    })

    it('updateTask leaves the type alone', async () => {
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'P', color: '#00ff00' })
      const t = await repo.createTask({ projectId: p.id, title: 'x' })
      const saved = await repo.updateTask({ ...t, title: 'y', taskType: 'todo' }, t)
      expect(saved.title).toBe('y')
      expect(saved.taskType).toBe('timed')
    })

    it('project default type round-trips through create and update', async () => {
      const workspaceId = await seedWorkspace(repo)
      const plain = await repo.createProject({ workspaceId, name: 'A', color: '#00ff00' })
      expect(plain.defaultTaskType).toBe('timed')
      const p = await repo.createProject({
        workspaceId,
        name: 'B',
        color: '#00ff00',
        defaultTaskType: 'todo',
      })
      expect(p.defaultTaskType).toBe('todo')
      const updated = await repo.updateProject({ ...p, defaultTaskType: 'timed' }, p)
      expect(updated.defaultTaskType).toBe('timed')
      const listed = (await repo.listProjects()).find((x) => x.id === p.id)
      expect(listed?.defaultTaskType).toBe('timed')
    })

    it('lists tasks filtered by project and done state', async () => {
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'Website', color: '#00ff00' })
      const t1 = await repo.createTask({ projectId: p.id, title: 'Design' })
      await repo.createTask({ projectId: p.id, title: 'Build' })
      await repo.setTaskDone(t1.id, true)

      const open = await repo.listTasks({ projectId: p.id })
      expect(open.map((t) => t.title)).toEqual(['Build'])

      const all = await repo.listTasks({ projectId: p.id, includeDone: true })
      expect(all).toHaveLength(2)
    })
  })

  describe(`${name} — updateTask writes only what changed`, () => {
    it('does not write a field the caller never edited', async () => {
      const repo = createRepo()
      const ws = await repo.createWorkspace({ name: 'Studio', color: '#333333' })
      const project = await repo.createProject({
        name: 'Website',
        color: '#00ff00',
        workspaceId: ws.id,
        clientId: null,
      })
      const loaded = await repo.createTask({ projectId: project.id, title: 'Foo' })

      // something else changes the title behind the caller's back
      await repo.updateTask({ ...loaded, title: 'Bar' }, loaded)
      const current = (await repo.listTasks()).find((t) => t.id === loaded.id)!

      // the caller still holds the original and edits only the notes
      const saved = await repo.updateTask({ ...loaded, notes: 'a note' }, loaded)

      expect(await repo.taskDescription(loaded.id)).toBe('a note')
      expect(saved.title).toBe(current.title)
    })

    it('hands a description out on request only, never with a task', async () => {
      const { repo, taskId } = await setup()
      const { projectId } = (await repo.listTasks())[0]
      const made = await repo.createTask({ projectId, title: 'Written', notes: '# Plan' })

      const handedOut = [
        made,
        await repo.updateTask({ ...made, title: 'Renamed' }, made),
        await repo.setTaskDone(made.id, true),
        ...(await repo.updateTasks([[{ ...made, sortOrder: 5 }, made]])),
        ...(await repo.listTasks({ includeDone: true })),
      ]
      for (const task of handedOut) expect(task).not.toHaveProperty('notes')

      // none of those saves named the text, so it is as it was
      expect(await repo.taskDescription(made.id)).toBe('# Plan')
      expect(await repo.taskDescription(taskId)).toBe('')
      expect(await repo.taskDescription('gone')).toBe('')
      expect(await repo.listTaskDescriptions()).toEqual(new Map([[made.id, '# Plan']]))
    })

    it('clears a description, and leaves one saved unchanged alone', async () => {
      const { repo } = await setup()
      const { projectId } = (await repo.listTasks())[0]
      const made = await repo.createTask({ projectId, title: 'Written', notes: 'text' })
      const same = await repo.updateTask({ ...made, notes: 'text' }, { ...made, notes: 'text' })
      expect(same.updatedAt).toBe(made.updatedAt)
      await repo.updateTask({ ...made, notes: '' }, { ...made, notes: 'text' })
      expect(await repo.taskDescription(made.id)).toBe('')
    })

    it('answers each write with the task as a list shows it', async () => {
      const { repo, tick, taskId, workspaceId } = await setup()
      const tag = await repo.createTag({ workspaceId, name: 'a', color: '#ff0000' })
      const before = (await repo.listTasks())[0]
      const listed = async () =>
        (await repo.listTasks({ includeDone: true })).find((t) => t.id === taskId)
      tick()
      const saved = await repo.updateTask({ ...before, title: 'New', tagIds: [tag.id] }, before)
      expect(saved).toEqual(await listed())
      tick()
      expect(await repo.setTaskDone(taskId, true)).toEqual(await listed())
    })

    it('answers a delete with the subtasks, moved up', async () => {
      const { repo, taskId } = await setup()
      const { projectId } = (await repo.listTasks())[0]
      const child = await repo.createTask({ projectId, title: 'Child' })
      await repo.updateTask({ ...child, parentId: taskId }, child)
      const moved = await repo.deleteTask(taskId)
      expect(moved.map((t) => [t.id, t.parentId])).toEqual([[child.id, null]])
      expect(moved).toEqual(await repo.listTasks())
    })

    it('a tag another device added survives an unrelated save', async () => {
      // Guards the `tagIdsTouched` skip: it must key off `task.tagIds` vs.
      // `baseline.tagIds`, never `task.tagIds` alone. Without the guard, a save
      // built from a stale (untagged) snapshot would pass its own empty tagIds
      // straight into the tag diff and delete a tag another device added since
      // this snapshot was loaded.
      const repo = createRepo()
      const ws = await repo.createWorkspace({ name: 'Studio', color: '#333333' })
      const project = await repo.createProject({
        name: 'Website',
        color: '#00ff00',
        workspaceId: ws.id,
        clientId: null,
      })
      const loaded = await repo.createTask({ projectId: project.id, title: 'Foo' })
      const tag = await repo.createTag({ workspaceId: ws.id, name: 'urgent', color: '#ff0000' })

      // another device tags it
      await repo.updateTask({ ...loaded, tagIds: [tag.id] }, loaded)

      // the caller still holds the untagged snapshot and edits only the notes
      const saved = await repo.updateTask({ ...loaded, notes: 'a note' }, loaded)

      expect(await repo.taskDescription(loaded.id)).toBe('a note')
      expect(saved.tagIds).toEqual([tag.id])
    })

    it('a tag-only change still bumps updatedAt', async () => {
      // task_tags carries no timestamp of its own, so a tag-only edit that left
      // updatedAt alone would be invisible to sync, reporting, and the calendar.
      const { repo, tick } = fixtures()
      const ws = await seedWorkspace(repo)
      const project = await repo.createProject({ workspaceId: ws, name: 'P', color: '#00ff00' })
      const loaded = await repo.createTask({ projectId: project.id, title: 'T' })
      const tag = await repo.createTag({ workspaceId: ws, name: 'urgent', color: '#ff0000' })
      tick()

      const saved = await repo.updateTask({ ...loaded, tagIds: [tag.id] }, loaded)

      expect(saved.tagIds).toEqual([tag.id])
      expect(saved.updatedAt).not.toBe(loaded.updatedAt)
    })

    it('an unchanged save does not bump updatedAt', async () => {
      const { repo, tick } = fixtures()
      const ws = await seedWorkspace(repo)
      const project = await repo.createProject({ workspaceId: ws, name: 'P', color: '#00ff00' })
      const loaded = await repo.createTask({ projectId: project.id, title: 'T' })
      tick() // move the clock forward so an accidental bump would be visible

      const saved = await repo.updateTask({ ...loaded }, loaded)

      expect(saved.updatedAt).toBe(loaded.updatedAt)
    })

    it('the same tags in a different order are not a change', async () => {
      // TagPicker hands back the order the user clicked in: remove a tag and put
      // it back and the same set arrives reversed. Mirrors `sameIdSet` in sql/common.ts.
      const { repo, tick } = fixtures()
      const ws = await seedWorkspace(repo)
      const project = await repo.createProject({ workspaceId: ws, name: 'P', color: '#00ff00' })
      const a = await repo.createTag({ workspaceId: ws, name: 'a', color: '#111111' })
      const b = await repo.createTag({ workspaceId: ws, name: 'b', color: '#222222' })
      const task = await repo.createTask({ projectId: project.id, title: 'T' })
      const loaded = await repo.updateTask({ ...task, tagIds: [a.id, b.id] }, task)
      tick() // an accidental write would now be visible

      const saved = await repo.updateTask(
        { ...loaded, tagIds: [...loaded.tagIds].reverse() },
        loaded,
      )

      expect(saved.tagIds).toEqual(loaded.tagIds)
      expect(saved.updatedAt).toBe(loaded.updatedAt)
    })

    it('writes a nullable field going from a value to null', async () => {
      // `null` must be written, not treated as "leave alone" — otherwise a
      // future refactor could special-case it as absent-therefore-unchanged.
      const repo = createRepo()
      const ws = await repo.createWorkspace({ name: 'Studio', color: '#333333' })
      const project = await repo.createProject({
        name: 'Website',
        color: '#00ff00',
        workspaceId: ws.id,
        clientId: null,
      })
      const task = await repo.createTask({ projectId: project.id, title: 'Foo' })
      const withValues = await repo.updateTask(
        { ...task, estimateMinutes: 30, hourlyRateCents: 500 },
        task,
      )
      expect(withValues.estimateMinutes).toBe(30)
      expect(withValues.hourlyRateCents).toBe(500)

      const cleared = await repo.updateTask(
        { ...withValues, estimateMinutes: null, hourlyRateCents: null },
        withValues,
      )

      expect(cleared.estimateMinutes).toBeNull()
      expect(cleared.hourlyRateCents).toBeNull()
    })
  })

  describe(`${name} — workspace invariant`, () => {
    it('createProject throws when its client belongs to a different workspace', async () => {
      const { repo } = fixtures()
      const wsA = await seedWorkspace(repo)
      const wsB = await seedWorkspace(repo)
      const clientInA = await repo.createClient({
        workspaceId: wsA,
        name: 'Acme',
        color: '#ff0000',
      })

      await expect(
        repo.createProject({
          workspaceId: wsB,
          name: 'Cross-workspace project',
          color: '#00ff00',
          clientId: clientInA.id,
        }),
      ).rejects.toThrow()
    })

    it('createProject succeeds when client and project share the same workspace', async () => {
      const { repo } = fixtures()
      const ws = await seedWorkspace(repo)
      const client = await repo.createClient({ workspaceId: ws, name: 'Acme', color: '#ff0000' })

      const p = await repo.createProject({
        workspaceId: ws,
        name: 'Website',
        color: '#00ff00',
        clientId: client.id,
      })
      expect(p.clientId).toBe(client.id)
    })

    it('updateProject throws when its client belongs to a different workspace', async () => {
      const { repo } = fixtures()
      const wsA = await seedWorkspace(repo)
      const wsB = await seedWorkspace(repo)
      const clientInA = await repo.createClient({
        workspaceId: wsA,
        name: 'Acme',
        color: '#ff0000',
      })
      const p = await repo.createProject({ workspaceId: wsB, name: 'Website', color: '#00ff00' })

      await expect(repo.updateProject({ ...p, clientId: clientInA.id }, p)).rejects.toThrow()
    })

    it('does not write a field the caller never edited', async () => {
      const { repo } = fixtures()
      const ws = await seedWorkspace(repo)
      const loaded = await repo.createProject({
        workspaceId: ws,
        name: 'Website',
        color: '#00ff00',
      })

      // another device renames it behind the caller's back
      await repo.updateProject({ ...loaded, name: 'Renamed elsewhere' }, loaded)

      // the caller still holds the original and edits only the colour
      const saved = await repo.updateProject({ ...loaded, color: '#00ff00' }, loaded)

      expect(saved.color).toBe('#00ff00')
      expect(saved.name).toBe('Renamed elsewhere')
    })

    it('clears a nullable clientId to null as a real write', async () => {
      const { repo, tick } = fixtures()
      const ws = await seedWorkspace(repo)
      const client = await repo.createClient({ workspaceId: ws, name: 'Acme', color: '#ff0000' })
      const created = await repo.createProject({
        workspaceId: ws,
        name: 'Website',
        color: '#00ff00',
        clientId: client.id,
      })
      tick()

      const saved = await repo.updateProject({ ...created, clientId: null }, created)

      expect(saved.clientId).toBeNull()
      expect(saved.updatedAt).not.toBe(created.updatedAt)
    })

    it('an unchanged project save does not bump updatedAt', async () => {
      const { repo, tick } = fixtures()
      const ws = await seedWorkspace(repo)
      const loaded = await repo.createProject({
        workspaceId: ws,
        name: 'Website',
        color: '#00ff00',
      })
      tick()

      const saved = await repo.updateProject({ ...loaded }, loaded)

      expect(saved.updatedAt).toBe(loaded.updatedAt)
    })
  })

  describe(`${name} — time per task`, () => {
    const TODAY = { from: '2026-06-04T00:00:00.000Z', to: '2026-06-05T00:00:00.000Z' }
    const finished = (taskId: string, startTime: string, ms: number) => ({
      taskId,
      startTime,
      endTime: new Date(Date.parse(startTime) + ms).toISOString(),
    })

    it('sums finished entries, today apart, and names the latest start', async () => {
      const { repo, taskId } = await setup()
      await repo.createEntry(finished(taskId, '2026-05-01T08:00:00.000Z', 60_400))
      await repo.createEntry(finished(taskId, '2026-06-04T06:00:00.000Z', 90_500))
      // its day begins with it, and the next day's does not count
      await repo.createEntry(finished(taskId, '2026-06-04T00:00:00.000Z', 1_000))
      await repo.createEntry(finished(taskId, '2026-06-05T00:00:00.000Z', 1_000))

      const [sum, ...rest] = await repo.taskTimeTotals(TODAY, '2027-01-01T00:00:00.000Z')

      expect(rest).toEqual([])
      expect(sum).toEqual({
        taskId,
        finishedMs: 152_900,
        finishedSeconds: 60 + 91 + 1 + 1, // each entry rounded on its own
        todaySeconds: 91 + 1,
        lastStarted: '2026-06-05T00:00:00.000Z',
        recentIds: [],
      })
    })

    it('counts a running entry as started, not as time, and leaves deleted ones out', async () => {
      const { repo, taskId } = await setup()
      const running = await repo.startTimer(taskId, '', 'test-device')
      await repo.setEntryDuration(running.id, 5_000, 'test-device')
      const gone = await repo.createEntry(finished(taskId, '2026-06-20T08:00:00.000Z', 9_000))
      await repo.deleteEntry(gone.id)

      const [sum] = await repo.taskTimeTotals(TODAY, '2020-01-01T00:00:00.000Z')

      expect(sum.finishedMs).toBe(0)
      expect(sum.lastStarted).toBe(running.startTime)
      expect(sum.recentIds).toEqual([])
    })

    it('names the finished entries written since a moment', async () => {
      const { repo, tick, taskId } = await setup()
      await repo.createEntry(finished(taskId, '2026-06-04T06:00:00.000Z', 1_000))
      tick()
      const later = await repo.createEntry(finished(taskId, '2026-06-01T06:00:00.000Z', 1_000))
      const latest = await repo.createEntry(finished(taskId, '2026-06-02T06:00:00.000Z', 1_000))

      const [sum] = await repo.taskTimeTotals(TODAY, later.updatedAt)

      expect([...sum.recentIds].sort()).toEqual([later.id, latest.id].sort())
    })

    it('says nothing for a task without entries', async () => {
      const { repo } = await setup()
      expect(await repo.taskTimeTotals(TODAY, TODAY.from)).toEqual([])
    })
  })

  describe(`${name} — timer & entries`, () => {
    it('start sets endTime null; stop sets endTime', async () => {
      const { repo, tick } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'Website', color: '#00ff00' })
      const t = await repo.createTask({ projectId: p.id, title: 'Build' })

      const running = await repo.startTimer(t.id, 'first session', 'test-device')
      expect(running.endTime).toBeNull()
      expect((await repo.getRunningEntries())[0] ?? null).not.toBeNull()

      tick()
      const stopped = await repo.stopTimer(running.id, 0)
      expect(stopped.endTime).not.toBeNull()
      expect((await repo.getRunningEntries())[0] ?? null).toBeNull()
    })

    // idle: the timer ends when the user left, not when they came back
    it('stop can end an entry at a given time, and leaves it without an owner', async () => {
      const { repo, tick } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'Website', color: '#00ff00' })
      const t = await repo.createTask({ projectId: p.id, title: 'Build' })
      const running = await repo.startTimer(t.id, '', 'device-a')
      tick()
      // between the start and now, which a tick of the clock never lands on
      const endTime = new Date(Date.parse(running.startTime) + 20_000).toISOString()

      const stopped = await repo.stopTimer(running.id, 20_000, { endTime })

      expect(stopped.endTime).toBe(endTime)
      expect(stopped.durationMs).toBe(20_000)
      expect(stopped.ownerDeviceId).toBeNull()
      expect(stopped.heartbeatAt).toBeNull()
    })

    it('startTimer records the owning device and a heartbeat', async () => {
      const { repo } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'Website', color: '#00ff00' })
      const t = await repo.createTask({ projectId: p.id, title: 'Build' })

      const entry = await repo.startTimer(t.id, '', 'device-a')

      expect(entry.ownerDeviceId).toBe('device-a')
      expect(entry.heartbeatAt).not.toBeNull()
    })

    it('createEntry leaves owner and heartbeat unset', async () => {
      // A finished entry typed in by hand was never running, so nothing owns it.
      const { repo } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'Website', color: '#00ff00' })
      const t = await repo.createTask({ projectId: p.id, title: 'Build' })

      const entry = await repo.createEntry({
        taskId: t.id,
        startTime: '2026-09-01T08:00:00.000Z',
        endTime: '2026-09-01T09:00:00.000Z',
      })

      expect(entry.ownerDeviceId).toBeNull()
      expect(entry.heartbeatAt).toBeNull()
    })

    it('listEntries filters by start time range and excludes deleted', async () => {
      const { repo, tick } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'Website', color: '#00ff00' })
      const t = await repo.createTask({ projectId: p.id, title: 'Build' })
      const e = await repo.startTimer(t.id, 'a', 'test-device')
      tick()
      await repo.stopTimer(e.id, 0)

      expect(
        await repo.listEntries({
          from: '2026-06-04T00:00:00.000Z',
          to: '2026-06-05T00:00:00.000Z',
        }),
      ).toHaveLength(1)
      expect(
        await repo.listEntries({
          from: '2026-06-01T00:00:00.000Z',
          to: '2026-06-02T00:00:00.000Z',
        }),
      ).toHaveLength(0)

      await repo.deleteEntry(e.id)
      expect(
        await repo.listEntries({
          from: '2026-06-04T00:00:00.000Z',
          to: '2026-06-05T00:00:00.000Z',
        }),
      ).toHaveLength(0)
    })

    it('snapshots the effective rate (project over client) onto a task and freezes it against later changes', async () => {
      const { repo } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const c = await repo.createClient({
        workspaceId,
        name: 'Acme',
        color: '#00ff00',
        hourlyRateCents: 5000,
      })
      const p = await repo.createProject({
        workspaceId,
        name: 'Web',
        color: '#00ff00',
        clientId: c.id,
      })
      const t1 = await repo.createTask({ projectId: p.id, title: 'Old' })
      expect(t1.hourlyRateCents).toBe(5000)

      // change the client rate; the existing task keeps its snapshot
      await repo.updateClient({ ...c, hourlyRateCents: 8000 }, c)
      const stillOld = (await repo.listTasks({ includeDone: true })).find((t) => t.id === t1.id)
      expect(stillOld?.hourlyRateCents).toBe(5000)

      // a new task captures the new rate
      const t2 = await repo.createTask({ projectId: p.id, title: 'New' })
      expect(t2.hourlyRateCents).toBe(8000)
    })

    it('task rate snapshot prefers project rate over client rate', async () => {
      const { repo } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const c = await repo.createClient({
        workspaceId,
        name: 'Acme',
        color: '#00ff00',
        hourlyRateCents: 5000,
      })
      const p = await repo.createProject({
        workspaceId,
        name: 'Web',
        color: '#00ff00',
        clientId: c.id,
        hourlyRateCents: 9000,
      })
      const t = await repo.createTask({ projectId: p.id, title: 'Build' })
      expect(t.hourlyRateCents).toBe(9000)
    })

    it('createEntry adds a finished entry without stopping a running timer', async () => {
      const { repo } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'Website', color: '#00ff00' })
      const t = await repo.createTask({ projectId: p.id, title: 'Build' })
      const running = await repo.startTimer(t.id, 'live', 'test-device')

      const manual = await repo.createEntry({
        taskId: t.id,
        startTime: '2026-06-14T08:00:00.000Z',
        endTime: '2026-06-14T09:30:00.000Z',
      })
      expect(manual.endTime).toBe('2026-06-14T09:30:00.000Z')

      // running timer is untouched
      const stillRunning = (await repo.getRunningEntries())[0] ?? null
      expect(stillRunning?.id).toBe(running.id)
      expect(await repo.listEntriesByTask(t.id)).toHaveLength(2)
    })

    it('createEntry rejects endTime before startTime', async () => {
      const { repo } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'Website', color: '#00ff00' })
      const t = await repo.createTask({ projectId: p.id, title: 'Build' })
      await expect(
        repo.createEntry({
          taskId: t.id,
          startTime: '2026-06-14T10:00:00.000Z',
          endTime: '2026-06-14T09:00:00.000Z',
        }),
      ).rejects.toThrow()
    })

    it('listEntriesByTask returns the full history newest-first and excludes deleted', async () => {
      const { repo, tick } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'Website', color: '#00ff00' })
      const t = await repo.createTask({ projectId: p.id, title: 'Build' })
      const other = await repo.createTask({ projectId: p.id, title: 'Other' })

      const e1 = await repo.startTimer(t.id, 'a', 'test-device')
      tick()
      await repo.stopTimer(e1.id, 0)
      const e2 = await repo.startTimer(t.id, 'b', 'test-device')
      tick()
      await repo.stopTimer(e2.id, 0)
      await repo.startTimer(other.id, 'c', 'test-device') // different task — must not appear

      const hist = await repo.listEntriesByTask(t.id)
      expect(hist.map((e) => e.id)).toEqual([e2.id, e1.id]) // newest first

      await repo.deleteEntry(e2.id)
      const after = await repo.listEntriesByTask(t.id)
      expect(after.map((e) => e.id)).toEqual([e1.id])
    })

    it('lastTrackedProjectId names the project of the entry that started last', async () => {
      const { repo } = fixtures()
      expect(await repo.lastTrackedProjectId()).toBeNull()
      const workspaceId = await seedWorkspace(repo)
      const a = await repo.createProject({ workspaceId, name: 'A', color: '#00ff00' })
      const b = await repo.createProject({ workspaceId, name: 'B', color: '#00ff00' })
      const ta = await repo.createTask({ projectId: a.id, title: 'On A' })
      const tb = await repo.createTask({ projectId: b.id, title: 'On B' })
      const entry = (taskId: string, day: string) =>
        repo.createEntry({
          taskId,
          startTime: `2026-09-${day}T08:00:00.000Z`,
          endTime: `2026-09-${day}T09:00:00.000Z`,
        })

      const later = await entry(ta.id, '02')
      await entry(tb.id, '01') // typed in afterwards, for an earlier day: not the last work
      expect(await repo.lastTrackedProjectId()).toBe(a.id)

      await repo.deleteEntry(later.id)
      expect(await repo.lastTrackedProjectId()).toBe(b.id)
    })

    it('updateEntry validates that endTime is after startTime', async () => {
      const { repo } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'Website', color: '#00ff00' })
      const t = await repo.createTask({ projectId: p.id, title: 'Build' })
      const e = await repo.startTimer(t.id, 'a', 'test-device')
      await expect(
        repo.updateEntry(
          e.id,
          {
            startTime: '2026-06-04T10:00:00.000Z',
            endTime: '2026-06-04T09:00:00.000Z',
            note: 'bad',
          },
          { startTime: e.startTime, endTime: e.endTime, note: e.note, taskId: e.taskId },
        ),
      ).rejects.toThrow()
    })
  })

  describe(`${name} — task types and time`, () => {
    async function todoSetup() {
      const { repo, tick } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'P', color: '#00ff00' })
      const timed = await repo.createTask({ projectId: p.id, title: 'timed' })
      const todo = await repo.createTask({ projectId: p.id, title: 'todo', taskType: 'todo' })
      return { repo, tick, timed, todo }
    }

    it('startTimer refuses a todo task', async () => {
      const { repo, todo } = await todoSetup()
      await expect(repo.startTimer(todo.id, '', 'dev')).rejects.toBeInstanceOf(TaskHoldsNoTimeError)
      expect(await repo.getRunningEntries()).toEqual([])
    })

    it('createEntry refuses a todo task', async () => {
      const { repo, todo } = await todoSetup()
      const err = await repo
        .createEntry({
          taskId: todo.id,
          note: '',
          startTime: '2026-06-04T08:00:00.000Z',
          endTime: '2026-06-04T09:00:00.000Z',
        })
        .catch((e: unknown) => e)
      expect(err).toBeInstanceOf(TaskHoldsNoTimeError)
      expect((err as TaskHoldsNoTimeError).taskId).toBe(todo.id)
    })

    it('updateEntry refuses moving an entry onto a todo task', async () => {
      const { repo, tick, timed, todo } = await todoSetup()
      const e = await repo.startTimer(timed.id, '', 'dev')
      tick()
      const s = await repo.stopTimer(e.id, 60_000)
      const base = { startTime: s.startTime, endTime: s.endTime, note: s.note, taskId: s.taskId }
      await expect(
        repo.updateEntry(e.id, { ...base, taskId: todo.id }, base),
      ).rejects.toBeInstanceOf(TaskHoldsNoTimeError)
      expect((await repo.listEntriesByTask(timed.id))[0]!.taskId).toBe(timed.id)
    })

    it("updateEntry still edits an entry's times when the task tracks time", async () => {
      const { repo, tick, timed } = await todoSetup()
      const e = await repo.startTimer(timed.id, '', 'dev')
      tick()
      const s = await repo.stopTimer(e.id, 60_000)
      const base = { startTime: s.startTime, endTime: s.endTime, note: s.note, taskId: s.taskId }
      const out = await repo.updateEntry(
        e.id,
        { ...base, taskId: timed.id, endTime: '2026-06-04T10:00:00.000Z' },
        base,
      )
      expect(out.endTime).toBe('2026-06-04T10:00:00.000Z')
    })

    it('an unknown task type refuses time', async () => {
      const { repo, timed } = await todoSetup()
      await repo.setTaskType(timed.id, 'later-kind')
      await expect(repo.startTimer(timed.id, '', 'dev')).rejects.toBeInstanceOf(
        TaskHoldsNoTimeError,
      )
    })
  })

  describe(`${name} — search`, () => {
    it('search finds tasks, projects and clients by substring (case-insensitive)', async () => {
      const { repo } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const cust = await repo.createClient({ workspaceId, name: 'Acme Corp', color: '#ff0000' })
      const proj = await repo.createProject({
        workspaceId,
        name: 'Marketing Site',
        color: '#00ff00',
        clientId: cust.id,
      })
      await repo.createTask({ projectId: proj.id, title: 'Write copy' })

      const hits = await repo.search('market')
      expect(hits.some((h) => h.kind === 'project' && h.id === proj.id)).toBe(true)

      const all = await repo.search('c')
      expect(all.length).toBeGreaterThan(0)
    })

    /** Data only: words like "Client" are the screen's to translate. */
    it('gives a task its project as context, and nothing else any', async () => {
      const { repo } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const cust = await repo.createClient({
        workspaceId,
        name: 'Acme Searchable',
        color: '#000000',
      })
      const proj = await repo.createProject({
        workspaceId,
        name: 'Searchable Site',
        color: '#00ff00',
        clientId: cust.id,
      })
      await repo.createTask({ projectId: proj.id, title: 'Searchable copy' })

      const hits = await repo.search('searchable')
      const context = (kind: string) => hits.find((h) => h.kind === kind)?.context
      expect(context('task')).toBe('Searchable Site')
      expect(context('project')).toBeNull()
      expect(context('client')).toBeNull()
    })
  })

  describe(`${name} — updateEntry`, () => {
    it('edits start/end/note and can reassign the task', async () => {
      const { repo, tick } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'Website', color: '#00ff00' })
      const t1 = await repo.createTask({ projectId: p.id, title: 'A' })
      const t2 = await repo.createTask({ projectId: p.id, title: 'B' })
      const e = await repo.startTimer(t1.id, 'note', 'test-device')
      tick()
      const stopped = await repo.stopTimer(e.id, 0)

      const updated = await repo.updateEntry(
        e.id,
        {
          startTime: '2026-06-04T08:00:00.000Z',
          endTime: '2026-06-04T09:00:00.000Z',
          note: 'edited',
          taskId: t2.id,
        },
        {
          startTime: stopped.startTime,
          endTime: stopped.endTime,
          note: stopped.note,
          taskId: stopped.taskId,
        },
      )
      expect(updated.note).toBe('edited')
      expect(updated.taskId).toBe(t2.id)
      expect(updated.endTime).toBe('2026-06-04T09:00:00.000Z')
    })

    it('rejects reassigning to an unknown task', async () => {
      const { repo } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'Website', color: '#00ff00' })
      const t = await repo.createTask({ projectId: p.id, title: 'A' })
      const e = await repo.startTimer(t.id, 'x', 'test-device')
      await expect(
        repo.updateEntry(
          e.id,
          {
            startTime: '2026-06-04T08:00:00.000Z',
            endTime: '2026-06-04T09:00:00.000Z',
            note: '',
            taskId: 'nope',
          },
          { startTime: e.startTime, endTime: e.endTime, note: e.note, taskId: e.taskId },
        ),
      ).rejects.toThrow()
    })

    it('reopening an entry (endTime=null) keeps it running alongside others', async () => {
      const { repo, tick } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'Website', color: '#00ff00' })
      const t = await repo.createTask({ projectId: p.id, title: 'A' })
      const first = await repo.startTimer(t.id, 'first', 'test-device')
      tick()
      const stoppedFirst = await repo.stopTimer(first.id, 0)
      tick()
      const second = await repo.startTimer(t.id, 'second', 'test-device') // currently running

      await repo.updateEntry(
        first.id,
        {
          startTime: stoppedFirst.startTime,
          endTime: null,
          note: 'reopened',
        },
        {
          startTime: stoppedFirst.startTime,
          endTime: stoppedFirst.endTime,
          note: stoppedFirst.note,
          taskId: stoppedFirst.taskId,
        },
      )

      const running = await repo.getRunningEntries()
      expect(running.map((e) => e.id).sort()).toEqual([first.id, second.id].sort())
    })

    it('does not write a field the dialog never touched', async () => {
      // Guards the diff itself: only `updateEntry` covers this among the five
      // entities that save by patch, since it is the one whose incoming shape is
      // a separate patch type rather than the row itself.
      const { repo } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'Website', color: '#00ff00' })
      const t = await repo.createTask({ projectId: p.id, title: 'Build' })
      const entry = await repo.createEntry({
        taskId: t.id,
        startTime: '2026-09-01T08:00:00.000Z',
        endTime: '2026-09-01T09:00:00.000Z',
        note: 'typed on the laptop',
      })
      const loaded = {
        startTime: entry.startTime,
        endTime: entry.endTime,
        note: entry.note,
        taskId: entry.taskId,
      }

      // another device rewrites the note
      await repo.updateEntry(entry.id, { ...loaded, note: 'edited elsewhere' }, loaded)

      // the dialog still holds the original note and moves only the end time
      const saved = await repo.updateEntry(
        entry.id,
        { ...loaded, endTime: '2026-09-01T09:30:00.000Z' },
        loaded,
      )

      expect(saved.endTime).toBe('2026-09-01T09:30:00.000Z')
      expect(saved.durationMs).toBe(5_400_000)
      expect(saved.note).toBe('edited elsewhere')
    })

    it('clears a nullable endTime to null as a real write', async () => {
      const { repo, tick } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'Website', color: '#00ff00' })
      const t = await repo.createTask({ projectId: p.id, title: 'Build' })
      const entry = await repo.createEntry({
        taskId: t.id,
        startTime: '2026-09-01T08:00:00.000Z',
        endTime: '2026-09-01T09:00:00.000Z',
        note: '',
      })
      const loaded = {
        startTime: entry.startTime,
        endTime: entry.endTime,
        note: entry.note,
        taskId: entry.taskId,
      }
      tick()

      const saved = await repo.updateEntry(entry.id, { ...loaded, endTime: null }, loaded)

      expect(saved.endTime).toBeNull()
      expect(saved.durationMs).toBe(0)
      expect(saved.updatedAt).not.toBe(entry.updatedAt)
    })

    it('an unchanged entry save does not bump updatedAt', async () => {
      const { repo, tick } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'Website', color: '#00ff00' })
      const t = await repo.createTask({ projectId: p.id, title: 'Build' })
      const entry = await repo.createEntry({
        taskId: t.id,
        startTime: '2026-09-01T08:00:00.000Z',
        endTime: '2026-09-01T09:00:00.000Z',
        note: '',
      })
      const loaded = {
        startTime: entry.startTime,
        endTime: entry.endTime,
        note: entry.note,
        taskId: entry.taskId,
      }
      tick() // move the clock forward so an accidental bump would be visible

      const saved = await repo.updateEntry(entry.id, loaded, loaded)

      expect(saved.updatedAt).toBe(entry.updatedAt)
    })

    it('a divided credit survives a note-only save, and a retime still recomputes it', async () => {
      // Under parallel tracking `durationMs` is deliberately not `end - start`:
      // an hour of wall clock shared by two timers is banked as half an hour
      // each. The duration is compared against what the *baseline's* timestamps
      // imply rather than written unconditionally, which is the only reason a
      // note edit leaves that credit alone — and the credit is what gets billed.
      const { repo } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'Website', color: '#00ff00' })
      const t = await repo.createTask({ projectId: p.id, title: 'Build' })
      const entry = await repo.createEntry({
        taskId: t.id,
        startTime: '2026-09-01T08:00:00.000Z',
        endTime: '2026-09-01T09:00:00.000Z',
        note: 'teh report',
      })
      await repo.setEntryDuration(entry.id, 1_800_000, 'test-device')
      const loaded = {
        startTime: entry.startTime,
        endTime: entry.endTime,
        note: entry.note,
        taskId: entry.taskId,
      }

      const saved = await repo.updateEntry(entry.id, { ...loaded, note: 'the report' }, loaded)

      expect(saved.note).toBe('the report')
      expect(saved.durationMs).toBe(1_800_000)

      // the other direction: a time the user really did move must recompute
      const retimed = await repo.updateEntry(
        entry.id,
        { ...loaded, endTime: '2026-09-01T10:00:00.000Z' },
        loaded,
      )

      expect(retimed.durationMs).toBe(7_200_000)
    })
  })

  describe(`${name} — createTask guards & sortOrder`, () => {
    it('rejects an unknown project', async () => {
      const { repo } = fixtures()
      await expect(repo.createTask({ projectId: 'missing', title: 'x' })).rejects.toThrow()
    })

    it('places new tasks on top (sortOrder below every sibling)', async () => {
      const { repo } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'P', color: '#00ff00' })
      const a = await repo.createTask({ projectId: p.id, title: 'a' })
      const b = await repo.createTask({ projectId: p.id, title: 'b' })
      expect(a.sortOrder).toBe(0)
      expect(b.sortOrder).toBe(-1) // b lands above a
      // listTasks sorts ascending -> newest first
      const list = await repo.listTasks({ projectId: p.id })
      expect(list.map((t) => t.title)).toEqual(['b', 'a'])
    })

    it('breaks a tie on sortOrder with createdAt, not with insertion order', async () => {
      // What two offline devices produce: both compute the same topOrder. The row
      // that went in second is given the earlier createdAt, so the expected order is
      // the reverse of the insertion order — which is what a plain
      // `a.sortOrder - b.sortOrder` returns, because Array#sort is stable.
      // createdAt is set at creation time, via a clock that ticks backward, rather
      // than through updateTask: like the Rust `db` module, updateTask does not let a caller
      // rewrite createdAt — it is not one of the columns the diff tracks.
      //
      // Ids ascend (id-1, id-2, …), so `second` (created after `first`) holds the
      // *larger* id — the id tiebreak alone would agree with insertion order and
      // put `first` ahead of `second`. Only the createdAt tiebreak, checked before
      // the id, can produce the expected reversed order; without it this test
      // must fail deterministically, not on the luck of a random UUID compare.
      let clockMs = 2_000_000
      let n = 0
      const repo = createRepo({
        clock: { nowIso: () => new Date(clockMs--).toISOString() },
        ids: { next: () => `id-${++n}` },
      })
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'P', color: '#00ff00' })
      const first = await repo.createTask({ projectId: p.id, title: 'first' })
      const second = await repo.createTask({ projectId: p.id, title: 'second' })
      expect(second.createdAt < first.createdAt).toBe(true)
      await repo.updateTask({ ...first, sortOrder: 0 }, first)
      await repo.updateTask({ ...second, sortOrder: 0 }, second)

      const list = await repo.listTasks({ projectId: p.id })

      expect(list.map((t) => t.title)).toEqual(['second', 'first'])
    })

    it('breaks a tie on sortOrder and createdAt with the id', async () => {
      // Ids that count down, so the row created second holds the smaller id: with
      // ascending ids the id tiebreak agrees with the insertion order and the test
      // would pass against code that has no tiebreak at all.
      let n = 9
      const repo = createRepo({
        clock: { nowIso: () => '2026-06-04T08:00:00.000Z' },
        ids: { next: () => `id-${n--}` },
      })
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'P', color: '#00ff00' })
      const first = await repo.createTask({ projectId: p.id, title: 'first' })
      const second = await repo.createTask({ projectId: p.id, title: 'second' })
      expect(second.id < first.id).toBe(true)
      await repo.updateTask({ ...first, sortOrder: 0 }, first)
      await repo.updateTask({ ...second, sortOrder: 0 }, second)

      const list = await repo.listTasks({ projectId: p.id })

      expect(list.map((t) => t.title)).toEqual(['second', 'first'])
    })

    it('persists task grouping (parentId) through updateTask', async () => {
      const { repo } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'P', color: '#00ff00' })
      const root = await repo.createTask({ projectId: p.id, title: 'root' })
      const child = await repo.createTask({ projectId: p.id, title: 'child' })
      expect(child.parentId).toBeNull()

      await repo.updateTask({ ...child, parentId: root.id }, child)

      const list = await repo.listTasks({ projectId: p.id })
      expect(list.find((t) => t.id === child.id)?.parentId).toBe(root.id)
      expect(list.find((t) => t.id === root.id)?.parentId).toBeNull()
    })

    it('updateTasks persists a batch of layout writes', async () => {
      const { repo } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'P', color: '#00ff00' })
      const root = await repo.createTask({ projectId: p.id, title: 'root' })
      const child = await repo.createTask({ projectId: p.id, title: 'child' })
      const other = await repo.createTask({ projectId: p.id, title: 'other' })

      await repo.updateTasks([
        [{ ...child, parentId: root.id }, child],
        [{ ...other, sortOrder: 42 }, other],
      ])

      const list = await repo.listTasks({ projectId: p.id })
      expect(list.find((t) => t.id === child.id)?.parentId).toBe(root.id)
      expect(list.find((t) => t.id === other.id)?.sortOrder).toBe(42)
    })
  })

  describe(`${name} — search edges`, () => {
    it('matches task notes and still finds archived clients (archive stays editable)', async () => {
      const { repo } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const cust = await repo.createClient({ workspaceId, name: 'Zeta', color: '#ff0000' })
      const proj = await repo.createProject({
        workspaceId,
        name: 'P',
        color: '#00ff00',
        clientId: cust.id,
      })
      await repo.createTask({ projectId: proj.id, title: 'T', notes: 'special keyword' })
      expect((await repo.search('keyword')).some((h) => h.kind === 'task')).toBe(true)

      await repo.archiveClient(cust.id)
      expect((await repo.search('Zeta')).some((h) => h.kind === 'client')).toBe(true)
    })

    it('returns empty array for a blank query', async () => {
      const { repo } = fixtures()
      expect(await repo.search('   ')).toEqual([])
    })
  })

  describe(`${name} — archived-aware lists`, () => {
    it('listAllClients includes archived but not soft-deleted', async () => {
      const { repo } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const a = await repo.createClient({ workspaceId, name: 'Active', color: '#ff0000' })
      const b = await repo.createClient({ workspaceId, name: 'Archived', color: '#00ff00' })
      await repo.archiveClient(b.id)

      expect(await repo.listClients()).toHaveLength(1) // active only
      const all = await repo.listAllClients()
      expect(all.map((c) => c.id).sort()).toEqual([a.id, b.id].sort())
    })

    it('listAllProjects includes archived but not soft-deleted', async () => {
      const { repo } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      await repo.createProject({ workspaceId, name: 'Active', color: '#ff0000' })
      const b = await repo.createProject({ workspaceId, name: 'Archived', color: '#00ff00' })
      await repo.archiveProject(b.id)

      expect(await repo.listProjects()).toHaveLength(1)
      expect(await repo.listAllProjects()).toHaveLength(2)
    })
  })

  describe(`${name} — archiving leaves the tasks alone`, () => {
    it('a client’s or a project’s open tasks stay open', async () => {
      const { repo } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const c = await repo.createClient({ workspaceId, name: 'Acme', color: '#ff0000' })
      const p = await repo.createProject({
        workspaceId,
        name: 'Site',
        color: '#00ff00',
        clientId: c.id,
      })
      const t = await repo.createTask({ projectId: p.id, title: 'Open' })
      await repo.archiveProject(p.id)
      await repo.archiveClient(c.id)
      const tasks = await repo.listTasks({ includeDone: true })
      expect(tasks.find((x) => x.id === t.id)?.done).toBe(false)
    })
  })

  describe(`${name} — a deleted row takes no edits`, () => {
    /**
     * A client with a project, a task and a finished entry, all deleted. Any
     * edit after that is refused and changes nothing: the fingerprint (the
     * SQL adapter's; the memory adapter has none) covers deleted rows' clocks.
     */
    async function deletedClient() {
      const { repo, tick } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const c = await repo.createClient({ workspaceId, name: 'Acme', color: '#ff0000' })
      const p = await repo.createProject({
        workspaceId,
        name: 'Site',
        color: '#00ff00',
        clientId: c.id,
      })
      const t = await repo.createTask({ projectId: p.id, title: 'Build' })
      const tag = await repo.createTag({ workspaceId, name: 'a', color: '#ff0000' })
      const e = await repo.startTimer(t.id, '', 'test-device')
      const entry = await repo.stopTimer(e.id, 0)
      await repo.deleteClient(c.id)
      tick()
      const before = await repo.dataFingerprint()
      const unchanged = async () => expect(await repo.dataFingerprint()).toEqual(before)
      return { repo, workspaceId, c, p, t, tag, entry, unchanged }
    }

    it('a client, also when only its goals change', async () => {
      const { repo, c, unchanged } = await deletedClient()
      await expect(repo.updateClient({ ...c, name: 'Renamed' }, c)).rejects.toThrow(/not found/i)
      const goals = [{ id: '', label: 'Week', minutes: 600 }]
      await expect(repo.updateClient({ ...c, goals }, c)).rejects.toThrow(/not found/i)
      await unchanged()
    })

    it('a project', async () => {
      const { repo, p, unchanged } = await deletedClient()
      await expect(repo.updateProject({ ...p, name: 'Renamed' }, p)).rejects.toThrow(/not found/i)
      await unchanged()
    })

    it('a task, also when only its tags or its done flag change', async () => {
      const { repo, t, tag, unchanged } = await deletedClient()
      await expect(repo.updateTask({ ...t, title: 'Renamed' }, t)).rejects.toThrow(/not found/i)
      await expect(repo.updateTask({ ...t, tagIds: [tag.id] }, t)).rejects.toThrow(/not found/i)
      await expect(repo.setTaskDone(t.id, true)).rejects.toThrow(/not found/i)
      await unchanged()
    })

    it('a time entry', async () => {
      const { repo, entry, unchanged } = await deletedClient()
      const baseline = {
        note: entry.note,
        startTime: '2026-06-04T08:00:00.000Z',
        endTime: '2026-06-04T09:00:00.000Z',
      }
      await expect(
        repo.updateEntry(entry.id, { ...baseline, note: 'late' }, baseline),
      ).rejects.toThrow(/not found/i)
      await unchanged()
    })

    it('a running time entry: neither stopped, banked nor claimed', async () => {
      const { repo, tick } = fixtures()
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ workspaceId, name: 'Site', color: '#00ff00' })
      const t = await repo.createTask({ projectId: p.id, title: 'Build' })
      const e = await repo.startTimer(t.id, '', 'device-a')
      await repo.deleteEntry(e.id)
      tick()
      const before = await repo.dataFingerprint()

      await expect(repo.stopTimer(e.id, 1000)).rejects.toThrow(/not found/i)
      await expect(repo.setEntryDuration(e.id, 1000, 'device-a')).rejects.toThrow(/not found/i)
      await expect(repo.claimRunningEntry(e.id, 'device-b')).rejects.toThrow(/not found/i)
      expect(await repo.dataFingerprint()).toEqual(before)
    })

    it('a workspace', async () => {
      const { repo, tick } = fixtures()
      const w = await repo.createWorkspace({ name: 'W', color: '#111111' })
      await repo.createWorkspace({ name: 'Kept', color: '#222222' })
      await repo.deleteWorkspace(w.id)
      tick()
      const before = await repo.dataFingerprint()
      await expect(repo.updateWorkspace({ ...w, name: 'Renamed' }, w)).rejects.toThrow(/not found/i)
      expect(await repo.dataFingerprint()).toEqual(before)
    })

    it('a saved view', async () => {
      const { repo, tick } = fixtures()
      const ws = await repo.createWorkspace({ name: 'W', color: '#111111' })
      const view = (await repo.createSavedView({
        workspaceId: ws.id,
        name: 'August',
        query: { from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z' },
        groupBy: ['client'],
        mode: 'detailed',
      })) as unknown as SavedView
      await repo.deleteSavedView(view.id)
      tick()
      const before = await repo.dataFingerprint()
      await expect(repo.updateSavedView({ ...view, name: 'Renamed' }, view)).rejects.toThrow(
        /not found/i,
      )
      expect(await repo.dataFingerprint()).toEqual(before)
    })
  })

  describe(`${name} — parallel running timers`, () => {
    it('startTimer does NOT stop other running timers', async () => {
      const { repo, taskId } = await setup()
      const a = await repo.startTimer(taskId, 'a', 'test-device')
      const b = await repo.startTimer(taskId, 'b', 'test-device')
      const running = await repo.getRunningEntries()
      expect(running.map((e) => e.id).sort()).toEqual([a.id, b.id].sort())
      expect(running.every((e) => e.endTime === null)).toBe(true)
    })

    it('startTimer sets durationMs 0; stopTimer persists credited durationMs', async () => {
      const { repo, taskId } = await setup()
      const a = await repo.startTimer(taskId, 'a', 'test-device')
      expect(a.durationMs).toBe(0)
      const stopped = await repo.stopTimer(a.id, 1_800_000)
      expect(stopped.endTime).not.toBeNull()
      expect(stopped.durationMs).toBe(1_800_000)
    })

    it('setEntryDuration banks without closing', async () => {
      const { repo, taskId } = await setup()
      const a = await repo.startTimer(taskId, 'a', 'test-device')
      const banked = await repo.setEntryDuration(a.id, 500_000, 'test-device')
      expect(banked.endTime).toBeNull()
      expect(banked.durationMs).toBe(500_000)
    })

    it('createEntry stores full durationMs', async () => {
      const { repo, taskId } = await setup()
      const e = await repo.createEntry({
        taskId,
        startTime: '2026-06-14T08:00:00.000Z',
        endTime: '2026-06-14T09:30:00.000Z',
      })
      expect(e.durationMs).toBe(90 * 60_000)
    })

    // Mirrors the Rust `db` module's `only_the_owner_may_bank_a_running_entry`.
    it('refuses a non-owner banking a running entry', async () => {
      const { repo, taskId } = await setup()
      const a = await repo.startTimer(taskId, 'a', 'device-a')
      await repo.setEntryDuration(a.id, 60_000, 'device-a')

      await expect(repo.setEntryDuration(a.id, 5_000, 'device-b')).rejects.toThrow(/owner/i)

      const reloaded = (await repo.getRunningEntries()).find((e) => e.id === a.id)
      expect(reloaded?.durationMs).toBe(60_000)
    })

    // `isOwnerRefusal` in stores/timer.ts tells a normal handover from a genuine
    // failure by matching this exact wording (there is no error code). A
    // "contains owner" check like the test above would let this string and
    // the Rust `db` module's `set_entry_duration` drift apart unnoticed. This pins the literal,
    // and the Rust `db` module's `only_the_owner_may_bank_a_running_entry_pins_its_wording`
    // pins the same literal on the Rust side, so changing either alone fails.
    it("the owner-refusal wording is pinned exactly, matching the Rust `db` module's", async () => {
      const { repo, taskId } = await setup()
      const a = await repo.startTimer(taskId, 'a', 'device-a')
      await repo.setEntryDuration(a.id, 60_000, 'device-a')

      await expect(repo.setEntryDuration(a.id, 5_000, 'device-b')).rejects.toEqual(
        new Error(
          `entry ${a.id} is running on another device (owner device-a); only its owner banks its duration`,
        ),
      )
    })

    it('refuses to bank a NULL-owner running entry — claim it first', async () => {
      // Mirrors the Rust `db` module: a permitted NULL-owner write also refreshes `heartbeatAt`,
      // which would make an unclaimed (possibly abandoned) entry look alive and
      // block the very claim (`claimRunningEntry`) meant to rescue it. So this is
      // refused here too, not left to the timer store's `ownedByThisDevice` to
      // catch one layer up.
      const { repo, taskId } = await setup()
      const a = await repo.startTimer(taskId, 'a', 'device-a')
      await repo.setEntryOwner(a.id, null)

      await expect(repo.setEntryDuration(a.id, 5_000, 'device-b')).rejects.toThrow(/unclaimed/i)

      const reloaded = (await repo.getRunningEntries()).find((e) => e.id === a.id)
      expect(reloaded?.durationMs).toBe(0)
    })

    it('banking refreshes the owner heartbeat', async () => {
      const { repo, taskId, tick } = await setup()
      const a = await repo.startTimer(taskId, 'a', 'device-a')
      const first = a.heartbeatAt
      tick()

      const banked = await repo.setEntryDuration(a.id, 60_000, 'device-a')

      expect(banked.heartbeatAt).not.toBe(first)
    })

    it('a finished entry can still have its duration corrected by any device', async () => {
      // Editing a past entry is not banking. Ownership only governs the live one.
      const { repo, taskId } = await setup()
      const e = await repo.createEntry({
        taskId,
        startTime: '2026-09-01T08:00:00.000Z',
        endTime: '2026-09-01T09:00:00.000Z',
      })

      const fixed = await repo.setEntryDuration(e.id, 1_800_000, 'device-b')

      expect(fixed.durationMs).toBe(1_800_000)
    })

    it('updateEntry resets durationMs to full wall-clock', async () => {
      const { repo, taskId } = await setup()
      const a = await repo.startTimer(taskId, 'a', 'test-device')
      const stopped = await repo.stopTimer(a.id, 1) // divided to ~nothing
      const edited = await repo.updateEntry(
        a.id,
        {
          startTime: '2026-06-14T08:00:00.000Z',
          endTime: '2026-06-14T09:00:00.000Z',
          note: 'fixed',
        },
        { startTime: stopped.startTime, endTime: stopped.endTime, note: stopped.note, taskId },
      )
      expect(edited.durationMs).toBe(60 * 60_000)
    })

    it('updateEntry reopening keeps the entry running alongside others', async () => {
      const { repo, taskId } = await setup()
      const a = await repo.startTimer(taskId, 'a', 'test-device')
      const stopped = await repo.stopTimer(a.id, 1000)
      const b = await repo.startTimer(taskId, 'b', 'test-device')
      await repo.updateEntry(
        a.id,
        {
          startTime: stopped.startTime,
          endTime: null,
          note: 'reopened',
        },
        { startTime: stopped.startTime, endTime: stopped.endTime, note: stopped.note, taskId },
      )
      const running = await repo.getRunningEntries()
      expect(running.map((e) => e.id).sort()).toEqual([a.id, b.id].sort())
    })
  })

  // Mirrors the Rust `db` module's `claim_running_entry` exactly, including its edge cases.
  describe(`${name} — claimRunningEntry`, () => {
    it('claims an entry that has no heartbeat at all', async () => {
      const { repo, taskId } = await setup()
      const a = await repo.startTimer(taskId, 'a', 'device-a')
      await repo.setEntryOwner(a.id, null) // nulls the heartbeat too — see memoryAdapter.ts

      const claimed = await repo.claimRunningEntry(a.id, 'device-b')

      expect(claimed.ownerDeviceId).toBe('device-b')
    })

    it('refuses to claim while the owner is still beating', async () => {
      const { repo, taskId } = await setup()
      const a = await repo.startTimer(taskId, 'a', 'device-a')

      await expect(repo.claimRunningEntry(a.id, 'device-b')).rejects.toThrow(/still/i)
      const reloaded = (await repo.getRunningEntries()).find((e) => e.id === a.id)
      expect(reloaded?.ownerDeviceId).toBe('device-a')
    })

    it('claims an entry once its owner has been silent past OWNER_SILENCE_MS', async () => {
      const { repo, taskId } = await setup()
      const a = await repo.startTimer(taskId, 'a', 'device-a')
      await repo.setEntryHeartbeat(a.id, '2020-01-01T00:00:00.000Z') // eight missed beats

      const claimed = await repo.claimRunningEntry(a.id, 'device-b')

      expect(claimed.ownerDeviceId).toBe('device-b')
    })

    it('claiming an entry this device already owns is a harmless no-op', async () => {
      const { repo, taskId } = await setup()
      const a = await repo.startTimer(taskId, 'a', 'device-a')

      const claimed = await repo.claimRunningEntry(a.id, 'device-a')

      expect(claimed.ownerDeviceId).toBe('device-a')
    })

    it('refuses to claim a finished entry — nothing to maintain', async () => {
      const { repo, taskId } = await setup()
      const a = await repo.startTimer(taskId, 'a', 'device-a')
      await repo.stopTimer(a.id, 60_000)

      await expect(repo.claimRunningEntry(a.id, 'device-b')).rejects.toThrow(/not running/i)
    })
  })

  describe(`${name} — ensureDefaultProject`, () => {
    async function seed() {
      const repo = createRepo()
      const workspaceId = await seedWorkspace(repo)
      const client = await repo.createClient({ workspaceId, name: 'Acme', color: '#ff0000' })
      return { repo, workspaceId, client }
    }
    const input = (clientId: string) => ({ clientId, name: 'No project' })

    it("makes the client's no-project project, with the derived id, in its workspace", async () => {
      const { repo, workspaceId, client } = await seed()
      const p = await repo.ensureDefaultProject(input(client.id))
      expect(p).toMatchObject({
        id: defaultProjectId(client.id),
        workspaceId,
        clientId: client.id,
        name: 'No project',
        color: '#ff0000', // the client's
        hourlyRateCents: null, // the client's rate applies
        archived: false,
      })
      expect(isDefaultProject(p)).toBe(true)
      const task = await repo.createTask({ projectId: p.id, title: 'Call back' })
      expect(task.projectId).toBe(p.id)
    })

    it('returns the same project again, and writes nothing', async () => {
      const { repo, client } = await seed()
      const first = await repo.ensureDefaultProject(input(client.id))
      const again = await repo.ensureDefaultProject({ ...input(client.id), name: 'Other' })
      expect(again).toEqual(first)
      expect((await repo.listProjects()).filter((p) => p.id === first.id)).toHaveLength(1)
    })

    it('brings an archived one back', async () => {
      const { repo, client } = await seed()
      const p = await repo.ensureDefaultProject(input(client.id))
      await repo.archiveProject(p.id)
      expect((await repo.listProjects()).some((x) => x.id === p.id)).toBe(false)
      await repo.ensureDefaultProject(input(client.id))
      expect((await repo.listProjects()).some((x) => x.id === p.id)).toBe(true)
    })

    it('refuses a client that does not exist', async () => {
      const { repo } = await seed()
      await expect(repo.ensureDefaultProject(input('nope'))).rejects.toThrow(/not found/i)
    })
  })

  describe(`${name} — deleteTask`, () => {
    async function seed() {
      const repo = createRepo()
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ name: 'Web', color: '#00ff00', workspaceId })
      const tag = await repo.createTag({ workspaceId, name: 'urgent', color: '#ff0000' })
      const task = await repo.createTaskFromIssue(
        { projectId: p.id, title: 'Fix login', tagIds: [tag.id] },
        {
          source: 'linear',
          externalId: 'uuid-1',
          identifier: 'ENG-1',
          url: 'https://linear.app/acme/issue/ENG-1',
        },
      )
      const other = await repo.createTask({ projectId: p.id, title: 'Keep me' })
      const e1 = await repo.startTimer(task.id, '', 'test-device')
      await repo.stopTimer(e1.id, 60_000)
      const kept = await repo.startTimer(other.id, '', 'test-device')
      await repo.stopTimer(kept.id, 30_000)
      return { repo, projectId: p.id, task, other, tag }
    }

    it('removes the task with its entries, tags and link, and nothing else', async () => {
      const { repo, task, other, tag } = await seed()
      await repo.deleteTask(task.id)

      const left = await repo.listTasks({ includeDone: true })
      expect(left.map((t) => t.id)).toEqual([other.id])
      expect(await repo.listEntriesByTask(task.id)).toEqual([])
      expect(await repo.listEntriesByTask(other.id)).toHaveLength(1)
      expect(await repo.getTaskLink(task.id)).toBeNull()
      expect((await repo.listTags()).map((t) => t.id)).toEqual([tag.id]) // the tag itself stays
    })

    it('moves its subtasks up to where it was', async () => {
      const { repo, projectId, task } = await seed()
      const child = await repo.createTask({ projectId, title: 'Child' })
      await repo.updateTask({ ...child, parentId: task.id }, child)

      await repo.deleteTask(task.id)

      const moved = (await repo.listTasks()).find((t) => t.id === child.id)
      expect(moved?.parentId).toBeNull()
    })

    it('refuses a task with a running timer, and changes nothing', async () => {
      const { repo, task } = await seed()
      await repo.startTimer(task.id, '', 'other-device')

      await expect(repo.deleteTask(task.id)).rejects.toThrow(/running/i)
      expect((await repo.listTasks()).some((t) => t.id === task.id)).toBe(true)
      expect(await repo.listEntriesByTask(task.id)).toHaveLength(2)
    })

    it('refuses a task that does not exist', async () => {
      const { repo } = await seed()
      await expect(repo.deleteTask('nope')).rejects.toThrow(/not found/i)
    })
  })

  describe(`${name} — task links`, () => {
    async function seed() {
      const repo = createRepo()
      const workspaceId = await seedWorkspace(repo)
      const p = await repo.createProject({ name: 'Web', color: '#00ff00', workspaceId })
      return { repo, projectId: p.id }
    }
    const link = {
      source: 'linear' as const,
      externalId: 'uuid-1',
      identifier: 'ENG-214',
      url: 'https://linear.app/acme/issue/ENG-214',
    }

    it('creates the task and its link together', async () => {
      const { repo, projectId } = await seed()
      const task = await repo.createTaskFromIssue({ projectId, title: 'Fix login' }, link)

      expect(task.title).toBe('Fix login')
      expect(await repo.getTaskLink(task.id)).toMatchObject({
        taskId: task.id,
        source: 'linear',
        externalId: 'uuid-1',
        identifier: 'ENG-214',
      })
    })

    /** Imported from a backup: the tracker's own id, the rest fetched later. */
    it('links an issue whose identifier and url are not known yet', async () => {
      const { repo, projectId } = await seed()
      const bare = { source: 'linear' as const, externalId: 'uuid-9' }

      const task = await repo.createTaskFromIssue({ projectId, title: 'Imported' }, bare)

      expect(await repo.getTaskLink(task.id)).toMatchObject({
        externalId: 'uuid-9',
        identifier: null,
        url: null,
      })
    })

    it('refuses half the details: an identifier without its url', async () => {
      const { repo, projectId } = await seed()
      await expect(
        repo.createTaskFromIssue(
          { projectId, title: 'Half' },
          { source: 'linear', externalId: 'uuid-8', identifier: 'ENG-1' },
        ),
      ).rejects.toThrow(/identifier and url/i)
    })

    it('fills in the details of a link that waited for them', async () => {
      const { repo, projectId } = await seed()
      const task = await repo.createTaskFromIssue(
        { projectId, title: 'Imported' },
        { source: 'linear', externalId: 'uuid-7' },
      )

      const filled = await repo.setTaskLinkDetails('linear', 'uuid-7', {
        identifier: 'ENG-7',
        url: 'https://linear.app/acme/issue/ENG-7',
      })

      expect(filled).toMatchObject({ taskId: task.id, identifier: 'ENG-7' })
      expect(await repo.getTaskLink(task.id)).toMatchObject({
        identifier: 'ENG-7',
        url: 'https://linear.app/acme/issue/ENG-7',
      })
    })

    it('refuses details for an issue no task is linked to, or a url that is not https', async () => {
      const { repo, projectId } = await seed()
      await repo.createTaskFromIssue(
        { projectId, title: 'Imported' },
        { source: 'linear', externalId: 'uuid-6' },
      )
      const details = { identifier: 'ENG-6', url: 'https://linear.app/acme/issue/ENG-6' }

      await expect(repo.setTaskLinkDetails('linear', 'uuid-5', details)).rejects.toThrow(
        /no task is linked/,
      )
      await expect(
        repo.setTaskLinkDetails('linear', 'uuid-6', { ...details, url: 'javascript:alert(1)' }),
      ).rejects.toThrow(/https/)
    })

    it('starts a link with no status, and stores the states a sync reads', async () => {
      const { repo, projectId } = await seed()
      const a = await repo.createTaskFromIssue({ projectId, title: 'A' }, link)
      const b = await repo.createTaskFromIssue(
        { projectId, title: 'B' },
        {
          source: 'github',
          externalId: 'acme/web#2',
          identifier: 'web#2',
          url: 'https://github.com/acme/web/issues/2',
        },
      )
      expect(await repo.getTaskLink(a.id)).toMatchObject({ status: null, statusName: null })

      const changes = await repo.setTaskLinkStatuses([
        {
          source: link.source,
          externalId: link.externalId,
          status: 'inProgress',
          statusName: 'In Review',
        },
        { source: 'github', externalId: 'acme/web#2', status: 'done', statusName: 'merged' },
        // unlinked meanwhile: skipped, not an error
        { source: 'linear', externalId: 'gone', status: 'done', statusName: 'Done' },
      ])

      expect(changes.map((c) => [c.link.taskId, c.previous.status, c.link.status])).toEqual([
        [a.id, null, 'inProgress'],
        [b.id, null, 'done'],
      ])
      expect(await repo.getTaskLink(a.id)).toMatchObject({
        status: 'inProgress',
        statusName: 'In Review',
      })
      expect(await repo.getTaskLink(b.id)).toMatchObject({ status: 'done', statusName: 'merged' })
    })

    it('writes nothing for a state that has not changed', async () => {
      const { repo, projectId } = await seed()
      await repo.createTaskFromIssue({ projectId, title: 'A' }, link)
      const update = {
        source: link.source,
        externalId: link.externalId,
        status: 'todo' as const,
        statusName: 'Todo',
      }
      expect(await repo.setTaskLinkStatuses([update])).toHaveLength(1)
      expect(await repo.setTaskLinkStatuses([update])).toEqual([])
      // the name alone is a change: Linear's "In Progress" to "In Review"
      const renamed = await repo.setTaskLinkStatuses([{ ...update, statusName: 'Up next' }])
      expect(renamed[0].previous).toEqual({ status: 'todo', statusName: 'Todo' })
    })

    // one odd answer must not keep the rest of the batch from being stored
    it('skips a status the app does not know, and stores the others', async () => {
      const { repo, projectId } = await seed()
      await repo.createTaskFromIssue({ projectId, title: 'A' }, link)
      const other = { ...link, externalId: 'uuid-2', identifier: 'ENG-2' }
      await repo.createTaskFromIssue({ projectId, title: 'B' }, other)
      const changes = await repo.setTaskLinkStatuses([
        // @ts-expect-error -- what a stale or hand-edited caller could send
        { source: link.source, externalId: link.externalId, status: 'shipped', statusName: null },
        { source: 'linear', externalId: 'uuid-2', status: 'done', statusName: 'Done' },
      ])
      expect(changes.map((c) => c.link.externalId)).toEqual(['uuid-2'])
      expect(await repo.getTaskLinkByExternal('linear', link.externalId)).toMatchObject({
        status: null,
      })
    })

    it('stores a blank state name as none, and cuts an overlong one', async () => {
      const { repo, projectId } = await seed()
      await repo.createTaskFromIssue({ projectId, title: 'A' }, link)
      await repo.setTaskLinkStatuses([
        { source: 'linear', externalId: link.externalId, status: 'todo', statusName: '   ' },
      ])
      expect(await repo.getTaskLinkByExternal('linear', link.externalId)).toMatchObject({
        status: 'todo',
        statusName: null,
      })
      await repo.setTaskLinkStatuses([
        {
          source: 'linear',
          externalId: link.externalId,
          status: 'todo',
          statusName: 'x'.repeat(150),
        },
      ])
      const stored = await repo.getTaskLinkByExternal('linear', link.externalId)
      expect(stored?.statusName).toHaveLength(100)
    })

    // the lookup that found the issue already said what state it is in
    it('keeps the state an issue was linked with', async () => {
      const { repo, projectId } = await seed()
      const task = await repo.createTaskFromIssue(
        { projectId, title: 'A' },
        { ...link, status: 'inProgress', statusName: 'In Progress' },
      )
      expect(await repo.getTaskLink(task.id)).toMatchObject({
        status: 'inProgress',
        statusName: 'In Progress',
      })
      const other = await repo.createTask({ projectId, title: 'B' })
      const linked = await repo.linkTask(other.id, {
        ...link,
        externalId: 'uuid-2',
        identifier: 'ENG-2',
        status: 'done',
        statusName: 'Done',
      })
      expect(linked).toMatchObject({ status: 'done', statusName: 'Done' })
      expect(await repo.getTaskLink(other.id)).toMatchObject({ status: 'done' })
    })

    it('stamps linkedAt on the adapter side', async () => {
      const { repo, projectId } = await seed()
      const task = await repo.createTaskFromIssue({ projectId, title: 'Fix login' }, link)
      expect(await repo.getTaskLink(task.id)).toHaveProperty('linkedAt', expect.any(String))
    })

    it('finds an existing link by source and external id', async () => {
      const { repo, projectId } = await seed()
      const task = await repo.createTaskFromIssue({ projectId, title: 'Fix login' }, link)
      expect(await repo.getTaskLinkByExternal('linear', 'uuid-1')).toMatchObject({
        taskId: task.id,
      })
      expect(await repo.getTaskLinkByExternal('linear', 'nope')).toBeNull()
    })

    it('creates a second task for an issue another task holds', async () => {
      const { repo, projectId } = await seed()
      const first = await repo.createTaskFromIssue({ projectId, title: 'Fix login' }, link)
      const second = await repo.createTaskFromIssue({ projectId, title: 'Again' }, link)

      const holders = (await repo.listTaskLinks())
        .filter((l) => l.source === 'linear' && l.externalId === 'uuid-1')
        .map((l) => l.taskId)
      expect(holders).toEqual([first.id, second.id])
      // the issue's first link is the one made first
      expect(await repo.getTaskLinkByExternal('linear', 'uuid-1')).toMatchObject({
        taskId: first.id,
      })
    })

    it('creates no task when the link is refused', async () => {
      const { repo, projectId } = await seed()
      await repo
        .createTaskFromIssue({ projectId, title: 'Fix login' }, { ...link, url: 'http://x' })
        .catch(() => {})
      expect(await repo.listTasks({ projectId, includeDone: true })).toHaveLength(0)
    })

    it('lists every link', async () => {
      const { repo, projectId } = await seed()
      await repo.createTaskFromIssue({ projectId, title: 'A' }, link)
      await repo.createTaskFromIssue(
        { projectId, title: 'B' },
        { ...link, externalId: 'uuid-2', identifier: 'ENG-215' },
      )
      expect(await repo.listTaskLinks()).toHaveLength(2)
    })

    it('links a task that already exists', async () => {
      const { repo, projectId } = await seed()
      const task = await repo.createTask({ projectId, title: 'Fix login #ENG-214' })
      const created = await repo.linkTask(task.id, link)

      expect(created).toMatchObject({ taskId: task.id, identifier: 'ENG-214' })
      expect(created.linkedAt).toEqual(expect.any(String))
      expect(await repo.getTaskLink(task.id)).toMatchObject({ externalId: 'uuid-1' })
    })

    it('refuses to link a task that does not exist', async () => {
      const { repo } = await seed()
      await expect(repo.linkTask('nope', link)).rejects.toThrow(/not found/i)
    })

    // an issue and the pull requests that solve it, or two issues of one job
    it('links a second issue from the same tracker to the task', async () => {
      const { repo, projectId } = await seed()
      const task = await repo.createTask({ projectId, title: 'Fix login' })
      await repo.linkTask(task.id, link)
      await repo.linkTask(task.id, { ...link, externalId: 'uuid-2', identifier: 'ENG-215' })
      const own = (await repo.listTaskLinks()).filter((l) => l.taskId === task.id)
      expect(own.map((l) => l.identifier)).toEqual(['ENG-214', 'ENG-215'])
    })

    it('gives each link a row id of its own', async () => {
      const { repo, projectId } = await seed()
      const task = await repo.createTask({ projectId, title: 'Fix login' })
      const a = await repo.linkTask(task.id, link)
      const b = await repo.linkTask(task.id, { ...link, externalId: 'uuid-2' })
      expect(a.id).not.toBe(b.id)
      expect((await repo.listTaskLinks()).map((l) => l.id).sort()).toEqual([a.id, b.id].sort())
    })

    it('links one issue from each tracker to the same task', async () => {
      const { repo, projectId } = await seed()
      const task = await repo.createTask({ projectId, title: 'Fix login' })
      await repo.linkTask(task.id, link)
      await repo.linkTask(task.id, {
        source: 'github',
        externalId: 'acme/web#42',
        identifier: 'acme/web#42',
        url: 'https://github.com/acme/web/issues/42',
      })
      const own = (await repo.listTaskLinks()).filter((l) => l.taskId === task.id)
      expect(own.map((l) => l.source).sort()).toEqual(['github', 'linear'])
      expect(await repo.getTaskLinkByExternal('linear', 'uuid-1')).toMatchObject({
        taskId: task.id,
      })
      // both go with the task
      await repo.deleteTask(task.id)
      expect(await repo.listTaskLinks()).toEqual([])
    })

    it('links an issue a second task already holds', async () => {
      const { repo, projectId } = await seed()
      const holder = await repo.createTaskFromIssue({ projectId, title: 'Fix login' }, link)
      const other = await repo.createTask({ projectId, title: 'Also #ENG-214' })
      await repo.linkTask(other.id, link)
      expect(await repo.getTaskLink(other.id)).toMatchObject({ externalId: 'uuid-1' })
      expect(await repo.getTaskLink(holder.id)).toMatchObject({ externalId: 'uuid-1' })
    })

    it('refuses the same issue twice on one task', async () => {
      const { repo, projectId } = await seed()
      const task = await repo.createTask({ projectId, title: 'Fix login' })
      await repo.linkTask(task.id, link)
      await expect(repo.linkTask(task.id, link)).rejects.toThrow(/already linked to ENG-214/)
      expect(await repo.listTaskLinks()).toHaveLength(1)
    })

    it("sets an issue's status and details on every task linked to it", async () => {
      const { repo, projectId } = await seed()
      const a = await repo.createTaskFromIssue({ projectId, title: 'A' }, link)
      const b = await repo.createTaskFromIssue({ projectId, title: 'B' }, link)

      const changes = await repo.setTaskLinkStatuses([
        { source: 'linear', externalId: 'uuid-1', status: 'done', statusName: 'Done' },
      ])
      expect(changes.map((c) => c.link.taskId).sort()).toEqual([a.id, b.id].sort())
      for (const id of [a.id, b.id]) {
        expect(await repo.getTaskLink(id)).toMatchObject({ status: 'done', statusName: 'Done' })
      }

      await repo.setTaskLinkDetails('linear', 'uuid-1', {
        identifier: 'ENG-999',
        url: 'https://linear.app/acme/issue/ENG-999',
      })
      for (const id of [a.id, b.id]) {
        expect(await repo.getTaskLink(id)).toMatchObject({ identifier: 'ENG-999' })
      }
    })

    // the link's url reaches a plain <a :href> in TaskDetails.vue with no CSP —
    // a javascript: URL would pass zod's bare .url() check but execute on click
    it('refuses a non-https link url', async () => {
      const { repo, projectId } = await seed()
      await expect(
        repo.createTaskFromIssue(
          { projectId, title: 'Fix login' },
          { ...link, url: 'javascript:alert(1)' },
        ),
      ).rejects.toThrow()
    })
  })

  describe(`${name} — tags & saved views`, () => {
    it("creates tags and updates a task's tag ids", async () => {
      const repo = createRepo()
      const ws = await repo.createWorkspace({ name: 'W', color: '#111111' })
      const project = await repo.createProject({ workspaceId: ws.id, name: 'P', color: '#222222' })
      const task = await repo.createTask({ projectId: project.id, title: 'T' })
      const urgent = await repo.createTag({ workspaceId: ws.id, name: 'urgent', color: '#ff0000' })
      const later = await repo.createTag({ workspaceId: ws.id, name: 'later', color: '#00ff00' })

      expect(task.tagIds).toEqual([])

      // sorted, like the Rust `db` module's `ORDER BY tag_id` — these ids are uuids, so the
      // submitted order is not the stored one
      const expected = [urgent.id, later.id].sort()
      const tagged = await repo.updateTask({ ...task, tagIds: [urgent.id, later.id] }, task)
      expect(tagged.tagIds).toEqual(expected)

      const cleared = await repo.updateTask({ ...tagged, tagIds: [urgent.id] }, tagged)
      expect(cleared.tagIds).toEqual([urgent.id])

      const [reread] = await repo.listTasks()
      expect(reread.tagIds).toEqual([urgent.id])
    })

    it('drops a deleted tag from the tasks that carried it', async () => {
      const repo = createRepo()
      const ws = await repo.createWorkspace({ name: 'W', color: '#111111' })
      const project = await repo.createProject({ workspaceId: ws.id, name: 'P', color: '#222222' })
      const task = await repo.createTask({ projectId: project.id, title: 'T' })
      const tag = await repo.createTag({ workspaceId: ws.id, name: 'urgent', color: '#ff0000' })
      await repo.updateTask({ ...task, tagIds: [tag.id] }, task)

      await repo.deleteTag(tag.id)

      const [reread] = await repo.listTasks()
      expect(reread.tagIds).toEqual([])
      expect(await repo.listTags()).toEqual([])
    })

    // a hard delete would make `tags.has(id)` false too; this catches a
    // soft-deleted row still being "found" by a naive has() check
    it('deleting an already-deleted tag is an error, not a silent no-op', async () => {
      const repo = createRepo()
      const ws = await repo.createWorkspace({ name: 'W', color: '#111111' })
      const tag = await repo.createTag({ workspaceId: ws.id, name: 'urgent', color: '#ff0000' })

      await repo.deleteTag(tag.id)

      await expect(repo.deleteTag(tag.id)).rejects.toThrow(/not found/i)
    })

    /**
     * These four pin what `diffTaskTags` is for. They matter more than they look:
     * `memoryAdapter` is the double every store and page test runs against, and
     * an `updateTask` that stored the submitted array wholesale would leave the
     * rest of the frontend suite green.
     */
    it('returns tag ids in the order the Rust `db` module reads them in, not the submitted one', async () => {
      const { repo } = fixtures() // ascending ids, so "wrong order" is expressible
      const ws = await repo.createWorkspace({ name: 'W', color: '#111111' })
      const project = await repo.createProject({ workspaceId: ws.id, name: 'P', color: '#222222' })
      const task = await repo.createTask({ projectId: project.id, title: 'T' })
      const first = await repo.createTag({ workspaceId: ws.id, name: 'a', color: '#ff0000' })
      const second = await repo.createTag({ workspaceId: ws.id, name: 'b', color: '#00ff00' })
      expect(first.id < second.id).toBe(true)

      const tagged = await repo.updateTask({ ...task, tagIds: [second.id, first.id] }, task)

      expect(tagged.tagIds).toEqual([first.id, second.id])
      const [reread] = await repo.listTasks({ includeDone: true })
      expect(reread.tagIds).toEqual([first.id, second.id])
    })

    it('stores the same tag list unchanged when it is saved twice', async () => {
      const { repo } = fixtures()
      const ws = await repo.createWorkspace({ name: 'W', color: '#111111' })
      const project = await repo.createProject({ workspaceId: ws.id, name: 'P', color: '#222222' })
      const task = await repo.createTask({ projectId: project.id, title: 'T' })
      const a = await repo.createTag({ workspaceId: ws.id, name: 'a', color: '#ff0000' })
      const b = await repo.createTag({ workspaceId: ws.id, name: 'b', color: '#00ff00' })

      const once = await repo.updateTask({ ...task, tagIds: [a.id, b.id] }, task)
      const twice = await repo.updateTask({ ...once, tagIds: [b.id, a.id] }, once)

      expect(twice.tagIds).toEqual(once.tagIds)
    })

    it('keeps one row when the same tag id arrives twice in one save', async () => {
      // The Rust `db` module dedupes here rather than refusing the save on a duplicated derived
      // pair id; the double must store the same single row.
      const { repo } = fixtures()
      const ws = await repo.createWorkspace({ name: 'W', color: '#111111' })
      const project = await repo.createProject({ workspaceId: ws.id, name: 'P', color: '#222222' })
      const task = await repo.createTask({ projectId: project.id, title: 'T' })
      const tag = await repo.createTag({ workspaceId: ws.id, name: 'a', color: '#ff0000' })

      const tagged = await repo.updateTask({ ...task, tagIds: [tag.id, tag.id] }, task)

      expect(tagged.tagIds).toEqual([tag.id])
    })

    it('refuses to tag a task with a tag that has been deleted', async () => {
      const { repo } = fixtures()
      const ws = await repo.createWorkspace({ name: 'W', color: '#111111' })
      const project = await repo.createProject({ workspaceId: ws.id, name: 'P', color: '#222222' })
      const task = await repo.createTask({ projectId: project.id, title: 'T' })
      const tag = await repo.createTag({ workspaceId: ws.id, name: 'a', color: '#ff0000' })
      await repo.deleteTag(tag.id)

      const tagged = await repo.updateTask({ ...task, tagIds: [tag.id] }, task)

      expect(tagged.tagIds).toEqual([])
      const created = await repo.createTask({ projectId: project.id, title: 'U', tagIds: [tag.id] })
      expect(created.tagIds).toEqual([])
    })

    it('refuses to write to a deleted tag rather than mutating it', async () => {
      const { repo } = fixtures()
      const ws = await repo.createWorkspace({ name: 'W', color: '#111111' })
      const tag = await repo.createTag({ workspaceId: ws.id, name: 'a', color: '#ff0000' })
      await repo.deleteTag(tag.id)

      await expect(repo.updateTag({ ...tag, name: 'renamed' }, tag)).rejects.toThrow(/not found/i)
      await expect(repo.archiveTag(tag.id)).rejects.toThrow(/not found/i)
    })

    // `baseline` is the row the caller loaded before editing, same contract as
    // `updateTask`.
    it('does not write a tag field the caller never edited', async () => {
      const repo = createRepo()
      const ws = await repo.createWorkspace({ name: 'W', color: '#111111' })
      const loaded = await repo.createTag({ workspaceId: ws.id, name: 'urgent', color: '#ff0000' })

      // another device renames it behind the caller's back
      await repo.updateTag({ ...loaded, name: 'Renamed elsewhere' }, loaded)

      // the caller still holds the original and edits only the colour
      const saved = await repo.updateTag({ ...loaded, color: '#00ff00' }, loaded)

      expect(saved.color).toBe('#00ff00')
      expect(saved.name).toBe('Renamed elsewhere')
    })

    it('an unchanged tag save does not bump updatedAt', async () => {
      const { repo, tick } = fixtures()
      const ws = await repo.createWorkspace({ name: 'W', color: '#111111' })
      const loaded = await repo.createTag({ workspaceId: ws.id, name: 'urgent', color: '#ff0000' })
      tick()

      const saved = await repo.updateTag({ ...loaded }, loaded)

      expect(saved.updatedAt).toBe(loaded.updatedAt)
    })

    it('changing one tag field bumps updatedAt', async () => {
      const { repo, tick } = fixtures()
      const ws = await repo.createWorkspace({ name: 'W', color: '#111111' })
      const loaded = await repo.createTag({ workspaceId: ws.id, name: 'urgent', color: '#ff0000' })
      tick()

      const saved = await repo.updateTag({ ...loaded, archived: true }, loaded)

      expect(saved.archived).toBe(true)
      expect(saved.updatedAt).not.toBe(loaded.updatedAt)
    })

    it('round-trips saved views and soft-deletes them', async () => {
      const repo = createRepo()
      const ws = await repo.createWorkspace({ name: 'W', color: '#111111' })
      const query = { from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z' }

      const view = await repo.createSavedView({
        workspaceId: ws.id,
        name: 'August retainer',
        query,
        groupBy: ['client', 'task'],
        mode: 'detailed',
      })
      expect((await repo.listSavedViews()).map((v) => v.name)).toEqual(['August retainer'])
      expect((await repo.listSavedViews())[0].mode).toBe('detailed')

      // `view` is typed as StoredSavedView (query: unknown) per the Repository
      // interface, but it was just created and validated in this same call, so
      // it is known-good — a real caller in this position would narrow the same way.
      const asView = view as unknown as SavedView
      await repo.updateSavedView({ ...asView, name: 'September retainer' }, asView)
      expect((await repo.listSavedViews())[0].name).toBe('September retainer')

      await repo.deleteSavedView(view.id)
      expect(await repo.listSavedViews()).toEqual([])
    })

    // `baseline` is the row the caller loaded before editing, same contract as
    // `updateTask`.
    it('does not write a saved-view field the caller never edited', async () => {
      const repo = createRepo()
      const ws = await repo.createWorkspace({ name: 'W', color: '#111111' })
      // `createSavedView` returns `StoredSavedView` (query/mode: unknown) per the
      // Repository interface, but it was just created and validated in this same
      // call, so it is known-good — a real caller in this position would narrow
      // the same way (see the round-trip test above).
      const loaded = (await repo.createSavedView({
        workspaceId: ws.id,
        name: 'August retainer',
        query: { from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z' },
        groupBy: ['client'],
        mode: 'detailed',
      })) as unknown as SavedView

      // another device renames it behind the caller's back
      await repo.updateSavedView({ ...loaded, name: 'Renamed elsewhere' }, loaded)

      // the caller still holds the original and edits only the mode
      const saved = await repo.updateSavedView({ ...loaded, mode: 'overview' }, loaded)

      expect(saved.mode).toBe('overview')
      expect(saved.name).toBe('Renamed elsewhere')
    })

    it('an unchanged saved-view save does not bump updatedAt', async () => {
      const { repo, tick } = fixtures()
      const ws = await repo.createWorkspace({ name: 'W', color: '#111111' })
      const loaded = (await repo.createSavedView({
        workspaceId: ws.id,
        name: 'August retainer',
        query: { from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z' },
        groupBy: ['client'],
        mode: 'detailed',
      })) as unknown as SavedView
      tick()

      const saved = await repo.updateSavedView({ ...loaded }, loaded)

      expect(saved.updatedAt).toBe(loaded.updatedAt)
    })

    it('changing only the query still bumps updatedAt', async () => {
      // `query` is compared by serialised value, not by reference — a diff that
      // compared objects with `!==` would call this "changed" even when nothing
      // moved, since a freshly loaded object is never referentially equal.
      const { repo, tick } = fixtures()
      const ws = await repo.createWorkspace({ name: 'W', color: '#111111' })
      const loaded = (await repo.createSavedView({
        workspaceId: ws.id,
        name: 'August retainer',
        query: { from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z' },
        groupBy: ['client'],
        mode: 'detailed',
      })) as unknown as SavedView
      tick()

      const unchanged = await repo.updateSavedView({ ...loaded }, loaded)
      expect(unchanged.updatedAt).toBe(loaded.updatedAt)

      const saved = await repo.updateSavedView(
        { ...loaded, query: { from: '2026-08-05T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z' } },
        loaded,
      )
      expect(saved.updatedAt).not.toBe(loaded.updatedAt)
    })

    it('returns at least every entry matching a query (superset is allowed)', async () => {
      const repo = createRepo()
      const ws = await repo.createWorkspace({ name: 'W', color: '#111111' })
      const project = await repo.createProject({ workspaceId: ws.id, name: 'P', color: '#222222' })
      const task = await repo.createTask({ projectId: project.id, title: 'T' })
      await repo.createEntry({
        taskId: task.id,
        startTime: '2026-08-10T09:00:00.000Z',
        endTime: '2026-08-10T10:00:00.000Z',
      })

      // a query naming a client that does not match must still not lose the row,
      // because the engine — not the adapter — owns filtering
      const rows = await repo.listEntries({
        from: '2026-08-01T00:00:00.000Z',
        to: '2026-09-01T00:00:00.000Z',
        clientIds: ['nope'],
      })
      expect(rows).toHaveLength(1)
    })
  })

  describe(`${name} — invoice exports`, () => {
    async function seed() {
      const repo = createRepo()
      const ws = await repo.createWorkspace({ name: 'W', color: '#3257e8' })
      const a = await repo.createClient({ workspaceId: ws.id, name: 'A', color: '#3257e8' })
      const b = await repo.createClient({ workspaceId: ws.id, name: 'B', color: '#3257e8' })
      return { repo, a, b }
    }

    it('records an export and reads it back', async () => {
      const { repo, a } = await seed()
      const created = await repo.createInvoiceExport({
        clientId: a.id,
        month: '2026-09',
        provider: 'lexware',
        externalId: 'inv-1',
        totalCents: 123456,
        currency: 'EUR',
      })
      expect(created.id).toBeTruthy()
      expect(created.createdAt).toBeTruthy()
      expect(await repo.listInvoiceExports()).toEqual([created])
    })

    it('stamps an invoice export with timestamps', async () => {
      const { repo, a: client } = await seed()

      const created = await repo.createInvoiceExport({
        clientId: client.id,
        month: '2026-09',
        provider: 'lexware',
        externalId: 'lx-1',
        totalCents: 120_000,
        currency: 'EUR',
      })

      expect(created.updatedAt).toBeTruthy()
      expect(created.deletedAt).toBeNull()
    })

    it('filters by client', async () => {
      const { repo, a, b } = await seed()
      const base = { month: '2026-09', provider: 'lexware', totalCents: 100, currency: 'EUR' }
      await repo.createInvoiceExport({ ...base, clientId: a.id, externalId: 'inv-a' })
      await repo.createInvoiceExport({ ...base, clientId: b.id, externalId: 'inv-b' })
      const forA = await repo.listInvoiceExports(a.id)
      expect(forA.map((e) => e.externalId)).toEqual(['inv-a'])
    })

    it('allows a second export for the same client and month', async () => {
      const { repo, a } = await seed()
      const base = {
        clientId: a.id,
        month: '2026-09',
        provider: 'lexware',
        totalCents: 1,
        currency: 'EUR',
      }
      await repo.createInvoiceExport({ ...base, externalId: 'inv-1' })
      await repo.createInvoiceExport({ ...base, externalId: 'inv-2' })
      expect(await repo.listInvoiceExports(a.id)).toHaveLength(2)
    })

    it('rejects a malformed month', async () => {
      const { repo, a } = await seed()
      await expect(
        repo.createInvoiceExport({
          clientId: a.id,
          month: 'September',
          provider: 'lexware',
          externalId: 'inv-1',
          totalCents: 1,
          currency: 'EUR',
        }),
      ).rejects.toThrow()
    })
  })
}
