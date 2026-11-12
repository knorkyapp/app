// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useSettingsStore } from '@/stores/settings'
import type { Workspace } from '@/domain/types'
import { useSidebarTree } from './useSidebarTree'

const make = (id: string) => ({ id, name: id, color: '#333333', archived: false }) as Workspace

describe('moveWorkspace', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    const ws = useWorkspacesStore()
    ws.allItems = [make('a'), make('b'), make('c')]
    ws.items = ws.allItems
    useSettingsStore().workspaceOrder = ['a', 'b', 'c']
  })

  it('moves a workspace one place down', () => {
    useSidebarTree().moveWorkspace('a', 1)
    expect(useSettingsStore().workspaceOrder).toEqual(['b', 'a', 'c'])
  })

  it('moves a workspace one place up', () => {
    useSidebarTree().moveWorkspace('c', -1)
    expect(useSettingsStore().workspaceOrder).toEqual(['a', 'c', 'b'])
  })

  it('does nothing past either end', () => {
    const tree = useSidebarTree()
    tree.moveWorkspace('a', -1)
    tree.moveWorkspace('c', 1)
    expect(useSettingsStore().workspaceOrder).toEqual(['a', 'b', 'c'])
  })
})
