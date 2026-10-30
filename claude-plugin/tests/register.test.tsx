import { expect, mock, test } from 'claude-code/testing'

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
  seconds?: number
  started_at: string
  started_by: string
}
type On = Parameters<Parameters<typeof test>[1]>[1]

/** What the mod meets around it, beyond the server's timers. */
type World = {
  tools?: string[]
  branch?: string
  remote?: string
  /** `git log` of the commits since the timer started, newest first. */
  log?: string
  /** Files by path: the other sessions' claims. */
  files?: Map<string, { text: string; mtimeMs: number }>
  onBreak?: boolean
}

const CLAIMS = '/home/me/.claude/plugin-sessions/knorky'
const NOW = Date.parse('2026-10-30T12:00:05Z')

/** The engine and the time-tracking server, as far as the mod reaches them. */
function engine(on: On, timers: Timer[], calls: Call[], world: World = {}) {
  const store = new Map<string, unknown>()
  const files = world.files ?? new Map<string, { text: string; mtimeMs: number }>()
  // waits are held until a test moves the clock
  const clock = mock.clock(on, { now: NOW })
  const now = () => clock.now()
  // the engine hands over paths as the system spells them: P:\home\me\…
  const plain = (path: string) => path.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')
  on('tool.list', () => ({
    value: (world.tools ?? TOOLS).map((t) => ({
      name: `mcp__${SERVER}__${t}`,
      description: '',
      mcp: true,
    })),
  }))
  on('process.run', (_, e) => ({
    value: {
      exitCode: 0,
      stdout: e.argv.includes('remote')
        ? (world.remote ?? 'git@example.com:me/repo.git\n')
        : e.argv.includes('log')
          ? (world.log ?? '')
          : (world.branch ?? 'feat/ACME-1013-fix\n'),
      stderr: '',
      isStdoutTruncated: false,
      isStderrTruncated: false,
    },
  }))
  on('session.root', () => ({ value: '/repo' }))
  on('session.id', () => ({ value: 'me' }))
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
  on('fs.write', (_, e) => {
    files.set(plain(e.path), { text: e.text, mtimeMs: now() })
    return { value: undefined }
  })
  on('fs.read', (_, e) => {
    const file = files.get(plain(e.path))
    if (!file) throw new Error(`no file ${e.path}`)
    return { value: file.text }
  })
  on('fs.list', (_, e) => ({
    value: [...files]
      .filter(([path]) => path.startsWith(`${plain(e.path)}/`))
      .map(([path, f]) => ({
        name: path.slice(plain(e.path).length + 1),
        kind: 'file' as const,
        size: f.text.length,
        mtimeMs: f.mtimeMs,
        isLink: false,
      })),
  }))
  on('store.get', (_, e) => ({ value: store.get(e.key) }))
  on('store.set', (_, e) => {
    store.set(e.key, e.value)
    return { value: undefined }
  })
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__knorky__${e.name}` } }))
  on('mcp.call', (_, e) => {
    calls.push({ tool: e.tool, args: e.args })
    // the server's timers follow what the mod starts and stops
    if (e.tool === 'stop_timer') {
      const at = timers.findIndex((t) => t.task_id === e.args.task_id)
      if (at >= 0) timers.splice(at, 1)
    }
    if (e.tool === 'end_break') world.onBreak = false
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
        ? { break: world.onBreak ? { hm: '0:12' } : null, running: timers }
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
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  return clock
}

/** Waits until a button press has done its work: its button is drawn. */
async function drawn(
  ui: { find: (q: { type: 'Button'; key: string }) => Promise<unknown> },
  key: string,
) {
  for (let i = 0; i < 50; i++) {
    if (await ui.find({ type: 'Button', key })) return true
    await new Promise((r) => setTimeout(r, 5))
  }
  return false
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
  expect(await drawn(ui, 'start')).toBe(true)
  expect(calls.find((c) => c.tool === 'stop_timer')?.args.task_id).toBe('t1')
  expect((await ui.find({ type: 'Text', text: /Fix the scoreboard/ }))?.text).toContain(
    'Fix the scoreboard',
  )
  expect(await ui.find({ type: 'Button', key: 'start' })).toBeDefined()

  await ui.press({ key: 'start' })
  expect(await drawn(ui, 'pause')).toBe(true)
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
  engine(on, [], [], { tools: [] })

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ran = await $.command.run({ command: 'track', args: '' })
  expect(ran.text).toContain('Run /mcp, choose plugin:knorky:knorky and sign in')
})

const TURN = { text: 'do the work', turnId: 'turn-1' }
const ANSWERED = {
  turnId: 'turn-1',
  answer: 'done',
  durationMs: 1,
  isAborted: false,
  reason: 'answer' as const,
}

test('the idle clock waits while Claude works, however long the turn', async ($, on) => {
  const calls: Call[] = []
  const clock = engine(on, [], calls)

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'track', args: 'project acme' })
  await $.command.run({ command: 'track', args: 'Fix login' })
  await $.prompt.submit({ text: TURN.text })
  await $.turn.start(TURN)
  await clock.advance(25 * 60 * 1000)
  expect(calls.some((c) => c.tool === 'stop_timer')).toBe(false)

  await $.turn.complete(ANSWERED)
  await clock.advance(21 * 60 * 1000)
  expect(calls.some((c) => c.tool === 'stop_timer')).toBe(true)
})

test('a session that ends leaves a timer another session tracks', async ($, on) => {
  const calls: Call[] = []
  const files = new Map([[`${CLAIMS}/other.json`, { text: '{"task_id":"new"}', mtimeMs: NOW }]])
  engine(on, [], calls, { files })

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'track', args: 'project acme' })
  await $.command.run({ command: 'track', args: 'Fix login' })
  await $.session.end({ reason: 'other', sessionId: 'me' })

  expect(calls.some((c) => c.tool === 'stop_timer')).toBe(false)
})

test("a session that ends alone stops its timer, noting the session's commits", async ($, on) => {
  const calls: Call[] = []
  engine(on, [], calls, { log: 'Add the tests\nFix the clock\n' })

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'track', args: 'project acme' })
  await $.command.run({ command: 'track', args: 'Fix login' })
  await $.session.end({ reason: 'other', sessionId: 'me' })

  expect(calls.find((c) => c.tool === 'stop_timer')?.args).toEqual({
    task_id: 'new',
    note: 'Commits: Fix the clock; Add the tests',
  })
})

test('a GitHub issue number in the branch finds and links the task', async ($, on) => {
  engine(on, [], [], {
    branch: 'feat/102-claude-tracking\n',
    remote: 'git@github.com:knorkyapp/app.git\n',
  })
  on('prompt.compose', () => ({ sections: [] }))

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const composed = await $.prompt.compose(COMPOSE)
  const rules = composed.sections.find((s) => s.id === 'knorky:rules')?.text ?? ''
  expect(rules).toContain('list_tasks with issue "knorkyapp/app#102"')
  expect(rules).toContain('external_id "knorkyapp/app#102"')
})

test('on a break, the band shows it and ▶ ends it', async ($, on) => {
  const calls: Call[] = []
  engine(on, [], calls, { onBreak: true })

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /on a break/ }))?.text).toContain('0:12')

  await ui.press({ key: 'endBreak' })
  expect(await drawn(ui, 'endBreak')).toBe(false)
  expect(calls.some((c) => c.tool === 'end_break')).toBe(true)
  await ui.unmount()
})

test("with timers split, the band's clock shows this one's share", async ($, on) => {
  const split = (id: string, task: string): Timer => ({
    task_id: id,
    task,
    project: 'Acme',
    hm: '0:10',
    seconds: 600,
    started_at: '2026-10-30T11:00:00Z',
    started_by: 'app',
  })
  const clock = engine(on, [split('t1', 'Fix the scoreboard'), split('t2', 'Docs')], [])

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await clock.advance(2000)

  // 600 s credited, and half of the 2 s since: not the hour since it started
  expect((await ui.find({ type: 'Text', text: /\d:\d\d:\d\d/ }))?.text).toContain('0:10:01')
  await ui.unmount()
})
