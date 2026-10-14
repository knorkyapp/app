import type { IssueSource } from './types'

/**
 * An issue named inside a task title, e.g. "#ENG-555" or "#2343".
 *
 * The shape alone says which provider it belongs to: Linear identifies issues
 * as TEAM-123, GitHub as a bare number. The two cannot be confused for each
 * other, which is what lets a title carry a reference without also naming the
 * source it came from.
 */
export interface IssueReference {
  source: IssueSource
  /** What the provider is asked for — the hash is punctuation, not part of it. */
  text: string
}

// Anchored on the hash, so ordinary words are never read as references. The
// Linear branch comes first: without it "#ENG-555" would match its number half.
// The trailing boundary keeps "#2343x" from being read as issue 2343.
const REFERENCE = /#([A-Za-z][A-Za-z0-9_]*-\d+|\d+)\b/

/**
 * The first reference in a title, or null. First rather than all: connecting a
 * task to an issue is a one-to-one relation in storage, so a second reference
 * would have nowhere to go.
 */
export function findIssueReference(title: string): IssueReference | null {
  const match = REFERENCE.exec(title)
  if (!match) return null
  const text = match[1]
  return { source: /^\d+$/.test(text) ? 'github' : 'linear', text }
}

/** The brackets a reference is commonly written inside. */
const CLOSING: Record<string, string> = { '(': ')', '[': ']' }

/**
 * The title without the reference it names — for once the issue is connected
 * and the badge says the same thing in a place that can be clicked.
 *
 * The reference the parser found, and only that: the rest of the title is the
 * user's words, and tidying them further would be editing what they wrote.
 */
export function stripIssueReference(title: string): string {
  const match = REFERENCE.exec(title)
  if (!match) return title
  let head = title.slice(0, match.index)
  let tail = title.slice(match.index + match[0].length)
  // "(#2343)" is an ordinary way to write it, and an empty pair of brackets
  // left behind is a worse title than the reference was
  const closing = CLOSING[head.slice(-1)]
  if (closing !== undefined && tail.startsWith(closing)) {
    head = head.slice(0, -1)
    tail = tail.slice(1)
  }
  const stripped = (head + tail).replace(/\s{2,}/g, ' ').trim()
  // A task has to keep a name: one that was nothing but its reference is left alone.
  return stripped === '' ? title : stripped
}

/** What the user typed into "Link to an issue", read as a reference — with the
 *  repository too, when a GitHub link names it. */
export interface TypedIssueReference extends IssueReference {
  /** "owner/repo", from a pasted GitHub URL: one number lives in every repository. */
  repo?: string
}

const LINEAR_URL = /linear\.app\/[^/]+\/issue\/([A-Za-z][A-Za-z0-9_]*-\d+)/
const GITHUB_URL = /github\.com\/([^/\s]+\/[^/\s]+)\/(?:issues|pull)\/(\d+)/

/**
 * An issue the user names on purpose: "ENG-555", "#2343", or the issue's own
 * link copied from the browser. Unlike a title, the whole input has to be the
 * reference — "fix 12" is a typo, not issue 12.
 */
export function parseIssueInput(input: string): TypedIssueReference | null {
  const text = input.trim()
  const linear = LINEAR_URL.exec(text)
  if (linear) return { source: 'linear', text: linear[1].toUpperCase() }
  const github = GITHUB_URL.exec(text)
  if (github) return { source: 'github', text: github[2], repo: github[1] }
  const bare = text.replace(/^#/, '')
  if (!/^([A-Za-z][A-Za-z0-9_]*-\d+|\d+)$/.test(bare)) return null
  return /^\d+$/.test(bare)
    ? { source: 'github', text: bare }
    : { source: 'linear', text: bare.toUpperCase() }
}
