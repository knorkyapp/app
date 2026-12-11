// The data server's `GET /account` answer (docs/capabilities.md, "What an
// account sees"): the account's capabilities, two optional links, and
// whether the account can be deleted. Read
// strictly: an answer this build does not understand counts as "no limits",
// the same choice the server makes for a document it cannot read, so a format
// change never locks anyone out.
import type { Limits } from './editableSet'

export interface Capabilities {
  version: 1
  /** The plan's name for people to read, as the server words it. */
  label: string | null
  limits: Limits
  features: string[]
}

export interface AccountAnswer {
  capabilities: Capabilities
  upgradeUrl: string | null
  manageUrl: string | null
  /** Whether the server can delete the whole account, sign-in included. */
  canDeleteAccount: boolean
}

export const NO_LIMITS: Limits = { workspaces: null, clients: null, projects: null, tasks: null }

const LIMIT_KEYS = ['workspaces', 'clients', 'projects', 'tasks'] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readLimit(value: unknown): number | null | undefined {
  if (value === null) return null
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) return value
  return undefined
}

function readLimits(value: unknown): Limits | null {
  if (!isRecord(value)) return null
  const limits: Partial<Limits> = {}
  for (const key of LIMIT_KEYS) {
    const limit = readLimit(value[key])
    if (limit === undefined) return null
    limits[key] = limit
  }
  return limits as Limits
}

/** Only an http(s) address is a link the app may open. */
function readUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

function readCapabilities(value: unknown): Capabilities | null {
  if (!isRecord(value) || value.version !== 1) return null
  const limits = readLimits(value.limits)
  if (!limits || !Array.isArray(value.features)) return null
  const features = value.features.filter((f): f is string => typeof f === 'string')
  const label = typeof value.label === 'string' && value.label.trim() !== '' ? value.label : null
  return { version: 1, label, limits, features }
}

/** The answer, or null when it is not one this build can read. */
export function parseAccountAnswer(value: unknown): AccountAnswer | null {
  if (!isRecord(value)) return null
  const capabilities = readCapabilities(value.capabilities)
  if (!capabilities) return null
  return {
    capabilities,
    upgradeUrl: readUrl(value.upgradeUrl),
    manageUrl: readUrl(value.manageUrl),
    canDeleteAccount: value.canDeleteAccount === true,
  }
}
