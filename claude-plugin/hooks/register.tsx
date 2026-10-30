import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Mode, Project, Running, SessionTask } from '../types'

// Values the band draws from; the server's answers are the truth, these only
// mirror them for the session.
const server = atom({ plugin: 'knorky', key: 'server' } as const, null as string | null)
const running = atom({ plugin: 'knorky', key: 'running' } as const, [] as Running[])
const onBreak = atom({ plugin: 'knorky', key: 'onBreak' } as const, false)
const project = atom({ plugin: 'knorky', key: 'project' } as const, null as Project | null)
const sessionTask = atom(
  { plugin: 'knorky', key: 'sessionTask' } as const,
  null as SessionTask | null,
)
const error = atom({ plugin: 'knorky', key: 'error' } as const, null as string | null)
// The time now, kept while something runs so the clock counts each second.
const nowMs = atom({ plugin: 'knorky', key: 'nowMs' } as const, 0)
// The session task's time tracked in all (Σ), as the server sums it.
const total = atom({ plugin: 'knorky', key: 'total' } as const, null as string | null)
// How Claude starts a timer by itself: alone, or split with the running ones.
const mode = atom({ plugin: 'knorky', key: 'mode' } as const, 'single' as Mode)

// The server is recognised by its tools, whatever name it was added under.
const NEEDED = ['start_timer', 'stop_timer', 'get_running_timers', 'create_task']
// No prompt and no turn for this long: the person is away, the session's timer stops.
const IDLE_MS = 20 * 60 * 1000
const REFRESH_MS = 60 * 1000
const ISSUE_KEY = /\b([A-Za-z][A-Za-z0-9]+-\d+)\b/

type Api = EngineInterface

let idle: { cancel: () => void } | null = null
let tick: { cancel: () => void } | null = null
let seconds: { cancel: () => void } | null = null
let repoKey = ''
let branch = ''

/** Calls one of the server's tools; its JSON answer, or an Error. */
async function call($: Api, tool: string, args?: Record<string, unknown>) {
  const name = await read($, server)
  if (!name) throw new Error('no time-tracking server is connected')
  const result = await $.mcp.call(name, tool, args)
  const text = result.content.map((b) => ('text' in b ? b.text : '')).join('')
  if (result.isError) throw new Error(text || `${tool} failed`)
  return text ? (JSON.parse(text) as unknown) : null
}

async function refresh($: Api) {
  try {
    const now = (await call($, 'get_running_timers')) as {
      break: unknown
      running: Running[]
    }
    await update($, running, () => now.running)
    await update($, onBreak, () => now.break !== null)
    await update($, error, () => null)
    const task = await read($, sessionTask)
    if (task) {
      // Σ, as the app's player shows it: everything tracked on the task
      const found = (await call($, 'list_tasks', { search: task.title, status: 'all' })) as {
        id: string
        tracked_hm: string
      }[]
      const hm = found.find((t) => t.id === task.id)?.tracked_hm ?? null
      await update($, total, () => hm)
    }
  } catch (e) {
    await update($, error, () => String((e as Error).message ?? e))
  }
}

/**
 * Starts the task's timer. `split`: it joins the timers already running and
 * the time is shared between them; otherwise they stop.
 */
async function startTask($: Api, task: SessionTask, split: boolean) {
  const result = (await call($, 'start_timer', {
    task_id: task.id,
    keep_others_running: split,
  })) as { stopped?: { task: string }[] }
  await update($, sessionTask, () => task)
  await refresh($)
  if (split) return `Tracking, split with the others: ${task.title}`
  const stopped = (result?.stopped ?? []).map((s) => s.task)
  return stopped.length
    ? `Tracking: ${task.title} (stopped: ${stopped.join(', ')})`
    : `Tracking: ${task.title}`
}

/** The open task of that title in the project, or a new one. */
async function findOrCreate($: Api, p: Project, title: string): Promise<SessionTask> {
  const tasks = (await call($, 'list_tasks', { project_id: p.id, search: title })) as SessionTask[]
  const same = tasks.find((t) => t.title.toLowerCase() === title.toLowerCase())
  if (same) return { id: same.id, title: same.title }
  const made = (await call($, 'create_task', { project_id: p.id, title })) as { task: SessionTask }
  return { id: made.task.id, title: made.task.title }
}

/** Stops this session's task if it runs; what it said, or null. */
async function stopSessionTask($: Api, why: string) {
  const task = await read($, sessionTask)
  const isRunning = task && (await read($, running)).some((r) => r.task_id === task.id)
  if (!task || !isRunning) return null
  await call($, 'stop_timer', { task_id: task.id, note: why || null })
  await refresh($)
  return `Stopped: ${task.title}`
}

/** Moves the clock on, while something runs. */
async function countSecond($: Api) {
  if ((await read($, running)).length === 0) return
  const ms = await $.clock.now()
  await update($, nowMs, () => ms)
}

function armIdle($: Api) {
  idle?.cancel()
  idle = $.clock.after(IDLE_MS, () => {
    void stopSessionTask($, '').then((said) => {
      if (said) $.ui.toast(`${said} – no activity for 20 minutes`)
    })
  })
}

async function git($: Api, ...args: string[]) {
  const { exitCode, stdout } = await $.process.run(['git', ...args])
  return exitCode === 0 ? stdout.trim() : ''
}

export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    const tools = await $.tool.list()
    const servers = new Map<string, Set<string>>()
    for (const t of tools) {
      const [, srv, tool] = /^mcp__(.+)__([a-z_]+)$/.exec(t.name) ?? []
      if (!srv || !tool) continue
      servers.set(srv, (servers.get(srv) ?? new Set<string>()).add(tool))
    }
    const found = [...servers].find(([, names]) => NEEDED.every((n) => names.has(n)))
    await update($, server, () => (found ? found[0] : null))

    repoKey = (await git($, 'remote', 'get-url', 'origin')) || (await $.session.root())
    branch = await git($, 'branch', '--show-current')
    const saved = (await $.store.get(`project:${repoKey}`)) as Project | undefined
    await update($, project, () => saved ?? null)
    const savedMode = await $.store.get('mode')
    await update($, mode, () => (savedMode === 'split' ? 'split' : 'single'))

    await $.command.register({
      name: 'track',
      description:
        'Time tracking: /track (status), /track <task> (only this one), /track add <task> (split with the running ones), /track stop, /track split | single (how Claude starts timers), /track project <name>',
    })
    await $.tool.register({
      name: 'remember_project',
      description:
        "Remembers which time-tracking project this repository's work belongs to, for this and later sessions. Call it after the user has named the project.",
      inputSchema: {
        type: 'object',
        properties: { project_id: { type: 'string' }, project_name: { type: 'string' } },
        required: ['project_id', 'project_name'],
      },
    })

    if (found) {
      await refresh($)
      tick = $.clock.every(REFRESH_MS, () => void refresh($))
      seconds = $.clock.every(1000, () => void countSecond($))
    }
    return started
  })

  on('session.end', async ($, e, next) => {
    idle?.cancel()
    tick?.cancel()
    seconds?.cancel()
    try {
      await stopSessionTask($, '')
    } catch {
      // the server cannot be reached: the timer keeps running, any app can stop it
    }
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    armIdle($)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    armIdle($)
    return next(e)
  })

  // Claude starts and stops timers through the server's own tools: the band
  // follows, and a timer Claude starts becomes this session's task.
  on('tool.call', async ($, e, next) => {
    const name = await read($, server)
    const prefix = name ? `mcp__${name}__` : null
    if (!prefix || !e.tool.startsWith(prefix)) return next(e)
    const ran = await next(e)
    const tool = e.tool.slice(prefix.length)
    if (ran.deny === undefined && !ran.isError && tool === 'start_timer') {
      const id = (e as unknown as { task_id: string }).task_id
      await refresh($)
      const title = (await read($, running)).find((r) => r.task_id === id)?.task ?? 'task'
      await update($, sessionTask, () => ({ id, title }))
    } else if (
      ['stop_timer', 'stop_all_timers', 'start_break', 'end_break', 'set_task_done'].includes(tool)
    ) {
      await refresh($)
    }
    return ran
  })

  on('tool.call', { tool: 'mcp__knorky__remember_project' }, async ($, e) => {
    const { project_id, project_name } = e as unknown as {
      project_id: string
      project_name: string
    }
    const p: Project = { id: project_id, name: project_name }
    await $.store.set(`project:${repoKey}`, p)
    await update($, project, () => p)
    return { result: `This repository's time now goes to ${project_name}.` }
  })

  on('command.run', { command: 'track' }, async ($, e) => {
    const args = e.args.trim()
    try {
      if (!(await read($, server))) {
        return {
          text: 'No time-tracking server is connected. Connect it first: in the app, Settings → Account → AI & API shows how.',
        }
      }
      if (args === '') {
        await refresh($)
        const now = await read($, running)
        const p = await read($, project)
        const lines = now.length
          ? now.map((r) => `Running: ${r.task} (${r.hm})`)
          : ['Nothing is running.']
        lines.push(
          p
            ? `This repository's project: ${p.name}`
            : 'This repository has no project yet: /track project <name>',
        )
        lines.push(
          (await read($, mode)) === 'split'
            ? 'Claude adds its tasks to the running ones (split): /track single to change'
            : 'Claude tracks one task at a time (single): /track split to change',
        )
        return { text: lines.join('\n') }
      }
      if (args === 'stop') {
        return { text: (await stopSessionTask($, '')) ?? 'This session tracks nothing that runs.' }
      }
      const newMode = /^(single|split)$/i.exec(args)?.[1]?.toLowerCase()
      if (newMode === 'single' || newMode === 'split') {
        await $.store.set('mode', newMode)
        await update($, mode, () => newMode)
        return {
          text:
            newMode === 'split'
              ? 'Claude now adds its tasks to the running ones; the time is split between them.'
              : 'Claude now tracks one task at a time; starting one stops the others.',
        }
      }
      const wanted = /^project\s+(.+)$/i.exec(args)?.[1]
      if (wanted) {
        const all = (await call($, 'list_projects')) as Project[]
        const hit = all.filter((x) => x.name.toLowerCase().includes(wanted.toLowerCase()))
        const [only] = hit
        if (hit.length !== 1 || !only) {
          return {
            text: hit.length
              ? `Several match: ${hit.map((h) => h.name).join(', ')}`
              : `No project matches "${wanted}". Projects: ${all.map((a) => a.name).join(', ')}`,
          }
        }
        const p = { id: only.id, name: only.name }
        await $.store.set(`project:${repoKey}`, p)
        await update($, project, () => p)
        return { text: `This repository's time goes to ${p.name}.` }
      }
      // a task by title; "add <title>" splits the time with the running ones
      const added = /^add\s+(.+)$/i.exec(args)?.[1]
      const p = await read($, project)
      if (!p) return { text: 'Choose the project first: /track project <name>' }
      const task = await findOrCreate($, p, added ?? args)
      return { text: await startTask($, task, added !== undefined) }
    } catch (err) {
      return { text: `Time tracking: ${(err as Error).message}` }
    }
  })

  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    const name = await read($, server)
    if (!name) return composed
    const p = await read($, project)
    const task = await read($, sessionTask)
    const now = await read($, running)
    const issue = ISSUE_KEY.exec(branch)?.[1]?.toUpperCase()
    const split = (await read($, mode)) === 'split'
    const text = [
      '# Time tracking',
      `The user tracks working time with the MCP server "${name}". Track this session's work there, without being asked:`,
      '- When the user starts a piece of work (a change, a fix, an investigation — not a quick question) and this session tracks no task that fits it: find the task and start its timer.',
      `  Find it: ${issue ? `list_tasks with issue "${issue}" (the branch names it); else ` : ''}list_tasks with a search for the topic in the project below. None fits: create_task with a short title of what the work achieves${issue ? ', linked to the issue' : ''}.`,
      split
        ? '  Then start_timer with keep_others_running: true (the user splits time: this task joins the running ones), and tell the user in one line: "Tracking, split: <task>". Do not ask first.'
        : '  Then start_timer with keep_others_running: false (the user tracks one task at a time), and tell the user in one line: "Tracking: <task>" (and what it stopped, if anything). Do not ask first.',
      '  When the user asks to track a task "too", "in parallel" or "split", use keep_others_running: true for that one; "only this", "instead": false.',
      '- When the work moves to something clearly different, start the timer of that task the same way. When the user says the work is done, stop_timer with a one-line note of what was done.',
      p
        ? `- This repository's project: ${p.name} (project_id ${p.id}).`
        : '- This repository has no project yet. Before the first timer, ask the user once which project (list_projects shows them), then call remember_project.',
      `- Git branch: ${branch || 'unknown'}.`,
      `- This session tracks: ${task ? `${task.title} (task_id ${task.id})` : 'nothing yet'}.`,
      `- Running now: ${now.length ? now.map((r) => `${r.task} (${r.hm})`).join('; ') : 'nothing'}.`,
    ].join('\n')
    return {
      sections: [...composed.sections, { id: 'knorky:rules', text, scope: 'session' as const }],
    }
  })

  // The app's player, in a line: ▶/⏸, the task and its project, the clock of
  // this session and Σ, the time tracked on it in all. Pause keeps the task
  // shown, so the same button resumes it.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || !(await read($, server))) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    const now = await read($, running)
    const problem = await read($, error)
    if (problem) {
      return (
        <Box>
          <Text dimColor>⏱ time tracking: {problem.slice(0, 80)}</Text>
        </Box>
      )
    }
    if (await read($, onBreak)) {
      return (
        <Box>
          <Text dimColor>⏱ on a break</Text>
        </Box>
      )
    }

    const first = now[0]
    const task =
      (await read($, sessionTask)) ?? (first ? { id: first.task_id, title: first.task } : null)
    if (!task) {
      return (
        <Box>
          <Text dimColor>⏱ not tracking · /track &lt;task&gt;</Text>
        </Box>
      )
    }
    const entry = now.find((r) => r.task_id === task.id)
    const others = now.filter((r) => r.task_id !== task.id).length
    const ms = await read($, nowMs)
    const sigma = await read($, total)
    const projectName = entry?.project ?? (await read($, project))?.name ?? null

    return (
      <Box>
        {entry ? (
          <Button
            key="pause"
            label="⏸"
            onPress={() => void pause($, task).then((t) => $.ui.toast(t))}
          />
        ) : (
          <Button
            key="start"
            label="▶"
            onPress={() => void startTask($, task, false).then((t) => $.ui.toast(t))}
          />
        )}
        {!entry && others > 0 ? (
          <Button
            key="add"
            label="+"
            onPress={() => void startTask($, task, true).then((t) => $.ui.toast(t))}
          />
        ) : null}
        <Text bold={entry !== undefined} dimColor={entry === undefined}>
          {' '}
          {task.title.slice(0, 50)}
        </Text>
        {projectName ? <Text dimColor> · {projectName}</Text> : null}
        {entry ? (
          <Text color="success" bold>
            {' '}
            {clock(sessionMs(entry, ms))}
          </Text>
        ) : null}
        {sigma ? <Text dimColor> Σ {sigma}</Text> : null}
        {others > 0 ? (
          <Text dimColor>
            {' '}
            · +{others} {entry ? 'split' : 'running'}
          </Text>
        ) : null}
      </Box>
    )
  })
}

/** Pauses the task: its timer stops, and it stays the session's task. */
async function pause($: Api, task: SessionTask) {
  await call($, 'stop_timer', { task_id: task.id })
  await update($, sessionTask, () => task)
  await refresh($)
  return `Paused: ${task.title}`
}

/** How long the entry has run, by the wall clock. */
function sessionMs(entry: Running, now: number): number {
  const since = Date.parse(entry.started_at)
  return Number.isNaN(since) || now === 0 ? 0 : Math.max(0, now - since)
}

/** h:mm:ss, as the app's clock shows it. */
function clock(ms: number): string {
  const s = Math.floor(ms / 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`
}
