// @vitest-environment node
// Database-level checks of clients and their goal lists, beyond the shared
// repository contract: what the rows themselves look like after a save.
import { describe, it, expect } from 'vitest'
import type { ClientUpdate } from '@/domain/types'
import {
  asUpdate,
  exec,
  frozen,
  makeWorkspace,
  rows,
  sampleClient,
  scalar,
  updatedAtOf,
} from './testing/fixtures'

const goals = (...pairs: Array<[string, number]>) =>
  pairs.map(([label, minutes]) => ({ label, minutes }))

describe('client goals in the database', () => {
  it('the same goals in a different order are not a change', async () => {
    const { repo, tick } = frozen()
    const ws = await makeWorkspace(repo)
    const loaded = await repo.createClient({
      ...sampleClient(ws),
      goals: goals(['minimum', 3600], ['target', 4800]),
    })
    const goalUpdated = updatedAtOf(repo, 'client_goals', loaded.goals[0].id)
    tick()

    const reversed = asUpdate(loaded)
    reversed.goals.reverse()
    const saved = await repo.updateClient(reversed, loaded)

    expect(saved.goals).toEqual(loaded.goals)
    expect(saved.updatedAt).toBe(loaded.updatedAt)
    expect(updatedAtOf(repo, 'client_goals', loaded.goals[0].id)).toBe(goalUpdated)
  })

  it('a save that does not touch the goals leaves the goal rows alone', async () => {
    const { repo, tick } = frozen()
    const ws = await makeWorkspace(repo)
    const created = await repo.createClient({
      ...sampleClient(ws),
      goals: goals(['minimum', 3600]),
    })
    const goalId = created.goals[0].id
    const goalUpdated = updatedAtOf(repo, 'client_goals', goalId)
    tick()

    await repo.updateClient({ ...asUpdate(created), name: 'Acme Ltd' }, created)

    expect(updatedAtOf(repo, 'client_goals', goalId)).toBe(goalUpdated)
  })

  it('a goal another device added survives an unrelated client save', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const created = await repo.createClient(sampleClient(ws))
    exec(
      repo,
      `INSERT INTO client_goals (id, client_id, label, minutes, created_at, updated_at, deleted_at)
       VALUES ('g-remote', ?, 'minimum', 3600, 'now', 'now', NULL)`,
      created.id,
    )

    const saved = await repo.updateClient({ ...asUpdate(created), name: 'Acme Ltd' }, created)

    expect(saved.name).toBe('Acme Ltd')
    expect(saved.goals).toHaveLength(1)
  })

  it('a goal sent back without its client id is still recognised as unchanged', async () => {
    const { repo, tick } = frozen()
    const ws = await makeWorkspace(repo)
    const created = await repo.createClient({
      ...sampleClient(ws),
      goals: goals(['minimum', 3600]),
    })
    const goalId = created.goals[0].id
    const goalUpdated = updatedAtOf(repo, 'client_goals', goalId)
    tick()

    const edited: ClientUpdate = {
      ...asUpdate(created),
      name: 'Acme Ltd',
      goals: [{ id: goalId, label: 'minimum', minutes: 3600 }],
    }
    await repo.updateClient(edited, created)

    expect(updatedAtOf(repo, 'client_goals', goalId)).toBe(goalUpdated)
  })

  it('saving a client twice keeps its goal ids', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const created = await repo.createClient({
      ...sampleClient(ws),
      goals: goals(['minimum', 3600], ['target', 4800]),
    })
    const updated = await repo.updateClient({ ...asUpdate(created), color: '#00ff00' }, created)
    expect(updated.goals.map((g) => g.id)).toEqual(created.goals.map((g) => g.id))
  })

  it('a removed goal goes, an edited one is updated in place, a new one arrives', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const created = await repo.createClient({
      ...sampleClient(ws),
      goals: goals(['minimum', 3600]),
    })
    const kept = created.goals[0].id

    const updated = await repo.updateClient(
      {
        ...asUpdate(created),
        goals: [
          { id: kept, label: 'minimum', minutes: 3900 },
          { id: '', label: 'stretch', minutes: 6000 },
        ],
      },
      created,
    )

    expect(updated.goals).toHaveLength(2)
    expect(updated.goals.find((g) => g.id === kept)?.minutes).toBe(3900)
  })

  it('two goals added in one save both land, with ids of their own', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const created = await repo.createClient(sampleClient(ws))
    const updated = await repo.updateClient(
      {
        ...asUpdate(created),
        goals: [
          { id: '', label: 'minimum', minutes: 3600 },
          { id: '', label: 'stretch', minutes: 6000 },
        ],
      },
      created,
    )
    expect(updated.goals).toHaveLength(2)
    expect(updated.goals[0].id).not.toBe(updated.goals[1].id)
  })

  it('a removed goal is soft-deleted rather than erased', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const created = await repo.createClient({
      ...sampleClient(ws),
      goals: goals(['minimum', 3600], ['target', 4800]),
    })
    const dropped = created.goals.find((g) => g.minutes === 4800)!.id

    const updated = await repo.updateClient(
      { ...asUpdate(created), goals: created.goals.filter((g) => g.minutes !== 4800) },
      created,
    )

    expect(updated.goals).toHaveLength(1)
    expect(scalar(repo, 'SELECT deleted_at FROM client_goals WHERE id = ?', dropped)).not.toBeNull()
  })

  it('a stale save that resubmits an edited, removed goal does not revive it', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const created = await repo.createClient({
      ...sampleClient(ws),
      goals: goals(['minimum', 3600]),
    })
    const removed = created.goals[0].id
    await repo.updateClient({ ...asUpdate(created), goals: [] }, created)

    const saved = await repo.updateClient(
      {
        ...asUpdate(created),
        name: 'Renamed',
        goals: [{ id: removed, label: 'minimum', minutes: 4800 }],
      },
      created,
    )

    expect(saved.name).toBe('Renamed')
    expect(saved.goals).toEqual([])
    const [row] = rows(repo, 'SELECT deleted_at, minutes FROM client_goals WHERE id = ?', removed)
    expect(row.deleted_at).not.toBeNull()
    expect(row.minutes).toBe(3600)
  })

  it('a goal id belonging to another client touches neither', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const other = await repo.createClient({ ...sampleClient(ws), goals: goals(['theirs', 3600]) })
    const mine = await repo.createClient(sampleClient(ws))

    const saved = await repo.updateClient(
      { ...asUpdate(mine), goals: [{ id: other.goals[0].id, label: 'mine', minutes: 6000 }] },
      mine,
    )

    expect(saved.goals).toEqual([])
    const [row] = rows(
      repo,
      'SELECT label, minutes FROM client_goals WHERE id = ?',
      other.goals[0].id,
    )
    expect(row).toEqual({ label: 'theirs', minutes: 3600 })
  })

  it('a failed goal replacement leaves the original goals intact', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const created = await repo.createClient({
      ...sampleClient(ws),
      goals: goals(['old-a', 3600], ['old-b', 4800]),
    })
    repo.database.exec(
      `CREATE TRIGGER fail_second_goal_insert
       BEFORE INSERT ON client_goals
       WHEN (SELECT COUNT(*) FROM client_goals WHERE client_id = NEW.client_id AND deleted_at IS NULL) >= 1
       BEGIN SELECT RAISE(ABORT, 'forced failure for test'); END;`,
    )

    await expect(
      repo.updateClient(
        {
          ...asUpdate(created),
          goals: [
            { id: '', label: 'new-a', minutes: 1000 },
            { id: '', label: 'new-b', minutes: 2000 },
          ],
        },
        created,
      ),
    ).rejects.toThrow('forced failure')
    repo.database.exec('DROP TRIGGER fail_second_goal_insert')

    const [client] = await repo.listClients()
    expect(client.goals.map((g) => g.minutes)).toEqual([3600, 4800])
    expect(repo.database.isTransaction).toBe(false)
  })

  it('a goal row carries timestamps and starts undeleted', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const client = await repo.createClient({ ...sampleClient(ws), goals: goals(['minimum', 3600]) })
    const [row] = rows(
      repo,
      'SELECT updated_at, deleted_at FROM client_goals WHERE client_id = ?',
      client.id,
    )
    expect(row.updated_at).toBeTruthy()
    expect(row.deleted_at).toBeNull()
  })
})

describe('client saves in the database', () => {
  it('a save leaves a field another device changed alone', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const created = await repo.createClient(sampleClient(ws))
    exec(repo, "UPDATE clients SET name = 'renamed elsewhere' WHERE id = ?", created.id)

    const saved = await repo.updateClient({ ...asUpdate(created), color: '#00ff00' }, created)

    expect(saved.color).toBe('#00ff00')
    expect(saved.name).toBe('renamed elsewhere')
  })

  it('a no-change save of a client that is not there is refused', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const created = await repo.createClient(sampleClient(ws))
    const ghost = { ...created, id: 'missing' }
    await expect(repo.updateClient(asUpdate(ghost), ghost)).rejects.toThrow(
      'client missing not found',
    )
  })
})
