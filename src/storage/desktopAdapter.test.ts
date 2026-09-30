import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
import { invoke } from '@tauri-apps/api/core'
import { createDesktopAdapter } from './desktopAdapter'
import type { GroupDimension } from '@/domain/types'

const invokeMock = invoke as unknown as ReturnType<typeof vi.fn>

describe('desktopAdapter', () => {
  beforeEach(() => invokeMock.mockReset())

  it('validates input with Zod and forwards the parsed value to invoke', async () => {
    invokeMock.mockResolvedValue({ id: 'c1', name: 'Acme' })
    const repo = createDesktopAdapter()
    await repo.createClient({ workspaceId: 'ws1', name: 'Acme', color: '#ff0000' })
    expect(invokeMock).toHaveBeenCalledWith('create_client', {
      input: expect.objectContaining({
        workspaceId: 'ws1',
        name: 'Acme',
        color: '#ff0000',
        currency: 'EUR',
        hourlyRateCents: null,
      }),
    })
  })

  it('rejects invalid input without calling invoke', async () => {
    const repo = createDesktopAdapter()
    await expect(
      repo.createClient({ workspaceId: 'ws1', name: '', color: 'red' }),
    ).rejects.toThrow()
    expect(invokeMock).not.toHaveBeenCalled()
  })

  it('rejects createClient input missing a workspaceId', async () => {
    const repo = createDesktopAdapter()
    await expect(
      // @ts-expect-error deliberately omitting the required workspaceId
      repo.createClient({ name: 'Acme', color: '#ff0000' }),
    ).rejects.toThrow()
    expect(invokeMock).not.toHaveBeenCalled()
  })

  it('all validating methods reject invalid input as a promise (never sync throw) without invoking', async () => {
    const repo = createDesktopAdapter()
    await expect(
      repo.createProject({ workspaceId: 'ws1', name: '', color: '#ffffff' }),
    ).rejects.toThrow()
    await expect(repo.createTask({ projectId: 'p1', title: '' })).rejects.toThrow()
    await expect(
      repo.updateEntry(
        'e1',
        {
          startTime: '2026-06-04T10:00:00.000Z',
          endTime: '2026-06-04T09:00:00.000Z',
          note: '',
        },
        { startTime: '2026-06-04T10:00:00.000Z', endTime: null, note: '' },
      ),
    ).rejects.toThrow()
    expect(invokeMock).not.toHaveBeenCalled()
  })

  it('forwards timer calls with camelCase args', async () => {
    invokeMock.mockResolvedValue({ id: 'e1', taskId: 't1', endTime: null })
    const repo = createDesktopAdapter()
    await repo.startTimer('t1', 'work', 'device-a')
    expect(invokeMock).toHaveBeenCalledWith('start_timer', {
      taskId: 't1',
      note: 'work',
      deviceId: 'device-a',
    })
  })

  it('forwards stopTimer with the caller device id, or "" when it has none', async () => {
    invokeMock.mockResolvedValue({ id: 'e1', taskId: 't1', endTime: '2026-01-01T00:00:00.000Z' })
    const repo = createDesktopAdapter()
    await repo.stopTimer('e1', 60_000, 'device-a')
    expect(invokeMock).toHaveBeenCalledWith('stop_timer', {
      id: 'e1',
      durationMs: 60_000,
      deviceId: 'device-a',
    })
    await repo.stopTimer('e1', 60_000)
    expect(invokeMock).toHaveBeenCalledWith('stop_timer', {
      id: 'e1',
      durationMs: 60_000,
      deviceId: '',
    })
  })

  it('forwards claimRunningEntry to its Tauri command', async () => {
    invokeMock.mockResolvedValue({ id: 'e1', taskId: 't1', endTime: null })
    const repo = createDesktopAdapter()

    await repo.claimRunningEntry('e1', 'device-a')
    expect(invokeMock).toHaveBeenCalledWith('claim_running_entry', {
      id: 'e1',
      deviceId: 'device-a',
    })
  })

  it('passes through listEntries results and forwards the whole query unchanged', async () => {
    const query = {
      from: '2026-06-01T00:00:00.000Z',
      to: '2026-06-08T00:00:00.000Z',
      workspaceIds: ['ws1'],
      billable: true,
      text: 'invoice',
    }
    invokeMock.mockResolvedValue([{ id: 'e1', taskId: 't1', endTime: null }])
    const repo = createDesktopAdapter()
    const rows = await repo.listEntries(query)
    expect(rows).toEqual([{ id: 'e1', taskId: 't1', endTime: null }])
    expect(invokeMock).toHaveBeenCalledWith('list_entries', { filter: query })
  })

  it('forwards the archived-aware list reads', async () => {
    invokeMock.mockResolvedValue([])
    const repo = createDesktopAdapter()
    await repo.listAllClients()
    expect(invokeMock).toHaveBeenCalledWith('list_all_clients')
    await repo.listAllProjects()
    expect(invokeMock).toHaveBeenCalledWith('list_all_projects')
  })

  it('forwards updateTasks with the raw batch', async () => {
    const task = {
      id: 't1',
      projectId: 'p1',
      parentId: null,
      title: 'Build',
      estimateMinutes: null,
      billable: true,
      done: false,
      notes: '',
      tagIds: [],
      sortOrder: 0,
      hourlyRateCents: null,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      deletedAt: null,
    }
    invokeMock.mockResolvedValue([task])
    const repo = createDesktopAdapter()
    const out = await repo.updateTasks([[task, task]])
    expect(out).toEqual([task])
    expect(invokeMock).toHaveBeenCalledWith('update_tasks', { pairs: [[task, task]] })
  })
})

/**
 * The Rust commands take `baseline` as a second required argument, so a
 * dropped or misspelled key is a serde deserialisation error on the desktop,
 * breaking every save while this suite stays green: no test here crosses the
 * real Tauri bridge. One payload assertion per command guards against that.
 */
describe('desktopAdapter — every update forwards its baseline', () => {
  beforeEach(() => invokeMock.mockReset())

  const task = {
    id: 't1',
    projectId: 'p1',
    parentId: null,
    title: 'Build',
    estimateMinutes: null,
    billable: true,
    done: false,
    notes: '',
    tagIds: [],
    sortOrder: 0,
    hourlyRateCents: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
  }
  const client = {
    id: 'c1',
    workspaceId: 'w1',
    name: 'Acme',
    color: '#ff0000',
    icon: '',
    hourlyRateCents: null,
    currency: 'EUR',
    lexwareContactId: null,
    taxType: 'net' as const,
    taxRatePercentage: 19,
    goals: [],
    archived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
  }
  const project = {
    id: 'p1',
    workspaceId: 'w1',
    clientId: 'c1',
    name: 'Website',
    color: '#00ff00',
    hourlyRateCents: null,
    archived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
  }
  const tag = {
    id: 'g1',
    workspaceId: 'w1',
    name: 'urgent',
    color: '#111111',
    archived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
  }

  it('forwards update_task with task and baseline', async () => {
    invokeMock.mockResolvedValue(task)
    await createDesktopAdapter().updateTask({ ...task, title: 'Ship' }, task)
    expect(invokeMock).toHaveBeenCalledWith('update_task', {
      task: { ...task, title: 'Ship' },
      baseline: task,
    })
  })

  it('forwards update_client with client and baseline', async () => {
    invokeMock.mockResolvedValue(client)
    await createDesktopAdapter().updateClient({ ...client, name: 'Acme GmbH' }, client)
    expect(invokeMock).toHaveBeenCalledWith('update_client', {
      client: { ...client, name: 'Acme GmbH' },
      baseline: client,
    })
  })

  it('forwards update_project with project and baseline', async () => {
    invokeMock.mockResolvedValue(project)
    await createDesktopAdapter().updateProject({ ...project, archived: true }, project)
    expect(invokeMock).toHaveBeenCalledWith('update_project', {
      project: { ...project, archived: true },
      baseline: project,
    })
  })

  it('forwards update_tag with tag and baseline', async () => {
    invokeMock.mockResolvedValue(tag)
    await createDesktopAdapter().updateTag({ ...tag, archived: true }, tag)
    expect(invokeMock).toHaveBeenCalledWith('update_tag', {
      tag: { ...tag, archived: true },
      baseline: tag,
    })
  })

  it('forwards update_entry with id, the parsed patch and the baseline', async () => {
    invokeMock.mockResolvedValue({ id: 'e1' })
    const baseline = {
      startTime: '2026-09-01T08:00:13.456Z',
      endTime: '2026-09-01T09:00:47.123Z',
      note: 'teh report',
      taskId: 't1',
    }
    await createDesktopAdapter().updateEntry('e1', { ...baseline, note: 'the report' }, baseline)
    expect(invokeMock).toHaveBeenCalledWith('update_entry', {
      id: 'e1',
      patch: { ...baseline, note: 'the report' },
      // the baseline must cross the bridge unparsed and whole: the seconds it
      // carries are what tells the Rust side the times were not touched
      baseline,
    })
  })
})

describe('desktopAdapter — workspaces', () => {
  beforeEach(() => invokeMock.mockReset())

  it('forwards list reads', async () => {
    invokeMock.mockResolvedValue([])
    const repo = createDesktopAdapter()
    await repo.listWorkspaces()
    expect(invokeMock).toHaveBeenCalledWith('list_workspaces')
    await repo.listAllWorkspaces()
    expect(invokeMock).toHaveBeenCalledWith('list_all_workspaces')
  })

  it('validates input with Zod and forwards the parsed value to invoke', async () => {
    invokeMock.mockResolvedValue({ id: 'w1', name: 'Acme HQ' })
    const repo = createDesktopAdapter()
    await repo.createWorkspace({ name: 'Acme HQ', color: '#ff0000' })
    expect(invokeMock).toHaveBeenCalledWith('create_workspace', {
      input: expect.objectContaining({
        name: 'Acme HQ',
        color: '#ff0000',
        currency: 'EUR',
        hourlyRateCents: null,
        sortOrder: 0,
      }),
    })
  })

  it('rejects invalid input without calling invoke', async () => {
    const repo = createDesktopAdapter()
    await expect(repo.createWorkspace({ name: '', color: 'red' })).rejects.toThrow()
    expect(invokeMock).not.toHaveBeenCalled()
  })

  it('forwards update/archive/delete with the raw args', async () => {
    invokeMock.mockResolvedValue(undefined)
    const repo = createDesktopAdapter()
    const workspace = {
      id: 'w1',
      name: 'Acme HQ',
      color: '#ff0000',
      icon: '',
      organizationId: null,
      hourlyRateCents: null,
      currency: 'EUR',
      sortOrder: 0,
      archived: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      deletedAt: null,
    }
    await repo.updateWorkspace(workspace, workspace)
    expect(invokeMock).toHaveBeenCalledWith('update_workspace', { workspace, baseline: workspace })
    await repo.archiveWorkspace('w1')
    expect(invokeMock).toHaveBeenCalledWith('archive_workspace', { id: 'w1' })
    await repo.deleteWorkspace('w1')
    expect(invokeMock).toHaveBeenCalledWith('delete_workspace', { id: 'w1' })
  })
})

describe('desktopAdapter — tags & saved views', () => {
  beforeEach(() => invokeMock.mockReset())

  it('forwards tag and saved-view calls to their Tauri commands', async () => {
    invokeMock.mockResolvedValue([])
    const repo = createDesktopAdapter()

    await repo.listTags()
    expect(invokeMock).toHaveBeenCalledWith('list_tags')

    await repo.createTag({ workspaceId: 'w1', name: 'urgent', color: '#ff0000' })
    expect(invokeMock).toHaveBeenCalledWith('create_tag', {
      input: { workspaceId: 'w1', name: 'urgent', color: '#ff0000' },
    })

    await repo.createSavedView({
      workspaceId: 'w1',
      name: 'View',
      query: { from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z' },
      groupBy: ['client'],
      mode: 'overview',
    })
    expect(invokeMock).toHaveBeenCalledWith(
      'create_saved_view',
      expect.objectContaining({ input: expect.objectContaining({ name: 'View' }) }),
    )
  })

  // If toRow spread the raw `query`/`groupBy` before adding
  // queryJson/groupBy(string), the untouched EntryQuery would ride along beside
  // its stringified form. Checking only the fields that SHOULD be present
  // would miss that, so this asserts what must be ABSENT.
  it('sends only the row shape to create/update_saved_view — no leftover raw query', async () => {
    invokeMock.mockResolvedValue({})
    const repo = createDesktopAdapter()
    const query = { from: '2026-08-01T00:00:00.000Z', to: '2026-09-01T00:00:00.000Z' }

    await repo.createSavedView({
      workspaceId: 'w1',
      name: 'View',
      query,
      groupBy: ['client'],
      mode: 'detailed',
    })
    const [, createArgs] = invokeMock.mock.calls[0] as [string, { input: Record<string, unknown> }]
    expect(createArgs.input).not.toHaveProperty('query')
    // newSavedViewSchema.parse fills in EntryQuery defaults (workspaceIds: [], ...),
    // so compare the parsed queryJson structurally rather than by exact string
    expect(JSON.parse(createArgs.input.queryJson as string)).toMatchObject(query)
    expect(createArgs.input.groupBy).toBe('client')
    expect(createArgs.input.mode).toBe('detailed')

    invokeMock.mockClear()
    const view = {
      id: 'v1',
      workspaceId: 'w1',
      name: 'View',
      query,
      groupBy: ['client'] as GroupDimension[],
      mode: 'overview' as const,
      sortOrder: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      deletedAt: null,
    }
    await repo.updateSavedView(view, view)
    const [, updateArgs] = invokeMock.mock.calls[0] as [
      string,
      { view: Record<string, unknown>; baseline: Record<string, unknown> },
    ]
    expect(updateArgs.view).not.toHaveProperty('query')
    expect(updateArgs.view.queryJson).toBe(JSON.stringify(query))
    expect(updateArgs.baseline).not.toHaveProperty('query')
    expect(updateArgs.baseline.queryJson).toBe(JSON.stringify(query))
  })

  // The mirror case: if fromRow spread the raw row (with `queryJson`) before
  // adding the parsed `query`, the stringified form would ride along beside
  // the parsed object on the value handed back to callers.
  it('does not leak queryJson onto the StoredSavedView returned by listSavedViews', async () => {
    const row = {
      id: 'v1',
      workspaceId: 'w1',
      name: 'View',
      queryJson: '{"from":"2026-08-01T00:00:00.000Z","to":"2026-09-01T00:00:00.000Z"}',
      groupBy: 'client',
      sortOrder: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      deletedAt: null,
    }
    invokeMock.mockResolvedValue([row])
    const repo = createDesktopAdapter()

    const [view] = await repo.listSavedViews()
    expect(view).not.toHaveProperty('queryJson')
    expect(view.query).toEqual({
      from: '2026-08-01T00:00:00.000Z',
      to: '2026-09-01T00:00:00.000Z',
    })
    expect(view.groupBy).toEqual(['client'])
  })

  // fromRow must not throw when a row isn't shaped as expected (e.g. a test
  // mock, or storage that predates this field) — this is the case the
  // `typeof row.groupBy === 'string'` guard exists for; without it this test
  // would throw on `undefined.split(',')` instead of returning `[]`.
  it('falls back to an empty groupBy when a saved-view row has no groupBy string', async () => {
    const row = {
      id: 'v1',
      workspaceId: 'w1',
      name: 'View',
      queryJson: '{"from":"2026-08-01T00:00:00.000Z","to":"2026-09-01T00:00:00.000Z"}',
      // groupBy deliberately omitted
      sortOrder: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      deletedAt: null,
    }
    invokeMock.mockResolvedValue([row])
    const repo = createDesktopAdapter()

    const [view] = await repo.listSavedViews()
    expect(view.groupBy).toEqual([])
  })
})
