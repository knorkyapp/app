// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { i18n, LOCALES } from '@/i18n'
import {
  DEFAULT_SETTINGS_PATH,
  SETTINGS_TREE,
  findNodeByPath,
  trailForPath,
  type SettingNode,
} from './tree'
import { SETTING_ENTRIES } from './entries'

function flatten(nodes: SettingNode[]): SettingNode[] {
  return nodes.flatMap((n) => [n, ...flatten(n.children ?? [])])
}

const allNodes = flatten(SETTINGS_TREE)

describe('settings registry', () => {
  it('gives every node a unique id and a /settings/ path', () => {
    const ids = allNodes.map((n) => n.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const n of allNodes) expect(n.path).toBe(`/settings/${n.id}`)
  })

  it('gives every entry a unique id and a section that exists in the tree', () => {
    const ids = SETTING_ENTRIES.map((e) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
    const sectionIds = allNodes.map((n) => n.id)
    for (const e of SETTING_ENTRIES) expect(sectionIds).toContain(e.sectionId)
  })

  // AI has no setting of its own: its page only leads to MCP and the AI chat.
  const LINKS_ONLY = ['ai']

  it('gives every section at least one entry', () => {
    const covered = SETTING_ENTRIES.map((e) => e.sectionId)
    for (const n of allNodes) {
      if (LINKS_ONLY.includes(n.id)) expect(n.children?.length).toBeGreaterThan(0)
      else expect(covered).toContain(n.id)
    }
  })

  it('lays out the sections as the settings modal shows them', () => {
    const shape = SETTINGS_TREE.map((n) => [n.id, (n.children ?? []).map((c) => c.id)])
    expect(shape).toEqual([
      ['account', ['sync']],
      ['ai', ['mcp', 'ai-chat']],
      ['api', []],
      ['appearance', []],
      ['general', ['datetime', 'sounds']],
      ['tracking', ['workspaces', 'tags']],
      ['integrations', ['linear', 'github', 'lexware', 'sevdesk', 'easybill']],
      ['keymap', []],
      ['data', ['backup', 'import', 'danger']],
    ])
  })

  it('keeps the invoicing tools to the desktop, behind their feature switch', () => {
    for (const id of ['sevdesk', 'easybill']) {
      const n = findNodeByPath(`/settings/${id}`)
      expect(n?.desktopOnly).toBe(true)
      expect(n?.feature).toBe('invoiceTools')
    }
    expect(findNodeByPath('/settings/lexware')?.desktopOnly).toBe(true)
  })

  it('resolves every i18n key in both locales', () => {
    const keys = [
      ...allNodes.map((n) => n.labelKey),
      ...SETTING_ENTRIES.flatMap((e) => [e.labelKey, e.descKey, ...(e.keywordKeys ?? [])]),
    ].filter((k): k is string => typeof k === 'string')

    // te() checks one locale without falling back. t() would be useless here:
    // the app sets fallbackLocale 'en', so a missing German key would quietly
    // return the English string and this test would always pass.
    for (const locale of LOCALES) {
      for (const key of keys) {
        expect(i18n.global.te(key, locale), `${key} missing in ${locale}`).toBe(true)
      }
    }
  })

  it('lists Backup first under Data', () => {
    const data = SETTINGS_TREE.find((n) => n.id === 'data')
    expect(data?.children?.map((n) => n.id)).toEqual(['backup', 'import', 'danger'])
  })

  it('finds nodes and their ancestry by path', () => {
    expect(findNodeByPath('/settings/appearance')?.id).toBe('appearance')
    expect(findNodeByPath('/settings/mcp')?.id).toBe('mcp')
    expect(findNodeByPath('/settings/nope')).toBeNull()
    expect(trailForPath('/settings/mcp').map((n) => n.id)).toEqual(['ai', 'mcp'])
    expect(trailForPath('/settings/appearance').map((n) => n.id)).toEqual(['appearance'])
    expect(trailForPath('/settings/nope')).toEqual([])
  })

  it('puts Account first', () => {
    expect(SETTINGS_TREE[0].id).toBe('account')
  })

  /** Where /settings lands has to exist everywhere, the web app included. */
  it('lands on a section that is not desktop-only', () => {
    const landing = findNodeByPath(DEFAULT_SETTINGS_PATH)
    expect(landing, `${DEFAULT_SETTINGS_PATH} is not in the tree`).not.toBeNull()
    expect(landing?.desktopOnly).toBeFalsy()
  })
})
