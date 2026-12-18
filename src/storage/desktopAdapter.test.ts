// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
import { invoke } from '@tauri-apps/api/core'
vi.mock('@/notes/pendingBodies', () => ({ dropPendingBodies: vi.fn() }))
import { dropPendingBodies } from '@/notes/pendingBodies'
import { createDesktopAdapter } from './desktopAdapter'

const invokeMock = invoke as unknown as ReturnType<typeof vi.fn>

/** Answers the SQL bridge's commands the way Rust does, recording each call. */
function fakeBridge(rowsFor: (sql: string) => Record<string, unknown>[] = () => []) {
  invokeMock.mockImplementation(async (cmd: string, args: { sql?: string }) => {
    switch (cmd) {
      case 'sql_begin':
        return 7
      case 'sql_run':
        return { rows: rowsFor(args.sql ?? ''), changes: 1 }
      case 'sql_query':
        return rowsFor(args.sql ?? '')
      default:
        return undefined
    }
  })
}

const commands = () => invokeMock.mock.calls.map(([cmd]) => cmd)

describe('desktopAdapter', () => {
  beforeEach(() => invokeMock.mockReset())

  it('runs a read through the read-only SQL command', async () => {
    fakeBridge(() => [])
    await createDesktopAdapter().listWorkspaces()
    expect(invokeMock).toHaveBeenCalledWith('sql_query', {
      sql: expect.stringContaining('FROM workspaces'),
      params: [],
    })
  })

  it('runs a write as one transaction: begin, statements, commit', async () => {
    fakeBridge((sql) =>
      sql.startsWith('SELECT * FROM workspaces')
        ? [
            {
              id: 'w1',
              name: 'WS',
              color: '#000000',
              icon: '',
              organization_id: null,
              hourly_rate_cents: null,
              currency: 'EUR',
              sort_order: 0,
              archived: 0,
              created_at: 'now',
              updated_at: 'now',
              deleted_at: null,
            },
          ]
        : [],
    )
    const ws = await createDesktopAdapter().createWorkspace({ name: 'WS', color: '#000000' })
    expect(ws.archived).toBe(false)
    expect(commands()).toEqual(['sql_begin', 'sql_run', 'sql_run', 'sql_commit'])
    expect(invokeMock.mock.calls.every(([, args]) => (args as { tx?: number }).tx !== 0)).toBe(true)
  })

  it('rolls the transaction back when a statement fails, with Rust’s message', async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'sql_begin') return 7
      if (cmd === 'sql_run') throw 'workspace w1 not found'
      return undefined
    })
    await expect(createDesktopAdapter().archiveWorkspace('w1')).rejects.toThrow(
      'workspace w1 not found',
    )
    expect(commands()).toEqual(['sql_begin', 'sql_run', 'sql_rollback'])
  })

  it('rejects invalid input as a promise, without reaching Rust', async () => {
    const repo = createDesktopAdapter()
    await expect(
      repo.createClient({ workspaceId: 'ws1', name: '', color: 'red' }),
    ).rejects.toThrow()
    await expect(repo.createTask({ projectId: 'p1', title: '' })).rejects.toThrow()
    expect(invokeMock).not.toHaveBeenCalled()
  })

  it('leaves the two resets to their Rust commands, errors untouched', async () => {
    invokeMock.mockRejectedValueOnce('SYNC_ACTIVE: sign out first')
    const repo = createDesktopAdapter()
    await expect(repo.wipeAllData()).rejects.toBe('SYNC_ACTIVE: sign out first')
    expect(dropPendingBodies).not.toHaveBeenCalled()
    invokeMock.mockResolvedValue(undefined)
    await repo.wipeAllData()
    expect(dropPendingBodies).toHaveBeenCalledOnce()
    await repo.rebuildDatabase(true)
    expect(invokeMock).toHaveBeenLastCalledWith('rebuild_database', { force: true })
  })
})
