// @vitest-environment node
// Database-level checks of tasks and tags, beyond the shared repository
// contract: the task_tags rows, tombstones, and what a failed save leaves.
import { describe, it, expect } from 'vitest'
import type { Task } from '@/domain/types'
import type { TestSqlRepository } from './testing/testRepository'
import {
  exec,
  frozen,
  makeTask,
  makeWorkspace,
  rows,
  scalar,
  totalChanges,
} from './testing/fixtures'

async function tag(repo: TestSqlRepository, workspaceId: string, name = 'urgent') {
  return repo.createTag({ workspaceId, name, color: '#111111' })
}

async function deletedTag(repo: TestSqlRepository, workspaceId: string) {
  const t = await tag(repo, workspaceId)
  await repo.deleteTag(t.id)
  return t
}

const tagRow = (repo: TestSqlRepository, id: string) =>
  rows(repo, 'SELECT name, updated_at, archived FROM tags WHERE id = ?', id)[0]

const withTags = (task: Task, tagIds: string[]): Task => ({ ...task, tagIds })

describe('task saves in the database', () => {
  it('a field the caller did not touch survives another device’s change', async () => {
    const { repo } = frozen()
    const loaded = await makeTask(repo, await makeWorkspace(repo))
    exec(repo, "UPDATE tasks SET title = 'renamed elsewhere' WHERE id = ?", loaded.id)

    const saved = await repo.updateTask({ ...loaded, notes: 'a note' }, loaded)

    expect(await repo.taskDescription(loaded.id)).toBe('a note')
    expect(saved.title).toBe('renamed elsewhere')
  })

  it('a tag another device added survives an unrelated save', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const t = await tag(repo, ws)
    const loaded = await makeTask(repo, ws)
    exec(
      repo,
      'INSERT INTO task_tags (id, task_id, tag_id) VALUES (?, ?, ?)',
      `${loaded.id}:${t.id}`,
      loaded.id,
      t.id,
    )

    const saved = await repo.updateTask({ ...loaded, notes: 'a note' }, loaded)

    expect(saved.tagIds).toEqual([t.id])
  })

  it('a batch of task saves is all or nothing', async () => {
    const { repo } = frozen()
    const root = await makeTask(repo, await makeWorkspace(repo))
    const renamed = { ...root, title: 'Renamed' }
    const bogus = { ...renamed, id: 'nope' }

    await expect(
      repo.updateTasks([
        [renamed, root],
        [bogus, root],
      ]),
    ).rejects.toThrow('task nope not found')

    expect((await repo.listTasks({ includeDone: true })).find((t) => t.id === root.id)?.title).toBe(
      'Write the spec',
    )
    expect(repo.database.isTransaction).toBe(false)
  })

  it('a no-change save of a deleted task is refused', async () => {
    const { repo } = frozen()
    const task = await makeTask(repo, await makeWorkspace(repo))
    exec(repo, "UPDATE tasks SET deleted_at = '2026-01-01T00:00:00.000Z' WHERE id = ?", task.id)
    await expect(repo.updateTask(task, task)).rejects.toThrow(`task ${task.id} not found`)
  })

  it('a new task carries the tags it was created with', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const t = await tag(repo, ws)
    const project = (await makeTask(repo, ws)).projectId
    const created = await repo.createTask({ projectId: project, title: 'Tagged', tagIds: [t.id] })
    expect(created.tagIds).toEqual([t.id])
  })
})

describe('tags in the database', () => {
  it('deleting a tag soft-deletes it and drops its task links', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const t = await tag(repo, ws)
    const task = await makeTask(repo, ws)
    await repo.updateTask(withTags(task, [t.id]), task)

    await repo.deleteTag(t.id)

    expect(await repo.listTags()).toEqual([])
    expect(await repo.listAllTags()).toEqual([])
    expect(scalar(repo, 'SELECT deleted_at FROM tags WHERE id = ?', t.id)).not.toBeNull()
    expect(scalar(repo, 'SELECT count(*) FROM task_tags WHERE tag_id = ?', t.id)).toBe(0)
    expect((await repo.listTasks()).find((x) => x.id === task.id)?.tagIds).toEqual([])
  })

  it('a task cannot be tagged with a deleted tag', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const task = await makeTask(repo, ws)
    const t = await deletedTag(repo, ws)

    const saved = await repo.updateTask(withTags(task, [t.id]), task)

    expect(saved.tagIds).toEqual([])
    expect(scalar(repo, 'SELECT count(*) FROM task_tags WHERE tag_id = ?', t.id)).toBe(0)
  })

  it('a tag id with no tag behind it is still refused', async () => {
    const { repo } = frozen()
    const task = await makeTask(repo, await makeWorkspace(repo))
    await expect(repo.updateTask(withTags(task, ['nope']), task)).rejects.toThrow(/FOREIGN KEY/)
    expect((await repo.listTasks()).find((t) => t.id === task.id)?.updatedAt).toBe(task.updatedAt)
    expect(repo.database.isTransaction).toBe(false)
  })

  it('the same tag twice in one save does not refuse it', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const task = await makeTask(repo, ws)
    const t = await tag(repo, ws)
    const saved = await repo.updateTask(withTags(task, [t.id, t.id]), task)
    expect(saved.tagIds).toEqual([t.id])
  })

  it('deleting a tag that does not exist is an error', async () => {
    const { repo } = frozen()
    await expect(repo.deleteTag('nope')).rejects.toThrow('tag nope not found')
  })

  it('updating a deleted tag changes nothing', async () => {
    const { repo } = frozen()
    const t = await deletedTag(repo, await makeWorkspace(repo))
    const before = tagRow(repo, t.id)
    await expect(repo.updateTag({ ...t, name: 'renamed' }, t)).rejects.toThrow('not found')
    expect(tagRow(repo, t.id)).toEqual(before)
  })

  it('archiving a deleted tag is refused and changes nothing', async () => {
    const { repo } = frozen()
    const t = await deletedTag(repo, await makeWorkspace(repo))
    const before = tagRow(repo, t.id)
    await expect(repo.archiveTag(t.id)).rejects.toThrow('not found')
    expect(tagRow(repo, t.id)).toEqual(before)
  })

  it('a tag save leaves a field another device changed alone', async () => {
    const { repo } = frozen()
    const loaded = await tag(repo, await makeWorkspace(repo))
    exec(repo, "UPDATE tags SET name = 'renamed elsewhere' WHERE id = ?", loaded.id)
    const saved = await repo.updateTag({ ...loaded, color: '#00ff00' }, loaded)
    expect(saved.color).toBe('#00ff00')
    expect(saved.name).toBe('renamed elsewhere')
  })

  it('a task tag id is derived from its pair, and the same pair is one row', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const t = await tag(repo, ws)
    const task = await makeTask(repo, ws)

    const once = await repo.updateTask(withTags(task, [t.id]), task)
    await repo.updateTask(withTags(once, [t.id]), task)

    expect(rows(repo, 'SELECT id FROM task_tags')).toEqual([{ id: `${task.id}:${t.id}` }])
  })

  it('adding a tag writes only the task’s clock and the new tag row', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const a = await tag(repo, ws, 'a')
    const b = await tag(repo, ws, 'b')
    const task = await makeTask(repo, ws)
    const tagged = await repo.updateTask(withTags(task, [a.id]), task)

    const before = totalChanges(repo)
    await repo.updateTask(withTags(tagged, [a.id, b.id]), tagged)

    // `a`'s row must not be deleted and reinserted
    expect(totalChanges(repo) - before).toBe(2)
    expect(
      rows(repo, 'SELECT id FROM task_tags WHERE task_id = ? ORDER BY id', task.id).map(
        (r) => r.id,
      ),
    ).toEqual([`${task.id}:${a.id}`, `${task.id}:${b.id}`].sort())
  })
})

describe('task link states from sync', () => {
  // a newer build, or another client, may know a category this one does not
  it('reads a status this build does not know as none', async () => {
    const { repo } = frozen()
    const task = await makeTask(repo, await makeWorkspace(repo))
    await repo.linkTask(task.id, { source: 'linear', externalId: 'uuid-1' })
    exec(repo, "UPDATE task_links SET status = 'review', status_name = 'In Review'")

    expect(await repo.getTaskLink(task.id)).toMatchObject({
      status: null,
      statusName: 'In Review',
    })
  })
})

const taskById = async (repo: TestSqlRepository, id: string) =>
  (await repo.listTasks({ includeDone: true })).find((t) => t.id === id)!

describe('task numbers', () => {
  it('maps the server-assigned number', async () => {
    const { repo } = frozen()
    const task = await makeTask(repo, await makeWorkspace(repo))
    exec(repo, 'UPDATE tasks SET number = 12 WHERE id = ?', task.id)

    expect((await taskById(repo, task.id)).number).toBe(12)
  })

  it('a new task has no number', async () => {
    const { repo } = frozen()
    const task = await makeTask(repo, await makeWorkspace(repo))

    expect(task.number ?? null).toBeNull()
    expect(scalar(repo, 'SELECT number FROM tasks WHERE id = ?', task.id)).toBeNull()
  })

  it('moving a task to another project clears its number', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const task = await makeTask(repo, ws)
    const other = await repo.createProject({ workspaceId: ws, name: 'Other', color: '#0000ff' })
    exec(repo, 'UPDATE tasks SET number = 12 WHERE id = ?', task.id)
    const loaded = await taskById(repo, task.id)

    const saved = await repo.updateTask({ ...loaded, projectId: other.id }, loaded)

    expect(saved.number ?? null).toBeNull()
    expect(scalar(repo, 'SELECT number FROM tasks WHERE id = ?', task.id)).toBeNull()
  })

  it('moving a subtask with updateTasks clears its number', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const parent = await makeTask(repo, ws)
    const child = await repo.createTask({ projectId: parent.projectId, title: 'Sub' })
    const other = await repo.createProject({ workspaceId: ws, name: 'Other', color: '#0000ff' })
    exec(repo, 'UPDATE tasks SET number = 3 WHERE id = ?', parent.id)
    exec(repo, 'UPDATE tasks SET number = 4 WHERE id = ?', child.id)
    const p = await taskById(repo, parent.id)
    const c = await taskById(repo, child.id)

    await repo.updateTasks([
      [{ ...p, projectId: other.id }, p],
      [{ ...c, projectId: other.id }, c],
    ])

    expect(scalar(repo, 'SELECT number FROM tasks WHERE id = ?', child.id)).toBeNull()
    expect(scalar(repo, 'SELECT number FROM tasks WHERE id = ?', parent.id)).toBeNull()
  })

  it('a move clears a number that arrived after the task was loaded', async () => {
    const { repo } = frozen()
    const ws = await makeWorkspace(repo)
    const task = await makeTask(repo, ws)
    const other = await repo.createProject({ workspaceId: ws, name: 'Other', color: '#0000ff' })
    const loaded = await taskById(repo, task.id)
    // The server's number syncs down while the form is open.
    exec(repo, 'UPDATE tasks SET number = 12 WHERE id = ?', task.id)

    await repo.updateTask({ ...loaded, projectId: other.id }, loaded)

    expect(scalar(repo, 'SELECT number FROM tasks WHERE id = ?', task.id)).toBeNull()
  })

  it('an unrelated save keeps the number', async () => {
    const { repo } = frozen()
    const task = await makeTask(repo, await makeWorkspace(repo))
    exec(repo, 'UPDATE tasks SET number = 12 WHERE id = ?', task.id)
    const loaded = await taskById(repo, task.id)

    const saved = await repo.updateTask({ ...loaded, notes: 'a note' }, loaded)

    expect(saved.number).toBe(12)
  })
})
