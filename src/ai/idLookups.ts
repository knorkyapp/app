import type { Client, Project, Tag } from '@/domain/types'
import type { IdLookups } from './widgetTools'

/** What the chat's model may name by id: the active clients, projects and tags. */
export function buildIdLookups(
  clients: readonly Client[],
  projects: readonly Project[],
  tags: readonly Tag[],
): IdLookups {
  return {
    clients: clients.map((c) => ({ id: c.id, name: c.name, hasGoals: c.goals.length > 0 })),
    projects: projects.map((p) => ({ id: p.id, name: p.name, clientId: p.clientId })),
    tags: tags.map((t) => ({ id: t.id, name: t.name })),
  }
}
