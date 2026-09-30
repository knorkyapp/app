import { describe, it, expect, afterEach } from 'vitest'
import { loadRepos, parseRepos, saveRepos, GITHUB_REPOS_KEY } from './githubRepos'
import { integrationsRevision } from '@/integrations/revision'

describe('githubRepos', () => {
  afterEach(() => localStorage.clear())

  describe('parseRepos', () => {
    it('reads one repository per line', () => {
      expect(parseRepos('acme/web\nacme/api').repos).toEqual(['acme/web', 'acme/api'])
    })

    it('accepts commas and stray whitespace, since both are how people type lists', () => {
      expect(parseRepos('  acme/web ,acme/api,\n\n').repos).toEqual(['acme/web', 'acme/api'])
    })

    // pasting the browser URL is the obvious thing to do
    it('takes a pasted github.com URL down to owner/repo', () => {
      expect(parseRepos('https://github.com/acme/web/').repos).toEqual(['acme/web'])
    })

    // a repeated repo: qualifier only widens the query with itself
    it('collapses duplicates, keeping the order typed', () => {
      expect(parseRepos('acme/web\nacme/api\nacme/web').repos).toEqual(['acme/web', 'acme/api'])
    })

    // a typo that silently vanishes on save looks like a broken field
    it('reports entries that are not owner/repo instead of dropping them quietly', () => {
      const parsed = parseRepos('acme/web\nnope\nacme/api/extra\nbad repo')
      expect(parsed.repos).toEqual(['acme/web'])
      expect(parsed.invalid).toEqual(['nope', 'acme/api/extra', 'bad', 'repo'])
    })

    it('reads an empty field as no repositories, not as one empty entry', () => {
      expect(parseRepos('   \n ')).toEqual({ repos: [], invalid: [] })
    })
  })

  it('round-trips through storage', async () => {
    await saveRepos(['acme/web', 'acme/api'])
    expect(await loadRepos()).toEqual(['acme/web', 'acme/api'])
  })

  it('reads nothing when nothing was ever saved', async () => {
    expect(await loadRepos()).toEqual([])
  })

  // the scope is half of GitHub's configuration: a panel already on screen is
  // holding results from the repositories that were configured a moment ago
  it('announces the change so an open panel can refetch', async () => {
    const before = integrationsRevision.value
    await saveRepos(['acme/web'])
    expect(integrationsRevision.value).toBeGreaterThan(before)
  })

  // hand-edited settings, or a value written by an older build
  it('ignores stored junk rather than feeding it into a search qualifier', async () => {
    localStorage.setItem(GITHUB_REPOS_KEY, JSON.stringify('acme/web'))
    expect(await loadRepos()).toEqual([])

    localStorage.setItem(GITHUB_REPOS_KEY, JSON.stringify(['acme/web', 42, 'repo:evil AND x']))
    expect(await loadRepos()).toEqual(['acme/web'])
  })
})
