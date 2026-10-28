// @vitest-environment node
// What only the SQL adapter can meet: rows another app version or device wrote.
import { describe, it, expect } from 'vitest'
import { exec, frozen, makeTask, makeWorkspace, scalar } from './testing/fixtures'

describe('task fields in SQL', () => {
  it('skips a value it cannot read, rather than failing the whole list', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const task = await makeTask(repo, ws)
    const field = await repo.createTaskField({ workspaceId: ws, label: 'Ticket', type: 'text' })
    const other = await repo.createTaskField({ workspaceId: ws, label: 'Notes', type: 'textarea' })
    await repo.setTaskFieldValue(task.id, other.id, 'kept')
    exec(
      repo,
      `INSERT INTO task_field_values (id, task_id, field_id, value, created_at, updated_at)
       VALUES (?, ?, ?, '42', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      `${task.id}:${field.id}`,
      task.id,
      field.id,
    )
    expect((await repo.listTaskFieldValues(task.id)).map((v) => v.value)).toEqual(['kept'])
  })

  it('shows a field whose config it cannot read with no options', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const field = await repo.createTaskField({ workspaceId: ws, label: 'Prio', type: 'select' })
    exec(repo, `UPDATE task_fields SET config = 'not json' WHERE id = ?`, field.id)
    const [listed] = await repo.listAllTaskFields()
    expect(listed.config).toEqual({ options: [] })
  })

  it('leaves out a field of a type this version does not know', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const field = await repo.createTaskField({ workspaceId: ws, label: 'Hours', type: 'text' })
    exec(repo, `UPDATE task_fields SET type = 'number' WHERE id = ?`, field.id)
    expect(await repo.listAllTaskFields()).toEqual([])
  })

  it('removes a cleared value’s row, so setting it again is a fresh insert', async () => {
    // The server's "deleting wins" rule never clears a stored deleted_at, so a
    // value soft-deleted and set again would stay deleted on every other device.
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const task = await makeTask(repo, ws)
    const field = await repo.createTaskField({ workspaceId: ws, label: 'Ticket', type: 'text' })
    await repo.setTaskFieldValue(task.id, field.id, 'A')
    await repo.setTaskFieldValue(task.id, field.id, null)
    expect(scalar(repo, 'SELECT count(*) FROM task_field_values')).toBe(0)
  })

  it('moves predictably between two fields that share a sort order', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const a = await repo.createTaskField({ workspaceId: ws, label: 'A', type: 'text' })
    const b = await repo.createTaskField({ workspaceId: ws, label: 'B', type: 'text' })
    // two devices each added a field at the same moment
    exec(repo, 'UPDATE task_fields SET sort_order = 0')
    await repo.moveTaskField(b.id, 'up')
    expect((await repo.listAllTaskFields()).map((f) => f.id)).toEqual([b.id, a.id])
  })
})
