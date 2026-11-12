import { describe, it, expect } from 'vitest'
import type { Clock, IdGen, Repository } from './Repository'

/** Task field storage, run against both adapters: they must not drift apart. */
export function taskFieldsContract(
  name: string,
  createRepo: (deps?: { clock?: Clock; ids?: IdGen }) => Repository,
): void {
  async function setup() {
    let t = Date.parse('2026-10-28T12:00:00.000Z')
    const clock: Clock = { nowIso: () => new Date(t).toISOString() }
    let n = 0
    const ids: IdGen = { next: () => `f-${++n}` }
    const repo = createRepo({ clock, ids })
    const ws = await repo.createWorkspace({ name: 'WS', color: '#000000' })
    const project = await repo.createProject({ workspaceId: ws.id, name: 'P', color: '#00ff00' })
    const task = await repo.createTask({ projectId: project.id, title: 'Build' })
    return {
      repo,
      workspaceId: ws.id,
      projectId: project.id,
      taskId: task.id,
      advance: () => (t += 60_000),
    }
  }

  describe(`${name} — task fields`, () => {
    it('appends each new field after the last, with its label trimmed', async () => {
      const { repo, workspaceId } = await setup()
      const ticket = await repo.createTaskField({ workspaceId, label: ' Ticket ', type: 'text' })
      const notes = await repo.createTaskField({ workspaceId, label: 'Notes', type: 'textarea' })
      expect(ticket).toMatchObject({ label: 'Ticket', type: 'text', sortOrder: 0 })
      expect(ticket.config).toEqual({ options: [] })
      expect(notes.sortOrder).toBe(1)
      expect((await repo.listAllTaskFields()).map((f) => f.label)).toEqual(['Ticket', 'Notes'])
    })

    it('renames a field and changes its options', async () => {
      const { repo, workspaceId } = await setup()
      const field = await repo.createTaskField({ workspaceId, label: 'Prio', type: 'select' })
      const options = [{ id: 'o1', label: 'High' }]
      const saved = await repo.updateTaskField(
        { ...field, label: 'Priority', config: { options } },
        field,
      )
      expect(saved.label).toBe('Priority')
      expect(saved.config.options).toEqual(options)
    })

    it('refuses to update a deleted field', async () => {
      const { repo, workspaceId } = await setup()
      const field = await repo.createTaskField({ workspaceId, label: 'Ticket', type: 'text' })
      await repo.deleteTaskField(field.id)
      await expect(repo.updateTaskField({ ...field, label: 'X' }, field)).rejects.toThrow(
        'not found',
      )
    })

    it('hides a deleted field but keeps its values', async () => {
      const { repo, workspaceId, taskId } = await setup()
      const field = await repo.createTaskField({ workspaceId, label: 'Ticket', type: 'text' })
      await repo.setTaskFieldValue(taskId, field.id, 'ABC-1')
      await repo.deleteTaskField(field.id)
      expect(await repo.listAllTaskFields()).toEqual([])
      expect((await repo.listTaskFieldValues(taskId)).map((v) => v.value)).toEqual(['ABC-1'])
    })

    it('moves a field up past its neighbour, and not past the top', async () => {
      const { repo, workspaceId } = await setup()
      const a = await repo.createTaskField({ workspaceId, label: 'A', type: 'text' })
      const b = await repo.createTaskField({ workspaceId, label: 'B', type: 'text' })
      await repo.moveTaskField(b.id, 'up')
      expect((await repo.listAllTaskFields()).map((f) => f.label)).toEqual(['B', 'A'])
      await repo.moveTaskField(b.id, 'up')
      expect((await repo.listAllTaskFields()).map((f) => f.label)).toEqual(['B', 'A'])
      await repo.moveTaskField(b.id, 'down')
      expect((await repo.listAllTaskFields()).map((f) => f.label)).toEqual(['A', 'B'])
      expect(a.id).toBeTruthy()
    })

    it('keeps one row per task and field: set, clear, set again', async () => {
      const { repo, workspaceId, taskId } = await setup()
      const field = await repo.createTaskField({ workspaceId, label: 'Ticket', type: 'text' })
      await repo.setTaskFieldValue(taskId, field.id, 'A')
      await repo.setTaskFieldValue(taskId, field.id, null)
      expect(await repo.listTaskFieldValues(taskId)).toEqual([])
      await repo.setTaskFieldValue(taskId, field.id, 'B')
      const values = await repo.listTaskFieldValues(taskId)
      expect(values).toHaveLength(1)
      expect(values[0]).toMatchObject({
        id: `${taskId}:${field.id}`,
        fieldId: field.id,
        value: 'B',
      })
    })

    it('clears a value set to nothing but spaces', async () => {
      const { repo, workspaceId, taskId } = await setup()
      const field = await repo.createTaskField({ workspaceId, label: 'Ticket', type: 'text' })
      await repo.setTaskFieldValue(taskId, field.id, 'A')
      await repo.setTaskFieldValue(taskId, field.id, '   ')
      expect(await repo.listTaskFieldValues(taskId)).toEqual([])
    })

    it('writes nothing for an unchanged value', async () => {
      const { repo, workspaceId, taskId, advance } = await setup()
      const field = await repo.createTaskField({ workspaceId, label: 'Ticket', type: 'text' })
      await repo.setTaskFieldValue(taskId, field.id, 'A')
      const [before] = await repo.listTaskFieldValues(taskId)
      advance()
      await repo.setTaskFieldValue(taskId, field.id, 'A')
      const [after] = await repo.listTaskFieldValues(taskId)
      expect(after.updatedAt).toBe(before.updatedAt)
    })

    it("removes a task's values with the task", async () => {
      const { repo, workspaceId, taskId } = await setup()
      const field = await repo.createTaskField({ workspaceId, label: 'Ticket', type: 'text' })
      await repo.setTaskFieldValue(taskId, field.id, 'A')
      await repo.deleteTask(taskId)
      expect(await repo.listTaskFieldValues(taskId)).toEqual([])
    })

    it('finds a task by the text of its fields, and not once it is cleared', async () => {
      const { repo, workspaceId, taskId } = await setup()
      const field = await repo.createTaskField({ workspaceId, label: 'Ticket', type: 'text' })
      await repo.setTaskFieldValue(taskId, field.id, 'ABC-12')
      expect(await repo.taskIdsWithFieldText('abc-12')).toEqual([taskId])
      await repo.setTaskFieldValue(taskId, field.id, null)
      expect(await repo.taskIdsWithFieldText('abc-12')).toEqual([])
    })

    it('finds capitals with umlauts, and takes % and _ as the characters they are', async () => {
      const { repo, workspaceId, taskId } = await setup()
      const field = await repo.createTaskField({ workspaceId, label: 'Note', type: 'text' })
      await repo.setTaskFieldValue(taskId, field.id, 'Öffnung 50 x')
      expect(await repo.taskIdsWithFieldText('öff')).toEqual([taskId])
      expect(await repo.taskIdsWithFieldText('5_')).toEqual([])
      expect(await repo.taskIdsWithFieldText('%')).toEqual([])
      expect(await repo.taskIdsWithFieldText('"Öff')).toEqual([])
    })

    it('does not search a selection’s option id, nor a removed field', async () => {
      const { repo, workspaceId, taskId } = await setup()
      const options = [{ id: 'zz-option', label: 'High' }]
      const select = await repo.createTaskField({
        workspaceId,
        label: 'Priority',
        type: 'select',
        config: { options },
      })
      await repo.setTaskFieldValue(taskId, select.id, 'zz-option')
      const gone = await repo.createTaskField({ workspaceId, label: 'Old', type: 'text' })
      await repo.setTaskFieldValue(taskId, gone.id, 'hidden-text')
      await repo.deleteTaskField(gone.id)
      expect(await repo.taskIdsWithFieldText('zz-option')).toEqual([])
      expect(await repo.taskIdsWithFieldText('hidden-text')).toEqual([])
    })

    it('keeps a client’s and a project’s field, each numbered in its own place', async () => {
      const { repo, workspaceId, projectId } = await setup()
      const client = await repo.createClient({ workspaceId, name: 'C', color: '#0000ff' })
      const ws = await repo.createTaskField({ workspaceId, label: 'WS', type: 'text' })
      const ofClient = await repo.createTaskField({
        workspaceId,
        clientId: client.id,
        label: 'Client',
        type: 'text',
      })
      const ofProject = await repo.createTaskField({
        workspaceId,
        projectId,
        label: 'Guest',
        type: 'text',
      })
      expect(ws).toMatchObject({ clientId: null, projectId: null, sortOrder: 0 })
      expect(ofClient).toMatchObject({ clientId: client.id, projectId: null, sortOrder: 0 })
      expect(ofProject).toMatchObject({ clientId: null, projectId, sortOrder: 0 })
      // moving within a place never swaps with another place's field
      await repo.moveTaskField(ofProject.id, 'up')
      const listed = await repo.listAllTaskFields()
      expect(listed.find((f) => f.id === ofProject.id)?.sortOrder).toBe(0)
      expect(listed.find((f) => f.id === ws.id)?.sortOrder).toBe(0)
    })

    it('refuses a field of a client and a project at once', async () => {
      const { repo, workspaceId, projectId } = await setup()
      await expect(
        repo.createTaskField({
          workspaceId,
          clientId: 'c',
          projectId,
          label: 'Both',
          type: 'text',
        }),
      ).rejects.toThrow('not both')
    })

    it('does not search a project field’s value once the task moved away', async () => {
      const { repo, workspaceId, projectId, taskId } = await setup()
      const field = await repo.createTaskField({
        workspaceId,
        projectId,
        label: 'Guest',
        type: 'text',
      })
      await repo.setTaskFieldValue(taskId, field.id, 'Anna')
      expect(await repo.taskIdsWithFieldText('anna')).toEqual([taskId])
      const other = await repo.createProject({ workspaceId, name: 'Q', color: '#ff0000' })
      const task = (await repo.listTasks({ projectId })).find((t) => t.id === taskId)!
      await repo.updateTask({ ...task, projectId: other.id }, task)
      expect(await repo.taskIdsWithFieldText('anna')).toEqual([])
      // the value is kept: moving back shows and finds it again
      expect((await repo.listTaskFieldValues(taskId)).map((v) => v.value)).toEqual(['Anna'])
    })

    it('does not search a workspace field’s value once the task moved to another workspace', async () => {
      const { repo, workspaceId, projectId, taskId } = await setup()
      const field = await repo.createTaskField({ workspaceId, label: 'Ticket', type: 'text' })
      await repo.setTaskFieldValue(taskId, field.id, 'ABC-1')
      expect(await repo.taskIdsWithFieldText('abc-1')).toEqual([taskId])
      const ws2 = await repo.createWorkspace({ name: 'WS2', color: '#111111' })
      const other = await repo.createProject({ workspaceId: ws2.id, name: 'Q', color: '#ff0000' })
      const task = (await repo.listTasks({ projectId })).find((t) => t.id === taskId)!
      await repo.updateTask({ ...task, projectId: other.id }, task)
      expect(await repo.taskIdsWithFieldText('abc-1')).toEqual([])
    })

    it('searches a client field’s value only while the task’s project belongs to that client', async () => {
      const { repo, workspaceId, projectId, taskId } = await setup()
      const client = await repo.createClient({ workspaceId, name: 'C', color: '#0000ff' })
      const other = await repo.createClient({ workspaceId, name: 'D', color: '#00ffff' })
      const project = (await repo.listProjects()).find((p) => p.id === projectId)!
      await repo.updateProject({ ...project, clientId: client.id }, project)
      const field = await repo.createTaskField({
        workspaceId,
        clientId: client.id,
        label: 'PO',
        type: 'text',
      })
      await repo.setTaskFieldValue(taskId, field.id, 'PO-7')
      expect(await repo.taskIdsWithFieldText('po-7')).toEqual([taskId])
      const underC = (await repo.listProjects()).find((p) => p.id === projectId)!
      await repo.updateProject({ ...underC, clientId: other.id }, underC)
      expect(await repo.taskIdsWithFieldText('po-7')).toEqual([])
      const underD = (await repo.listProjects()).find((p) => p.id === projectId)!
      await repo.updateProject({ ...underD, clientId: null }, underD)
      expect(await repo.taskIdsWithFieldText('po-7')).toEqual([])
    })

    it('moves a project’s field past the other field of that project only', async () => {
      const { repo, workspaceId, projectId } = await setup()
      const ws = await repo.createTaskField({ workspaceId, label: 'WS', type: 'text' })
      const first = await repo.createTaskField({ workspaceId, projectId, label: 'A', type: 'text' })
      const second = await repo.createTaskField({
        workspaceId,
        projectId,
        label: 'B',
        type: 'text',
      })
      expect(second.sortOrder).toBe(1)
      await repo.moveTaskField(second.id, 'up')
      const listed = await repo.listAllTaskFields()
      const order = (id: string) => listed.find((f) => f.id === id)?.sortOrder
      expect([order(second.id), order(first.id), order(ws.id)]).toEqual([0, 1, 0])
    })
  })
}
