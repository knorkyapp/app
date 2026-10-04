import type { Repository } from '@/storage/Repository'

/**
 * Sample data for looking at the app with something in it — layout work,
 * screenshots, trying a screen on a phone. Development only: see `main.ts`,
 * which offers it as `window.__seedDemo()` on the dev server.
 *
 * Long, real-looking names on purpose: they are what tests a layout.
 */
interface DemoTask {
  title: string
  /** Finished minutes today, ending before `now`. */
  today?: number
  /** Finished minutes two days ago. */
  earlier?: number
}
interface DemoProject {
  name: string
  color: string
  tasks: DemoTask[]
}
interface DemoClient {
  name: string
  color: string
  projects: DemoProject[]
}

export const DEMO: { clients: DemoClient[] } = {
  clients: [
    {
      name: 'Müller & Söhne GmbH',
      color: '#3257e8',
      projects: [
        {
          name: 'Website Relaunch',
          color: '#8b5cf6',
          tasks: [
            { title: 'Startseite gestalten', today: 95, earlier: 120 },
            { title: 'Kontaktformular mit Validierung bauen', today: 40 },
            { title: 'SEO-Texte überarbeiten', earlier: 60 },
            { title: 'Bilder komprimieren' },
            { title: 'Newsletter-Anbindung testen' },
          ],
        },
        {
          name: 'Onlineshop Wartung',
          color: '#e8a13c',
          tasks: [
            { title: 'Plugin-Updates einspielen', today: 25 },
            { title: 'Zahlungsanbieter prüfen' },
          ],
        },
      ],
    },
    {
      name: 'Stadtwerke Nord',
      color: '#1f9d57',
      projects: [
        {
          name: 'Kundenportal',
          color: '#0ea5e9',
          tasks: [
            { title: 'Anmeldung mit Zwei-Faktor-Authentifizierung', earlier: 180 },
            { title: 'Zählerstand-Formular' },
          ],
        },
      ],
    },
  ],
}

const MINUTE = 60_000

/**
 * Writes the demo data through `repo`, into its first workspace (made if
 * there is none). Today's entries are laid end to end, finishing at `now`.
 */
export async function seedDemo(repo: Repository, now = new Date()): Promise<void> {
  const workspace =
    (await repo.listAllWorkspaces())[0] ??
    (await repo.createWorkspace({ name: 'Demo', color: '#3257e8' }))
  const twoDaysAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 2, 9, 0)
  let todayCursor = now.getTime()
  let earlierCursor = twoDaysAgo.getTime()

  for (const c of DEMO.clients) {
    const client = await repo.createClient({
      workspaceId: workspace.id,
      name: c.name,
      color: c.color,
    })
    for (const p of c.projects) {
      const project = await repo.createProject({
        workspaceId: workspace.id,
        clientId: client.id,
        name: p.name,
        color: p.color,
      })
      for (const t of p.tasks) {
        const task = await repo.createTask({ projectId: project.id, title: t.title })
        if (t.today) {
          // Backwards from now, so nothing lands in the future. Seeded in the
          // small hours, the earliest of them reach back into yesterday.
          const end = todayCursor
          todayCursor -= t.today * MINUTE
          await repo.createEntry({
            taskId: task.id,
            startTime: new Date(todayCursor).toISOString(),
            endTime: new Date(end).toISOString(),
            note: '',
          })
        }
        if (t.earlier) {
          const start = earlierCursor
          earlierCursor += t.earlier * MINUTE
          await repo.createEntry({
            taskId: task.id,
            startTime: new Date(start).toISOString(),
            endTime: new Date(earlierCursor).toISOString(),
            note: '',
          })
        }
      }
    }
  }
}
