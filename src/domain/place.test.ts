// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { defaultProjectId } from './defaultProject'
import { notePlaceOf, startPlace, taskProjectOf, type Places } from './place'

const places = {
  workspaces: [{ id: 'w1' }, { id: 'w2' }],
  clients: [{ id: 'c1', workspaceId: 'w1' }],
  projects: [
    { id: defaultProjectId('c1'), clientId: 'c1', workspaceId: 'w1' },
    { id: 'p1', clientId: 'c1', workspaceId: 'w1' },
    { id: 'loose', clientId: null, workspaceId: 'w2' },
  ],
} as unknown as Places

const at = (workspaceId: string, clientId: string | null, projectId: string | null) => ({
  workspaceId,
  clientId,
  projectId,
})

describe('where a dialog starts', () => {
  it('is the project it was opened for, before the client and the workspace', () => {
    const preset = { presetProjectId: 'loose', presetClientId: 'c1', presetWorkspaceId: 'w1' }
    expect(startPlace(preset, places)).toEqual(at('w2', null, 'loose'))
  })
  it('is a client itself for its no-project project', () => {
    const preset = { presetProjectId: defaultProjectId('c1') }
    expect(startPlace(preset, places)).toEqual(at('w1', 'c1', null))
  })
  it('is the first real project of a client, and the first thing in a workspace', () => {
    expect(startPlace({ presetClientId: 'c1' }, places)).toEqual(at('w1', 'c1', 'p1'))
    expect(startPlace({ presetWorkspaceId: 'w2' }, places)).toEqual(at('w2', null, 'loose'))
    expect(startPlace({}, places)).toEqual(at('w1', 'c1', 'p1'))
  })
})

describe('what is stored of a place', () => {
  it('is, for a task, always a project: a client alone has its no-project one', () => {
    expect(taskProjectOf(at('w1', 'c1', 'p1'))).toBe('p1')
    expect(taskProjectOf(at('w1', 'c1', null))).toBe(defaultProjectId('c1'))
    expect(taskProjectOf(at('w1', null, null))).toBe('')
  })
  it('is, for a note, a client or a project, never both', () => {
    expect(notePlaceOf(at('w1', 'c1', 'p1'))).toEqual(at('w1', null, 'p1'))
    expect(notePlaceOf(at('w1', 'c1', null))).toEqual(at('w1', 'c1', null))
    expect(notePlaceOf(at('w1', null, null))).toEqual(at('w1', null, null))
  })
})
