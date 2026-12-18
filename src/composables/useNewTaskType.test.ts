// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { nextTick, ref } from 'vue'
import type { Project } from '@/domain/types'
import { useNewTaskType } from './useNewTaskType'

const projects = [
  { id: 'a', defaultTaskType: 'timed' },
  { id: 'b', defaultTaskType: 'todo' },
] as Project[]

describe('useNewTaskType', () => {
  it('starts at the project’s default and follows the next project’s', async () => {
    const projectId = ref('b')
    const type = useNewTaskType(projectId, () => projects)
    expect(type.value).toBe('todo')
    projectId.value = 'a'
    await nextTick()
    expect(type.value).toBe('timed')
  })

  it('keeps a preset type whatever project is chosen', async () => {
    const projectId = ref('')
    const type = useNewTaskType(projectId, () => projects, 'todo')
    expect(type.value).toBe('todo')
    projectId.value = 'a'
    await nextTick()
    expect(type.value).toBe('todo')
  })
})
