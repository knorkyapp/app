// The command palette's search across clients, projects and tasks.

import type { SearchResult } from '@/domain/types'
import { optStr, str, type SqlContext } from './common'

export async function search(ctx: SqlContext, query: string): Promise<SearchResult[]> {
  const q = query.trim()
  if (q === '') return []
  const like = `%${q.toLowerCase()}%`

  const clients = await ctx.db.all(
    'SELECT id, name FROM clients WHERE deleted_at IS NULL AND LOWER(name) LIKE ?',
    [like],
  )
  const projects = await ctx.db.all(
    'SELECT id, name FROM projects WHERE deleted_at IS NULL AND LOWER(name) LIKE ?',
    [like],
  )
  const tasks = await ctx.db.all(
    `SELECT t.id, t.title, p.name AS project_name FROM tasks t
     LEFT JOIN projects p ON p.id = t.project_id
     WHERE t.deleted_at IS NULL AND (LOWER(t.title) LIKE ?1 OR LOWER(t.notes) LIKE ?1
       -- the text a task's fields hold; a selection's value is an option id
       OR EXISTS (SELECT 1 FROM task_field_values v JOIN task_fields f ON f.id = v.field_id
                  WHERE v.task_id = t.id AND v.deleted_at IS NULL
                    AND f.type IN ('text', 'textarea') AND LOWER(v.value) LIKE ?1))`,
    [like],
  )
  return [
    ...clients.map((r): SearchResult => ({
      kind: 'client',
      id: str(r, 'id'),
      label: str(r, 'name'),
      context: null,
    })),
    ...projects.map((r): SearchResult => ({
      kind: 'project',
      id: str(r, 'id'),
      label: str(r, 'name'),
      context: null,
    })),
    ...tasks.map((r): SearchResult => ({
      kind: 'task',
      id: str(r, 'id'),
      label: str(r, 'title'),
      context: optStr(r, 'project_name'),
    })),
  ]
}
