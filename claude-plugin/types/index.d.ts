export type Running = {
  task_id: string
  task: string
  project: string | null
  hm: string
  started_at: string
  started_by: string
}

export type Project = { id: string; name: string }

/** The task this session tracks: one Claude or /track started here. */
export type SessionTask = { id: string; title: string }

/** How Claude starts a timer by itself: alone, or split with the running ones. */
export type Mode = 'single' | 'split'

declare module 'claude-code' {
  interface PluginState {
    knorky: {
      server: string | null
      running: Running[]
      onBreak: boolean
      project: Project | null
      sessionTask: SessionTask | null
      error: string | null
      mode: Mode
      nowMs: number
      total: string | null
    }
  }
}
