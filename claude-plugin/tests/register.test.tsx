import { expect, test } from 'claude-code/testing'

const SERVER = 'claude_ai_Time'
const TOOLS = ['start_timer', 'stop_timer', 'get_running_timers', 'create_task', 'list_tasks']

const BAND = {
  plugin: 'knorky',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 80,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

type Call = { tool: string; args: Record<string, unknown> }
type Timer = {
  task_id: string
  task: string
  project: string
  hm: string
  started_at: string
  started_by: string
}

/** The engine and the time-tracking server, as far as the mod reaches them. */
function engine(
  on: Parameters<Parameters<typeof test>[1]>[1],
  timers: Timer[],
  calls: Call[],
  tools = TOOLS,
) {
  const store = new Map<string, unknown>()
  on('tool.list', () => ({
    value: tools.map((t) => ({ name: `mcp__${SERVER}__${t}`, description: '', mcp: true })),
  }))
  on('process.run', (_, e) => ({
    value: {
      exitCode: 0,
      stdout: e.argv.includes('remote') ? 'git@example.com:me/repo.git\n' : 'feat/ACME-1013-fix\n',
      stderr: '',
    },
  }))
  on('session.root', () => ({ value: '/repo' }))
  on('store.get', (_, e) => ({ value: store.get(e.key) }))
  on('store.set', (_, e) => {
    store.set(e.key, e.value)
    return { value: undefined }
  })
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__knorky__${e.name}` } }))
  on('clock.every', () => ({ value: undefined }))
  on('clock.after', () => ({ value: undefined }))
  on('clock.now', () => ({ value: Date.parse('2026-10-30T12:00:05Z') }))
  on('mcp.call', (_, e) => {
    calls.push({ tool: e.tool, args: e.args })
    // the server's timers follow what the mod starts and stops
    if (e.tool === 'stop_timer')
      timers.splice(
        timers.findIndex((t) => t.task_id === e.args.task_id),
        1,
      )
    if (e.tool === 'start_timer') {
      const known = { t1: 'Fix the scoreboard' } as Record<string, string>
      timers.push({
        task_id: String(e.args.task_id),
        task: known[String(e.args.task_id)] ?? 'task',
        project: 'Acme',
        hm: '0:00',
        started_at: '2026-10-30T12:00:00Z',
        started_by: 'ai',
      })
    }
    const answer =
      e.tool === 'get_running_timers'
        ? { break: null, running: timers }
        : e.tool === 'list_projects'
          ? [
              { id: 'p1', name: 'Acme' },
              { id: 'p2', name: 'Garden' },
            ]
          : e.tool === 'list_tasks'
            ? e.args.status === 'all'
              ? [
                  { id: 't1', title: 'Fix the scoreboard', tracked_hm: '3:10' },
                  { id: 'new', title: 'Fix the scoreboard', tracked_hm: '1:05' },
                ]
              : []
            : e.tool === 'create_task'
              ? { task: { id: 'new', title: e.args.title, project: 'Acme' } }
              : { stopped: [] }
    return { value: { content: [{ type: 'text', text: JSON.stringify(answer) }], isError: false } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
}

const SCOREBOARD: Timer = {
  task_id: 't1',
  task: 'Fix the scoreboard',
  project: 'Acme',
  hm: '0:27',
  started_at: '2026-10-30T12:00:00Z',
  started_by: 'app',
}

test('the band shows the running task as the player does: pause, name, project', async ($, on) => {
  const calls: Call[] = []
  engine(on, [{ ...SCOREBOARD }], calls)

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })

  expect((await ui.find({ type: 'Text', text: /Fix the scoreboard/ }))?.text).toContain(
    'Fix the scoreboard',
  )
  expect((await ui.find({ type: 'Text', text: /Acme/ }))?.text).toContain('Acme')
  expect(await ui.find({ type: 'Button', key: 'pause' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'start' })).toBeUndefined()
  expect(calls.map((c) => c.tool)).toContain('get_running_timers')
  await ui.unmount()
})

test('pause keeps the task in the band, and play resumes it alone', async ($, on) => {
  const calls: Call[] = []
  engine(on, [{ ...SCOREBOARD }], calls)

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })

  await ui.press({ key: 'pause' })
  expect(calls.find((c) => c.tool === 'stop_timer')?.args.task_id).toBe('t1')
  expect((await ui.find({ type: 'Text', text: /Fix the scoreboard/ }))?.text).toContain(
    'Fix the scoreboard',
  )
  expect(await ui.find({ type: 'Button', key: 'start' })).toBeDefined()

  await ui.press({ key: 'start' })
  const start = calls.find((c) => c.tool === 'start_timer')
  expect(start?.args).toEqual({ task_id: 't1', keep_others_running: false })
  expect(await ui.find({ type: 'Button', key: 'pause' })).toBeDefined()
  await ui.unmount()
})

test('the band shows Σ, the time tracked on the session task in all', async ($, on) => {
  engine(on, [], [])

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'track', args: 'project acme' })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await $.command.run({ command: 'track', args: 'add Fix the scoreboard' })

  expect((await ui.find({ type: 'Text', text: /Σ/ }))?.text).toContain('Σ 1:05')
  await ui.unmount()
})

test('/track project remembers the project, and the rules tell Claude about it', async ($, on) => {
  const calls: Call[] = []
  engine(on, [], calls)
  on('prompt.compose', () => ({ sections: [] }))

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ran = await $.command.run({ command: 'track', args: 'project acme' })
  expect(ran.text).toBe("This repository's time goes to Acme.")

  const composed = await $.prompt.compose({
    model: 'm',
    promptModel: 'm',
    surfaces: ['terminal'],
    tools: [],
    outputStyle: null,
    traits: [],
  })
  const rules = composed.sections.find((s) => s.id === 'knorky:rules')?.text ?? ''
  expect(rules).toContain("This repository's project: Acme (project_id p1)")
  expect(rules).toContain('list_tasks with issue "ACME-1013"')
})

test('without a project, the rules tell Claude to ask for one', async ($, on) => {
  engine(on, [], [])
  on('prompt.compose', () => ({ sections: [] }))

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const status = await $.command.run({ command: 'track', args: '' })
  expect(status.text).toBe(
    'Nothing is running.\nThis repository has no project yet: /track project <name>\n' +
      'Claude tracks one task at a time (single): /track split to change',
  )

  const composed = await $.prompt.compose({
    model: 'm',
    promptModel: 'm',
    surfaces: ['terminal'],
    tools: [],
    outputStyle: null,
    traits: [],
  })
  const rules = composed.sections.find((s) => s.id === 'knorky:rules')?.text ?? ''
  expect(rules).toContain('ask the user once which project')
})

const COMPOSE = {
  model: 'm',
  promptModel: 'm',
  surfaces: ['terminal'],
  tools: [],
  outputStyle: null,
  traits: [],
} as const

test('/track <task> tracks only that task; /track add <task> splits the time', async ($, on) => {
  const calls: Call[] = []
  engine(on, [], calls)

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'track', args: 'project acme' })

  const only = await $.command.run({ command: 'track', args: 'Fix login' })
  expect(only.text).toBe('Tracking: Fix login')
  const added = await $.command.run({ command: 'track', args: 'add Write docs' })
  expect(added.text).toBe('Tracking, split with the others: Write docs')

  const starts = calls
    .filter((c) => c.tool === 'start_timer')
    .map((c) => c.args.keep_others_running)
  expect(starts).toEqual([false, true])
})

test('/track split makes Claude split the time, and is remembered', async ($, on) => {
  engine(on, [], [])
  on('prompt.compose', () => ({ sections: [] }))

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const before = await $.prompt.compose(COMPOSE)
  expect(before.sections.find((s) => s.id === 'knorky:rules')?.text).toContain(
    'keep_others_running: false (the user tracks one task at a time)',
  )

  const set = await $.command.run({ command: 'track', args: 'split' })
  expect(set.text).toBe(
    'Claude now adds its tasks to the running ones; the time is split between them.',
  )
  const after = await $.prompt.compose(COMPOSE)
  expect(after.sections.find((s) => s.id === 'knorky:rules')?.text).toContain(
    'keep_others_running: true (the user splits time',
  )
})

test('a task /track creates gets its timer started', async ($, on) => {
  const calls: Call[] = []
  engine(on, [], calls)

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'track', args: 'project acme' })
  await $.command.run({ command: 'track', args: 'Fix login' })

  expect(calls.find((c) => c.tool === 'start_timer')?.args.task_id).toBe('new')
})

test('/track single goes back to one task at a time', async ($, on) => {
  engine(on, [], [])
  on('prompt.compose', () => ({ sections: [] }))

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'track', args: 'split' })
  const set = await $.command.run({ command: 'track', args: 'single' })
  expect(set.text).toBe('Claude now tracks one task at a time; starting one stops the others.')
  const rules = await $.prompt.compose(COMPOSE)
  expect(rules.sections.find((s) => s.id === 'knorky:rules')?.text).toContain(
    'keep_others_running: false (the user tracks one task at a time)',
  )
})

test('without the server, /track says how to connect it', async ($, on) => {
  engine(on, [], [], [])

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ran = await $.command.run({ command: 'track', args: '' })
  expect(ran.text).toContain('Run /mcp, choose plugin:knorky:knorky and sign in')
})
