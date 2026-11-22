import { parse } from '@/sync/apiClient'
import type { AccountApi } from './accountApi'

/**
 * The account's API keys on our server (`/account/api-keys`): what scripts
 * call the REST API with. A key is shown once, when it is made; the list
 * only has its first characters. A failure is the `ApiError` the account API
 * throws; a 402 means the plan has no API.
 */

export interface ApiKey {
  id: string
  name: string
  /** The first 8 characters after `kny_`, to recognise the key by. */
  prefix: string
  createdAt: string
  /** null: never expires */
  expiresAt: string | null
  lastUsedAt: string | null
  expired: boolean
  /** It may only read: the REST API refuses its writes. */
  readOnly: boolean
}

export interface ApiKeyList {
  keys: ApiKey[]
  /** The REST API's address, when the server knows it. */
  apiUrl: string | null
}

/** How long a new key lasts, in days; null never expires. */
export type ExpiryDays = 30 | 90 | 365 | null

interface KeyRow {
  id: string
  name: string
  prefix: string
  created_at: string
  expires_at: string | null
  last_used_at: string | null
  expired: boolean
  /** Missing from a server older than read-only keys: a full key. */
  read_only?: boolean
}

const PATH = '/account/api-keys'

function fromRow(row: KeyRow): ApiKey {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    lastUsedAt: row.last_used_at,
    expired: row.expired,
    readOnly: row.read_only ?? false,
  }
}

export async function listApiKeys(api: AccountApi): Promise<ApiKeyList> {
  const answer = parse<{ keys: KeyRow[]; api_url?: string }>(
    await api.send(PATH, { method: 'GET' }),
  )
  return { keys: answer.keys.map(fromRow), apiUrl: answer.api_url ?? null }
}

/** Makes a key, for reading only when `readOnly`; `key` is the only time it is shown. */
export async function createApiKey(
  api: AccountApi,
  name: string,
  expiresInDays: ExpiryDays,
  readOnly = false,
): Promise<{ key: string; row: ApiKey }> {
  const answer = parse<KeyRow & { key: string }>(
    await api.send(PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, expires_in_days: expiresInDays, read_only: readOnly }),
    }),
  )
  return { key: answer.key, row: fromRow(answer) }
}

export async function revokeApiKey(api: AccountApi, id: string): Promise<void> {
  await api.send(`${PATH}/${encodeURIComponent(id)}`, { method: 'DELETE' })
}
