// @vitest-environment node
// Database-level checks of time entries and the smaller tables, beyond the
// shared repository contract.
import { describe, it, expect } from 'vitest'
import {
  exec,
  frozen,
  makeTask,
  makeWorkspace,
  rows,
  sampleClient,
  scalar,
} from './testing/fixtures'

describe('time entries in the database', () => {
  it('a refused bank names the owner, word for word', async () => {
    const { repo } = frozen()
    const task = await makeTask(repo, await makeWorkspace(repo))
    const entry = await repo.startTimer(task.id, '', 'device-a')
    await repo.setEntryDuration(entry.id, 60_000, 'device-a')

    await expect(repo.setEntryDuration(entry.id, 5_000, 'device-b')).rejects.toThrow(
      `entry ${entry.id} is running on another device (owner device-a); only its owner banks its duration`,
    )
  })

  it('banking refreshes the owner’s heartbeat; stopping clears owner and heartbeat', async () => {
    const { repo, tick } = frozen()
    const task = await makeTask(repo, await makeWorkspace(repo))
    const entry = await repo.startTimer(task.id, '', 'device-a')
    tick()

    const banked = await repo.setEntryDuration(entry.id, 60_000, 'device-a')
    expect(banked.heartbeatAt).not.toBe(entry.heartbeatAt)
    expect(banked.durationMs).toBe(60_000)
    expect(banked.endTime).toBeNull()

    const stopped = await repo.stopTimer(entry.id, 90_000)
    expect(stopped.ownerDeviceId).toBeNull()
    expect(stopped.heartbeatAt).toBeNull()
    expect(stopped.durationMs).toBe(90_000)
  })

  it('correcting a finished entry’s duration leaves its heartbeat alone', async () => {
    const { repo } = frozen()
    const task = await makeTask(repo, await makeWorkspace(repo))
    const entry = await repo.createEntry({
      taskId: task.id,
      startTime: '2026-01-01T09:00:00.000Z',
      endTime: '2026-01-01T10:00:00.000Z',
    })
    const corrected = await repo.setEntryDuration(entry.id, 1_000, 'anyone')
    expect(corrected.durationMs).toBe(1_000)
    expect(corrected.heartbeatAt).toBeNull()
  })

  it('an entry save leaves a note the dialog did not touch alone', async () => {
    const { repo } = frozen()
    const task = await makeTask(repo, await makeWorkspace(repo))
    const entry = await repo.createEntry({
      taskId: task.id,
      startTime: '2026-01-01T09:00:00.000Z',
      endTime: '2026-01-01T10:00:00.000Z',
      note: 'mine',
    })
    exec(repo, "UPDATE time_entries SET note = 'theirs' WHERE id = ?", entry.id)
    const baseline = { startTime: entry.startTime, endTime: entry.endTime, note: 'mine' }

    const saved = await repo.updateEntry(
      entry.id,
      { ...baseline, endTime: '2026-01-01T11:00:00.000Z' },
      baseline,
    )

    expect(saved.note).toBe('theirs')
    expect(saved.durationMs).toBe(2 * 3_600_000)
  })

  it('deleting a workspace tombstones every row under it', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const task = await makeTask(repo, ws)
    const entry = await repo.startTimer(task.id, '', 'device-a')

    await repo.deleteWorkspace(ws)

    for (const [table, id] of [
      ['workspaces', ws],
      ['projects', task.projectId],
      ['tasks', task.id],
      ['time_entries', entry.id],
    ]) {
      expect(scalar(repo, `SELECT deleted_at FROM ${table} WHERE id = ?`, id), table).not.toBeNull()
    }
    expect(scalar(repo, 'SELECT count(*) FROM clients WHERE deleted_at IS NULL')).toBe(0)
  })
})

describe('the smaller tables in the database', () => {
  // derived, never random: two devices linking the same issue to the same
  // task make the same row, so the second write is an update
  it('a task link id is derived from the task, the source and the issue', async () => {
    const { repo } = frozen()
    const task = await makeTask(repo, await makeWorkspace(repo))
    await repo.linkTask(task.id, {
      source: 'linear',
      externalId: 'uuid-1',
      identifier: 'ENG-1',
      url: 'https://linear.app/x/issue/ENG-1',
    })
    expect(scalar(repo, 'SELECT id FROM task_links')).toBe(`${task.id}:linear:uuid-1`)
  })

  it('a deleted saved view keeps its row, tombstoned', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const view = await repo.createSavedView({
      workspaceId: ws,
      name: 'Week',
      query: {
        from: '2026-01-01T00:00:00.000Z',
        to: '2026-01-08T00:00:00.000Z',
        workspaceIds: [],
        clientIds: [],
        projectIds: [],
        taskIds: [],
        tagIds: [],
        text: '',
        includeArchived: false,
      },
      groupBy: ['project'],
      mode: 'overview',
    })
    await repo.deleteSavedView(view.id)
    expect(await repo.listSavedViews()).toEqual([])
    expect(scalar(repo, 'SELECT deleted_at FROM saved_views WHERE id = ?', view.id)).not.toBeNull()
  })

  it('a second invoice for the same client and month is allowed, with timestamps', async () => {
    const { repo } = frozen()
    const client = await repo.createClient(sampleClient(await makeWorkspace(repo)))
    const invoice = {
      clientId: client.id,
      month: '2026-01',
      provider: 'lexware',
      externalId: 'inv-1',
      totalCents: 1000,
      currency: 'EUR',
    }
    await repo.createInvoiceExport(invoice)
    await repo.createInvoiceExport({ ...invoice, externalId: 'inv-2' })
    const stored = rows(repo, 'SELECT updated_at, deleted_at FROM invoice_exports')
    expect(stored).toHaveLength(2)
    expect(stored.every((r) => r.updated_at && r.deleted_at === null)).toBe(true)
  })
})
