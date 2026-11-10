import { useRouter } from 'vue-router'
import type { PaletteItem } from '@/palette/items'
import { runCommand, type Command } from '@/keymap/commands'
import { useCommandRegistry } from '@/composables/useKeymap'
import { useTimerControls } from '@/composables/useTimerControls'
import { useTasksStore } from '@/stores/tasks'
import { useProjectsStore } from '@/stores/projects'
import { useTimerStore } from '@/stores/timer'
import { useToastsStore } from '@/stores/toasts'
import { useUiStore } from '@/stores/ui'
import { useViewStore } from '@/stores/view'
import { createLogger } from '@/utils/log'

const log = createLogger('palette')

type TaskItem = Extract<PaletteItem, { kind: 'task' }>

/**
 * What the palette does with a row. Primary is Enter or a click; secondary is
 * Alt+Enter. On a task, primary starts its timer (switching from the running
 * one) unless it is done or tracks no time, which opens it instead; secondary
 * always opens it. Everything else does the same either way.
 */
export function usePaletteActions(): {
  primary(item: PaletteItem): Promise<void>
  secondary(item: PaletteItem): Promise<void>
  commands: Map<string, Command>
} {
  const router = useRouter()
  const tasks = useTasksStore()
  const projects = useProjectsStore()
  const timer = useTimerStore()
  const toasts = useToastsStore()
  const ui = useUiStore()
  const view = useViewStore()
  const { refresh } = useTimerControls()
  const { commands } = useCommandRegistry()

  // Point the sidebar and breadcrumbs at the task's client and project before
  // leaving, so "back to the task list" lands on the right view.
  async function openTask(id: string): Promise<void> {
    const task = tasks.lookup.get(id)
    const project = task ? projects.lookup.get(task.projectId) : undefined
    if (project?.clientId) view.selectClient(project.clientId)
    if (task) view.selectProject(task.projectId)
    ui.closeSearch()
    await router.push(`/task/${id}/edit`)
  }

  async function startTask(item: TaskItem): Promise<void> {
    try {
      await timer.start(item.id, '')
    } catch (err) {
      // a read-only task's plan guard lands here: say why, keep the palette open
      log.warn('the palette could not start a task', err)
      toasts.show({ message: err instanceof Error ? err.message : String(err) })
      return
    }
    ui.closeSearch()
    try {
      await refresh()
    } catch (err) {
      log.error('reloading after a palette start failed', err)
    }
  }

  async function openProject(id: string, clientId: string | null): Promise<void> {
    if (clientId) {
      view.selectClient(clientId)
      view.selectProject(id)
    } else {
      view.selectLooseProject(id)
    }
    ui.closeSearch()
    await router.push('/')
  }

  async function openClient(id: string): Promise<void> {
    view.selectClient(id)
    ui.closeSearch()
    await router.push('/')
  }

  function runPaletteCommand(id: string): void {
    // close first: a command that opens a dialog of its own (the shortcuts
    // list) must not open it under the palette
    ui.closeSearch()
    runCommand(commands.get(id), id)
  }

  async function act(item: PaletteItem, secondary: boolean): Promise<void> {
    switch (item.kind) {
      case 'task':
        if (secondary || item.done || !item.timed) return openTask(item.id)
        return startTask(item)
      case 'project':
        return openProject(item.id, item.clientId)
      case 'client':
        return openClient(item.id)
      case 'command':
        return runPaletteCommand(item.id)
    }
  }

  return {
    primary: (item) => act(item, false),
    secondary: (item) => act(item, true),
    commands,
  }
}
