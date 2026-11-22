// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { isTaskSort } from '@/utils/taskOrder'
import { accountSetting } from './accountSetting'

describe('accountSetting', () => {
  beforeEach(() => __setRepository(createMemoryAdapter()))

  it("reads the account's value, and writes each change back", async () => {
    const repo = await getRepository()
    await repo.setAccountSetting('task_sort', 'due')

    const sort = accountSetting('task_sort', isTaskSort, 'own')
    expect(sort.value.value).toBe('own')
    await sort.load()
    expect(sort.value.value).toBe('due')

    sort.value.value = 'title'
    await flushPromises()
    expect(await repo.getAccountSetting('task_sort')).toBe('title')
  })

  it('writes nothing before the account was read', async () => {
    const sort = accountSetting('task_sort', isTaskSort, 'own')
    sort.value.value = 'title'
    await flushPromises()
    expect(await (await getRepository()).getAccountSetting('task_sort')).toBeNull()
  })

  it('takes a value it does not know as the fallback', async () => {
    const repo = await getRepository()
    // written by a newer app with an order this one does not have
    await repo.setAccountSetting('task_sort', 'priority' as never)
    const sort = accountSetting('task_sort', isTaskSort, 'own')
    await sort.load()
    expect(sort.value.value).toBe('own')
  })
})
