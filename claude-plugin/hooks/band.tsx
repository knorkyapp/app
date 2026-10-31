import { atom, read } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import type { Project, Running, SessionTask } from '../types'
import { armIdle } from './idle'
import { endBreak, pause, startTask } from './server'

// Values the band draws from; the server's answers are the truth, these only
// mirror them for the session. Each file names the ones it reads or writes.
const breakHm = atom({ plugin: 'knorky', key: 'breakHm' } as const, null as string | null)
const error = atom({ plugin: 'knorky', key: 'error' } as const, null as string | null)
const nowMs = atom({ plugin: 'knorky', key: 'nowMs' } as const, 0)
const onBreak = atom({ plugin: 'knorky', key: 'onBreak' } as const, false)
const project = atom({ plugin: 'knorky', key: 'project' } as const, null as Project | null)
const refreshedAt = atom({ plugin: 'knorky', key: 'refreshedAt' } as const, 0)
const running = atom({ plugin: 'knorky', key: 'running' } as const, [] as Running[])
const sessionTask = atom(
  { plugin: 'knorky', key: 'sessionTask' } as const,
  null as SessionTask | null,
)
const total = atom({ plugin: 'knorky', key: 'total' } as const, null as string | null)

type Api = EngineInterface

/**
 * The app's player, in a line: ▶/⏸, the task and its project, the clock of
 * this session and Σ, the time tracked on it in all. Pause keeps the task
 * shown, so the same button resumes it.
 */
export async function drawBand($: Api, e: RenderInput<'AbovePrompt'>) {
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
    const hm = await read($, breakHm)
    return (
      <Box>
        <Button
          key="endBreak"
          label="▶"
          onPress={() => void endBreak($).then((t) => $.ui.toast(t))}
        />
        <Text dimColor> on a break{hm ? ` · ${hm}` : ''}</Text>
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
  // until the second tick has run, the last check is the latest time known
  const askedAt = await read($, refreshedAt)
  const ms = sessionMs(entry, (await read($, nowMs)) || askedAt, askedAt, now.length)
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
          onPress={() => void startTask($, task, false).then((t) => (armIdle($), $.ui.toast(t)))}
        />
      )}
      {!entry && others > 0 ? (
        <Button
          key="add"
          label="+"
          onPress={() => void startTask($, task, true).then((t) => (armIdle($), $.ui.toast(t)))}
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
          {clock(ms)}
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
}

/**
 * The entry's time, as the app counts it: what the server credited when last
 * asked, plus this timer's share of the time since. Without the server's
 * credit, the time since it started.
 */
export function sessionMs(
  entry: Running | undefined,
  now: number,
  askedAt: number,
  runningCount: number,
): number {
  if (!entry || now === 0) return 0
  if (typeof entry.seconds === 'number' && askedAt > 0) {
    return entry.seconds * 1000 + Math.max(0, now - askedAt) / Math.max(1, runningCount)
  }
  const since = Date.parse(entry.started_at)
  return Number.isNaN(since) ? 0 : Math.max(0, now - since)
}

/** h:mm:ss, as the app's clock shows it. */
export function clock(ms: number): string {
  const s = Math.floor(ms / 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`
}
